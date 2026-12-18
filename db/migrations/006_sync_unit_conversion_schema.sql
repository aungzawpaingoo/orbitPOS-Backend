-- 006_sync_unit_conversion_schema.sql
--
-- Brings production up to the unit-conversion schema that local already has.
-- Local was built from db/baseline/local_schema_2026-12-16.sql, so every
-- definition below is copied from that dump; nothing here is invented.
--
-- Forward-only and additive only: no DROP, no RENAME, no type changes and no
-- data updates. Existing rows keep working because every added column is either
-- nullable or has a default (`has_unit_conversion` defaults to 0, which is the
-- "no conversion" behaviour already deployed).
--
-- Idempotent. MySQL 8.4 has no `ADD COLUMN IF NOT EXISTS`, and this runner sends
-- the file as one multi-statement query (so `DELIMITER` and a stored procedure
-- are not available). Instead each change guards on information_schema and runs
-- either the real DDL or `DO 0`, a no-op. Running this on local - where the
-- columns and table already exist - therefore succeeds without touching anything.
--
-- ALGORITHM=INSTANT keeps every ADD COLUMN metadata-only, per db/README.md. All
-- new columns are appended, never inserted mid-table, so no row rebuild happens
-- and writers are not blocked.

-- ─────────────────────────────────────────────────────────────────────────────
-- products.has_unit_conversion  TINYINT(1) NOT NULL DEFAULT 0
-- ─────────────────────────────────────────────────────────────────────────────
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'products'
      AND column_name = 'has_unit_conversion') = 0,
  'ALTER TABLE products ADD COLUMN has_unit_conversion TINYINT(1) NOT NULL DEFAULT 0, ALGORITHM=INSTANT',
  'DO 0'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ─────────────────────────────────────────────────────────────────────────────
-- products.base_unit_name  VARCHAR(50) NULL
-- ─────────────────────────────────────────────────────────────────────────────
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'products'
      AND column_name = 'base_unit_name') = 0,
  'ALTER TABLE products ADD COLUMN base_unit_name VARCHAR(50) NULL, ALGORITHM=INSTANT',
  'DO 0'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ─────────────────────────────────────────────────────────────────────────────
-- branch_inventory.unit_price  DECIMAL(15,2) NULL
--
-- Nullable and unused by the old code path, so prod keeps reading stock the way
-- it does today while the new version writes the per-branch price.
-- ─────────────────────────────────────────────────────────────────────────────
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'branch_inventory'
      AND column_name = 'unit_price') = 0,
  'ALTER TABLE branch_inventory ADD COLUMN unit_price DECIMAL(15,2) NULL, ALGORITHM=INSTANT',
  'DO 0'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ─────────────────────────────────────────────────────────────────────────────
-- order_items.unit_name  VARCHAR(50) NULL
--
-- Which unit the cashier actually sold ("Pack", "ပိသာ"). NULL means "the base
-- unit", which is how every existing row should be read.
-- ─────────────────────────────────────────────────────────────────────────────
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'order_items'
      AND column_name = 'unit_name') = 0,
  'ALTER TABLE order_items ADD COLUMN unit_name VARCHAR(50) NULL, ALGORITHM=INSTANT',
  'DO 0'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ─────────────────────────────────────────────────────────────────────────────
-- order_items.base_quantity  DECIMAL(12,3) NULL
--
-- quantity x conversion_factor at sale time. DECIMAL, not INT, because weight
-- units (0.5 ပိသာ) must not round; `quantity` stays INT.
-- ─────────────────────────────────────────────────────────────────────────────
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'order_items'
      AND column_name = 'base_quantity') = 0,
  'ALTER TABLE order_items ADD COLUMN base_quantity DECIMAL(12,3) NULL, ALGORITHM=INSTANT',
  'DO 0'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ─────────────────────────────────────────────────────────────────────────────
-- product_units
--
-- CREATE TABLE IF NOT EXISTS is already idempotent, so no information_schema
-- guard is needed. Definition, keys and collation match the local dump exactly.
--
-- uniq_product_unit_name is part of the local schema and is kept: the product
-- controller already rejects duplicate unit names per product, so this index
-- encodes a rule the application enforces rather than a new restriction.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `product_units` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `product_id` INT NOT NULL,
  `organization_id` INT NOT NULL,
  `unit_name` VARCHAR(50) NOT NULL,
  `unit_role` ENUM('base','secondary','retail','wholesale') NOT NULL DEFAULT 'secondary',
  `conversion_factor` DECIMAL(12,4) NOT NULL DEFAULT 1.0000,
  `price` DECIMAL(15,2) NULL,
  `is_default_sale` TINYINT(1) NOT NULL DEFAULT 0,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_product_unit_name` (`product_id`, `unit_name`),
  KEY `idx_product_units_product` (`product_id`),
  KEY `idx_product_units_org` (`organization_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;