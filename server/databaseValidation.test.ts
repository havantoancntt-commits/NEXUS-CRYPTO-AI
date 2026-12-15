import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CANONICAL_MIGRATIONS,
  LEGACY_MIGRATION_ALIASES,
  REQUIRED_RUNTIME_FUNCTIONS,
  REQUIRED_RUNTIME_INDEXES,
  REQUIRED_RUNTIME_TABLES,
  computeMigrationChecksum,
} from '../db/migrationsManifest';
import { type PgPoolLike, PostgresStorageAdapter } from './postgresAdapter';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Part 3.3 Migrations 001..007 maintain monotonic ordering, disk 1:1 parity, unique checksums, and complete down scripts', () => {
  assert.equal(CANONICAL_MIGRATIONS.length, 7);

  const seenVersions = new Set<string>();
  const seenChecksums = new Set<string>();

  for (let i = 0; i < CANONICAL_MIGRATIONS.length; i++) {
    const mig = CANONICAL_MIGRATIONS[i];
    const expectedPrefix = String(i + 1).padStart(3, '0') + '_';
    assert.ok(mig.version.startsWith(expectedPrefix), `Expected monotonic version prefix ${expectedPrefix}, got ${mig.version}`);
    assert.equal(seenVersions.has(mig.version), false, `Duplicate migration version ${mig.version}`);
    seenVersions.add(mig.version);

    const upFile = path.join(ROOT_DIR, 'db', 'migrations', mig.filename);
    const downFile = path.join(ROOT_DIR, 'db', 'migrations', mig.downFilename);
    assert.ok(fs.existsSync(upFile), `Missing migration SQL file: ${mig.filename}`);
    assert.ok(fs.existsSync(downFile), `Missing down SQL file: ${mig.downFilename}`);

    const diskUpSql = fs.readFileSync(upFile, 'utf8');
    assert.equal(
      computeMigrationChecksum(diskUpSql),
      computeMigrationChecksum(mig.sql),
      `Checksum mismatch between disk ${mig.filename} and CANONICAL_MIGRATIONS`
    );

    const cksum = computeMigrationChecksum(mig.sql);
    assert.equal(seenChecksums.has(cksum), false, `Duplicate migration checksum for ${mig.version}`);
    seenChecksums.add(cksum);
  }

  // Idempotency & transactional lock / constraint checks across canonical migrations
  const combinedSql = CANONICAL_MIGRATIONS.map((m) => m.sql).join('\n');
  assert.ok(combinedSql.includes('REFERENCES nexus_users(id) ON DELETE CASCADE'));
  assert.ok(combinedSql.includes("CHECK (role IN ('ADMIN', 'TRADER'))"));
  assert.ok(combinedSql.includes('pg_advisory_xact_lock'));
  assert.ok(combinedSql.includes('FOR UPDATE'));

  for (const tbl of REQUIRED_RUNTIME_TABLES) {
    assert.ok(combinedSql.includes(tbl), `Combined migrations must define table ${tbl}`);
  }
  for (const idx of REQUIRED_RUNTIME_INDEXES) {
    assert.ok(combinedSql.includes(idx), `Combined migrations must define index ${idx}`);
  }
  for (const fn of REQUIRED_RUNTIME_FUNCTIONS) {
    assert.ok(combinedSql.includes(fn), `Combined migrations must define function ${fn}`);
  }

  // Rollback completeness check
  const rollbackAll = fs.readFileSync(path.join(ROOT_DIR, 'db', 'migrations', 'down', 'rollback_all.sql'), 'utf8');
  for (const fn of REQUIRED_RUNTIME_FUNCTIONS) {
    assert.ok(rollbackAll.includes(`DROP FUNCTION IF EXISTS ${fn}`), `rollback_all.sql missing DROP FUNCTION ${fn}`);
  }
  for (const tbl of REQUIRED_RUNTIME_TABLES.filter((t) => t !== 'schema_migrations')) {
    assert.ok(rollbackAll.includes(`DROP TABLE IF EXISTS ${tbl}`), `rollback_all.sql missing DROP TABLE ${tbl}`);
  }

  // Legacy upgrade aliases must resolve only to valid canonical versions
  for (const canonicalTarget of Object.values(LEGACY_MIGRATION_ALIASES)) {
    assert.ok(seenVersions.has(canonicalTarget), `Legacy alias target missing: ${canonicalTarget}`);
  }
});

test('Part 3.3 verifySchemaIntegrity detects missing tables, indexes, PL/pgSQL functions, and drifted migration checksums fail-closed', async () => {
  const fullSqlMap = new Map(CANONICAL_MIGRATIONS.map((m) => [m.version, computeMigrationChecksum(m.sql)]));

  const mockHealthyPool: PgPoolLike = {
    query: async (sql: string) => {
      if (sql.includes('information_schema.tables')) {
        return { rows: REQUIRED_RUNTIME_TABLES.map((table_name) => ({ table_name })) } as never;
      }
      if (sql.includes('pg_indexes')) {
        return { rows: REQUIRED_RUNTIME_INDEXES.map((indexname) => ({ indexname })) } as never;
      }
      if (sql.includes('pg_proc')) {
        return { rows: REQUIRED_RUNTIME_FUNCTIONS.map((proname) => ({ proname })) } as never;
      }
      if (sql.includes('FROM schema_migrations')) {
        return {
          rows: Array.from(fullSqlMap.entries()).map(([version, checksum]) => ({ version, checksum })),
        } as never;
      }
      return { rows: [] } as never;
    },
    connect: async () => {
      throw new Error('Not needed in read-only integrity check');
    },
    end: async () => {},
  };

  const healthyAdapter = new PostgresStorageAdapter(mockHealthyPool);
  const healthy = await healthyAdapter.verifySchemaIntegrity();
  assert.equal(healthy.ok, true);
  assert.equal(healthy.missingTables.length, 0);
  assert.equal(healthy.missingIndexes.length, 0);
  assert.equal(healthy.missingFunctions.length, 0);
  assert.equal(healthy.checksumMismatches.length, 0);

  // Drifted checksum + missing function recovery detection
  const mockDriftedPool: PgPoolLike = {
    query: async (sql: string) => {
      if (sql.includes('information_schema.tables')) {
        return { rows: REQUIRED_RUNTIME_TABLES.map((table_name) => ({ table_name })) } as never;
      }
      if (sql.includes('pg_indexes')) {
        return { rows: REQUIRED_RUNTIME_INDEXES.map((indexname) => ({ indexname })) } as never;
      }
      if (sql.includes('pg_proc')) {
        return {
          rows: REQUIRED_RUNTIME_FUNCTIONS.filter((f) => f !== 'nexus_claim_admin_bootstrap').map((proname) => ({
            proname,
          })),
        } as never;
      }
      if (sql.includes('FROM schema_migrations')) {
        return {
          rows: Array.from(fullSqlMap.entries()).map(([version, checksum]) => ({
            version,
            checksum: version === '007_atomic_claim_admin_login_lock_and_checksums' ? 'tampered-hash' : checksum,
          })),
        } as never;
      }
      return { rows: [] } as never;
    },
    connect: async () => {
      throw new Error('Not needed in read-only integrity check');
    },
    end: async () => {},
  };

  const driftedAdapter = new PostgresStorageAdapter(mockDriftedPool);
  const drifted = await driftedAdapter.verifySchemaIntegrity();
  assert.equal(drifted.ok, false);
  assert.deepEqual(drifted.missingFunctions, ['nexus_claim_admin_bootstrap']);
  assert.ok(drifted.checksumMismatches.includes('007_atomic_claim_admin_login_lock_and_checksums'));
});
