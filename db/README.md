# Database migrations

Forward-only SQL migrations for orbitPOS. Every schema change to production goes
through this directory.

```bash
npm run db:status     # what is applied, what is pending, what drifted
npm run db:plan       # show the SQL that would run; writes nothing
npm run db:migrate    # apply pending migrations
npm run db:baseline   # adopt an existing schema without running the files
npm run db:dump       # snapshot the current DB schema into db/baseline/
npm run db:diff       # compare the newest local vs prod snapshots
```

## Finding out what production actually looks like

`db:status` can only reason about the database you point it at. To compare a
production database against your local one, snapshot both and diff them:

```bash
npm run db:dump -- --label local          # read-only, uses .env

# Against prod. Override DB_* rather than editing .env, so credentials for
# production never get written to a file in the repo.
DB_HOST=prod-host DB_USER=readonly_user DB_PASSWORD='...' DB_NAME=orbit_pos \
  npm run db:dump:prod

npm run db:diff
```

`db:dump` is `mysqldump --no-data --single-transaction`: it reads **no rows** and
does not lock writers, so it is safe to run while production serves traffic. Use
a read-only database user for this step.

`db:diff` classifies every difference:

| Output | Meaning | Action |
| --- | --- | --- |
| `only in A` (local) | Local has an object prod lacks | Write a migration |
| `only in B` (prod) | Prod has an object local lacks | **Drift** — someone changed prod by hand |
| `~ differs` | Same object, different definition | Reconcile, then migrate |

It exits 1 when anything differs, so it can gate a deploy. It ignores cosmetic
noise that is not a real difference: the `AUTO_INCREMENT` counter, table charset
defaults, integer display widths (`int(11)`, removed in MySQL 8.0.19), line
endings, and whitespace.

## The one rule

**Migrations are forward-only. There is no `down`.**

MySQL DDL implicitly commits, so a `DROP COLUMN` has already destroyed data by
the time a hypothetical rollback runs. A `down` script that "works" is one that
never had real data in the column. Instead:

- To undo a mistake, restore a dump and fix the migration.
- To reverse a change, write a new migration that adds the old shape back.

## Every migration must be safe during a rolling deploy

While you deploy, the **old** app version and the **new** one serve traffic at the
same time. A migration therefore cannot require code that is not deployed yet.
Expand / contract, in three separate migrations across three deploys:

| Phase | Migration | Code |
| --- | --- | --- |
| **1. Expand** | Add a nullable column / new table. Nothing is removed or renamed. | Deploy code that writes **both** old and new. |
| **2. Backfill** | Batched, idempotent, resumable `UPDATE` in chunks. | Unchanged. |
| **3. Contract** | Drop the old column / tighten `NOT NULL`. | Deploy code that reads **only** the new column first. |

Never do a one-shot `RENAME COLUMN`, and never `DROP` in the same deploy that
stops using the column.

## Required on every `ALTER TABLE`

```sql
ALTER TABLE products
  ADD COLUMN foo INT NULL,
  ALGORITHM=INSTANT;
```

State `ALGORITHM` and `LOCK` explicitly. Without them MySQL silently picks a
copy algorithm and can lock a 1M-row table for minutes. With them, an unsafe
operation fails in milliseconds instead of taking production down.

- `ALGORITHM=INSTANT` — metadata only. Preferred; supports `ADD`/`DROP COLUMN`,
  and adding a column anywhere (MySQL 8.0.29+).
- `ALGORITHM=INPLACE, LOCK=NONE` — required for index adds and most column type
  changes. Stays readable and writable, but is not instant.
- Anything that needs `COPY` — assume it will lock writes. Plan a maintenance
  window, or reach for `gh-ost` / `pt-online-schema-change`.

## Naming

```
db/migrations/NNN_short_description.sql
```

`NNN` is zero-padded and strictly increasing. Files run in numeric order, not
lexicographic order, so `010` correctly follows `009`. A migration file is one
logical change and should be safe to run twice where practical (`ADD COLUMN` is
not, but `CREATE TABLE IF NOT EXISTS` and idempotent `UPDATE`s are).

**Once a file is applied, it is frozen.** Its SHA-256 is recorded. Editing it
makes `db:migrate` abort with `Drifted` because the database no longer matches
what the file claims. Add a new migration instead.

## Applying to production

```bash
# 1. Read-only check. Safe to run any time.
NODE_ENV=production npm run db:plan

# 2. Take a backup that is consistent with a live write load.
mysqldump --single-transaction --routines --triggers \
  -h "$DB_HOST" -u "$DB_USER" -p "$DB_NAME" > backup_$(date +%F_%H%M).sql

# 3. Apply. Requires --yes because NODE_ENV=production.
NODE_ENV=production npm run db:migrate -- --yes
```

Rehearse first on a restored copy of production. The database is small enough
(~200 MB) that a full local rehearsal costs a minute:

```bash
mysql -u root -e "CREATE DATABASE orbit_pos_rehearsal"
mysql -u root orbit_pos_rehearsal < backup.sql
DB_NAME=orbit_pos_rehearsal npm run db:migrate
```

Rolling back a bad migration is `mysql orbit_pos < backup.sql`, followed by
binlog point-in-time recovery for writes that landed after the dump. That is the
only real rollback, which is why the backup step is not optional.

## Concurrency and privileges

`db:migrate` takes a MySQL named lock (`GET_LOCK('orbitpos_db_migrate')`) so two
deploy containers cannot apply the same migration at once. It does **not** retry
forever: it fails after 30s with a clear message.

The app user and the migration user should be different on production:

- app: `SELECT, INSERT, UPDATE, DELETE`
- migrations: the above plus `ALTER, CREATE, INDEX, DROP, REFERENCES`

## Adopted history

`db/adopted.json` lists migrations that were recorded in `schema_migrations`
before this runner existed. Their `.sql` files were never committed to git and
cannot be recovered, so `db:status` reports them as known history rather than as
missing files.

**They must not be recreated as no-op files.** A no-op would claim a fresh
database has that schema when it does not. A database built from scratch is
created from a snapshot in `db/baseline/` and then brought forward with
`db:migrate`; it never replays `001`–`004`.

## Baseline snapshots

`db/baseline/local_schema_<date>.sql` is a schema-only dump
(`mysqldump --no-data`), committed so that "what did the schema look like on
date X" always has an answer, and so a fresh database can be created without
replaying history.