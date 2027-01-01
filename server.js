"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const {OrderError, addLine} = require("./order");
const gateway = require("./gateway");
const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const seed = [
    [
        1,
        "Monstera Deliciosa",
        "Statement",
        1299,
        "photo-1501004318641-b39e6451bec6",
        "Big leaves, bigger energy",
        30,
    ],
    [
        2,
        "Snake Plant",
        "Easy care",
        799,
        "photo-1485955900006-10f4d324d411",
        "A laid-back air purifier",
        30,
    ],
    [
        3,
        "Pothos Golden",
        "Trailing",
        599,
        "photo-1497250681960-ef046c08a56e",
        "Let good things grow",
        30,
    ],
    [
        4,
        "Fiddle Leaf Fig",
        "Statement",
        1899,
        "photo-1484101403633-562f891dc89a",
        "A little drama, naturally",
        20,
    ],
    [
        5,
        "Peace Lily",
        "Easy care",
        899,
        "photo-1416879595882-3373a0480b5b",
        "A calming touch of green",
        25,
    ],
    [
        6,
        "Fern Green",
        "Trailing",
        699,
        "photo-1463320726281-696a485928c7",
        "Soft, lush and lovely",
        25,
    ],
];
function openStore(filename) {
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(filename);
    db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, price INTEGER NOT NULL, image TEXT NOT NULL, note TEXT NOT NULL, stock INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, items TEXT NOT NULL, total INTEGER NOT NULL, created_at TEXT NOT NULL);
    `);
    if (!db.prepare("SELECT id FROM products LIMIT 1").get()) {
        const insert = db.prepare("INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?)");
        for (const p of seed) insert.run(...p);
    }
    return {
        close: () => db.close(),
        catalog({q, category, limit, offset}) {
            const where = " WHERE instr(lower(name), lower(?)) > 0 AND (? = '' OR category = ?)";
            const args = [q, category, category];
            const total = db.prepare("SELECT COUNT(*) AS count FROM products" + where).get(...args).count;
            const items = db.prepare("SELECT * FROM products" + where + " ORDER BY id LIMIT ? OFFSET ?")
                .all(...args, limit, offset);
            return {items, total};
        },
        place(merged) {
            db.exec("BEGIN IMMEDIATE");
            try {
                const order = {items: [], total: 0};
                for (const [id, quantity] of merged) {
                    const product = db.prepare("SELECT * FROM products WHERE id = ?").get(id);
                    addLine(order, product, id, quantity);
                    db.prepare("UPDATE products SET stock = stock - ? WHERE id = ?").run(quantity, id);
                }
                const result = db.prepare("INSERT INTO orders (items, total, created_at) VALUES (?, ?, ?)")
                    .run(JSON.stringify(order.items), order.total, new Date().toISOString());
                db.exec("COMMIT");
                return {id: Number(result.lastInsertRowid), total: order.total};
            } catch (err) {
                db.exec("ROLLBACK");
                throw err;
            }
        }
    };
}
const json = (res, status, data) => {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
};
const readBody = (req) =>
    new Promise((resolve, reject) => {
        let body = "";
        req.on("data", (chunk) => {
            if (body.length > 16384) return;
            body += chunk.toString("latin1");
            if (body.length > 16384) {
                reject(new Error("Request too large"));
            }
        });
        req.on("end", () => {
            try {
                resolve(JSON.parse(Buffer.from(body, "latin1").toString()));
            } catch {
                reject(new Error("Invalid JSON"));
            }
        });
        req.on("error", reject);
    });
function config(env) {
    const host = env.HOST === "localhost" ? "127.0.0.1" : env.HOST || "127.0.0.1";
    const protectedMode = !loopback.has(host) || env.RENDER === "true";
    const port = Number(env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new Error("PORT must be between 1 and 65535");
    const origin = env.PUBLIC_ORIGIN;
    if (origin) {
        let url;
        try { url = new URL(origin); }
        catch { throw new Error("Invalid PUBLIC_ORIGIN"); }
        if (url.protocol !== "https:" || url.origin !== origin)
            throw new Error("PUBLIC_ORIGIN must be an exact HTTPS origin without a trailing slash");
    } else if (protectedMode) {
        throw new Error("Set PUBLIC_ORIGIN before binding outside loopback");
    }
    const backend = env.DB_BACKEND ?? "sqlite";
    if (!["sqlite", "mongodb"].includes(backend)) throw new Error("Invalid DB_BACKEND");
    const settings = { host, port, origin, backend };
    if (backend === "sqlite") settings.dbPath = env.DB_PATH || path.join(__dirname, "store.db");
    if (protectedMode) {
        if (backend === "sqlite" && (!env.DB_PATH || !path.isAbsolute(env.DB_PATH)))
            throw new Error("Hosted DB_PATH must be an absolute file path");
        settings.gatewayDigest = gateway.configure(env.DEMO_GATEWAY_SECRET);
    }
    if (backend === "mongodb") {
        if (!/^[a-zA-Z0-9_-]{1,63}$/.test(env.MONGODB_DB || "") ||
            /^(admin|config|local)$/i.test(env.MONGODB_DB))
            throw new Error("Set MONGODB_DB to a dedicated demo database");
        settings.database = env.MONGODB_DB;
    }
    return settings;
}

// Bound memory and ignore client-supplied forwarding headers.
function createLimiter(now) {
    const peers = new Map();
    let reset = 0;
    return (peer, order) => {
        const time = now();
        if (time >= reset) {
            peers.clear();
            reset = time + 60000;
        }
        const retry = Math.ceil((reset - time) / 1000);
        if (!peers.has(peer)) {
            if (peers.size >= 10000) return retry;
            peers.set(peer, { requests: 0, orders: 0 });
        }
        const counts = peers.get(peer);
        if (++counts.requests > 180 || (order && ++counts.orders > 15)) return retry;
        return 0;
    };
}

function createServer({ dbPath = ":memory:", origin, now = Date.now, gatewayDigest, backend = "sqlite" } = {}, store) {
    if (!store && backend !== "sqlite") throw new Error("Storage is not connected");
    const db = store ?? openStore(dbPath);
    const limit = createLimiter(now);
    const server = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 },
        (req, res) => handle(req, res, db, origin, limit, gatewayDigest));
    server.once("close", async () => {
        try { await db.close(); } catch { console.error("Storage close failed"); }
    });
    return server;
}

async function handle(req, res, db, origin, rateLimit, gatewayDigest) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    try {
        // Exact public liveness probe. Never expose inventory or configuration.
        if (req.method === "GET" && req.url === "/healthz")
            return json(res, 200, {ok:true});
        const retry = rateLimit(req.socket.remoteAddress, req.method === "POST");
        if (retry) {
            res.setHeader("Retry-After", retry);
            return json(res, 429, { error: "Too many requests. Please wait a minute." });
        }
        if (gatewayDigest !== undefined || !loopback.has(req.socket.server.address()?.address)) {
            if (!origin || !gateway.accepts(req.headersDistinct, gatewayDigest))
                return json(res, 403, { error: "Access denied." });
        }
        if (!req.url.startsWith("/")) return json(res, 400, { error: "Invalid request target" });
        const url = new URL("http://localhost" + req.url);
        if (req.method === "GET" && url.pathname === "/api/products") {
            const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
            const category = (url.searchParams.get("category") || "").slice(
                0,
                40,
            );
            const limit = Math.max(
                1,
                Math.min(50, Number(url.searchParams.get("limit")) || 24),
            );
            const offset = Math.max(
                0,
                Math.min(10000, Number(url.searchParams.get("offset")) || 0),
            );
            const {items,total} = await db.catalog({q, category, limit:Math.floor(limit), offset:Math.floor(offset)});
            return json(res, 200, { items, total, limit, offset });
        }
        if (req.method === "POST" && url.pathname === "/api/demo-orders") {
            const local = ["127.0.0.1", "localhost", "[::1]"].map(
                host => new URL("http://" + host + ":" + req.socket.localPort).origin
            );
            if (!(origin ? [origin] : local).includes(req.headers.origin))
                return json(res, 403, { error: "Invalid request origin." });
            const types = req.headersDistinct["content-type"];
            if (types?.length !== 1 ||
                !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(types[0]))
                return json(res, 415, { error: "Send application/json encoded as UTF-8." });
            let body;
            try {
                body = await readBody(req);
            } catch (err) {
                const large = err.message === "Request too large";
                return json(res, large ? 413 : 400, {error: large ? err.message : "Invalid JSON"});
            }
            if (
                !Array.isArray(body?.items) ||
                !body.items.length ||
                body.items.length > 50
            )
                return json(res, 400, {
                    error: "Your bag is empty or too large.",
                });
            const merged = new Map();
            for (const item of body.items) {
                if (
                    !Number.isSafeInteger(item?.id) ||
                    !Number.isSafeInteger(item.quantity) ||
                    item.quantity < 1 ||
                    item.quantity > 20
                )
                    return json(res, 400, { error: "Invalid quantity." });
                merged.set(item.id, (merged.get(item.id) || 0) + item.quantity);
            }
            if ([...merged.values()].some((n) => n > 20))
                return json(res, 400, { error: "Maximum 20 per plant." });
            return json(res, 201, await db.place(merged));
        }
        const files = {
            "/": ["index.html", "text/html; charset=utf-8"],
            "/styles.css": ["styles.css", "text/css; charset=utf-8"],
            "/app.js": ["app.js", "text/javascript; charset=utf-8"],
        };
        if (req.method === "GET" && files[url.pathname]) {
            const [file, mime] = files[url.pathname];
            res.writeHead(200, {
                "Content-Type": mime,
            });
            return fs
                .createReadStream(path.join(__dirname, "public", file))
                .pipe(res);
        }
        return json(res, 404, { error: "Not found" });
    } catch (err) {
        if (err instanceof OrderError) return json(res, 400, {error: err.message});
        console.error("Request processing failed");
        if (!res.headersSent)
            json(res, 500, { error: "Something went wrong." });
        else res.end();
    }
}
async function prepare(env) {
    const settings = config(env);
    const store = settings.backend === "mongodb"
        ? await require("./mongo-store").connect(env.MONGODB_URI, settings.database, seed)
        : undefined;
    return {server: createServer(settings, store), settings};
}
module.exports = { config, createServer, prepare };
if (require.main === module) {
    prepare(process.env).then(({server, settings}) => {
        server.listen(settings.port, settings.host, () =>
        console.log("Plant store listening on %s port %d", settings.host, settings.port));
    }).catch(() => {
        console.error("Startup failed. Check storage settings, driver availability and gateway configuration.");
        process.exitCode = 1;
    });
}
