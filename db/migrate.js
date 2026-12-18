#!/usr/bin/env node
/**
 * Forward-only SQL migration runner for orbitPOS.
 *
 * Commands
 *   node db/migrate.js status     Show applied / pending / drifted migrations.
 *   node db/migrate.js plan       Show what would run, with the SQL. Writes nothing.
 *   node db/migrate.js up         Apply pending migrations in order.
 *   node db/migrate.js baseline   Mark existing migrations as applied without running them.
 *
 * Safety model
 *   - Forward-only. There is no `down`; MySQL DDL is not transactional, so a real
 *     rollback is impossible once data is dropped. Recover by restoring a dump.
 *   - A SHA-256 checksum of each file is stored, so editing an applied migration
 *     aborts the run instead of silently drifting the schema.
 *   - A MySQL named lock (GET_LOCK) serialises concurrent runners, so two deploy
 *     containers cannot double-apply.
 *   - `up` requires an explicit --yes in production to avoid accidents.
 *
 * Every migration file must be safe to run while the previous app version is
 * still serving traffic: additive DDL only (see db/README.md).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
require('dotenv').config();

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const ADOPTED_PATH = path.join(__dirname, 'adopted.json');
const LOCK_NAME = 'orbitpos_db_migrate';
const LOCK_TIMEOUT_SECONDS = 30;
const MIGRATION_FILE_RE = /^(\d+)_([A-Za-z0-9_-]+)\.sql$/;

/**
 * Migrations applied before this runner existed, whose files were never
 * committed. Recording them here keeps `status` honest without pretending a
 * no-op file re-creates schema it never created.
 */
function loadAdopted() {
  if (!fs.existsSync(ADOPTED_PATH)) return new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(ADOPTED_PATH, 'utf8'));
    return new Set(Array.isArray(parsed.names) ? parsed.names : []);
  } catch (error) {
    throw new Error(`db/adopted.json is not valid JSON: ${error.message}`);
  }
}

/** Direct connection: DDL needs its own session for GET_LOCK and multi-statement runs. */
function createConnection() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
    // Fail fast rather than hanging a deploy.
    connectTimeout: 15000,
  });
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Read migration files from disk, sorted by numeric prefix (not lexicographically). */
function loadMigrations() {
  if (!fs.existsSync(MIGRATIONS_DIR)) return [];

  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => MIGRATION_FILE_RE.test(name))
    .sort((a, b) => {
      const na = parseInt(MIGRATION_FILE_RE.exec(a)[1], 10);
      const nb = parseInt(MIGRATION_FILE_RE.exec(b)[1], 10);
      return na - nb || a.localeCompare(b);
    })
    .map((name) => {
      const fullPath = path.join(MIGRATIONS_DIR, name);
      const sql = fs.readFileSync(fullPath, 'utf8');
      return { name, sql, checksum: sha256(sql) };
    });
}

async function ensureLedger(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      name VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_schema_migration_name (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

/** True when the ledger already has the checksum column from migration 005. */
async function ledgerHasChecksum(conn) {
  const [columns] = await conn.query(
    `SELECT COLUMN_NAME FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'` 
  );
  return columns.some((c) => c.COLUMN_NAME.toLowerCase() === 'checksum');
}

/** Returns the ledger as a Map of name -> { checksum, appliedAt }. */
async function readLedger(conn) {
  const hasChecksum = await ledgerHasChecksum(conn);

  const [rows] = await conn.query(
    `SELECT name, ${hasChecksum ? 'checksum' : 'NULL AS checksum'}, applied_at
       FROM schema_migrations ORDER BY id`
  );

  return {
    hasChecksum,
    entries: new Map(
      rows.map((r) => [r.name, { checksum: r.checksum, appliedAt: r.applied_at }])
    ),
  };
}

/**
 * Compare disk against the ledger.
 * `drifted` = applied but the file's checksum changed. That is always fatal:
 * the database no longer matches what the file claims it did.
 */
function reconcile(migrations, ledger) {
  const pending = [];
  const applied = [];
  const drifted = [];
  const missingFiles = [];
  const unverified = [];
  const adopted = loadAdopted();

  for (const migration of migrations) {
    const entry = ledger.entries.get(migration.name);

    if (!entry) {
      pending.push(migration);
      continue;
    }

    applied.push(migration);

    // A NULL checksum means the row predates checksums (migration 005 itself,
    // or a baseline row). Treat as unverifiable rather than drifted.
    if (!entry.checksum) {
      unverified.push(migration);
      continue;
    }
    if (entry.checksum !== migration.checksum) {
      drifted.push({ name: migration.name, onDisk: migration.checksum, recorded: entry.checksum });
    }
  }

  const onDisk = new Set(migrations.map((m) => m.name));
  for (const name of ledger.entries.keys()) {
    // Adopted rows are expected to have no file; anything else is a real problem.
    if (!onDisk.has(name) && !adopted.has(name)) missingFiles.push(name);
  }

  return { pending, applied, drifted, missingFiles, unverified };
}

async function withLock(conn, fn) {
  const [[lock]] = await conn.query('SELECT GET_LOCK(?, ?) AS acquired', [
    LOCK_NAME,
    LOCK_TIMEOUT_SECONDS,
  ]);
  if (lock.acquired !== 1) {
    throw new Error(
      `Could not acquire migration lock "${LOCK_NAME}" within ${LOCK_TIMEOUT_SECONDS}s. ` +
        'Another migration is probably running.'
    );
  }
  try {
    return await fn();
  } finally {
    await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
  }
}

function printMigrationList(title, list) {
  if (list.length === 0) {
    console.log(`  ${title}: (none)`);
    return;
  }
  console.log(`  ${title}:`);
  for (const item of list) console.log(`    - ${item.name ?? item}`);
}

async function cmdStatus(conn) {
  const migrations = loadMigrations();
  const ledger = await readLedger(conn);
  const { pending, applied, drifted, missingFiles, unverified } = reconcile(migrations, ledger);

  console.log(`Database: ${process.env.DB_NAME} @ ${process.env.DB_HOST}`);
  console.log(`Ledger checksums: ${ledger.hasChecksum ? 'enabled' : 'DISABLED (run migration 005)'}`);
  console.log(`Migrations on disk: ${migrations.length}`);
  console.log(`Applied: ${applied.length}`);
  console.log('');
  console.log('Summary');
  printMigrationList('Pending', pending);
  printMigrationList('Drifted', drifted.map((d) => d.name));
    printMigrationList('Applied but unverifiable (no checksum)', unverified);
  printMigrationList('Recorded but no file on disk', missingFiles);

  return drifted.length === 0;
}

async function cmdPlan(conn) {
  const migrations = loadMigrations();
  const ledger = await readLedger(conn);
  const { pending, drifted, missingFiles } = reconcile(migrations, ledger);

  if (drifted.length > 0) {
    console.error('ABORT: these applied migrations were modified after being applied:');
    for (const d of drifted) {
      console.error(`  ${d.name}`);
      console.error(`    on disk : ${d.onDisk}`);
      console.error(`    recorded: ${d.recorded}`);
    }
    console.error('\nRestore the original file, or add a new migration instead of editing this one.');
    return false;
  }

  if (missingFiles.length > 0) {
    console.warn('WARNING: applied migrations with no file on disk (cannot be re-verified):');
    for (const name of missingFiles) console.warn(`  ${name}`);
    console.warn('');
  }

  if (pending.length === 0) {
    console.log('Nothing to do - database is up to date.');
    return true;
  }

  console.log(`${pending.length} migration(s) would run, in this order:\n`);
  for (const migration of pending) {
    console.log('─'.repeat(72));
    console.log(`  ${migration.name}   (sha256 ${migration.checksum.slice(0, 12)}…)`);
    console.log('─'.repeat(72));
    console.log(migration.sql.trim());
    console.log('');
  }
  return true;
}

async function cmdUp(conn, options) {
  const migrations = loadMigrations();
  const ledger = await readLedger(conn);
  const { pending, drifted, missingFiles } = reconcile(migrations, ledger);

  if (drifted.length > 0) {
    console.error('ABORT: these applied migrations were modified after being applied:');
    for (const d of drifted) console.error(`  ${d.name}`);
    console.error('\nNever edit an applied migration. Add a new one instead.');
    return false;
  }

  if (missingFiles.length > 0) {
    console.warn('WARNING: applied migrations with no file on disk:');
    for (const name of missingFiles) console.warn(`  ${name}`);
    console.warn('');
  }

  if (pending.length === 0) {
    console.log('Nothing to do - database is up to date.');
      await backfillChecksums(conn);
    return true;
  }

  if (options.production && !options.yes) {
    console.error(
      `Refusing to migrate a production database without confirmation.\n` +
        `Pending: ${pending.map((m) => m.name).join(', ')}\n` +
        `Re-run with --yes to proceed.`
    );
    return false;
  }

  for (const migration of pending) {
    const startedAt = Date.now();
    process.stdout.write(`Applying ${migration.name} … `);

    try {
      // MySQL DDL implicitly commits, so a transaction cannot make this atomic.
      // Keep each file to a single logical change that is safe to re-run.
      await conn.query(migration.sql);
    } catch (error) {
      console.log('FAILED');
      console.error(`\n${migration.name} failed: ${error.message}`);
      console.error(
        'The database may be partially migrated. This file is NOT marked as applied.\n' +
          'Fix the cause and re-run db:migrate, or restore your dump if the schema is inconsistent.'
      );
      return false;
    }

    // Re-read after applying: a migration that adds the checksum column (005)
        // changes the ledger shape, so the value captured before the loop is stale.
        await recordApplied(conn, migration, await ledgerHasChecksum(conn));
    console.log(`ok (${Date.now() - startedAt}ms)`);
  }

  console.log(`\nApplied ${pending.length} migration(s).`);

    await backfillChecksums(conn);
  return true;
}

async function recordApplied(conn, migration, hasChecksum) {
  if (hasChecksum) {
    await conn.query(
      `INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
      [migration.name, migration.checksum]
    );
  } else {
    await conn.query(
      `INSERT INTO schema_migrations (name) VALUES (?)
       ON DUPLICATE KEY UPDATE name = VALUES(name)`,
      [migration.name]
    );
  }
}

/**
 * Adopt checksums for rows recorded before the column existed (or via baseline).
 * `reconcile` treats a NULL checksum as unverifiable, so this is the moment we
 * pin them to the current file contents. Idempotent.
 */
async function backfillChecksums(conn) {
  if (!(await ledgerHasChecksum(conn))) return;

  const migrations = loadMigrations();
  const ledger = await readLedger(conn);
  const toPin = migrations.filter((m) => {
    const entry = ledger.entries.get(m.name);
    return entry && !entry.checksum;
  });

  for (const migration of toPin) {
    await conn.query('UPDATE schema_migrations SET checksum = ? WHERE name = ?', [
      migration.checksum,
      migration.name,
    ]);
    console.log(`  pinned checksum for ${migration.name}`);
  }
}

/**
 * Adopt an existing, hand-built schema: record every file as applied without
 * executing it. Use once, after the schema has been verified against the dump.
 */
async function cmdBaseline(conn, options) {
  const migrations = loadMigrations();
  const ledger = await readLedger(conn);

  const toRecord = migrations.filter((m) => !ledger.entries.has(m.name));
  if (toRecord.length === 0) {
    console.log('Nothing to baseline - every migration file is already recorded.');
    return true;
  }

  console.log('This marks migrations as applied WITHOUT running them:');
  for (const m of toRecord) console.log(`  ${m.name}`);
  console.log('\nOnly do this if the database already contains these changes.');

  if (!options.yes) {
    console.error('\nRe-run with --yes to confirm.');
    return false;
  }

  for (const migration of toRecord) {
    await recordApplied(conn, migration, await ledgerHasChecksum(conn));
    console.log(`  recorded ${migration.name}`);
  }
  return true;
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const options = {
    yes: rest.includes('--yes'),
    production: process.env.NODE_ENV === 'production',
  };

  const handlers = { status: cmdStatus, plan: cmdPlan, up: cmdUp, baseline: cmdBaseline };
  if (!command || !handlers[command]) {
    console.error('Usage: node db/migrate.js <status|plan|up|baseline> [--yes]');
    process.exit(1);
  }

  const conn = await createConnection();
  try {
    await ensureLedger(conn);
    const ok = await withLock(conn, () => handlers[command](conn, options));
    process.exit(ok === false ? 1 : 0);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(`Migration runner error: ${error.message}`);
  process.exit(1);
});