import { describe, it, expect } from 'vitest';
import { extractByPath, resolvePlaceholders, runDbCheck } from '../../src/core/db-check.js';

describe('db-check（v0.8.0+ DB 状态断言）', () => {
  // ── 变量提取 ──
  it('extractByPath：点路径嵌套取值', () => {
    const resp = { data: { id: 'BK-001', items: [{ name: 'A' }, { name: 'B' }] } };
    expect(extractByPath(resp, '$.data.id')).toBe('BK-001');
    expect(extractByPath(resp, 'data.items[1].name')).toBe('B');
    expect(extractByPath(resp, 'data[0]')).toBeUndefined(); // data 非数组 → 如实报缺
    expect(extractByPath(resp, '$.data.missing')).toBeUndefined();
  });

  it('resolvePlaceholders：替换 {{var}}，缺变量返回 null', () => {
    expect(resolvePlaceholders('SELECT * FROM t WHERE id = ?', {})).toBe('SELECT * FROM t WHERE id = ?');
    expect(resolvePlaceholders('id={{bk}}', { bk: 'BK-1' })).toBe('id=BK-1');
    expect(resolvePlaceholders('id={{bk}}', {})).toBeNull();
  });

  // ── L3：无 database 无 exec → 接力 ──
  it('无 database 无 exec：返回 relay 交宿主 AI（用例转 skipped）', async () => {
    const r = await runDbCheck(
      { query: 'SELECT status FROM bookings WHERE id = ?', params: ['{{bk}}'] },
      { bk: 'BK-1' },
      null
    );
    expect(r.passed).toBe(false);
    expect(r.relay).toContain('SELECT status');
    expect(r.relay).toContain('人工执行');
  });

  // ── 占位缺失：如实报缺 ──
  it('占位变量未提供：报缺不执行', async () => {
    const r = await runDbCheck(
      { query: 'SELECT 1', params: ['{{missing}}'] },
      {},
      null
    );
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('占位变量未提供');
  });

  // ── L1 驱动缺失：如实报缺 ──
  it('mysql 连接但驱动未装：missingDriver 提示 npm i mysql2', async () => {
    const r = await runDbCheck(
      { query: 'SELECT 1' },
      {},
      { type: 'mysql', name: 'x' }
    );
    expect(r.passed).toBe(false);
    expect(r.missingDriver).toContain('mysql2');
  });

  // ── L2 exec 通道：stdout TSV 解析 + 断言 ──
  it('exec 通道：rows 匹配 + equals 按列序比较 → 通过', async () => {
    const r = await runDbCheck(
      {
        query: 'ignored',
        exec: "printf 'CONFIRMED\t299\n'",
        expect: { rows: 1, equals: { status: 'CONFIRMED', amount: '299' } },
      },
      {},
      null
    );
    expect(r.passed).toBe(true);
    expect(r.reason).toContain('实得 1 行');
  });

  it('exec 通道：equals 列值不匹配 → 失败并指出列位', async () => {
    const r = await runDbCheck(
      { exec: "printf 'CANCELLED\t299\n'", expect: { equals: { status: 'CONFIRMED' } } },
      {},
      null
    );
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('第 1 列');
  });

  it('exec 通道：expectNotExists 空输出 → 通过；有输出 → 失败', async () => {
    const ok = await runDbCheck({ exec: "printf ''", expectNotExists: true }, {}, null);
    expect(ok.passed).toBe(true);
    const bad = await runDbCheck({ exec: "printf 'x\n'", expectNotExists: true }, {}, null);
    expect(bad.passed).toBe(false);
    expect(bad.reason).toContain('实得 1 行');
  });

  it('exec 通道：rows 区间断言 {min,max}', async () => {
    const ok = await runDbCheck(
      { exec: "printf 'a\nb\n'", expect: { rows: { min: 1, max: 3 } } },
      {},
      null
    );
    expect(ok.passed).toBe(true);
    const bad = await runDbCheck(
      { exec: "printf 'a\n'", expect: { rows: { min: 2, max: 3 } } },
      {},
      null
    );
    expect(bad.passed).toBe(false);
  });

  it('exec 通道：exec 含 {{var}} 占位替换', async () => {
    const r = await runDbCheck(
      { exec: "printf '{{status}}\n'", expect: { equals: { s: 'PAID' } } },
      { status: 'PAID' },
      null
    );
    expect(r.passed).toBe(true);
  });
});
