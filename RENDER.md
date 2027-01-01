# Verdant protected demo on Render

**Review only. Applying this Blueprint can start a deployment and incur charges.** This is a demo with finite simulated inventory. No real payments or deliveries. Local use stays on 127.0.0.1:3000 with no gateway setup.

## Costs and decisions

- [render.yaml](render.yaml) requests **one paid Starter web service** and **a separately billed 1 GB persistent disk**. Check [Render pricing](https://render.com/pricing) and the quoted resources before approval. Gateway, domain, monitoring, off-site backup storage and transfer may cost extra. No free ephemeral fallback is intended.
- Keep one instance. A disk attaches to one instance and deployments can interrupt service. Plan a maintenance window. See [Render disk restrictions](https://render.com/docs/disks).
- The [Blueprint](https://render.com/docs/blueprint-spec) disables automatic code deploys. This does not prevent initial provisioning, manual deployment or configuration changes. Do not apply it until gateway, cost and recovery arrangements are approved.

## Required gateway

1. Choose a gateway that can authenticate invited users, deny everyone else by default, and inject a private request header on the server side. Protect the whole site including assets, APIs and all HTTP methods. Configure secure sessions, explicit logout, access revocation and per-user throttling. Block anonymous traffic before forwarding it.
2. Serve one HTTPS visitor origin. Redirect HTTP to HTTPS, enforce HSTS after certificate checks, preserve the visitor Origin header, and disable shared response caching. Forward only to the fixed Render HTTPS upstream with certificate verification and the correct upstream Host. Never forward the private header across redirects. Render [terminates TLS at its load balancer](https://render.com/docs/web-services).
3. Strip **all** incoming copies of `X-Verdant-Gateway` regardless of casing. After authentication inject exactly one copy from the gateway secret manager. Never return the header to the browser. Disable header/body capture and redact this header in proxy logs, traces, support tools and error reports. Never put the value in code, URLs, screenshots, shell commands, test fixtures or files.
4. Restrict direct ingress to gateway egress addresses where supported, preserving Render health checks. With a dedicated custom upstream domain, [disable the default subdomain](https://render.com/docs/custom-domains) after verifying routing. If the gateway uses the Render hostname as its upstream, keep that route functional and verify the app denies direct traffic. Avoid DNS loops.

## Render settings for a future approved deployment

- Review a source bundle containing server.js, gateway.js, public/, store.test.js and render.yaml. Exclude databases, sidecars, backups and local environment files. The build runs isolated tests. Start uses `node server.js`. [Node 24.x](https://render.com/docs/node-version) uses built-in SQLite. Render supplies PORT. HOST is 0.0.0.0.
- Mount the paid disk at /var/data before first start. Confirm /var/data/store.db and its WAL and shared memory files use that mount. The app cannot distinguish a writable ephemeral directory from a persistent volume. Do not upload the local database. An empty disk starts with six seeded plants.
- Supply PUBLIC_ORIGIN as the exact visitor HTTPS origin, with no path, default port suffix or trailing slash. It is the gateway-facing browser origin, which may differ from the upstream.
- An authorized operator must later supply DEMO_GATEWAY_SECRET privately on Render and the matching value at the gateway. Require a unique high-entropy secret with 32–128 ASCII letters, digits, underscores or hyphens. Length checks cannot ensure entropy. The Blueprint contains only unsynced field names. Review these settings separately on updates because Render does not synchronize existing `sync: false` values. Rotate both ends during a maintenance window. A mismatch denies access.
- Non-loopback or Render startup rejects missing settings before opening SQLite. Exact `GET /healthz` is the only anonymous probe. It returns a static success flag without touching inventory. [Render health checks](https://render.com/docs/health-checks) should use that path directly. Liveness does not prove authentication, persistent storage or checkout works.

## Required backup and recovery settings

Assign an operator and configure a SQLite-consistent online backup from the running service using Node's SQLite backup API or a managed SQLite-aware equivalent. Schedule at least daily and before upgrades. Encrypt copies, restrict access, move them off the service disk, retain at least seven daily copies and alert on failures or backups older than 24 hours. These are proposed demo settings and are not provisioned by the Blueprint.

Do not copy only the live database file while WAL is active. [Render warns against disk snapshot restores for databases](https://render.com/docs/disks). Test restoration to a separate empty directory before sharing and after backup changes. Check SQLite integrity and compare catalog, order counts and stock. For recovery, stop writes, preserve the current file set, restore a verified backup to a clean directory without old sidecars, then restart and verify. Document the recovery time and acceptable data loss.

## Acceptance checks before sharing

1. Confirm TLS, guest denial at the gateway and direct upstream denial for the storefront, scripts and both APIs. A direct 403 or network block is expected. Verify that client-supplied forwarding headers cannot grant access.
2. Confirm the public probe reveals only liveness. Check that missing secret configuration blocks startup in isolation. Avoid exposing secret values during diagnostics.
3. With an authorized test visitor later, check search, filters, the demo notice and a demo order. Verify inventory survives restart, then verify logout revokes access. The app limits each direct peer to 180 requests and 15 POST attempts per minute. Gateway traffic may share this budget.
4. Verify backup recovery, alerts and header redaction. Keep the demo private if any check fails. The shared gateway secret identifies the upstream only. It provides no individual account or order ownership in Verdant.
