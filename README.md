# Verdant

Local plant shop demo. **No payment, delivery or fulfillment.** All artwork is generated locally in the browser.

## Run

From PlantStoreApp with Node.js 24, run `node server.js` and open [the shop](http://127.0.0.1:3000). Stop with Ctrl+C. Set PORT before starting to change the port. No installation, credentials or external services are needed. Node may print an experimental warning for its built-in SQLite module.

The first start creates store.db and seeds six plants. SQLite may create adjacent WAL and shared memory files. Demo orders and stock changes survive restarts. The bag lives in the current page and clears on reload. For a fresh demo, stop the server and archive the database together with any sidecar files before starting again.

## Try it

Choose Statement and search for "mon". Add a Monstera and increase the quantity to two. Check the ₹2,598 subtotal, then place a demo order. The receipt includes an order number. The bag clears and available stock decreases by two.

Run `node --test store.test.js` for local HTTP integration tests. They use temporary loopback ports, in-memory databases and an isolated temporary SQLite file for restart testing. They leave store.db untouched. Tests cover static assets, filters, malformed requests, pricing, quantity limits, rollback, competing orders, request policies and throttling.

## Protected hosting checklist

Read [Render setup and verification](RENDER.md) before using [render.yaml](render.yaml). The Blueprint requests paid resources. Use one Node 24 instance behind an authenticated HTTPS gateway. The gateway signs visitors in. The app verifies the gateway on every hosted request except exact `GET /healthz`. Origin checks alone cannot authenticate visitors.

| Setting | Local default | Hosted example |
| --- | --- | --- |
| HOST | 127.0.0.1 | 0.0.0.0 behind the gateway |
| PORT | 3000 | Provider-assigned port |
| PUBLIC_ORIGIN | Loopback origins on the listening port | https://plants.example.com |
| DB_PATH | store.db beside server.js | /data/store.db |
| DEMO_GATEWAY_SECRET | Unused | Required secret supplied privately at runtime |

Non-loopback listeners and Render require PUBLIC_ORIGIN, an absolute DB_PATH and DEMO_GATEWAY_SECRET. Supply the exact browser-facing HTTPS origin without a path or trailing slash. Preserve the browser Origin header through the gateway. Set HTTPS redirects and HSTS there. Mount an existing writable persistent directory for the database, WAL and shared memory files. Use an absolute DB_PATH outside the source tree. A new database starts with fresh demo inventory.

Runtime requires server.js, gateway.js and public/. The Blueprint build also requires store.test.js. Git and Docker ignore rules exclude common SQLite filenames, sidecars and data directories. Manual uploads and previously tracked files need separate review. Never include the local database in a source bundle.

Each socket peer has a fixed one-minute budget of 180 total requests, including at most 15 POST attempts. A 429 response includes Retry-After in seconds. Limits reset on restart. Forwarding headers are ignored, so visitors behind a gateway can share a budget. Apply per-user throttling at the gateway and check expected traffic before inviting users.

Before sharing, verify anonymous access is denied for both the page and API, then confirm an authorized demo order survives a restart. Exercise backup recovery on a separate database.

## API

- `GET /api/products?q=mon&category=Statement` searches names and filters by exact category. The API supports limit and offset. The UI shows the first page (24 by default).
- `POST /api/demo-orders` requires a matching Origin and application/json (optional UTF-8 charset). Example body `{"items":[{"id":1,"quantity":2}]}`. Prices are whole Indian rupees. The server ignores supplied prices and totals, merges duplicate IDs, caps each plant at 20 and checks stock inside the transaction that records the order. A rejected line rolls back the entire order.

## Before production

- **Scaling** — Synchronous SQLite operations block the Node event loop. Load-test realistic traffic, add indexed search and UI pagination, cache static assets and move shared inventory to a transactional database with connection pooling before running multiple replicas.
- **Persistence** — Add schema migrations, database constraints, durable carts, order status history, automated backups and tested restores. Define reservation expiry and reconcile stock after cancellations.
- **Security** — For customer accounts add authorization, secure sessions, session-bound CSRF protection, audit logs and monitoring. Protect secrets and minimize retained customer data.
- **Payments** — Use hosted checkout with a payment provider. Calculate taxes, shipping and totals on the server in currency minor units. Use idempotency keys for retries, verify signed webhooks, reconcile amounts and handle refunds. Only release paid orders to a separate fulfillment process. The demo has no retry deduplication, so a lost response can lead to duplicate orders.
