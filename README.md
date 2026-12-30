# rassid-mcp

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for **RASSID Pro**, a point-of-sale and stock management app for shops in North and West Africa. It lets Claude (or any MCP client) answer a shop owner's questions in Arabic, French or English from the shop's own database: what is running out, what sold, who owes money.

> "Quels produits vont manquer cette semaine ?" → `stockout_forecast` → "Lait Candia 1L (0.8 jour), Pâtes Sim 500g (5 jours), Thé vert 500g (6 jours)."

## Tools

| Tool | What it answers |
|---|---|
| `shop_info` | Shop name, country, currency, depots |
| `search_products` | Find a product by FR / AR / EN name, reference or exact barcode; stock and price |
| `stock_level` | Stock of one product in every depot, against its minimums |
| `low_stock_report` | Products under their minimum (total minimum, or a depot's own minimum) |
| `sales_summary` | Sales, returns, net revenue, gross margin and top products between two dates |
| `customer_debts` | Who owes the shop money, total owed, who is over their credit limit |
| `stockout_forecast` | What will run out within N days at the last 30 days' sales pace |

Plus one prompt, `daily_brief` (morning summary for the owner, in `ar`, `fr` or `en`).

## Design

- **Read-only by construction.** The database is opened with `readOnly: true` and `PRAGMA query_only`; every tool is annotated `readOnlyHint`. A test checks that writes fail.
- **Real schema.** Table and column names are those of RASSID Pro's Drift/SQLite database, so the server opens a real shop file. Money is stored in 1/100 units and shown with the currency's decimals (DZD/MAD/EUR 2, TND/KWD 3, XOF 0); quantities in 1/1000 units.
- **Sales rules match the app:** only validated invoices and cash sales count, sale returns subtract, drafts and training-mode tickets are ignored; margin uses the cost snapshot stored on each line.
- **Prompt-injection aware.** Results are wrapped with a note that shop text is data, and the demo data contains a hostile product name to test that.
- **Zero native dependencies:** uses Node's built-in `node:sqlite`.

## Run

Requires Node 22.13+.

```bash
npm install
npm run seed        # builds data/demo.sqlite, a fictional grocery shop (60 days of sales)
npm test            # 24 tests: queries, read-only guarantee, MCP protocol
npm run build
node dist/index.js --db data/demo.sqlite            # stdio
RASSID_MCP_TOKEN=... node dist/index.js --http 8790 # Streamable HTTP on 127.0.0.1:8790/mcp
```

The HTTP transport listens on 127.0.0.1 only; with `RASSID_MCP_TOKEN` set it requires `Authorization: Bearer <token>`.

### Claude Desktop

```json
{
  "mcpServers": {
    "rassid": {
      "command": "node",
      "args": ["C:/path/to/rassid-mcp/dist/index.js", "--db", "C:/path/to/rassid.sqlite"]
    }
  }
}
```

## Eval

`eval/cases.json` holds 30 questions (10 Arabic, 10 French, 10 English): forecasts, debts, stock, sales, barcodes, three prompt-injection cases and three write requests the assistant must refuse. Grading is deterministic: expected facts must appear in the answer, forbidden phrases must not, and the right tool must have been called.

```bash
npm run eval -- --dry   # free: checks every expected fact against the tools' real output
npm run eval            # asks Claude each question through the server (uses API tokens)
```

The live run defaults to `claude-opus-5-6` (`EVAL_MODEL` to change it), with server-side refusal fallbacks enabled, and writes results to `eval/results/`. Credentials: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`.

## Layout

```
src/schema.ts    RASSID Pro tables used by the server (demo DB only)
src/queries.ts   the SQL behind each tool
src/server.ts    MCP tool and prompt registration
src/index.ts     stdio / HTTP entry point
src/seed.ts      demo shop generator
test/            vitest suites
eval/            30-case eval and runner
```

All data in the demo database is fictional.

## License

Copyright (c) 2026 Mossadak Ammara. All rights reserved. The code is published so it can be read and evaluated. RASSID Pro itself is closed source. See [LICENSE](LICENSE).
