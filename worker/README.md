# Optional Cloudflare Access gateway for the demo

**Local draft only.** The module is separate from the Render server. It requires no Worker package or custom domain. Do not publish it or configure accounts without approval.

## Free plan decision

[Worker-level Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) checks requests before invocation. Selecting **All traffic** includes the production workers.dev hostname. Preview-only protection is insufficient. This requires Zero Trust and permission to manage Access applications and Workers.

- [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/) include 100,000 requests per day and 10 ms CPU per HTTP request. Test CPU usage with key retrieval, signature validation and the largest response. Network waiting and CPU are different budgets.
- [Zero Trust Free](https://www.cloudflare.com/plans/zero-trust-services/) lists a 50-user limit. [Cloudflare onboarding](https://developers.cloudflare.com/cloudflare-one/setup/) says payment details are required even for the no-charge plan. Confirm owner acceptance before proceeding. Stop if a paid plan, domain, overage or other charge is needed.
- Use only the included workers.dev hostname. Render and Atlas quotas still apply. Cold starts may delay the first request. Monitor limits and keep the demo local if free access is insufficient.

## Future setup after approval

1. Reserve a single production Worker on Workers Free. Use the dashboard module editor for proxy.mjs as the entire module, without Node compatibility, test files or bundling. Keep the upstream secret unset until protection has been verified. The module denies access when configuration is incomplete. Disable unnecessary previews, custom routes and request/header tracing.
2. Under **Workers & Pages → the Worker → Access → Protect this Worker behind Access**, select **All traffic**. Configure an explicit invited-email Allow policy with default denial. No Everyone, Bypass or service-token rules. Use an approved identity provider or [email one-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/). Restrict the policy to approved addresses even if PIN login is enabled. Set a short session, test logout at /cdn-cgi/access/logout and verify revocation.
3. Use the Access application's default RS256 signing. Set these Worker text bindings from the approved application. Origins must be exact HTTPS origins without trailing slashes, paths or ports.

| Binding | Source |
| --- | --- |
| PUBLIC_ORIGIN | Production Worker URL on workers.dev. Set the identical value on Render. |
| RENDER_ORIGIN | Single approved HTTPS onrender.com service origin. Do not use a redirecting hostname. |
| ACCESS_ISSUER | Team origin on cloudflareaccess.com, matching the Access issuer. |
| ACCESS_AUD | The protected application's 64-character lowercase hexadecimal audience tag. |

4. Only after anonymous sign-in enforcement is confirmed, an authorized operator can supply DEMO_GATEWAY_SECRET as a Worker **secret binding** and matching private Render runtime setting. Keep it out of text bindings, repository files, browser code, traces and logs. Never give the Worker database settings. Never give Render the visitor's Access cookies.
5. Keep the Render hostname available to the Worker over verified TLS. Use the direct /healthz path for Render probes. Test direct denial on every storefront and API route. The shared header protects the upstream. It does not establish customer identities. Require HTTPS, check downgrade behavior and disable shared caching. Confirm per-user throttling separately before inviting visitors. This sample has no distributed per-user limiter.

## Review and tests

Run `node --test worker/proxy.test.mjs` locally. No requests leave the test harness. It supplies a public test label and simulates approved identity decisions. It exercises missing configuration, claim matching, method and path restrictions, original Origin, request size, forged headers, upstream exceptions, redirects and reflection. It does not authenticate a real user.

The module verifies [Access assertions](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) using Web Crypto and the configured team's public key set. Public keys are cached in memory for up to five minutes. Unknown keys fail closed until refresh. The app requires a user email claim. If an assertion is absent or the issuer, audience, algorithm or signing keys differ, investigate the Access settings. Never bypass validation to make it work.

Only GET requests for the page, stylesheet, script and catalog and POST requests to the demo order endpoint are forwarded. No browser-supplied gateway header, cookie or Access assertion is copied upstream. The Worker rejects cross-origin orders, buffers at most 16 KiB of request data and accepts up to 512 KiB of text per response. It rejects redirects and literal private-value echoes, constructs fresh response headers and masks exceptions. Keep the upstream trusted and free of debugging or header-reflection endpoints.

Before sharing, verify an unauthorized browser cannot reach the app, a permitted user can search and complete a demo checkout, the browser receives no upstream private headers, logout blocks access, preflight and alternative hostnames cannot bypass protection, and Worker CPU and request quotas are adequate. Test key rotation and Render restarts. Do not log raw assertions or any secret to troubleshoot.
