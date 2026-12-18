-- 005_add_migration_checksum.sql
--
-- Records a SHA-256 of each migration file. If someone edits an already-applied
-- migration, `db:migrate` refuses to run instead of silently drifting the schema.
--
-- ALGORITHM=INSTANT makes this a metadata-only change (no table rebuild). The
-- explicit algorithm is here mainly to document the safety requirement that
-- every future ALTER in this project must follow.

ALTER TABLE schema_migrations
  ADD COLUMN checksum CHAR(64) NULL AFTER name,
  ALGORITHM=INSTANT;