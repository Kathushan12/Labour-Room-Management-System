import { vi } from 'vitest';
import type { DataSource, EntityManager } from 'typeorm';

type EntityClass = abstract new (...args: never[]) => object;
type Lookup = (options: unknown) => unknown;

/** Builds an entity instance without TypeORM, so `instanceof` checks still work. */
export function makeEntity<T extends object>(
  target: abstract new (...args: never[]) => T,
  data: Partial<T>,
): T {
  return Object.assign(Object.create(target.prototype) as T, data);
}

/**
 * In-memory stand-in for a TypeORM EntityManager. Reads are answered by per-entity handlers;
 * writes are recorded and given generated ids.
 */
export function createFakeManager() {
  const findOneHandlers = new Map<EntityClass, Lookup>();
  const findHandlers = new Map<EntityClass, Lookup>();
  const countHandlers = new Map<EntityClass, Lookup>();
  let nextId = 1;
  let nextSequenceValue = 1;

  const findOne = async (target: EntityClass, options?: unknown) =>
    findOneHandlers.get(target)?.(options) ?? null;

  const manager = {
    create: vi.fn((target: EntityClass, data: object = {}) =>
      Object.assign(Object.create(target.prototype) as object, data),
    ),
    save: vi.fn(async (first: unknown, second?: unknown) => {
      const value = (second ?? first) as { id?: string };
      if (!value.id) value.id = `generated-${nextId++}`;
      return value;
    }),
    update: vi.fn(async () => ({ affected: 1 })),
    delete: vi.fn(async (_target: EntityClass, _criteria: unknown) => ({ affected: 1 })),
    findOne: vi.fn(findOne),
    findOneOrFail: vi.fn(async (target: EntityClass, options?: unknown) => {
      const found = await findOne(target, options);
      if (!found) throw new Error(`${target.name} not found`);
      return found;
    }),
    find: vi.fn(async (target: EntityClass, options?: unknown) => {
      return findHandlers.get(target)?.(options) ?? [];
    }),
    count: vi.fn(async (target: EntityClass, options?: unknown) => {
      return countHandlers.get(target)?.(options) ?? 0;
    }),
    // Sequences start at 1 for each fake manager.
    query: vi.fn(async (sql: string, _params?: unknown[]): Promise<unknown> =>
      sql.includes('nextval(') ? [{ seq_val: nextSequenceValue++ }] : [],
    ),
    createQueryBuilder: vi.fn(),

    onFindOne(target: EntityClass, handler: Lookup) {
      findOneHandlers.set(target, handler);
      return manager;
    },
    onFind(target: EntityClass, handler: Lookup) {
      findHandlers.set(target, handler);
      return manager;
    },
    onCount(target: EntityClass, handler: Lookup) {
      countHandlers.set(target, handler);
      return manager;
    },
    /** Every entity of the given class passed to `save`, in call order. */
    savedOf<T extends object>(target: abstract new (...args: never[]) => T): T[] {
      return manager.save.mock.calls
        .map(([first, second]) => second ?? first)
        .filter((value): value is T => value instanceof target);
    },
  };

  return manager;
}

export type FakeManager = ReturnType<typeof createFakeManager>;

export function asEntityManager(manager: FakeManager): EntityManager {
  return manager as unknown as EntityManager;
}

/** A DataSource whose transactions run the callback against the given fake manager. */
export function createFakeDataSource(manager: FakeManager) {
  return {
    manager,
    isInitialized: true,
    transaction: vi.fn(async (work: (tm: FakeManager) => Promise<unknown>) => work(manager)),
    query: vi.fn(async (_sql: string, _params?: unknown[]): Promise<unknown> => []),
    getRepository: vi.fn(),
  };
}

export function asDataSource(dataSource: ReturnType<typeof createFakeDataSource>): DataSource {
  return dataSource as unknown as DataSource;
}
