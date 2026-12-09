import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PostgresStorageAdapter,
  type PersistedSnapshot,
  type PgClientLike,
  type PgPoolLike,
} from './postgresAdapter';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-storage-integrity-'));
process.env.NEXUS_STORE_PATH = path.join(tempDir, 'nexus-integrity-store.json');

after(async () => {
  const storage = await import('./storage');
  await storage.closeStorageAdapterForTests();
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
});

test('Monotonic storage revision loop never drops mutations made while a Postgres flush is in flight', async () => {
  const storage = await import('./storage');
  storage.resetInMemoryStoreForTests();

  const savedSnapshots: PersistedSnapshot[] = [];
  let releaseFirstFlush!: () => void;
  let flushCount = 0;

  const stubPool: PgPoolLike = {
    async query(text: string) {
      if (text.trim().startsWith('SELECT 1')) return { rows: [{ ok: 1 }], rowCount: 1 } as never;
      return { rows: [], rowCount: 0 } as never;
    },
    async connect(): Promise<PgClientLike> {
      return {
        async query() {
          return { rows: [], rowCount: 0 } as never;
        },
        release() {},
      };
    },
    async end() {},
  };

  const adapter = new PostgresStorageAdapter(stubPool, true);
  await adapter.ping();

  // Monkey-patch saveFullSnapshot to hold the 1st flush open while new writes occur
  adapter.saveFullSnapshot = async (snapshot: PersistedSnapshot) => {
    flushCount += 1;
    if (flushCount === 1) {
      await new Promise<void>((resolve) => {
        releaseFirstFlush = resolve;
      });
    }
    savedSnapshots.push(snapshot);
  };

  storage.setPostgresAdapterForTests(adapter);

  const user = storage.registerTraderAccount({
    email: 'concurrent@nexus.io',
    password: 'StrongPassword123!',
  });
  assert.ok(user.user);
  const uid = user.user!.id;

  // Give the async flush loop one microtask to enter attempt #1
  await new Promise((r) => setTimeout(r, 15));

  // Mutate workspace AGAIN while flush #1 is still blocked
  storage.updateUserRiskSettings(uid, { maxRiskPerTradePct: 1.25, maxDailyLossPct: 3.5 });
  storage.addPortfolioPosition(
    {
      id: 'pos-inflight-1',
      symbol: 'ETHUSDT',
      side: 'LONG',
      entryPrice: 3000,
      quantity: 1,
      leverage: 2,
      stopLoss: 2850,
      takeProfit: 3350,
      openedAt: Date.now(),
    },
    12000,
    uid
  );

  // Release first flush -> loop must detect revision drift and flush the newest snapshot
  releaseFirstFlush();
  await storage.flushPendingPostgresWrites();

  assert.ok(savedSnapshots.length >= 2, `Expected >= 2 flushes, got ${savedSnapshots.length}`);
  const finalSnap = savedSnapshots[savedSnapshots.length - 1];
  assert.equal(finalSnap.userWorkspaces[uid].riskSettings?.maxRiskPerTradePct, 1.25);
  assert.equal(finalSnap.userWorkspaces[uid].riskSettings?.maxDailyLossPct, 3.5);
  assert.equal((finalSnap.userWorkspaces[uid].portfolio as unknown[]).length, 1);

  const status = storage.getStorageAdapterStatus();
  assert.equal(status.flushMetrics.dirty, false);
  assert.equal(status.flushMetrics.storeRevision, status.flushMetrics.flushedRevision);

  await storage.closeStorageAdapterForTests();
});

test('Transient Postgres write failures retry with backoff and health recovery resyncs dirty state', async () => {
  const storage = await import('./storage');
  storage.resetInMemoryStoreForTests();

  let pingHealthy = true;
  let remainingFailures = 2; // first 2 attempts fail, 3rd succeeds
  let totalSaves = 0;

  const stubPool: PgPoolLike = {
    async query(text: string) {
      if (text.trim().startsWith('SELECT 1')) {
        if (!pingHealthy) throw new Error('Simulated DB connection drop');
        return { rows: [{ ok: 1 }], rowCount: 1 } as never;
      }
      return { rows: [], rowCount: 0 } as never;
    },
    async connect(): Promise<PgClientLike> {
      return {
        async query() {
          return { rows: [], rowCount: 0 } as never;
        },
        release() {},
      };
    },
    async end() {},
  };

  const adapter = new PostgresStorageAdapter(stubPool, true);
  await adapter.ping();

  adapter.saveFullSnapshot = async () => {
    if (remainingFailures > 0) {
      remainingFailures -= 1;
      throw new Error('Transient connection reset');
    }
    totalSaves += 1;
  };

  storage.setPostgresAdapterForTests(adapter);
  storage.registerTraderAccount({
    email: 'retry.user@nexus.io',
    password: 'StrongPassword123!',
  });

  await storage.flushPendingPostgresWrites();
  assert.equal(totalSaves, 1);
  assert.equal(storage.getStorageAdapterStatus().flushMetrics.consecutiveFailures, 0);

  // Now simulate DB outage during a write, followed by health check recovery
  remainingFailures = 10;
  pingHealthy = false;
  await storage.verifyStorageAdapterHealth();
  assert.equal(storage.getStorageAdapterStatus().dbConnected, false);

  storage.registerTraderAccount({
    email: 'queued.during.outage@nexus.io',
    password: 'StrongPassword123!',
  });
  assert.equal(storage.getStorageAdapterStatus().flushMetrics.dirty, true);

  // DB comes back online
  pingHealthy = true;
  remainingFailures = 0;
  await storage.verifyStorageAdapterHealth();
  await storage.flushPendingPostgresWrites();

  assert.equal(storage.getStorageAdapterStatus().dbConnected, true);
  assert.equal(storage.getStorageAdapterStatus().flushMetrics.dirty, false);
  assert.ok(totalSaves >= 2);

  await storage.closeStorageAdapterForTests();
});

test('PostgresStorageAdapter withTransaction rolls back and releases client on SQL failure', async () => {
  const events: string[] = [];
  let released = false;

  const pool: PgPoolLike = {
    async query() {
      return { rows: [], rowCount: 0 } as never;
    },
    async connect(): Promise<PgClientLike> {
      return {
        async query(text: string) {
          events.push(text.trim());
          if (text.includes('FAIL_ME')) {
            throw new Error('Constraint violation');
          }
          return { rows: [], rowCount: 0 } as never;
        },
        release() {
          released = true;
        },
      };
    },
    async end() {},
  };

  const adapter = new PostgresStorageAdapter(pool, true);
  await assert.rejects(() =>
    adapter.withTransaction(async (client) => {
      await client.query('SELECT FAIL_ME');
    })
  );
  assert.deepEqual(events, ['BEGIN', 'SELECT FAIL_ME', 'ROLLBACK']);
  assert.equal(released, true);
});
