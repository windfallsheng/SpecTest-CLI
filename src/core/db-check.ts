import { execSync } from 'child_process';

/**
 * db-check.ts —— DB 状态断言（v0.8.0+）
 *
 * 三层通道（如实报缺不脑补）：
 *   L1 直连：environments/{env}.yaml 的 database 节（type: mysql | postgres），
 *            驱动惰性动态 import（mysql2/pg 未装 → 报缺并提示安装命令）
 *   L2 exec：dbCheck.exec 命令（docker exec mysql / sqlite3 CLI 等），
 *            stdout 按行解析（每行一条记录，列 TAB 分隔）
 *   L3 AI 接力：无 database 无 exec → 返回 relay 查询描述，执行器输出 [SPECTEST_PROMPT]
 *
 * 变量传递：dbCheck.params 支持 {{var}} 占位（来自 testData.extract 响应提取
 * 或 testData.body 字段），缺变量如实报缺。
 * equals 断言按「SELECT 列顺序」逐列字符串比较（键名仅作可读标签，与列名对应）。
 */

export interface DbCheckSpec {
  /** 参数化查询（? 占位） */
  query: string;
  /** 查询参数（支持 {{var}} 占位） */
  params?: string[];
  expect?: {
    /** 期望行数（精确值或区间） */
    rows?: number | { min: number; max: number };
    /** 第一行各列期望值（按 SELECT 列顺序比较，键名仅作可读标签） */
    equals?: Record<string, unknown>;
  };
  /** 断言零行（删除类用例） */
  expectNotExists?: boolean;
  /** L2 通道：直接执行的外部命令（stdout 每行一条记录，列 TAB 分隔） */
  exec?: string;
}

export interface DbConnection {
  type: 'mysql' | 'postgres';
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  /** 库名 */
  name?: string;
}

export interface DbCheckResult {
  /** 断言是否通过 */
  passed: boolean;
  /** 结果说明（报告/矩阵 reason 用） */
  reason: string;
  /** L3：需宿主 AI 接力的查询描述（非空 → 用例转 skipped，不误判失败） */
  relay?: string;
  /** L1：驱动缺失提示（如实报缺） */
  missingDriver?: string;
}

const EXEC_TIMEOUT_MS = 10000;

/**
 * 点路径提取：从响应对象按路径取值
 * "$.data.id" / "data.id" / "$.data.items[0].id" / "data[0]" 均支持；缺路径返回 undefined
 */
export function extractByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  const normalized = path.replace(/^\$/, '').replace(/^\./, '');
  const segments = normalized.split('.');
  for (const seg of segments) {
    if (cur === null || cur === undefined) return undefined;
    // 处理段内数组下标：items[0] / name[2]
    let rest = seg;
    const idxMatch = rest.match(/^([^\[]+)\[(\d+)\]$/);
    if (idxMatch) {
      const key = idxMatch[1];
      const idx = Number(idxMatch[2]);
      const objPart = (cur as Record<string, unknown>)[key];
      if (!Array.isArray(objPart)) return undefined;
      cur = objPart[idx];
      continue;
    }
    cur = (cur as Record<string, unknown>)[rest];
  }
  return cur;
}

/** 替换字符串中的 {{var}} 占位（缺变量返回 null 表示报缺） */
export function resolvePlaceholders(input: string, vars: Record<string, unknown>): string | null {
  let out = input;
  const re = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
  const missing: string[] = [];
  out = out.replace(re, (_m, name: string) => {
    if (!(name in vars)) {
      missing.push(name);
      return `{{${name}}}`;
    }
    return String(vars[name]);
  });
  if (missing.length > 0) return null;
  return out;
}

/** 解析 L2 通道 stdout（每行一条记录，列 TAB 分隔）→ 行集 */
function parseTsv(stdout: string): string[][] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split('\t').map((c) => c.trim()));
}

/** 断言行集（rows / equals / expectNotExists） */
function assertRows(
  rows: string[][],
  spec: DbCheckSpec
): { passed: boolean; reason: string } {
  const got = rows.length;
  if (spec.expectNotExists) {
    return got === 0
      ? { passed: true, reason: `DB 断言通过：无记录（expectNotExists，实得 0 行）` }
      : { passed: false, reason: `DB 断言失败：期望无记录，实得 ${got} 行` };
  }
  const expectRows = spec.expect?.rows;
  if (expectRows !== undefined) {
    const ok = typeof expectRows === 'number'
      ? got === expectRows
      : got >= expectRows.min && got <= expectRows.max;
    if (!ok) {
      const want = typeof expectRows === 'number' ? String(expectRows) : `${expectRows.min}~${expectRows.max}`;
      return { passed: false, reason: `DB 断言失败：期望行数 ${want}，实得 ${got}` };
    }
  }
  if (spec.expect?.equals && rows.length > 0) {
    const want = Object.values(spec.expect.equals).map(String);
    const gotCols = rows[0];
    const mismatch = want.findIndex((v, i) => gotCols[i] !== v);
    if (mismatch >= 0) {
      return {
        passed: false,
        reason: `DB 断言失败：第 ${mismatch + 1} 列期望 ${want[mismatch]}，实得 ${gotCols[mismatch] ?? '(缺列)'}`,
      };
    }
  }
  return { passed: true, reason: `DB 断言通过：实得 ${got} 行` };
}

/** 构建 L3 接力描述（查询 + 期望，宿主 AI 手动执行回填） */
function buildRelay(spec: DbCheckSpec, vars: Record<string, unknown>): string {
  const ps = spec.params ?? [];
  const paramsDesc = ps.length > 0
    ? `\n参数：${ps.join('、')}`
    : '';
  const expectDesc = spec.expectNotExists
    ? '\n期望：无记录'
    : (spec.expect
      ? `\n期望：行数 ${spec.expect.rows !== undefined ? JSON.stringify(spec.expect.rows) : '不限'}${spec.expect.equals ? '，第一行 ' + JSON.stringify(spec.expect.equals) : ''}`
      : '');
  return `环境未配置 database 且无 dbCheck.exec，请人工执行以下查询并确认：\n\n${spec.query}${paramsDesc}${expectDesc}\n\n确认结果后回复「通过/失败 + 原因」，宿主 AI 回填矩阵。`;
}

/**
 * 执行 DB 断言（通道优先级：L1 database 节 > L2 exec > L3 接力）
 */
export async function runDbCheck(
  spec: DbCheckSpec,
  vars: Record<string, unknown>,
  connection: DbConnection | null
): Promise<DbCheckResult> {
  // 占位替换（params 与 exec 均支持）
  const params: string[] = [];
  for (const p of spec.params ?? []) {
    const resolved = resolvePlaceholders(p, vars);
    if (resolved === null) {
      const missing = p.match(/\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g)?.join('、') ?? '未知';
      return { passed: false, reason: `DB 断言报缺：占位变量未提供（${missing}）——请检查 testData.extract 路径是否命中` };
    }
    params.push(resolved);
  }
  const execCmd = spec.exec !== undefined ? resolvePlaceholders(spec.exec, vars) : undefined;
  if (spec.exec !== undefined && execCmd === null) {
    return { passed: false, reason: 'DB 断言报缺：exec 命令含未提供的占位变量' };
  }

  // L1：环境 database 节直连（惰性加载驱动，未装如实报缺）
  if (connection) {
    if (connection.type === 'mysql') {
      let mysql: any;
      try {
        // @ts-ignore 惰性加载 mysql2（未安装时运行时报缺；无类型声明）
        mysql = await import('mysql2/promise');
      } catch {
        return { passed: false, missingDriver: 'mysql2（npm i mysql2）', reason: 'DB 断言报缺：未安装 mysql2 驱动，请 npm i mysql2（或改用 dbCheck.exec 命令通道）' };
      }
      try {
        const conn = await mysql.createConnection({
          host: connection.host ?? 'localhost',
          port: connection.port ?? 3306,
          user: connection.user,
          password: connection.password,
          database: connection.name,
        });
        try {
          const [rows] = await conn.execute(spec.query, params);
          await conn.end();
          const cells = (rows as Record<string, unknown>[]).map((row) => Object.values(row).map(String));
          return assertRows(cells, spec);
        } finally {
          try { await conn.end(); } catch { /* ignore */ }
        }
      } catch (e) {
        return { passed: false, reason: `DB 断言失败（连接/查询异常）：${e instanceof Error ? e.message : String(e)}` };
      }
    }
    if (connection.type === 'postgres') {
      let pg: any;
      try {
        // @ts-ignore 惰性加载 pg（未安装时运行时报缺；无类型声明）
        pg = await import('pg');
      } catch {
        return { passed: false, missingDriver: 'pg（npm i pg）', reason: 'DB 断言报缺：未安装 pg 驱动，请 npm i pg（或改用 dbCheck.exec 命令通道）' };
      }
      try {
        const client = new pg.Client({
          host: connection.host ?? 'localhost',
          port: connection.port ?? 5432,
          user: connection.user,
          password: connection.password,
          database: connection.name,
        });
        await client.connect();
        try {
          const res = await client.query({ text: spec.query, values: params });
          await client.end();
          const cells = (res.rows as Record<string, unknown>[]).map((row: Record<string, unknown>) => Object.values(row).map(String));
          return assertRows(cells, spec);
        } finally {
          try { await client.end(); } catch { /* ignore */ }
        }
      } catch (e) {
        return { passed: false, reason: `DB 断言失败（连接/查询异常）：${e instanceof Error ? e.message : String(e)}` };
      }
    }
  }

  // L2：exec 命令通道
  if (execCmd) {
    try {
      const stdout = execSync(execCmd, { encoding: 'utf-8', timeout: EXEC_TIMEOUT_MS });
      return assertRows(parseTsv(stdout), spec);
    } catch (e) {
      return { passed: false, reason: `DB 断言失败（exec 命令异常）：${e instanceof Error ? e.message : String(e)}` };
    }
  }

  // L3：AI 接力（无 database 无 exec）→ 用例转 skipped，查询交宿主 AI
  return { passed: false, relay: buildRelay(spec, vars), reason: 'DB 断言需人工确认（未配置 database/exec）' };
}
