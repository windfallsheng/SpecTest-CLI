import { describe, it, expect } from 'vitest';
import { TestCaseSchema } from '../../src/core/schemas/test-case.schema.js';

const base = {
  id: 'TS-booking-service-booking-api-EP-001',
  name: '创建预订',
  type: 'api',
  suiteId: 'booking-api',
  createdAt: '2026-12-09T10:00:00Z',
  updatedAt: '2026-12-09T10:00:00Z',
  testData: { method: 'POST', path: '/api/v1/bookings', expectStatus: 201 },
};

describe('TestCaseSchema v0.8.0 扩展（dependsOn/dbCheck）', () => {
  it('dependsOn + dbCheck 合法声明通过校验', () => {
    const parsed = TestCaseSchema.safeParse({
      ...base,
      dependsOn: ['TS-booking-service-booking-api-EP-000'],
      dbCheck: {
        query: 'SELECT status FROM bookings WHERE id = ?',
        params: ['{{bookingId}}'],
        expect: { rows: 1, equals: { status: 'CONFIRMED' } },
      },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.dependsOn).toHaveLength(1);
  });

  it('dbCheck.expect.rows 支持区间 {min,max}', () => {
    const parsed = TestCaseSchema.safeParse({
      ...base,
      dbCheck: { query: 'SELECT 1', expect: { rows: { min: 1, max: 5 } } },
    });
    expect(parsed.success).toBe(true);
  });

  it('dependsOn 默认空数组（不声明不报错）', () => {
    const parsed = TestCaseSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.dependsOn).toEqual([]);
  });

  it('dependsOn 非 TS- 前缀 → 拒绝', () => {
    const parsed = TestCaseSchema.safeParse({ ...base, dependsOn: ['ABC-1'] });
    expect(parsed.success).toBe(false);
  });

  it('dbCheck.expectNotExists + exec 通道合法', () => {
    const parsed = TestCaseSchema.safeParse({
      ...base,
      dbCheck: { query: 'SELECT 1', exec: 'sqlite3 db.sqlite "SELECT COUNT(*) FROM t"', expectNotExists: true },
    });
    expect(parsed.success).toBe(true);
  });
});
