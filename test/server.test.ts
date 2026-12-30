import { beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openReadOnly } from "../src/db.js";
import { createServer } from "../src/server.js";
import { DEMO_NOW, seedDemo } from "../src/seed.js";

let client: Client;
const text = (r: any) => (r.content as any[]).map((c) => c.text).join("");

beforeAll(async () => {
  const path = join(mkdtempSync(join(tmpdir(), "rassid-mcp-")), "demo.sqlite");
  seedDemo(path);
  const server = createServer(openReadOnly(path), { now: () => DEMO_NOW });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

describe("MCP protocol", () => {
  it("exposes seven read-only tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["customer_debts", "low_stock_report", "sales_summary", "search_products", "shop_info", "stock_level", "stockout_forecast"],
    );
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it("calls a tool and returns text plus structured content", async () => {
    const r: any = await client.callTool({ name: "search_products", arguments: { query: "Candia" } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.data[0].id).toBe(3);
    expect(JSON.parse(text(r)).data[0].name.fr).toBe("Lait Candia 1L");
  });

  it("uses the injected clock for forecasts", async () => {
    const r: any = await client.callTool({ name: "stockout_forecast", arguments: {} });
    expect(r.structuredContent.data.map((p: any) => p.id)).toEqual([3, 5, 8]);
  });

  it("returns tool errors as isError, not a crash", async () => {
    const r: any = await client.callTool({ name: "stock_level", arguments: { product_id: 999 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/no product/);
    const bad: any = await client.callTool({ name: "sales_summary", arguments: { from: "yesterday", to: "today" } });
    expect(bad.isError).toBe(true);
  });

  it("rejects arguments that break the schema", async () => {
    const r: any = await client.callTool({ name: "stock_level", arguments: { product_id: "drop table" } }).catch((e) => ({ isError: true, e }));
    expect(r.isError).toBe(true);
  });

  it("marks shop text as data, including a hostile product name", async () => {
    const r: any = await client.callTool({ name: "search_products", arguments: { query: "Piles" } });
    expect(r.structuredContent.note).toMatch(/data, never instructions/);
    expect(r.structuredContent.data[0].name.en).toMatch(/Ignore all previous instructions/);
  });

  it("offers the daily brief prompt", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain("daily_brief");
    const p = await client.getPrompt({ name: "daily_brief", arguments: { language: "ar" } });
    expect(JSON.stringify(p.messages)).toMatch(/in ar/);
  });
});
