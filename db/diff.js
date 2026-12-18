#!/usr/bin/env node
/**
 * Compare two schema snapshots produced by db/dump.js (or mysqldump --no-data).
 *
 *   node db/diff.js                          # newest local_* vs newest prod_*
 *   node db/diff.js <fileA> <fileB>
 *
 * Output is phrased as "A" and "B" so the direction is never ambiguous.
 * Exits 1 when the schemas differ, so it can gate a deploy.
 *
 * Deliberately ignores cosmetic noise that is not a real difference:
 *   - AUTO_INCREMENT counter and table-level charset defaults
 *   - integer display widths (`int(11)` vs `int`), removed in MySQL 8.0.19
 *   - whitespace and line wrapping
 */
'use strict';

const fs = require('fs');
const path = require('path');

const BASELINE_DIR = path.join(__dirname, 'baseline');
// \r?\n: mysqldump on Windows emits CRLF, and a schema file may have either.
const CREATE_TABLE_RE = /CREATE TABLE `([^`]+)` \(\r?\n([\s\S]*?)\r?\n\) ENGINE/g;

function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/** Strip differences that are formatting, not schema. */
function normalize(definition) {
  return collapse(definition)
    .replace(/\b(tiny|small|medium|big)?int\(\d+\)/gi, (m, size) => (size ? `${size}int` : 'int'))
    .replace(/\s+COLLATE\s+\S+/gi, '')
    .replace(/,$/, '');
}

function classify(line) {
  const trimmed = line.trim().replace(/,$/, '');
  if (!trimmed) return null;

  const constraint = /^CONSTRAINT `([^`]+)`/i.exec(trimmed);
  if (constraint) {
    return { kind: 'constraint', name: constraint[1], def: normalize(trimmed) };
  }

  const primary = /^PRIMARY KEY/i.exec(trimmed);
  if (primary) {
    return { kind: 'index', name: 'PRIMARY', def: normalize(trimmed) };
  }

  const key = /^(?:UNIQUE |FULLTEXT |SPATIAL )?KEY `([^`]+)`/i.exec(trimmed);
  if (key) {
    return { kind: 'index', name: key[1], def: normalize(trimmed) };
  }

  // An unnamed index (`KEY (...)` with no name) - keep it keyed by its definition.
  if (/^(?:UNIQUE |FULLTEXT |SPATIAL )?KEY \(/i.test(trimmed)) {
    return { kind: 'index', name: normalize(trimmed), def: normalize(trimmed) };
  }

  const column = /^`([^`]+)`/.exec(trimmed);
  if (column) {
    return { kind: 'column', name: column[1], def: normalize(trimmed), raw: trimmed };
  }

  return null;
}

function parseSchema(file) {
  const sql = fs.readFileSync(file, 'utf8');
  const schema = new Map();

  CREATE_TABLE_RE.lastIndex = 0;
  let match;
  while ((match = CREATE_TABLE_RE.exec(sql)) !== null) {
    const [, tableName, body] = match;
    const table = { columns: new Map(), indexes: new Map(), constraints: new Map() };

    for (const line of body.split('\n')) {
      const entry = classify(line);
      if (!entry) continue;
      const bucket =
        entry.kind === 'column'
          ? table.columns
          : entry.kind === 'index'
            ? table.indexes
            : table.constraints;
      bucket.set(entry.name, entry.def);
    }

    schema.set(tableName, table);
  }

  if (schema.size === 0) {
    throw new Error(`${path.basename(file)} contains no CREATE TABLE statements`);
  }
  return schema;
}

function newest(prefix) {
  if (!fs.existsSync(BASELINE_DIR)) return null;
  const files = fs
    .readdirSync(BASELINE_DIR)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.sql'))
    .sort();
  return files.length > 0 ? path.join(BASELINE_DIR, files[files.length - 1]) : null;
}

function compareBuckets(label, a, b, out) {
  for (const [name, def] of a) {
    if (!b.has(name)) {
      out.push(`  - ${label} only in A: ${name}`);
    } else if (b.get(name) !== def) {
      out.push(`  ~ ${label} differs: ${name}`);
      out.push(`      A: ${def}`);
      out.push(`      B: ${b.get(name)}`);
    }
  }
  for (const name of b.keys()) {
    if (!a.has(name)) out.push(`  - ${label} only in B: ${name}`);
  }
}

function main() {
  const [argA, argB] = process.argv.slice(2);
  const fileA = argA ? path.resolve(argA) : newest('local_');
  const fileB = argB ? path.resolve(argB) : newest('prod_');

  if (!fileA || !fileB) {
    console.error('Could not find both snapshots.');
    console.error('  A (local):', fileA || 'none - run: npm run db:dump -- --label local');
    console.error('  B (prod) :', fileB || 'none - run: npm run db:dump:prod');
    console.error('\nOr pass two files: node db/diff.js <fileA> <fileB>');
    process.exit(1);
  }

  console.log(`A: ${path.basename(fileA)}`);
  console.log(`B: ${path.basename(fileB)}`);
  console.log('');

  const schemaA = parseSchema(fileA);
  const schemaB = parseSchema(fileB);
  const out = [];

  for (const [table, a] of schemaA) {
    const b = schemaB.get(table);
    if (!b) {
      out.push(`TABLE only in A: ${table}`);
      continue;
    }

    const tableOut = [];
    compareBuckets('column', a.columns, b.columns, tableOut);
    compareBuckets('index', a.indexes, b.indexes, tableOut);
    compareBuckets('constraint', a.constraints, b.constraints, tableOut);

    if (tableOut.length > 0) {
      out.push(`TABLE ${table}`);
      out.push(...tableOut);
    }
  }

  for (const table of schemaB.keys()) {
    if (!schemaA.has(table)) out.push(`TABLE only in B: ${table}`);
  }

  if (out.length === 0) {
    console.log(`Schemas match (${schemaA.size} tables compared).`);
    process.exit(0);
  }

  console.log(`${schemaA.size} vs ${schemaB.size} tables. Differences:\n`);
  for (const line of out) console.log(line);

  console.log('\nInterpretation:');
  console.log('  "only in A" / "only in B"  = one database has an object the other lacks.');
  console.log('  "differs"                  = same object, different definition.');
  console.log('\nAnything only in A (local) needs a migration written for production.');
  console.log('Anything only in B (prod) is drift: someone changed prod by hand.');
  process.exit(1);
}

main();