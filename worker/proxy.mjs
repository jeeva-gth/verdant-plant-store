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
const deny = (status, extra={}) => Response.json({error:"Request unavailable."},
    {status, headers:{...policy,...extra}});

function strong(value, min=32) {
    return typeof value==="string" && /^[A-Za-z0-9_-]+$/.test(value) &&
        value.length>=min && value.length<=128 && new Set(value).size>=Math.min(16,min/2) &&
        !/example|placeholder|changeme|never_use_for_access|password/i.test(value);
}

async function digest(input) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(input)));
}

async function limit(request, env) {
    const ip = request.headers.get("CF-Connecting-IP");
    if (!ip || !/^[0-9a-f:.]{2,45}$/i.test(ip)) return deny(503);
    try {
        const peer = Array.from(await digest(ip), b=>b.toString(16).padStart(2,"0")).join("");
        const allowed = await env.LIMITER.getByName("verdant").allow(peer,request.method==="POST");
        if (allowed === false) return deny(429,{"Retry-After":"60"});
        if (allowed !== true) return deny(503);
    } catch {
        return deny(503);
    }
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

// Tests use Node's timingSafeEqual in place of the Workers Web Crypto extension.
export function createProxy(send, equal=(a,b)=>crypto.subtle.timingSafeEqual(a,b)) {
    return async (request, env) => {
        try {
            const url = new URL(request.url);
            const secret = env.DEMO_GATEWAY_SECRET;
            if (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(env.RENDER_ORIGIN) ||
                !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(env.PUBLIC_ORIGIN) ||
                !strong(env.BASIC_USER,12) || !strong(env.BASIC_PASSWORD) || !strong(secret) ||
                new Set([env.BASIC_USER,env.BASIC_PASSWORD,secret]).size !== 3)
                return deny(503);
            if (url.origin !== env.PUBLIC_ORIGIN || url.username || url.password ||
                request.headers.has("Upgrade")) return deny(403);
            const type = routes.get(request.method+" "+url.pathname);
            if (!type) return deny(404);
            const blocked = await limit(request,env);
            if (blocked) return blocked;
            const auth = request.headers.get("Authorization") || "";
            const expected = btoa(env.BASIC_USER+":"+env.BASIC_PASSWORD);
            const supplied = /^Basic ([A-Za-z0-9+/]{1,344}={0,2})$/i.exec(auth)?.[1];
            if (!supplied || !equal(await digest(supplied),await digest(expected)))
                return deny(401,{"WWW-Authenticate":'Basic realm="Verdant demo", charset="UTF-8"'});

            // Never clone the browser Request. Only explicitly permitted headers cross the boundary.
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
            const privateValues = [secret,env.BASIC_USER,env.BASIC_PASSWORD,expected];
            const reflects = text => privateValues.some(value=>text.includes(value));
            if (Array.from(url.searchParams).some(([k,v])=>reflects(k)||reflects(v)) ||
                (options.body && reflects(options.body))) return deny(400);
            headers.set("X-Verdant-Gateway",secret);
            const upstream = await send(env.RENDER_ORIGIN + url.pathname + url.search, options);
            const mime = upstream.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
            if (upstream.redirected || upstream.status < 200 ||
                (upstream.status >= 300 && upstream.status < 400) ||
                mime !== (upstream.ok ? type : "application/json")) return deny(502);
            const text = await boundedText(upstream.body, 512 * 1024);
            if (text === null || reflects(text)) return deny(502);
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
