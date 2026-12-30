import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openReadOnly } from "../src/db.js";
import { formatMoney } from "../src/money.js";
import * as q from "../src/queries.js";
import { DEMO_NOW, DEMO_PRODUCTS, seedDemo } from "../src/seed.js";

let db: DatabaseSync;
beforeAll(() => {
  const path = join(mkdtempSync(join(tmpdir(), "rassid-mcp-")), "demo.sqlite");
  seedDemo(path);
  db = openReadOnly(path);
});

describe("read-only guarantee", () => {
  it("refuses any write", () => {
    expect(() => db.exec("DELETE FROM products")).toThrow(/readonly|query_only/i);
    expect(() => db.prepare("UPDATE customers SET balance_cents = 0").run()).toThrow();
  });
  it("refuses a missing file instead of creating one", () => {
    expect(() => openReadOnly(join(tmpdir(), "does-not-exist.sqlite"))).toThrow(/not found/);
  });
});

describe("money", () => {
  it("uses the currency's decimals", () => {
    expect(formatMoney(123456, "DZD")).toBe("1234.56 DZD");
    expect(formatMoney(123450, "TND")).toBe("1234.500 TND");
    expect(formatMoney(150000, "XOF")).toBe("1500 XOF");
  });
});

describe("shop_info", () => {
  it("returns currency and depots", () => {
    const s = q.shopInfo(db);
    expect(s.currency).toBe("DZD");
    expect(s.depots.map((d: any) => d.name)).toEqual(["Magasin", "Dépôt"]);
  });
});

describe("search_products", () => {
  it("finds by French, Arabic and English name, reference and barcode", () => {
    expect(q.searchProducts(db, "lait")[0].id).toBe(3);
    expect(q.searchProducts(db, "حليب")[0].id).toBe(3);
    expect(q.searchProducts(db, "semolina")[0].id).toBe(9);
    expect(q.searchProducts(db, "CAF-250")[0].id).toBe(4);
    expect(q.searchProducts(db, "6130000000002")[0].id).toBe(2);
  });
  it("adds stock over depots and the first-tier price", () => {
    const sugar = q.searchProducts(db, "Sucre")[0];
    expect(sugar.stock).toBe(145);
    expect(sugar.price).toBe("110.00 DZD");
  });
  it("treats LIKE wildcards as text and rejects an empty query", () => {
    expect(q.searchProducts(db, "%")).toEqual([]);
    expect(() => q.searchProducts(db, "  ")).toThrow();
  });
});

describe("stock_level and low_stock_report", () => {
  it("shows per-depot stock with the depot minimum", () => {
    const oil = q.stockLevel(db, 1);
    expect(oil.total).toBe(26);
    expect(oil.low).toBe(false);
    expect(oil.depots[0]).toMatchObject({ depot: "Magasin", qty: 6, minimum: 10, low: true });
  });
  it("lists totals under the product minimum and depots under their own minimum", () => {
    const low = q.lowStockReport(db);
    const key = (r: any) => `${r.id}:${r.scope}`;
    expect(low.map(key).sort()).toEqual(["1:depot", "12:all depots", "3:all depots", "5:all depots", "8:all depots"].sort());
    expect(low[0].id).toBe(3); // milk: 10 of 24, the lowest ratio
  });
  it("filters by depot", () => {
    expect(q.lowStockReport(db, 1).map((r) => r.id)).toEqual([1]);
    expect(q.lowStockReport(db, 2)).toEqual([]);
  });
  it("errors on an unknown product", () => {
    expect(() => q.stockLevel(db, 999)).toThrow(/no product/);
  });
});

describe("sales_summary", () => {
  it("counts validated sales only and subtracts returns", () => {
    const s = q.salesSummary(db, "2026-12-01", "2026-12-19", 20);
    // Independent recomputation from the seed rules.
    const days = Array.from({ length: 60 }, (_, d) => d);
    const NOW = DEMO_NOW.getTime() / 1000;
    const inRange = (t: number) => t >= Date.parse("2026-12-01T00:00:00Z") / 1000 && t < Date.parse("2026-12-20T00:00:00Z") / 1000;
    let revenue = 0, tickets = 0;
    for (const day of days) {
      const date = NOW - (60 - day) * 86400 + 3600;
      if (!inRange(date)) continue;
      const lines = DEMO_PRODUCTS.map((p) => [p, Math.floor(p[11] * (day + 1)) - Math.floor(p[11] * day)] as const).filter(([, n]) => n > 0);
      if (lines.length) { tickets++; revenue += lines.reduce((s, [p, n]) => s + n * p[7], 0); }
    }
    for (let day = 5; day < 60; day += 10) {
      if (inRange(NOW - (60 - day) * 86400 + 7200)) { tickets++; revenue += 10 * 110 + 24 * 50; }
    }
    revenue -= 6 * 50; // the return on 2026-12-16
    expect(s.sales).toBe(tickets);
    expect(s.returns).toBe(1);
    expect(s.revenue).toBe(`${revenue.toFixed(2)} DZD`);
  });
  it("ignores drafts and training-mode sales", () => {
    const semoule = q.salesSummary(db, "2026-12-01", "2026-12-19", 20).topProducts.find((p) => p.id === 9)!;
    expect(semoule.qty).toBe(19); // 1 per day, not +50 +50
  });
  it("validates dates", () => {
    expect(() => q.salesSummary(db, "01/12/2026", "2026-12-19")).toThrow(/YYYY|2026-12-01/);
    expect(() => q.salesSummary(db, "2026-12-19", "2026-12-01")).toThrow(/before/);
  });
});

describe("customer_debts", () => {
  it("lists debtors, total and credit-limit breaches, without walk-in", () => {
    const d = q.customerDebts(db);
    expect(d.customersWithDebt).toBe(3);
    expect(d.totalOwed).toBe("60700.00 DZD");
    expect(d.customers[0]).toMatchObject({ name: "Épicerie Nour", overCreditLimit: true });
    expect(d.customers.some((c) => c.name === "Client comptoir")).toBe(false);
  });
});

describe("stockout_forecast", () => {
  it("finds what runs out this week, soonest first", () => {
    const f = q.stockoutForecast(db, 7, 30, DEMO_NOW);
    expect(f.map((r) => r.id)).toEqual([3, 5, 8]);
    expect(f[0]).toMatchObject({ name: "Lait Candia 1L", stock: 10, soldPerDay: 12, daysLeft: 0.8 });
  });
  it("never lists products that do not sell", () => {
    expect(q.stockoutForecast(db, 90, 30, DEMO_NOW).some((r) => r.id === 11)).toBe(false);
  });
});
