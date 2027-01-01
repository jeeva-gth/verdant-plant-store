# Verdant on MongoDB Atlas Free

This is an optional backend for simulated orders only. Node 24 and SQLite remain sufficient for local development. Never point this demo at a shared or production database.

## Suitability and limits

[Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) list MongoDB 8.0 with three nodes, normally one Free cluster per project, 0.5 GB storage including indexes, 100 operations per second, 500 connections, 100 databases and 500 collections total. Transfer is limited to 10 GB inbound and 10 GB outbound per rolling seven days. Atlas can throttle requests and pauses Free clusters after 30 days without connections. Free backups are listed as private preview. Do not assume availability.

[Replica sets support multi-document transactions](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/). Atlas Free meets the topology and version requirements. The [Node driver transaction API](https://www.mongodb.com/docs/drivers/node/current/crud/transactions/) retries eligible transient failures. A standalone MongoDB server cannot substitute for this topology. Verify against an authorized disposable Free database before sharing.

## Future setup after authorization

1. Confirm a separate project dedicated to this demo. Choose only Atlas Free (formerly M0). Stop if the provider offers only a paid plan or requires an unapproved upgrade. Avoid sample datasets. Restrict the network access list to approved client egress IPs. Do not open access to the internet.
2. Use a dedicated database identity with readWrite only on verdant_demo. Keep database identity and gateway authentication separate. Store runtime secrets only in approved secret management. Never put them in source, shell history, browser JavaScript or logs.
3. The official npm package is [mongodb](https://www.mongodb.com/docs/drivers/node/current/reference/upgrade/) on the 7.10.x line. package-lock.json resolves 7.10.1. An approved clean build uses Node 24 and `npm ci --ignore-scripts`. SQLite remains usable without installing anything.
4. Set DB_BACKEND to `mongodb` and MONGODB_DB to `verdant_demo`. Inject MONGODB_URI privately from the Atlas Drivers workflow. Use the authenticated Atlas DNS SRV format, TLS and the default authentication database. Only appName, retryWrites and w query options are accepted. Use the driver-provided encoding for reserved characters. No URI belongs in this document.
5. Keep the loopback default for local validation. Run `node server.js`. Non-loopback or Render additionally requires PUBLIC_ORIGIN and DEMO_GATEWAY_SECRET as described in [RENDER.md](RENDER.md). A failed connection, missing driver or failed startup transaction blocks listening. DB_PATH is ignored in MongoDB mode.

## Switch and rollback

Start with an empty dedicated database. The first transaction writes the six built-in catalog rows and an order counter. The first order creates the orders collection. Subsequent starts reuse the counter and preserve stock. A missing counter with existing products or orders blocks seeding. Never fix initialization by deleting records. Verify the selected database and schema instead.

No SQLite data is copied. Historical orders and inventory remain separate. Pause demo writes during a switch. Verify six product IDs, whole-rupee prices and expected seed stock before opening the new demo. For local rollback stop Node, unset the Atlas settings and select sqlite, then restart locally. This restores the original independent view. It does not replay Atlas orders. Do not fall back to ephemeral hosted SQLite.

## Validation checklist

- Run `node --test store.test.js mongo-store.test.js` with no external services. The fake session models rollback and callback replay. It cannot test driver packaging, DNS, TLS, privileges, real isolation, throttling or failover.
- In a fresh authorized Atlas test database, confirm first startup, repeated startup, search, filters, pagination and checkout. Check that two Monsteras total ₹2,598 even if a client supplies a different price. Confirm the returned numeric receipt and persisted line items. Restart and verify the stock stays reduced.
- Test two competing requests for the final unit, then a basket whose second line exceeds stock. Require exactly one winner, no negative stock and no partial order, stock deduction or counter increment for rejected baskets. Test database unavailability without changing the local database.
- Each checkout uses one session with snapshot reads and majority writes. Each product is conditionally decremented, its previous price and stock validated, then the counter and order are written in the same transaction. Operations are sequential. Retrying the callback rebuilds totals. A separate HTTP retry after a lost response can still duplicate an order.
- Monitor free quotas. Search uses a literal case-insensitive expression and the order counter serializes competing writes. Load-test before expanding beyond the six-product demo. Plan verified, encrypted, independently retained backups and restore drills for any data worth keeping.
