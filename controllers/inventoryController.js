// const pool = require('../config/db');

// exports.getInventoryDashboard = async (req, res) => {
//     const { organizationId, role, branchId: userBranchId } = req.user;
//     const { search, branchFilter } = req.query;

//     try {
//         let queryParams = [organizationId];
//         let branchCondition = '';

//         if (role === 'owner') {
//             if (branchFilter) {
//                 branchCondition = ` AND bi.branch_id = ?`;
//                 queryParams.push(branchFilter);
//             }
//         } else {
//             branchCondition = ` AND bi.branch_id = ?`;
//             queryParams.push(userBranchId);
//         }

//         let searchCondition = '';
//         if (search) {
//             searchCondition = ` AND (p.name LIKE ? OR p.sku LIKE ?)`;
//             queryParams.push(`%${search}%`, `%${search}%`);
//         }

//         let metricsParams = [...queryParams];

//         const [metrics] = await pool.query(`
//             SELECT 
//                 COUNT(DISTINCT p.id) as totalProducts,
//                 IFNULL(SUM(bi.stock), 0) as totalStock,
//                 IFNULL(SUM(bi.stock * p.price), 0) as totalValue
//             FROM branch_inventory bi
//             JOIN products p ON bi.product_id = p.id
//             WHERE bi.organization_id = ? ${branchCondition}
//         `, metricsParams);

//         const [products] = await pool.query(`
//             SELECT 
//                 p.id, 
//                 p.name, 
//                 p.sku, 
//                 p.price, 
//                 p.image_url,
//                 p.category,
//                 SUM(bi.stock) as stock
//             FROM branch_inventory bi
//             JOIN products p ON bi.product_id = p.id
//             WHERE bi.organization_id = ? ${branchCondition} ${searchCondition}
//             GROUP BY p.id
//             ORDER BY p.created_at DESC
//         `, queryParams);

//         res.status(200).json({
//             status: 'success',
//             scope: role === 'owner' && !branchFilter ? 'all_branches' : 'specific_branch',
//             metrics: {
//                 totalProducts: metrics[0].totalProducts,
//                 totalStock: parseInt(metrics[0].totalStock),
//                 totalValue: parseFloat(metrics[0].totalValue)
//             },
//             products
//         });
//     } catch (error) {
//         res.status(500).json({ status: 'error', message: error.message });
//     }
// };

// exports.addProduct = async (req, res) => {
//     const { organizationId, branchId: userBranchId, role } = req.user;
//     const { name, price, stock, targetBranchId, category } = req.body;
//     const connection = await pool.getConnection();

//     try {
//         await connection.beginTransaction();

//         let activeBranchId = (role === 'owner' && targetBranchId) ? targetBranchId : userBranchId;

//         const cleanName = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().substring(0, 4);
//         const uniqueString = Math.floor(1000 + Math.random() * 9000);
//         const finalSku = `${cleanName}-${uniqueString}`;

//         const imageUrl = req.file ? `/uploads/${organizationId}/${req.file.filename}` : null;

//         const [productResult] = await connection.query(
//             'INSERT INTO products (organization_id, name, sku, price, image_url, category) VALUES (?, ?, ?, ?, ?, ?)',
//             [organizationId, name, finalSku, price, imageUrl, category]
//         );
//         const productId = productResult.insertId;

//         await connection.query(
//             'INSERT INTO branch_inventory (organization_id, branch_id, product_id, stock) VALUES (?, ?, ?, ?)',
//             [organizationId, activeBranchId, productId, stock || 0]
//         );

//         await connection.commit();
//         res.status(201).json({ 
//             status: 'success', 
//             message: 'Product mapped to inventory successfully', 
//             sku: finalSku,
//             assignedBranchId: activeBranchId,
//             imageUrl: imageUrl
//         });
//     } catch (error) {
//         await connection.rollback();
//         res.status(500).json({ status: 'error', message: error.message });
//     } finally {
//         connection.release();
//     }
// };

// exports.updateProduct = async (req, res) => {
//     const { organizationId, branchId: userBranchId, role } = req.user;
//     const { id } = req.params; 
//     const { name, price, stock, targetBranchId, category } = req.body;
//     const connection = await pool.getConnection();

//     try {
//         await connection.beginTransaction();

//         const [productCheck] = await connection.query(
//             'SELECT id FROM products WHERE id = ? AND organization_id = ?',
//             [id, organizationId]
//         );

//         if (productCheck.length === 0) {
//             return res.status(404).json({ status: 'error', message: 'Product not found in your organization.' });
//         }

//         let updateFields = [];
//         let updateParams = [];

//         if (name) { updateFields.push('name = ?'); updateParams.push(name); }
//         if (price) { updateFields.push('price = ?'); updateParams.push(price); }
//         if (category) { updateFields.push('category = ?'); updateParams.push(category); }

//         if (req.file) { 
//             const imageUrl = `/uploads/${organizationId}/${req.file.filename}`;
//             updateFields.push('image_url = ?'); 
//             updateParams.push(imageUrl); 
//         }

//         if (updateFields.length > 0) {
//             updateParams.push(id);
//             await connection.query(
//                 `UPDATE products SET ${updateFields.join(', ')} WHERE id = ?`,
//                 updateParams
//             );
//         }

//         if (stock !== undefined) {
//             let activeBranchId = (role === 'owner' && targetBranchId) ? targetBranchId : userBranchId;

//             await connection.query(`
//                 INSERT INTO branch_inventory (organization_id, branch_id, product_id, stock) 
//                 VALUES (?, ?, ?, ?)
//                 ON DUPLICATE KEY UPDATE stock = VALUES(stock)
//             `, [organizationId, activeBranchId, id, stock]);
//         }

//         await connection.commit();
//         res.status(200).json({ status: 'success', message: 'Product inventory updated successfully.' });
//     } catch (error) {
//         await connection.rollback();
//         res.status(500).json({ status: 'error', message: error.message });
//     } finally {
//         connection.release();
//     }
// };

// exports.deleteProduct = async (req, res) => {
//     const { organizationId } = req.user;
//     const { id } = req.params;

//     try {
//         const [result] = await pool.query(
//             'DELETE FROM products WHERE id = ? AND organization_id = ?',
//             [id, organizationId]
//         );

//         if (result.affectedRows === 0) {
//             return res.status(404).json({ status: 'error', message: 'Product not found or unauthorized.' });
//         }

//         res.status(200).json({ status: 'success', message: 'Product dropped from inventory catalog.' });
//     } catch (error) {
//         res.status(500).json({ status: 'error', message: error.message });
//     }
// };






const pool = require('../config/db');

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 200;
const CATEGORY_CACHE_TTL_MS = 5 * 60 * 1000;
const METRICS_CACHE_TTL_MS = 5 * 60 * 1000;

// Category lookups scan the whole product index, so keep the last result per organization.
const categoryCache = new Map();

// The branch metrics aggregate walks every inventory row (~1.5s on a large catalog) and is
// identical for every page and every search of the same scope, so it is cached per scope.
const metricsCache = new Map();

const toPositiveInt = (value, fallback) => {
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const getCategories = async (organizationId) => {
    const cacheKey = String(organizationId);
    const cached = categoryCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CATEGORY_CACHE_TTL_MS) {
        return cached.categories;
    }

    const [rows] = await pool.query(
        `SELECT DISTINCT category FROM products
         WHERE organization_id = ? AND category IS NOT NULL AND category <> ''`,
        [organizationId]
    );

    const categories = rows.map((row) => row.category).filter(Boolean).sort();
    categoryCache.set(cacheKey, { at: Date.now(), categories });
    return categories;
};

const getMetrics = async (organizationId, branchId) => {
    const cacheKey = `${organizationId}:${branchId ?? 'all'}`;
    const cached = metricsCache.get(cacheKey);
    if (cached && Date.now() - cached.at < METRICS_CACHE_TTL_MS) {
        return cached.metrics;
    }

    let rows;
    if (branchId) {
        [rows] = await pool.query(`
            SELECT
                COUNT(*) AS totalProducts,
                IFNULL(SUM(bi.stock), 0) AS totalStock,
                IFNULL(SUM(bi.stock * IFNULL(bi.unit_price, p.price)), 0) AS totalValue
            FROM branch_inventory bi
            JOIN products p ON bi.product_id = p.id AND bi.organization_id = p.organization_id
            WHERE bi.organization_id = ? AND bi.branch_id = ?
        `, [organizationId, branchId]);
    } else {
        [rows] = await pool.query(`
            SELECT
                COUNT(DISTINCT p.sku) AS totalProducts,
                IFNULL(SUM(bi.stock), 0) AS totalStock,
                IFNULL(SUM(bi.stock * p.price), 0) AS totalValue
            FROM branch_inventory bi
            JOIN products p ON bi.product_id = p.id
            WHERE bi.organization_id = ?
        `, [organizationId]);
    }

    const row = rows[0] || {};
    const metrics = {
        totalProducts: Number(row.totalProducts || 0),
        totalStock: Number(row.totalStock || 0),
        totalValue: Number(row.totalValue || 0)
    };

    metricsCache.set(cacheKey, { at: Date.now(), metrics });
    return metrics;
};

    // Any write can change totals for every branch of the organization, so drop all its scopes.
    const invalidateOrgCaches = (organizationId) => {
        const prefix = `${organizationId}:`;
        for (const key of metricsCache.keys()) {
            if (key.startsWith(prefix)) metricsCache.delete(key);
        }
        for (const key of countCache.keys()) {
            if (key.startsWith(prefix)) countCache.delete(key);
        }
        categoryCache.delete(String(organizationId));
    };

// ---------------------------------------------------------------------------
// Unit conversion helpers
// The schema is fixed (product_units already exists), so everything here only
// reads/writes the existing columns and stays a no-op when the product has
// has_unit_conversion = 0.
// ---------------------------------------------------------------------------

const UNIT_ROLES = ['base', 'secondary', 'retail', 'wholesale'];

const isConversionEnabled = (value) =>
    value === true || value === 1 || value === '1' || value === 'true' || value === 'on';

// Nested unit rows travel as a JSON string inside multipart/form-data, so both
// a parsed array and the raw string have to be accepted.
const parseUnitsPayload = (rawUnits) => {
    let parsed = rawUnits;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch (error) {
            parsed = [];
        }
    }
    if (!Array.isArray(parsed)) return [];

    return parsed
        .map((unit, index) => {
            const row = unit && typeof unit === 'object' ? unit : {};
            const rawPrice = row.price;
            return {
                unit_name: String(row.unit_name == null ? '' : row.unit_name).trim(),
                unit_role: UNIT_ROLES.includes(row.unit_role) ? row.unit_role : 'secondary',
                conversion_factor: Number(row.conversion_factor),
                price: rawPrice === undefined || rawPrice === null || rawPrice === '' ? null : Number(rawPrice),
                is_default_sale: row.is_default_sale ? 1 : 0,
                sort_order: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : index
            };
        })
        .filter((unit) => unit.unit_name !== '');
};

// Validates and normalises the incoming unit payload. Returns { error } when the
// request cannot be stored, otherwise the exact rows to write.
const resolveUnitPlan = ({ hasUnitConversion, baseUnitName, rawUnits }) => {
    if (!isConversionEnabled(hasUnitConversion)) {
        return { hasUnitConversion: 0, baseUnitName: null, units: [] };
    }

    const baseName = String(baseUnitName == null ? '' : baseUnitName).trim();
    let units = parseUnitsPayload(rawUnits);

    let baseRows = units.filter((unit) => unit.unit_role === 'base');
    if (baseRows.length === 0) {
        if (!baseName) {
            return { error: 'Base unit name is required when unit conversion is enabled.' };
        }
        units = [
            { unit_name: baseName, unit_role: 'base', conversion_factor: 1, price: null, is_default_sale: 0, sort_order: 0 },
            ...units
        ];
        baseRows = [units[0]];
    }

    if (baseRows.length > 1) return { error: 'Only one base unit is allowed per product.' };
    if (baseRows[0].conversion_factor !== 1) return { error: 'The base unit conversion factor must be 1.' };
    if (units.length === 0) return { error: 'At least one unit is required when unit conversion is enabled.' };

    const seen = new Set();
    let defaultCount = 0;
    for (const unit of units) {
        const key = unit.unit_name.toLowerCase();
        if (seen.has(key)) return { error: `Duplicate unit name: ${unit.unit_name}` };
        seen.add(key);

        if (!Number.isFinite(unit.conversion_factor) || unit.conversion_factor <= 0) {
            return { error: `Conversion factor for "${unit.unit_name}" must be greater than 0.` };
        }
        if (unit.price !== null && (!Number.isFinite(unit.price) || unit.price < 0)) {
            return { error: `Price for "${unit.unit_name}" must be 0 or greater.` };
        }
        if (unit.is_default_sale) defaultCount += 1;
    }

    if (defaultCount > 1) return { error: 'Only one unit can be marked as the default sale unit.' };

    return { hasUnitConversion: 1, baseUnitName: baseName || baseRows[0].unit_name, units };
};

// Delete-and-reinsert keeps the replace atomic inside the caller's transaction.
const replaceProductUnits = async (connection, { organizationId, productId, units }) => {
    await connection.query('DELETE FROM product_units WHERE product_id = ?', [productId]);
    if (!units || units.length === 0) return;

    const rows = units.map((unit) => [
        productId,
        organizationId,
        unit.unit_name,
        unit.unit_role,
        unit.conversion_factor,
        unit.price,
        unit.is_default_sale,
        unit.sort_order
    ]);

    await connection.query(
        `INSERT INTO product_units
            (product_id, organization_id, unit_name, unit_role, conversion_factor, price, is_default_sale, sort_order)
         VALUES ?`,
        [rows]
    );
};

// One batched lookup per page instead of a query per product.
const attachUnitsToProducts = async (organizationId, products) => {
    if (!products || products.length === 0) return products || [];

    const productIds = products.map((product) => product.id);
    let rows = [];
    try {
        const [result] = await pool.query(
            `SELECT id, product_id, unit_name, unit_role, conversion_factor, price, is_default_sale, sort_order
             FROM product_units
             WHERE organization_id = ? AND product_id IN (?)
             ORDER BY sort_order ASC, id ASC`,
            [organizationId, productIds]
        );
        rows = result;
    } catch (error) {
        rows = [];
    }

    const unitsByProduct = new Map();
    for (const row of rows) {
        const list = unitsByProduct.get(row.product_id) || [];
        list.push({
            id: row.id,
            unit_name: row.unit_name,
            unit_role: row.unit_role,
            conversion_factor: Number(row.conversion_factor),
            price: row.price === null ? null : Number(row.price),
            is_default_sale: Number(row.is_default_sale) || 0,
            sort_order: Number(row.sort_order) || 0
        });
        unitsByProduct.set(row.product_id, list);
    }

    return products.map((product) => {
        const enabled = Number(product.has_unit_conversion) === 1;
        return {
            ...product,
            has_unit_conversion: enabled ? 1 : 0,
            base_unit_name: product.base_unit_name || null,
            units: enabled ? (unitsByProduct.get(product.id) || []) : []
        };
    });
};

const buildProductFilters = ({ searchTerm, categoryFilter }) => {
    const conditions = [];
    const params = [];

    if (categoryFilter) {
        conditions.push('p.category = ?');
        params.push(categoryFilter);
    }

    if (searchTerm) {
            // A leading-wildcard LIKE cannot use any index: MySQL must scan until it hits enough
            // rows, which is ~14s on a miss at this catalog size. A prefix range scan is 3-5ms.
        conditions.push('(p.name LIKE ? OR p.sku LIKE ?)');
            params.push(`${searchTerm}%`, `${searchTerm}%`);
    }

    return { conditions, params };
};

    // Total row count for a branch only changes on writes, so it is cached alongside metrics.
    const countCache = new Map();

    const getBranchCount = async (organizationId, branchId, cacheKey) => {
        const cached = countCache.get(cacheKey);
        if (cached && Date.now() - cached.at < METRICS_CACHE_TTL_MS) {
            return cached.total;
        }

        const [rows] = await pool.query(
            `SELECT COUNT(*) AS totalItems
             FROM branch_inventory FORCE INDEX (idx_bi_org_branch_prod)
             WHERE organization_id = ? AND branch_id = ?`,
            [organizationId, branchId]
        );

        const total = Number(rows[0]?.totalItems || 0);
        countCache.set(cacheKey, { at: Date.now(), total });
        return total;
    };

const buildBranchScopedPage = ({ organizationId, branchId, limit, offset, searchTerm, categoryFilter }) => {
    const { conditions, params } = buildProductFilters({ searchTerm, categoryFilter });

    // Unfiltered pages are driven by branch_inventory so the covering index can serve the
    // ORDER BY / LIMIT without touching the products table until the page slice is known.
    if (conditions.length === 0) {
        return {
            sql: `
                WITH page_slice AS (
                    SELECT product_id
                    FROM branch_inventory FORCE INDEX (idx_bi_org_branch_prod)
                    WHERE organization_id = ? AND branch_id = ?
                    ORDER BY product_id DESC
                    LIMIT ? OFFSET ?
                )
                SELECT
                    p.id,
                    p.name,
                    p.sku,
                    p.price,
                    p.image_url,
                    p.category,
                                        p.has_unit_conversion,
                                        p.base_unit_name,
                    bi.stock
                FROM page_slice t
                JOIN products p ON p.id = t.product_id
                JOIN branch_inventory bi ON bi.product_id = t.product_id
                    AND bi.organization_id = ? AND bi.branch_id = ?
                ORDER BY t.product_id DESC
            `,
            params: [organizationId, branchId, limit, offset, organizationId, branchId]
        };
    }

    // Filtered pages start from products so the category/search index drives the page slice.
        // A leading-wildcard LIKE cannot use an index prefix, and forcing the id index makes MySQL
        // walk every row through the secondary index (~14s for a miss). Let the optimizer choose.
    const sourceIndex = categoryFilter
        ? 'FORCE INDEX (idx_products_org_category_id)'
            : (searchTerm ? '' : 'FORCE INDEX (idx_products_org_id)');

    return {
        sql: `
            WITH page_slice AS (
                SELECT p.id
                FROM products p ${sourceIndex}
                WHERE p.organization_id = ? AND ${conditions.join(' AND ')}
                ORDER BY p.id DESC
                LIMIT ? OFFSET ?
            )
            SELECT
                p.id,
                p.name,
                p.sku,
                p.price,
                p.image_url,
                p.category,
                                p.has_unit_conversion,
                                p.base_unit_name,
                bi.stock
            FROM page_slice t
            JOIN products p ON p.id = t.id
            JOIN branch_inventory bi ON bi.product_id = t.id
                AND bi.organization_id = ? AND bi.branch_id = ?
            ORDER BY t.id DESC
        `,
        params: [organizationId, ...params, limit, offset, organizationId, branchId]
    };
};

const buildBranchScopedCount = ({ organizationId, branchId, searchTerm, categoryFilter }) => {
    if (!searchTerm && !categoryFilter) {
        return {
            sql: `SELECT COUNT(*) AS totalItems
                  FROM branch_inventory FORCE INDEX (idx_bi_org_branch_prod)
                  WHERE organization_id = ? AND branch_id = ?`,
            params: [organizationId, branchId]
        };
    }

    const { conditions, params } = buildProductFilters({ searchTerm, categoryFilter });
    const sourceIndex = categoryFilter
        ? 'FORCE INDEX (idx_products_org_category_id)'
            : (searchTerm ? '' : 'FORCE INDEX (idx_products_org_id)');

    // Category counts only include products that actually hold stock in this branch.
    const branchScope = categoryFilter
        ? `AND EXISTS (
               SELECT 1 FROM branch_inventory bi FORCE INDEX (unique_branch_product)
               WHERE bi.branch_id = ? AND bi.product_id = p.id
           )`
        : '';

    return {
        sql: `SELECT COUNT(*) AS totalItems
              FROM products p ${sourceIndex}
              WHERE p.organization_id = ? AND ${conditions.join(' AND ')} ${branchScope}`,
        params: categoryFilter ? [organizationId, ...params, branchId] : [organizationId, ...params]
    };
};

exports.getInventoryDashboard = async (req, res) => {
    const { organizationId, role, branchId: userBranchId } = req.user;
    const { search, branchFilter, category } = req.query;

    const limit = Math.min(toPositiveInt(req.query.limit, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
    const page = toPositiveInt(req.query.page, 1);
    const offset = (page - 1) * limit;

    const scopedBranchId = role === 'owner'
        ? (branchFilter ? toPositiveInt(branchFilter, null) : null)
        : (userBranchId || null);

    const searchTerm = typeof search === 'string' ? search.trim() : '';
    const categoryFilter = typeof category === 'string' && category && category !== 'All'
        ? category.trim()
        : '';

    // A search term forces a full scan of products to produce an exact total, which costs far more
        // than the page itself. Probe for one extra row instead and report the total as unknown.
        const skipCount = Boolean(searchTerm);
        const fetchLimit = skipCount ? limit + 1 : limit;

        try {
                // Metrics are scope-wide, not page- or filter-specific, so they are cached separately.
                const metricsPromise = getMetrics(organizationId, scopedBranchId).catch(() => ({
                    totalProducts: 0,
                    totalStock: 0,
                    totalValue: 0
                }));

        const pagePromise = scopedBranchId
            ? (() => {
                const { sql, params } = buildBranchScopedPage({
                        organizationId, branchId: scopedBranchId, limit: fetchLimit, offset, searchTerm, categoryFilter
                });
                return pool.query(sql, params);
            })()
            : (() => {
                const { conditions, params } = buildProductFilters({ searchTerm, categoryFilter });
                const filterSql = conditions.length ? `AND ${conditions.join(' AND ')}` : '';
                return pool.query(`
                    SELECT
                        p.id,
                        p.name,
                        p.sku,
                        p.price,
                        p.image_url,
                        p.category,
                                            p.has_unit_conversion,
                                            p.base_unit_name,
                        SUM(bi.stock) as stock
                    FROM products p
                    JOIN branch_inventory bi ON bi.product_id = p.id AND bi.organization_id = ?
                    WHERE p.organization_id = ? ${filterSql}
                    GROUP BY p.id
                    ORDER BY p.id DESC
                    LIMIT ? OFFSET ?
                    `, [organizationId, organizationId, ...params, fetchLimit, offset]);
            })();

            const countPromise = skipCount
                ? Promise.resolve(null)
                : (scopedBranchId
                                ? (searchTerm || categoryFilter
                                    ? (() => {
                                        const { sql, params } = buildBranchScopedCount({
                                            organizationId, branchId: scopedBranchId, searchTerm, categoryFilter
                                        });
                                        return pool.query(sql, params);
                                    })()
                                    // The unfiltered total is a full branch_inventory count, so cache it.
                                    : getBranchCount(organizationId, scopedBranchId, `${organizationId}:${scopedBranchId}`)
                                        .then((total) => [[{ totalItems: total }]]))
                    : (() => {
                        const { conditions, params } = buildProductFilters({ searchTerm, categoryFilter });
                        const filterSql = conditions.length ? `AND ${conditions.join(' AND ')}` : '';
                        return pool.query(
                            `SELECT COUNT(*) AS totalItems FROM products p WHERE p.organization_id = ? ${filterSql}`,
                            [organizationId, ...params]
                        );
                    })());

        const categoriesPromise = getCategories(organizationId).catch(() => []);

        const [metrics, pageResult, countResult, categories] = await Promise.all([
            metricsPromise, pagePromise, countPromise, categoriesPromise
        ]);

            const rows = pageResult[0];
            const probeFoundMore = rows.length > limit;
                        const pageRows = probeFoundMore ? rows.slice(0, limit) : rows;

                        // Unit rows are fetched in one batched query for the whole page.
                        const products = await attachUnitsToProducts(organizationId, pageRows);

            let currentPage = page;
            let totalItems = null;
            let totalPages = null;
            let hasNextPage = probeFoundMore;

            if (countResult) {
                totalItems = Number(countResult[0]?.[0]?.totalItems || 0);
                totalPages = Math.max(1, Math.ceil(totalItems / limit));
                currentPage = Math.min(page, totalPages);
                hasNextPage = currentPage < totalPages;
            }

        res.status(200).json({
            status: 'success',
            scope: role === 'owner' && !branchFilter ? 'all_branches' : 'specific_branch',
            metrics: {
                            totalProducts: metrics.totalProducts,
                            totalStock: metrics.totalStock,
                            totalValue: metrics.totalValue
            },
            categories,
            products,
            pagination: {
                page: currentPage,
                limit,
                totalItems,
                totalPages,
                    hasNextPage,
                hasPrevPage: currentPage > 1
            }
        });
    } catch (error) {
        res.status(500).json({ status: 'error', message: error.message });
    }
};

exports.getProductDetail = async (req, res) => {
    const { organizationId } = req.user;
    const productId = toPositiveInt(req.params.id, null);

    if (!productId) {
        return res.status(400).json({ status: 'error', message: 'A valid product id is required.' });
    }

    try {
        const [rows] = await pool.query(
            `SELECT
                p.id,
                p.name,
                p.sku,
                p.price,
                p.image_url,
                p.category,
                p.has_unit_conversion,
                p.base_unit_name,
                IFNULL(SUM(bi.stock), 0) AS stock
             FROM products p
             LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.organization_id = ?
             WHERE p.id = ? AND p.organization_id = ?
             GROUP BY p.id`,
            [organizationId, productId, organizationId]
        );

        if (rows.length === 0) {
            return res.status(404).json({ status: 'error', message: 'Product not found in your organization.' });
        }

        const [product] = await attachUnitsToProducts(organizationId, rows);
        return res.status(200).json({ status: 'success', product });
    } catch (error) {
        return res.status(500).json({ status: 'error', message: error.message });
    }
};

exports.addProduct = async (req, res) => {
    const { organizationId, branchId: userBranchId, role } = req.user;
    const { name, price, stock, targetBranchId, category, sku } = req.body;
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        let activeBranchId = (role === 'owner' && targetBranchId) ? targetBranchId : userBranchId;

        // const cleanName = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().substring(0, 4);
        // const uniqueString = Math.floor(1000 + Math.random() * 9000);
        // const finalSku = `${cleanName}-${uniqueString}`;
        let finalSku;
        if (sku && sku.trim() !== '') {
            finalSku = sku.toUpperCase().trim();
        } else {
            const cleanName = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().substring(0, 4);
            const uniqueString = Math.floor(1000 + Math.random() * 9000);
            finalSku = `${cleanName}-${uniqueString}`;
        }

        const imageUrl = req.file ? `/uploads/${organizationId}/${req.file.filename}` : null;

                // Unit conversion is additive: when the toggle is off these collapse to 0/null/[] and the
                // written rows are byte-for-byte what they were before this feature existed.
                const unitPlan = resolveUnitPlan({
                    hasUnitConversion: req.body.has_unit_conversion,
                    baseUnitName: req.body.base_unit_name,
                    rawUnits: req.body.units
                });
                if (unitPlan.error) {
                    await connection.rollback();
                    return res.status(400).json({ status: 'error', message: unitPlan.error });
                }

        const [productResult] = await connection.query(
                    `INSERT INTO products
                        (organization_id, name, sku, price, image_url, category, has_unit_conversion, base_unit_name)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        organizationId, name, finalSku, price, imageUrl, category,
                        unitPlan.hasUnitConversion, unitPlan.baseUnitName
                    ]
        );
        const productId = productResult.insertId;

                if (unitPlan.hasUnitConversion === 1) {
                    await replaceProductUnits(connection, {
                        organizationId, productId, units: unitPlan.units
                    });
                }

       await connection.query(`
                   INSERT INTO branch_inventory (organization_id, branch_id, product_id, stock, unit_price) 
                   VALUES (?, ?, ?, ?, ?)
                   ON DUPLICATE KEY UPDATE stock = stock + VALUES(stock), unit_price = VALUES(unit_price)
               `, [organizationId, activeBranchId, productId, stock || 0, price || 0]);

        await connection.commit();
                invalidateOrgCaches(organizationId);
        res.status(201).json({ 
            status: 'success', 
            message: 'Product mapped to inventory successfully', 
            sku: finalSku,
            assignedBranchId: activeBranchId,
            imageUrl: imageUrl
        });
    } catch (error) {
        await connection.rollback();

        console.error("====== CRITICAL ADD PRODUCT REJECTION LOG ======");
        console.error(error);
        console.error("================================================");

        
        res.status(500).json({ status: 'error', message: error.message });
    } finally {
        connection.release();
    }
};

exports.updateProduct = async (req, res) => {
    const { organizationId, branchId: userBranchId, role } = req.user;
    const { id } = req.params; 
    const { name, price, stock, targetBranchId, category, sku } = req.body;
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        const [productCheck] = await connection.query(
                    'SELECT id, price, has_unit_conversion FROM products WHERE id = ? AND organization_id = ?',
            [id, organizationId]
        );

        if (productCheck.length === 0) {
            await connection.rollback();
            return res.status(404).json({ status: 'error', message: 'Product not found in your organization.' });
        }

        let updateFields = [];
        let updateParams = [];

        if (name) { updateFields.push('name = ?'); updateParams.push(name); }
        if (price) { updateFields.push('price = ?'); updateParams.push(price); }
        if (category) { updateFields.push('category = ?'); updateParams.push(category); }

        // Custom SKU field update mapping evaluation block added here
        if (sku !== undefined) { 
            updateFields.push('sku = ?'); 
            updateParams.push(sku.toUpperCase().trim()); 
        }

        if (req.file) { 
            const imageUrl = `/uploads/${organizationId}/${req.file.filename}`;
            updateFields.push('image_url = ?'); 
            updateParams.push(imageUrl); 
        }

        // Absent keys mean "leave the conversion setup untouched" so older clients keep working.
        const conversionProvided = req.body.has_unit_conversion !== undefined;
        let unitPlan = null;
        if (conversionProvided) {
            unitPlan = resolveUnitPlan({
                hasUnitConversion: req.body.has_unit_conversion,
                baseUnitName: req.body.base_unit_name,
                rawUnits: req.body.units
            });
            if (unitPlan.error) {
                await connection.rollback();
                return res.status(400).json({ status: 'error', message: unitPlan.error });
            }

            updateFields.push('has_unit_conversion = ?', 'base_unit_name = ?');
            updateParams.push(unitPlan.hasUnitConversion, unitPlan.baseUnitName);
        }

        if (updateFields.length > 0) {
            updateParams.push(id);
            await connection.query(
                `UPDATE products SET ${updateFields.join(', ')} WHERE id = ?`,
                updateParams
            );
        }

        if (stock !== undefined || price !== undefined) {
            let activeBranchId = (role === 'owner' && targetBranchId) ? targetBranchId : userBranchId;
                    const effectivePrice = (price !== undefined && price !== null && price !== '')
                        ? price
                        : productCheck[0].price;

                    if (stock !== undefined) {
                        await connection.query(`
                            INSERT INTO branch_inventory (organization_id, branch_id, product_id, stock, unit_price) 
                            VALUES (?, ?, ?, ?, ?)
                            ON DUPLICATE KEY UPDATE stock = VALUES(stock), unit_price = VALUES(unit_price)
                        `, [organizationId, activeBranchId, id, stock, effectivePrice || 0]);
                    } else {
                        // Price-only change: keep the existing stock untouched.
                        await connection.query(`
                            UPDATE branch_inventory SET unit_price = ?
                            WHERE organization_id = ? AND branch_id = ? AND product_id = ?
                        `, [effectivePrice || 0, organizationId, activeBranchId, id]);
                    }
        }

        if (unitPlan) {
                    // Toggling off must leave no orphan rows behind; toggling on replaces them wholesale.
                    await replaceProductUnits(connection, {
                        organizationId, productId: Number(id), units: unitPlan.units
                    });
                }

                await connection.commit();
                invalidateOrgCaches(organizationId);
        res.status(200).json({ status: 'success', message: 'Product inventory updated successfully.' });
    } catch (error) {
        await connection.rollback();

        console.error("====== CRITICAL UPDATE PRODUCT REJECTION LOG ======");
        console.error(error);
        console.error("=================================================");

        res.status(500).json({ status: 'error', message: error.message });
    } finally {
        connection.release();
    }
};

exports.deleteProduct = async (req, res) => {
    const { organizationId } = req.user;
    const { id } = req.params;
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        const [result] = await connection.query(
            'DELETE FROM products WHERE id = ? AND organization_id = ?',
            [id, organizationId]
        );

        if (result.affectedRows === 0) {
            await connection.rollback();
            return res.status(404).json({ status: 'error', message: 'Product not found or unauthorized.' });
        }

        // Inventory rows are orphaned otherwise and would keep inflating paginated counts.
        await connection.query(
            'DELETE FROM branch_inventory WHERE product_id = ? AND organization_id = ?',
            [id, organizationId]
        );

                // product_units has no foreign key, so its rows must be cleared explicitly.
                await connection.query(
                    'DELETE FROM product_units WHERE product_id = ? AND organization_id = ?',
                    [id, organizationId]
                );

        await connection.commit();
                invalidateOrgCaches(organizationId);
        res.status(200).json({ status: 'success', message: 'Product dropped from inventory catalog.' });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ status: 'error', message: error.message });
    } finally {
        connection.release();
    }
};
