/**
 * In-memory stand-in for the slice of Prisma the session code uses
 * (`userSession`, `refreshToken`, `user`, `$transaction`). Supports the
 * where-clause shapes that code writes: equality, `in`, `gt`, `lt`, `NOT`, `OR`.
 */

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

function matchValue(value: unknown, cond: unknown): boolean {
  if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
    const c = cond as Record<string, unknown>;
    if ('in' in c) return (c.in as unknown[]).includes(value);
    if ('gt' in c) return value instanceof Date && value > (c.gt as Date);
    if ('lt' in c) return value instanceof Date && value < (c.lt as Date);
    return false;
  }
  if (cond === null) return value === null || value === undefined;
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  return value === cond;
}

export function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'NOT') return !matches(row, cond as Where);
    if (key === 'OR') return (cond as Where[]).some((w) => matches(row, w));
    return matchValue(row[key], cond);
  });
}

function pick(row: Row, select?: Record<string, unknown>): Row {
  if (!select) return { ...row };
  const out: Row = {};
  for (const key of Object.keys(select)) if (select[key] === true) out[key] = row[key];
  return out;
}

function table(rows: Row[], idPrefix: string) {
  let seq = 0;
  return {
    rows,
    findUnique: async ({ where, select }: { where: Where; select?: Record<string, unknown> }) => {
      const row = rows.find((r) => matches(r, where));
      return row ? pick(row, select) : null;
    },
    findMany: async ({ where, select }: { where?: Where; select?: Record<string, unknown> } = {}) =>
      rows.filter((r) => matches(r, where)).map((r) => pick(r, select)),
    create: async ({ data, select }: { data: Row; select?: Record<string, unknown> }) => {
      const row = { id: `${idPrefix}-${++seq}`, ...data };
      rows.push(row);
      return pick(row, select);
    },
    updateMany: async ({ where, data }: { where: Where; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
    deleteMany: async ({ where }: { where?: Where } = {}) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
    delete: async ({ where }: { where: Where }) => {
      const i = rows.findIndex((r) => matches(r, where));
      if (i < 0) throw new Error('Record to delete does not exist.');
      return rows.splice(i, 1)[0];
    },
  };
}

export function createFakeAuthPrisma() {
  const userSession = table([], 'sess');
  const refreshToken = table([], 'rt');
  const users: Row[] = [];
  // Rotation reads the token's user through the relation.
  const findToken = refreshToken.findUnique;
  refreshToken.findUnique = async ({ where, select }: { where: Where; select?: Record<string, unknown> }) => {
    const row = await findToken({ where });
    if (!row) return null;
    const out = pick(row, select);
    if (select?.user) out.user = users.find((u) => u.id === row.userId) ?? null;
    return out;
  };
  return {
    userSession,
    refreshToken,
    user: {
      rows: users,
      update: async () => ({}),
    },
    $transaction: async (ops: Array<Promise<unknown>>) => Promise.all(ops),
    reset() {
      userSession.rows.length = 0;
      refreshToken.rows.length = 0;
      users.length = 0;
    },
  };
}

export type FakeAuthPrisma = ReturnType<typeof createFakeAuthPrisma>;
