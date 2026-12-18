#!/usr/bin/env node
/**
 * Snapshot a database schema into db/baseline/<label>_schema_<date>.sql.
 *
 * Read-only: uses mysqldump --no-data --single-transaction, so it is safe to run
 * against production while it is serving traffic. No rows are read or written.
 *
 *   node db/dump.js --label prod
 *   DB_HOST=... DB_USER=... DB_PASSWORD=... DB_NAME=... node db/dump.js --label prod
 *
 * The label defaults to the value of DB_NAME.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config();

const BASELINE_DIR = path.join(__dirname, 'baseline');

const REQUIRED = ['DB_HOST', 'DB_USER', 'DB_NAME'];

function parseArgs(argv) {
  const options = { label: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--label' && argv[i + 1]) options.label = argv[++i];
  }
  return options;
}

/** mysqldump is not always on PATH (e.g. a default Windows MySQL install). */
function findMysqldump() {
  if (process.env.MYSQLDUMP_PATH) return process.env.MYSQLDUMP_PATH;

  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin\\mysqldump.exe',
          'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqldump.exe',
        ]
      : ['/usr/bin/mysqldump', '/usr/local/bin/mysqldump'];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'mysqldump';
}

function main() {
  const options = parseArgs(process.argv.slice(2));

  const missing = REQUIRED.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`Missing environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }

  const label = (options.label || process.env.DB_NAME).replace(/[^A-Za-z0-9_-]/g, '_');
  const date = new Date().toISOString().slice(0, 10);
  const outFile = path.join(BASELINE_DIR, `${label}_schema_${date}.sql`);

  fs.mkdirSync(BASELINE_DIR, { recursive: true });

  const args = [
    '--no-data', // schema only, never rows
    '--single-transaction', // consistent snapshot without locking writers
    '--routines',
    '--triggers',
    '--skip-comments',
    '--skip-add-drop-table',
    '--skip-set-charset',
    '--no-tablespaces',
    '-h', process.env.DB_HOST,
    '-u', process.env.DB_USER,
    process.env.DB_NAME,
  ];
  if (process.env.DB_PORT) args.push('-P', process.env.DB_PORT);

  console.log(`Dumping schema of ${process.env.DB_NAME} @ ${process.env.DB_HOST} …`);

  // Pass the password out-of-band so it never appears in the process list.
  const result = spawnSync(findMysqldump(), args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' },
  });

  if (result.error) {
    console.error(`Could not run mysqldump: ${result.error.message}`);
    console.error('Set MYSQLDUMP_PATH to its full path.');
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(result.stderr.trim() || `mysqldump exited ${result.status}`);
    process.exit(1);
  }
  if (!result.stdout.includes('CREATE TABLE')) {
    console.error('Dump contained no CREATE TABLE statements - refusing to save an empty snapshot.');
    console.error(result.stderr.trim());
    process.exit(1);
  }

  fs.writeFileSync(outFile, result.stdout);
  const tables = (result.stdout.match(/CREATE TABLE/g) || []).length;
  console.log(`Saved ${tables} table(s) to ${path.relative(process.cwd(), outFile)}`);
}

main();