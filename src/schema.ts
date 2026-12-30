/**
 * The subset of the RASSID Pro database (Drift / SQLite) that this server reads.
 * Table and column names match RASSID Pro's generated schema, so the server can
 * open a real RASSID Pro database read-only. Used here only to build the demo DB.
 *
 * Conventions in RASSID Pro:
 * - money is stored in 1/100 of the currency unit (`*_cents`)
 * - quantities are stored in 1/1000 of the base unit (`*_milli`)
 * - dates are Unix seconds, booleans are 0/1
 */
export const DEMO_SCHEMA = `
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE depots (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'shop', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE price_tiers (id INTEGER PRIMARY KEY, code TEXT NOT NULL, name_fr TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE categories (id INTEGER PRIMARY KEY, name_fr TEXT NOT NULL, name_ar TEXT, name_en TEXT);
CREATE TABLE products (
  id INTEGER PRIMARY KEY, reference TEXT NOT NULL DEFAULT '', name_fr TEXT NOT NULL, name_ar TEXT, name_en TEXT,
  category_id INTEGER, base_unit_code TEXT NOT NULL DEFAULT 'PCS', ref_cost_cents INTEGER NOT NULL DEFAULT 0,
  min_stock_milli INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL DEFAULT 'standard',
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE product_barcodes (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, unit_id INTEGER, code TEXT NOT NULL UNIQUE);
CREATE TABLE price_cells (product_id INTEGER NOT NULL, unit_id INTEGER NOT NULL, channel_id INTEGER NOT NULL, tier_id INTEGER NOT NULL, price_cents INTEGER NOT NULL, PRIMARY KEY (product_id, unit_id, channel_id, tier_id));
CREATE TABLE product_depot_settings (product_id INTEGER NOT NULL, depot_id INTEGER NOT NULL, min_stock_milli INTEGER NOT NULL DEFAULT 0, reorder_milli INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_id, depot_id));
CREATE TABLE stock_balances (product_id INTEGER NOT NULL, depot_id INTEGER NOT NULL, qty_milli INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (product_id, depot_id));
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, tier_id INTEGER NOT NULL, phone TEXT NOT NULL DEFAULT '',
  credit_limit_cents INTEGER NOT NULL DEFAULT 0, balance_cents INTEGER NOT NULL DEFAULT 0,
  is_walk_in INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, last_purchase_at INTEGER
);
CREATE TABLE documents (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', number TEXT,
  partner_id INTEGER, depot_id INTEGER, date INTEGER NOT NULL, net_cents INTEGER NOT NULL DEFAULT 0,
  paid_cents INTEGER NOT NULL DEFAULT 0, training INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE document_lines (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL, line_no INTEGER NOT NULL, product_id INTEGER NOT NULL,
  unit_id INTEGER NOT NULL, qty_milli INTEGER NOT NULL, base_qty_milli INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL, ttc_cents INTEGER NOT NULL DEFAULT 0, cost_snapshot_cents INTEGER NOT NULL DEFAULT 0
);
`;
