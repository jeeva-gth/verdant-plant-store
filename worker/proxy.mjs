// Module Worker. No Node APIs, external dependencies or embedded settings.
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal:true});
const routes = new Map([
    ["GET /", "text/html"],
    ["GET /styles.css", "text/css"],
    ["GET /app.js", "text/javascript"],
    ["GET /api/products", "application/json"],
    ["POST /api/demo-orders", "application/json"]
]);
const policy = {
    "Cache-Control":"private, no-store",
    "Content-Security-Policy":"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    "X-Content-Type-Options":"nosniff",
    "X-Frame-Options":"DENY",
    "Referrer-Policy":"same-origin",
    "Permissions-Policy":"camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy":"same-origin",
    "Strict-Transport-Security":"max-age=86400"
};
const deny = status => Response.json({error:"Request unavailable."}, {status, headers:policy});

function decode(part) {
    if (!/^[A-Za-z0-9_-]+$/.test(part)) throw Error();
    return Uint8Array.from(atob(part.replaceAll("-","+").replaceAll("_","/")), c=>c.charCodeAt(0));
}

export function validClaims(claims, env, now) {
    return claims.iss === env.ACCESS_ISSUER && claims.type === "app" &&
        Array.isArray(claims.aud) && claims.aud.includes(env.ACCESS_AUD) &&
        typeof claims.email === "string" && claims.email.length > 0 &&
        Number.isSafeInteger(claims.exp) && now < claims.exp &&
        Number.isSafeInteger(claims.iat) && claims.iat <= now &&
        (claims.nbf === undefined || (Number.isSafeInteger(claims.nbf) && claims.nbf <= now));
}

// Cache only public signing keys, never tokens or authorization decisions.
let keyCache;
async function authenticated(request, env, send) {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (!token || token.length > 16384) return false;
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const [head, payload, signature] = parts;
    const header = JSON.parse(decoder.decode(decode(head)));
    if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid || header.crit) return false;
    const issuer = env.ACCESS_ISSUER;
    if (keyCache?.issuer !== issuer || Date.now() >= keyCache.until) {
        const response = await send(issuer+"/cdn-cgi/access/certs",{redirect:"manual"});
        if (response.status !== 200) return false;
        const {keys} = await response.json();
        if (!Array.isArray(keys)) return false;
        keyCache = {issuer, keys, until: Date.now()+300000};
    }
    const jwk = keyCache.keys.find(k=>k.kid===header.kid && k.kty==="RSA" && k.alg==="RS256");
    if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk",jwk,
        {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(signature),
        encoder.encode(head+"."+payload))) return false;
    return validClaims(JSON.parse(decoder.decode(decode(payload))),env,Math.floor(Date.now()/1000));
}

async function boundedText(stream, maximum) {
    if (!stream) return "";
    const reader = stream.getReader();
    const bytes = new Uint8Array(maximum);
    let used = 0;
    for (;;) {
        const {done,value} = await reader.read();
        if (done) return decoder.decode(bytes.subarray(0,used));
        if (used + value.length > maximum) {
            await reader.cancel();
            return null;
        }
        bytes.set(value,used);
        used += value.length;
    }
}

// Dependency injection is for isolated tests only. The exported Worker uses
// the platform fetch and mandatory signature verification.
export function createProxy(send, verify = authenticated) {
    return async (request, env) => {
        try {
            const url = new URL(request.url);
            const secret = env.DEMO_GATEWAY_SECRET;
            if (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(env.RENDER_ORIGIN) ||
                !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(env.PUBLIC_ORIGIN) ||
                !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER) ||
                !/^[a-f0-9]{64}$/.test(env.ACCESS_AUD) ||
                typeof secret !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(secret))
                return deny(503);
            if (url.origin !== env.PUBLIC_ORIGIN || request.headers.has("Upgrade")) return deny(403);
            const type = routes.get(request.method+" "+url.pathname);
            if (!type) return deny(404);
            if (!await verify(request,env,send)) return deny(403);

            // Rebuild headers so inbound cookies, Access assertions, forwarded
            // addresses and any client copies of the private header are absent.
            const headers = new Headers();
            const origin = request.headers.get("Origin");
            if (origin !== null && origin !== env.PUBLIC_ORIGIN) return deny(403);
            if (origin) headers.set("Origin",origin);
            const options = {method:request.method,headers,redirect:"manual",cache:"no-store"};
            if (request.method === "POST") {
                if (!origin) return deny(403);
                const mime = request.headers.get("Content-Type") || "";
                if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(mime))
                    return deny(415);
                headers.set("Content-Type",mime);
                options.body = await boundedText(request.body,16384);
                if (options.body === null) return deny(413);
            }
            headers.set("X-Verdant-Gateway",secret);
            const upstream = await send(env.RENDER_ORIGIN + url.pathname + url.search, options);
            const mime = upstream.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
            if (upstream.redirected || upstream.status < 200 ||
                (upstream.status >= 300 && upstream.status < 400) ||
                mime !== (upstream.ok ? type : "application/json")) return deny(502);
            const text = await boundedText(upstream.body, 512 * 1024);
            if (text === null || text.includes(secret)) return deny(502);
            const output = new Headers(policy);
            output.set("Content-Type",mime+"; charset=utf-8");
            const retry = upstream.headers.get("Retry-After");
            if (upstream.status === 429 && /^\d{1,4}$/.test(retry)) output.set("Retry-After",retry);
            return new Response(text,{status:upstream.status,headers:output});
        } catch {
            return deny(502);
        }
    };
}

export default {fetch:createProxy((url,options)=>fetch(url,options))};
