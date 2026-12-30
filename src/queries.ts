import type { DatabaseSync } from "node:sqlite";
import { formatMoney, qty } from "./money.js";

/** Validated, non-training sales documents count; returns subtract. */
const SALE_SIGN_SQL = `CASE d.kind WHEN 'saleReturn' THEN -1 ELSE 1 END`;
const SALE_FILTER_SQL = `d.kind IN ('invoice','cashSale','saleReturn') AND d.status = 'validated' AND d.training = 0`;

type Row = Record<string, any>;
const DAY = 86_400;
const toSec = (d: Date) => Math.floor(d.getTime() / 1000);

export function parseDay(s: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`${field} must be a date like 2026-12-01`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`${field} is not a valid date`);
  return d;
}

export function shopInfo(db: DatabaseSync) {
  const rows = db.prepare(`SELECT key, value FROM app_settings WHERE key IN ('businessName','currency','country','businessType')`).all() as Row[];
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const depots = db.prepare(`SELECT id, name, kind FROM depots WHERE active = 1 ORDER BY id`).all() as Row[];
  return { name: s.businessName ?? "", currency: s.currency ?? "DZD", country: s.country ?? "", businessType: s.businessType ?? "", depots };
}

export const currencyOf = (db: DatabaseSync) => shopInfo(db).currency;

export function searchProducts(db: DatabaseSync, query: string, limit = 10) {
  const q = query.trim();
  if (!q) throw new Error("query is empty");
  const like = `%${q.replace(/[%_]/g, (m) => "\\" + m)}%`;
  const cur = currencyOf(db);
  const rows = db.prepare(`
    SELECT p.id, p.reference, p.name_fr, p.name_ar, p.name_en, p.base_unit_code,
      COALESCE((SELECT SUM(qty_milli) FROM stock_balances sb WHERE sb.product_id = p.id), 0) AS stock_milli,
      (SELECT pc.price_cents FROM price_cells pc JOIN price_tiers t ON t.id = pc.tier_id
         WHERE pc.product_id = p.id ORDER BY t.sort_order, t.id LIMIT 1) AS price_cents
    FROM products p
    WHERE p.active = 1 AND (
      p.name_fr LIKE ? ESCAPE '\\' OR p.name_ar LIKE ? ESCAPE '\\' OR p.name_en LIKE ? ESCAPE '\\'
      OR p.reference LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM product_barcodes b WHERE b.product_id = p.id AND b.code = ?))
    ORDER BY p.name_fr LIMIT ?`).all(like, like, like, like, q, Math.min(Math.max(limit, 1), 50)) as Row[];
  return rows.map((r) => ({
    id: r.id, reference: r.reference, name: { fr: r.name_fr, ar: r.name_ar, en: r.name_en },
    unit: r.base_unit_code, stock: qty(r.stock_milli),
    price: r.price_cents == null ? null : formatMoney(r.price_cents, cur),
  }));
}

export function stockLevel(db: DatabaseSync, productId: number) {
  const p = db.prepare(`SELECT id, name_fr, base_unit_code, min_stock_milli FROM products WHERE id = ?`).get(productId) as Row | undefined;
  if (!p) throw new Error(`no product with id ${productId}`);
  const byDepot = db.prepare(`
    SELECT d.id AS depot_id, d.name AS depot, COALESCE(sb.qty_milli, 0) AS qty_milli,
      COALESCE(pds.min_stock_milli, 0) AS min_milli
    FROM depots d
    LEFT JOIN stock_balances sb ON sb.depot_id = d.id AND sb.product_id = ?
    LEFT JOIN product_depot_settings pds ON pds.depot_id = d.id AND pds.product_id = ?
    WHERE d.active = 1 ORDER BY d.id`).all(productId, productId) as Row[];
  const totalMilli = byDepot.reduce((s, r) => s + r.qty_milli, 0);
  return {
    id: p.id, name: p.name_fr, unit: p.base_unit_code,
    total: qty(totalMilli), minimum: qty(p.min_stock_milli),
    low: p.min_stock_milli > 0 && totalMilli <= p.min_stock_milli,
    depots: byDepot.map((r) => ({
      depotId: r.depot_id, depot: r.depot, qty: qty(r.qty_milli),
      minimum: r.min_milli > 0 ? qty(r.min_milli) : null, low: r.min_milli > 0 && r.qty_milli <= r.min_milli,
    })),
  };
}

/**
 * Low stock, two kinds of minimum as in RASSID Pro:
 * - the product minimum applies to the total over all depots (depot = null);
 * - a depot minimum (product_depot_settings) applies to that depot only.
 * With `depotId`, only depot minimums of that depot are checked.
 */
export function lowStockReport(db: DatabaseSync, depotId?: number) {
  const total = depotId != null ? [] : db.prepare(`
    SELECT p.id, p.name_fr, p.base_unit_code, NULL AS depot_id, NULL AS depot,
      COALESCE((SELECT SUM(qty_milli) FROM stock_balances sb WHERE sb.product_id = p.id), 0) AS qty_milli,
      p.min_stock_milli AS min_milli
    FROM products p
    WHERE p.active = 1 AND p.kind IN ('standard','serialized') AND p.min_stock_milli > 0
      AND COALESCE((SELECT SUM(qty_milli) FROM stock_balances sb WHERE sb.product_id = p.id), 0) <= p.min_stock_milli`).all() as Row[];
  const perDepot = db.prepare(`
    SELECT p.id, p.name_fr, p.base_unit_code, d.id AS depot_id, d.name AS depot,
      COALESCE(sb.qty_milli, 0) AS qty_milli, pds.min_stock_milli AS min_milli
    FROM product_depot_settings pds
    JOIN products p ON p.id = pds.product_id JOIN depots d ON d.id = pds.depot_id
    LEFT JOIN stock_balances sb ON sb.product_id = p.id AND sb.depot_id = d.id
    WHERE p.active = 1 AND d.active = 1 AND pds.min_stock_milli > 0 AND (? IS NULL OR d.id = ?)
      AND COALESCE(sb.qty_milli, 0) <= pds.min_stock_milli`).all(depotId ?? null, depotId ?? null) as Row[];
  return [...total, ...perDepot]
    .sort((a, b) => a.qty_milli / a.min_milli - b.qty_milli / b.min_milli || a.name_fr.localeCompare(b.name_fr))
    .map((r) => ({
      id: r.id, name: r.name_fr, unit: r.base_unit_code, scope: r.depot_id == null ? "all depots" : "depot",
      depotId: r.depot_id, depot: r.depot, qty: qty(r.qty_milli), minimum: qty(r.min_milli),
    }));
}

export function salesSummary(db: DatabaseSync, from: string, to: string, top = 5) {
  const f = parseDay(from, "from"), t = parseDay(to, "to");
  if (t < f) throw new Error("to is before from");
  const start = toSec(f), end = toSec(t) + DAY; // `to` is inclusive
  const cur = currencyOf(db);
  const totals = db.prepare(`
    SELECT COUNT(CASE WHEN d.kind != 'saleReturn' THEN 1 END) AS tickets,
      COUNT(CASE WHEN d.kind = 'saleReturn' THEN 1 END) AS returns,
      COALESCE(SUM(${SALE_SIGN_SQL} * d.net_cents), 0) AS net
    FROM documents d WHERE ${SALE_FILTER_SQL} AND d.date >= ? AND d.date < ?`).get(start, end) as Row;
  const margin = db.prepare(`
    SELECT COALESCE(SUM(${SALE_SIGN_SQL} * (l.ttc_cents - l.cost_snapshot_cents * l.base_qty_milli / 1000)), 0) AS m
    FROM document_lines l JOIN documents d ON d.id = l.document_id
    WHERE ${SALE_FILTER_SQL} AND d.date >= ? AND d.date < ?`).get(start, end) as Row;
  const topRows = db.prepare(`
    SELECT p.id, p.name_fr, SUM(${SALE_SIGN_SQL} * l.base_qty_milli) AS qty_milli, SUM(${SALE_SIGN_SQL} * l.ttc_cents) AS revenue
    FROM document_lines l JOIN documents d ON d.id = l.document_id JOIN products p ON p.id = l.product_id
    WHERE ${SALE_FILTER_SQL} AND d.date >= ? AND d.date < ?
    GROUP BY p.id ORDER BY revenue DESC LIMIT ?`).all(start, end, Math.min(Math.max(top, 1), 20)) as Row[];
  return {
    from, to, currency: cur, sales: totals.tickets, returns: totals.returns,
    revenue: formatMoney(totals.net, cur), grossMargin: formatMoney(Math.round(margin.m), cur),
    topProducts: topRows.map((r) => ({ id: r.id, name: r.name_fr, qty: qty(r.qty_milli), revenue: formatMoney(r.revenue, cur) })),
  };
}

export function customerDebts(db: DatabaseSync, limit = 10) {
  const cur = currencyOf(db);
  const rows = db.prepare(`
    SELECT id, name, phone, balance_cents, credit_limit_cents, last_purchase_at FROM customers
    WHERE active = 1 AND is_walk_in = 0 AND balance_cents > 0 ORDER BY balance_cents DESC LIMIT ?`)
    .all(Math.min(Math.max(limit, 1), 50)) as Row[];
  const total = db.prepare(`SELECT COALESCE(SUM(balance_cents),0) AS t, COUNT(*) AS n FROM customers WHERE active = 1 AND is_walk_in = 0 AND balance_cents > 0`).get() as Row;
  return {
    customersWithDebt: total.n, totalOwed: formatMoney(total.t, cur),
    customers: rows.map((r) => ({
      id: r.id, name: r.name, phone: r.phone, owes: formatMoney(r.balance_cents, cur),
      overCreditLimit: r.credit_limit_cents > 0 && r.balance_cents > r.credit_limit_cents,
      lastPurchase: r.last_purchase_at ? new Date(r.last_purchase_at * 1000).toISOString().slice(0, 10) : null,
    })),
  };
}

/** Products whose stock will not cover `days` more days at the average daily sales of the last `lookbackDays`. */
export function stockoutForecast(db: DatabaseSync, days = 7, lookbackDays = 30, now: Date = new Date()) {
  const end = toSec(now), start = end - lookbackDays * DAY;
  const rows = db.prepare(`
    SELECT p.id, p.name_fr, p.base_unit_code,
      COALESCE((SELECT SUM(qty_milli) FROM stock_balances sb WHERE sb.product_id = p.id), 0) AS stock_milli,
      COALESCE((SELECT SUM(${SALE_SIGN_SQL} * l.base_qty_milli) FROM document_lines l JOIN documents d ON d.id = l.document_id
        WHERE l.product_id = p.id AND ${SALE_FILTER_SQL} AND d.date >= ? AND d.date < ?), 0) AS sold_milli
    FROM products p WHERE p.active = 1 AND p.kind IN ('standard','serialized')`).all(start, end) as Row[];
  return rows
    .map((r) => {
      const perDay = r.sold_milli / lookbackDays;
      const daysLeft = perDay > 0 ? Math.max(r.stock_milli, 0) / perDay : Infinity;
      return { id: r.id, name: r.name_fr, unit: r.base_unit_code, stock: qty(r.stock_milli), soldPerDay: Math.round(perDay) / 1000, daysLeft };
    })
    .filter((r) => r.daysLeft <= days)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .map((r) => ({ ...r, daysLeft: Math.round(r.daysLeft * 10) / 10 }));
}
