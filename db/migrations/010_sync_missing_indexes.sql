-- 010_sync_missing_indexes.sql
--
-- Brings production's indexes in line with local. Every statement is guarded
-- via information_schema.statistics, so running this on local (where the
-- indexes already exist) is a no-op, and running it twice is safe.
--
-- No data changes. Forward-only.

-- products indexes
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_org_category_id') = 0,
  'ALTER TABLE products ADD INDEX idx_products_org_category_id (organization_id, category, id), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_org_id') = 0,
  'ALTER TABLE products ADD INDEX idx_products_org_id (organization_id, id), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_p_org_created') = 0,
  'ALTER TABLE products ADD INDEX idx_p_org_created (organization_id, created_at), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_name') = 0,
  'ALTER TABLE products ADD INDEX idx_products_name (name), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_org_name') = 0,
  'ALTER TABLE products ADD INDEX idx_products_org_name (organization_id, name), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_org_sku') = 0,
  'ALTER TABLE products ADD INDEX idx_products_org_sku (organization_id, sku), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_org_id_price') = 0,
  'ALTER TABLE products ADD INDEX idx_products_org_id_price (organization_id, id, price), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_products_sku') = 0,
  'ALTER TABLE products ADD INDEX idx_products_sku (sku), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_p_sku') = 0,
  'ALTER TABLE products ADD INDEX idx_p_sku (sku), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'idx_org_sku') = 0,
  'ALTER TABLE products ADD INDEX idx_org_sku (organization_id, sku), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'products'
      AND index_name = 'ft_products_search') = 0,
  'ALTER TABLE products ADD FULLTEXT INDEX ft_products_search (name, sku, category)',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- branch_inventory indexes
SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'branch_inventory'
      AND index_name = 'idx_bi_org_product_stock') = 0,
  'ALTER TABLE branch_inventory ADD INDEX idx_bi_org_product_stock (organization_id, product_id, stock), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'branch_inventory'
      AND index_name = 'idx_bi_org_stock') = 0,
  'ALTER TABLE branch_inventory ADD INDEX idx_bi_org_stock (organization_id, stock, product_id), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'branch_inventory'
      AND index_name = 'idx_bi_prod_branch') = 0,
  'ALTER TABLE branch_inventory ADD INDEX idx_bi_prod_branch (product_id, branch_id), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @ddl = IF(
  (SELECT COUNT(*) FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'branch_inventory'
      AND index_name = 'idx_bi_value') = 0,
  'ALTER TABLE branch_inventory ADD INDEX idx_bi_value (organization_id, branch_id, stock, unit_price), ALGORITHM=INPLACE, LOCK=NONE',
  'DO 0'
);
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;