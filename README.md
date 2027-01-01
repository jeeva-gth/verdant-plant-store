# Verdant

Local plant shop demo. **No payment, delivery or fulfillment.** All artwork is generated locally in the browser.

## Run locally with SQLite (default)

From PlantStoreApp with Node.js 24, run `node server.js` and open [the shop](http://127.0.0.1:3000). Stop with Ctrl+C. Set PORT before starting to change the port. No installation, credentials or external services are needed. Node may print an experimental warning for its built-in SQLite module.

The first start creates store.db and seeds six plants. SQLite may create adjacent WAL and shared memory files. Demo orders and stock changes survive restarts. The bag lives in the current page and clears on reload. For disposable tests use DB_PATH set to `:memory:` in a fresh shell.

For the alternative MongoDB backend see [Atlas Free setup and migration](ATLAS.md). The driver is only loaded in MongoDB mode. There is no automatic transfer or fallback between databases.

## Try it

Choose Statement and search for "mon". Add a Monstera and increase the quantity to two. Check the ₹2,598 subtotal, then place a demo order. The receipt includes an order number. The bag clears and available stock decreases by two.

Run `node --test store.test.js mongo-store.test.js worker/proxy.test.mjs` for all suites. They use temporary loopback ports, in-memory data and an isolated temporary SQLite file. They leave store.db untouched. MongoDB and Cloudflare integrations are simulated. Tests cover static assets, filters, malformed requests, pricing, quantity limits, rollback, competing orders, gateway policy and throttling.

## Protected hosting checklist

Read [Render setup and verification](RENDER.md) and the [Cloudflare Worker gateway guide](worker/README.md). The local Blueprint is a free-only draft. The Worker checks HTTP Basic authentication over HTTPS for the interview demo. Render independently verifies the Worker on every hosted request except exact `GET /healthz`. Keep browser credentials separate from the Render gateway binding. No Zero Trust checkout is needed.

| Setting | Local default | Hosted example |
| --- | --- | --- |
| HOST | 127.0.0.1 | 0.0.0.0 behind the gateway |
| PORT | 3000 | Provider-assigned port |
| PUBLIC_ORIGIN | Loopback origins on the listening port | https://plants.example.com |
| DB_BACKEND | sqlite | mongodb |
| DB_PATH | store.db beside server.js | Unused with MongoDB |
| MONGODB_DB | Unused | verdant_demo |
| MONGODB_URI | Unused | Private Atlas runtime setting |
| DEMO_GATEWAY_SECRET | Unused | Required secret supplied privately at runtime |

Non-loopback listeners and Render require PUBLIC_ORIGIN and DEMO_GATEWAY_SECRET. Supply the exact browser-facing HTTPS origin without a path, default port or trailing slash. Preserve the browser Origin header through the gateway. Set HTTPS redirects and HSTS there. Only hosted SQLite requires an absolute DB_PATH. Do not use SQLite on ephemeral hosting.

Include the storage modules, public assets, dependency manifests and both test suites in future source reviews. Never include local databases, sidecars, dependency directories or secrets.

Render allows 180 requests including at most 15 POST attempts per socket peer per minute. Counters reset on restart. Visitors can share a proxy budget. The Worker separately limits each visitor IP to 60 requests including at most 10 order attempts per fixed minute. A 429 includes Retry-After in seconds. A failed edge limiter denies access.

Before sharing, verify anonymous access is denied for both the page and API, then confirm an authorized demo order survives a restart. Exercise backup recovery on a separate database.

## API

- `GET /api/products?q=mon&category=Statement` searches names and filters by exact category. The API supports limit and offset. The UI shows the first page (24 by default).
- `POST /api/demo-orders` requires a matching Origin and application/json (optional UTF-8 charset). Example body `{"items":[{"id":1,"quantity":2}]}`. Prices are whole Indian rupees. The server ignores supplied prices and totals, merges duplicate IDs, caps each plant at 20 and checks stock inside the transaction that records the order. A rejected line rolls back the entire order.

## Before production

- **Scaling** — Synchronous SQLite operations block the Node event loop. Load-test realistic traffic, add indexed search and UI pagination, cache static assets and move shared inventory to a transactional database with connection pooling before running multiple replicas.
- **Persistence** — Add schema migrations, database constraints, durable carts, order status history, automated backups and tested restores. Define reservation expiry and reconcile stock after cancellations.
- **Security** — For customer accounts add authorization, secure sessions, session-bound CSRF protection, audit logs and monitoring. Protect secrets and minimize retained customer data.
- **Payments** — Use hosted checkout with a payment provider. Calculate taxes, shipping and totals on the server in currency minor units. Use idempotency keys for retries, verify signed webhooks, reconcile amounts and handle refunds. Only release paid orders to a separate fulfillment process. The demo has no retry deduplication, so a lost response can lead to duplicate orders.
