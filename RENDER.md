# Verdant protected demo on Render

**Free-only draft.** No deployment is authorized. No real payment or delivery. Local SQLite still works without dependencies. Follow [ATLAS.md](ATLAS.md) before considering hosting.

The local [Blueprint](render.yaml) targets one Render Free service backed by Atlas Free with no disk. Do not apply an older published Blueprint that requests paid compute or a disk. [Render Free](https://render.com/docs/free) has ephemeral local storage, sleeps after 15 idle minutes and shares 750 monthly instance hours per workspace. Expect cold starts and possible quota suspensions. Avoid paid extras and automatic overage charges. If secure ingress, a gateway, backups or network access cannot be arranged at zero cost, keep the demo local.

## Required gateway

The [Worker and setup guide](worker/README.md) use Workers Free with a SQLite-backed Durable Object for throttling. This separate service is outside the Blueprint. Skip Zero Trust checkout. Stop if any provider requires a card or paid resources.

1. For this limited interview preview use HTTPS Basic authentication at the Worker and per-IP throttling. Keep BASIC_USER and BASIC_PASSWORD exclusively at the Worker. Render still requires its own private gateway header and cannot authenticate browser logins. Basic auth lacks reliable logout and individual revocation. Use a private window and rotate access after the interview. For production require individual identities, revocable sessions and per-user controls.
2. Serve one HTTPS visitor origin. Reject HTTP before challenging, enforce HSTS, preserve visitor Origin and disable shared response caching. Forward only to the fixed Render HTTPS upstream with certificate verification and the correct upstream Host. Never forward the private header across redirects. Render [terminates TLS at its load balancer](https://render.com/docs/web-services).
3. Strip **all** incoming copies of `X-Verdant-Gateway` regardless of casing. After authentication inject exactly one copy from the gateway secret manager. Never return the header to the browser. Disable header/body capture and redact this header in proxy logs, traces, support tools and error reports. Never put the value in code, URLs, screenshots, shell commands, test fixtures or files.
4. Restrict direct ingress to gateway egress addresses where supported, preserving Render health checks. With a dedicated custom upstream domain, [disable the default subdomain](https://render.com/docs/custom-domains) after verifying routing. If the gateway uses the Render hostname as its upstream, keep that route functional and verify the app denies direct traffic. Avoid DNS loops.

## Render settings for a future approved deployment

- Review the source and package-lock.json first. The draft build is `npm ci --ignore-scripts && npm test`. Start with `node server.js` using NODE_VERSION 24.x, HOST 0.0.0.0 and the supplied PORT. Health path is /healthz. Keep auto-deploy off. Initial provisioning still requires approval.
- Set DB_BACKEND to mongodb, MONGODB_DB to verdant_demo and inject MONGODB_URI privately. Use only the separate approved Atlas Free project. Confirm Render egress can be narrowly allowlisted. Do not attach a disk, set DB_PATH or upload local data.
- Supply PUBLIC_ORIGIN as the exact visitor HTTPS origin, with no path, default port suffix or trailing slash. It is the gateway-facing browser origin, which may differ from the upstream.
- An authorized operator must later supply DEMO_GATEWAY_SECRET privately on Render and the matching value at the gateway. Require a unique high-entropy secret with 32–128 ASCII letters, digits, underscores or hyphens. Length checks cannot ensure entropy. The Blueprint contains only unsynced field names. Review these settings separately on updates because Render does not synchronize existing `sync: false` values. Rotate both ends during a maintenance window. A mismatch denies access.
- Non-loopback or Render startup rejects missing settings before opening SQLite. Exact `GET /healthz` is the only anonymous probe. It returns a static success flag without touching inventory. [Render health checks](https://render.com/docs/health-checks) should use that path directly. Liveness does not prove authentication, persistent storage or checkout works.

## Recovery before sharing

Decide whether all demo records are disposable. For retained records, define recovery targets, schedule authorized encrypted off-cluster backups, alert on failures and test a restore in a separate approved database. Do not assume Free includes managed backup access. Never use local SQLite as an automatic fallback. Check costs first.

## Acceptance checks before sharing

1. Confirm TLS, guest denial at the gateway and direct upstream denial for the storefront, scripts and both APIs. A direct 403 or network block is expected. Verify that client-supplied forwarding headers cannot grant access.
2. Confirm the public probe reveals only liveness. Check that missing secret configuration blocks startup in isolation. Avoid exposing secret values during diagnostics.
3. With an authorized test visitor later, check search, filters, the demo notice and a demo order. Verify inventory survives restart, then verify rotation invalidates old Basic credentials. The app limits each direct peer to 180 requests and 15 POST attempts per minute. Gateway traffic may share this budget.
4. Verify backup recovery, alerts and header redaction. Keep the demo private if any check fails. The shared gateway secret identifies the upstream only. It provides no individual account or order ownership in Verdant.
