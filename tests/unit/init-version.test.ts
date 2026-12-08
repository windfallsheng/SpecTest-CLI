/**
 * init-version.test.ts —— init 升级检测 semver 比较测试（对齐 speccore 升级提示机制）
 */
import { describe, it, expect } from 'vitest';
import { isNewerVersion } from '../../src/commands/init.js';

describe('isNewerVersion（升级检测 semver 比较）', () => {
  it('同版本 → false（不提示）', () => {
    expect(isNewerVersion('0.5.0', '0.5.0')).toBe(false);
  });
  it('patch 升级 → true', () => {
    expect(isNewerVersion('0.5.1', '0.5.0')).toBe(true);
  });
  it('minor 升级 → true', () => {
    expect(isNewerVersion('0.6.0', '0.5.9')).toBe(true);
  });
  it('major 升级 → true', () => {
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true);
  });
  it('本地版本更高 → false（预发布版本不误报）', () => {
    expect(isNewerVersion('0.4.0', '0.5.0')).toBe(false);
  });
  it('v 前缀归一化', () => {
    expect(isNewerVersion('v0.5.1', '0.5.0')).toBe(true);
    expect(isNewerVersion('0.5.1', 'v0.5.0')).toBe(true);
  });
  it('缺位补零（0.5 与 0.5.0 同版，0.5.1 更新）', () => {
    expect(isNewerVersion('0.5', '0.5.0')).toBe(false);
    expect(isNewerVersion('0.5.1', '0.5')).toBe(true);
  });
});
