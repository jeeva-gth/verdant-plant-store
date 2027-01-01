const test = require("node:test");
const assert = require("node:assert/strict");
const {createServer, config} = require("./server");

async function start(t, options) {
    const server = createServer(options);
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    return "http://127.0.0.1:"+server.address().port;
}

test("storefront and demo inventory", async t => {
    const base = await start(t);
    const get = async query => (await fetch(base+"/api/products"+query)).json();
    const post = body => fetch(base+"/api/demo-orders",{
        method:"POST", body, headers:{"Content-Type":"application/json", Origin:base}
    });
    const order = items => post(JSON.stringify({items,total:1}));
    for(const file of ["/","/styles.css","/app.js"]) {
        const res=await fetch(base+file);
        assert.equal(res.status,200);
        assert.ok((await res.text()).length>100);
    }
    assert.equal((await get("")).total,6);
    assert.equal((await get("?q=SNAKE&category=Easy+care")).total,1);
    assert.equal((await get("?q=snake&category=Trailing")).total,0);
    assert.equal((await get("?q=%25")).total,0);
    for(const input of ["null","{","{}"]) assert.equal((await post(input)).status,400);
    assert.equal((await post("x".repeat(17000))).status,413);
    const line = quantity => ({id:1,quantity,price:1});
    for(const items of [[],[null],[line(0)],[line(1.2)],[line(11),line(10)]])
        assert.equal((await order(items)).status,400);
    const res=await order([line(10),line(9)]);
    assert.equal(res.status,201);
    assert.equal((await res.json()).total,19*1299);
    assert.equal((await order([{id:2,quantity:1},line(12)])).status,400);
    assert.equal((await get("")).items[1].stock,30);
    const attempts=await Promise.all([order([line(11)]),order([line(11)])]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[201,400]);
    assert.equal((await get("")).items[0].stock,0);
});

test("local defaults and hosted settings", () => {
    const local = config({});
    assert.equal(local.host, "127.0.0.1");
    assert.equal(local.port, 3000);
    assert.equal(local.dbPath, require("node:path").join(__dirname,"store.db"));
    for (const PUBLIC_ORIGIN of [undefined,"*","http://demo.example","https://demo.example/path"])
        assert.throws(()=>config({HOST:"0.0.0.0",PUBLIC_ORIGIN}));
    assert.throws(()=>config({PORT:"65536"}));
    assert.equal(config({HOST:"localhost"}).host,"127.0.0.1");
});

const body = JSON.stringify({items:[{id:1,quantity:1}]});
const submit = (base, headers) => fetch(base+"/api/demo-orders",{method:"POST",headers,body});
const gateway = require("./gateway");
const hosted = { HOST:"0.0.0.0", PORT:"8080", DB_PATH:require("node:path").join(__dirname,"data","store.db"),
    PUBLIC_ORIGIN:"https://demo.example" };

test("browser Basic auth and forged proxy headers cannot bypass the Render gate", async t=>{
    const origin = hosted.PUBLIC_ORIGIN;
    const base = await start(t,{origin,gatewayDigest:Buffer.alloc(32)});
    const headers = {
        origin, "Content-Type":"application/json",
        authorization:"Basic "+btoa("public:test-label"),
        "X-Verdant-Gateway":"untrusted", "X-Forwarded-Host":"demo.example",
        "X-Forwarded-For":"127.0.0.1", "CF-Connecting-IP":"127.0.0.1"
    };
    for (const path of ["/","/styles.css","/app.js","/api/products","/healthz?redirect=/"])
        assert.equal((await fetch(base+path,{headers})).status,403);
    assert.equal((await submit(base,headers)).status,403);
    assert.deepEqual(await (await fetch(base+"/healthz")).json(),{ok:true});
});

test("hosted startup fails closed before opening SQLite", () => {
    for (const HOST of ["0.0.0.0","::","host.example"])
        assert.throws(()=>config({...hosted,HOST}),/DEMO_GATEWAY_SECRET/);
    assert.throws(()=>config({...hosted,HOST:"127.0.0.1",RENDER:"true"}),/DEMO_GATEWAY_SECRET/);
    assert.throws(()=>config({...hosted,DEMO_GATEWAY_SECRET:""}),/DEMO_GATEWAY_SECRET/);
    assert.throws(()=>config({...hosted,DB_PATH:"store.db"}),/DB_PATH/);
    assert.throws(()=>config({...hosted,PUBLIC_ORIGIN:undefined}),/PUBLIC_ORIGIN/);
});

test("gateway comparison rejects absent, duplicate and mismatching inputs", () => {
    // Public HTTP metadata exercises the comparison primitive, without a secret.
    const metadata = "application/json";
    const digest = require("node:crypto").createHash("sha256").update(metadata).digest();
    const fields = (...values)=>({"x-verdant-gateway":values});
    assert.equal(gateway.accepts({},digest),false);
    assert.equal(gateway.accepts(fields(metadata),undefined),false);
    assert.equal(gateway.accepts(fields(metadata,metadata),digest),false);
    assert.equal(gateway.accepts(fields("text/html"),digest),false);
    assert.equal(gateway.accepts(fields(metadata),digest),true);
});

test("only the exact health probe is public, trusted requests retain order checks", async t => {
    // No gateway header or credential is created or sent over HTTP.
    const marker = Symbol("configured");
    t.mock.method(gateway,"configure",()=>marker);
    const settings = config(hosted);
    assert.equal(settings.gatewayDigest,marker);
    const base = await start(t,{...settings,dbPath:":memory:"});
    const probe = await fetch(base+"/healthz");
    assert.equal(probe.status,200);
    assert.deepEqual(await probe.json(),{ok:true});
    for (const route of ["/","/styles.css","/app.js","/api/products","/healthz?x","/healthz/","/unknown"]) {
        const res = await fetch(base+route);
        assert.equal(res.status,403);
        assert.match(res.headers.get("cache-control"),/no-store/);
    }
    const headers = {origin:settings.origin,"Content-Type":"application/json"};
    assert.equal((await fetch(base+"/healthz",{method:"POST"})).status,403);
    assert.equal((await submit(base,headers)).status,403);
    t.mock.method(gateway,"accepts",(_,expected)=>expected===marker);
    assert.equal((await fetch(base+"/")).status,200);
    assert.equal((await (await fetch(base+"/api/products")).json()).items[0].stock,30);
    assert.equal((await submit(base,{...headers,origin:base})).status,403);
    assert.equal((await submit(base,headers)).status,201);
});
test("hosted origin, JSON and response policies", async t => {
    const origin = "https://demo.example";
    const base = await start(t,{origin});
    const headers = {"Content-Type":"application/json; charset=UTF-8"};
    for (const url of ["/","/api/products","/store.db","/store.db-wal"]) {
        const res = await fetch(base+url);
        assert.equal(res.status,url.startsWith("/store") ? 404 : 200);
        assert.match(res.headers.get("content-security-policy"),/frame-ancestors 'none'/);
        assert.equal(res.headers.get("x-content-type-options"),"nosniff");
        assert.equal(res.headers.get("referrer-policy"),"same-origin");
        assert.equal(res.headers.get("x-frame-options"),"DENY");
        if (url==="/") assert.match(await res.text(),/No real payment or delivery/);
    }
    assert.equal((await submit(base,headers)).status,403);
    for (const fake of [base,"null",origin+".invalid","http://demo.example"])
        assert.equal((await submit(base,{...headers,Origin:fake})).status,403);
    for (const type of ["text/plain","application/jsonp","application/json; charset=ascii"])
        assert.equal((await submit(base,{origin,"Content-Type":type})).status,415);
    assert.equal((await submit(base,{...headers,origin})).status,201);
    assert.equal((await (await fetch(base+"/api/products")).json()).items[0].stock,29);
});

test("rate limits count rejected posts, ignore forwarding headers and expire", async t => {
    let time = 0;
    const base = await start(t,{now:()=>time});
    for(let i=0;i<15;i++)
        assert.equal((await submit(base,{"X-Forwarded-For":"192.0.2."+i})).status,403);
    const blocked = await submit(base,{origin:base,"Content-Type":"application/json"});
    assert.equal(blocked.status,429);
    assert.equal(blocked.headers.get("retry-after"),"60");
    for(let i=16;i<180;i++) {
        const res = await fetch(base+"/api/products?limit=1");
        assert.equal(res.status,200);
        await res.text();
    }
    assert.equal((await fetch(base+"/")).status,429);
    time += 60000;
    assert.equal((await submit(base,{origin:base,"Content-Type":"application/json"})).status,201);
});

test("configured SQLite file survives a restart", async t => {
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = fs.mkdtempSync(path.join(__dirname,".store-test-"));
    const dbPath = path.join(dir,"test.db");
    t.after(()=>{
        for(const suffix of ["","-wal","-shm"])
            fs.rmSync(dbPath+suffix,{force:true});
        fs.rmdirSync(dir);
    });
    await t.test("record order",async child=>{
        const base = await start(child,config({DB_PATH:dbPath}));
        assert.equal((await submit(base,{origin:base,"Content-Type":"application/json"})).status,201);
        assert.ok(fs.existsSync(dbPath));
    });
    await t.test("reopen",async child=>{
        const base = await start(child,{dbPath});
        assert.equal((await (await fetch(base+"/api/products")).json()).items[0].stock,29);
    });
});
