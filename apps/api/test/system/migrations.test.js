const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { skipReason, TEST_URL } = require('../support/realStack');

// Migration integrity against the real test database (already migrated by
// test/support/prepareTestDb.js): every migration in the repo is applied,
// the resulting database matches schema.prisma exactly (no drift — a schema
// change without a migration fails here), and migrations are immutable
// SQL files with sortable timestamped names.

const API_DIR = path.join(__dirname, '..', '..');
const MIGRATIONS = path.join(API_DIR, 'prisma', 'migrations');
const prisma = (...args) => spawnSync('npx', ['prisma', ...args], {
  cwd: API_DIR, env: { ...process.env, DATABASE_URL: TEST_URL }, encoding: 'utf8'
});

// The one difference schema.prisma cannot express (see the drift test below).
const KNOWN_HNSW_DROP = 'DROP INDEX "DocumentChunk_embedding_hnsw_idx";';

describe('system: migration integrity', () => {
  test('migration folders are timestamped, ordered, and each holds one migration.sql', () => {
    const dirs = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    assert.ok(dirs.length > 0);
    for (const dir of dirs) {
      assert.match(dir, /^\d{14}_[a-z0-9_]+$/, dir);
      assert.ok(fs.existsSync(path.join(MIGRATIONS, dir, 'migration.sql')), `${dir}/migration.sql`);
    }
    assert.deepEqual([...dirs].sort(), dirs, 'names sort in apply order');
  });

  test('all migrations are applied to the test database', { skip: skipReason }, () => {
    const r = prisma('migrate', 'status');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /Database schema is up to date/);
  });

  test('the migrated database matches schema.prisma — no drift', { skip: skipReason }, () => {
    const r = prisma('migrate', 'diff', '--from-url', TEST_URL, '--to-schema-datamodel', 'prisma/schema.prisma', '--script');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Prisma cannot declare an HNSW index (it has no such index type), so the
    // diff always proposes dropping the one migration 20261117090000 creates.
    // That one statement is expected; any other statement is real drift.
    const statements = r.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('--'))
      .filter((line) => line !== KNOWN_HNSW_DROP);
    assert.deepEqual(statements, [], `schema.prisma and the migrations disagree:\n${r.stdout}${r.stderr}`);
  });
});
