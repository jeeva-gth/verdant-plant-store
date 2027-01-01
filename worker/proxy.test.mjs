import test from "node:test";
import assert from "node:assert/strict";
import {timingSafeEqual} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {allow, initialize} from "./limit.mjs";
import worker,{createProxy} from "./proxy.mjs";

// Public deterministic test labels, never use them as runtime settings.
const label = name => "TEST_ONLY_"+name+"_ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const env = {
    PUBLIC_ORIGIN:"https://demo.example.workers.dev",
    RENDER_ORIGIN:"https://example.onrender.com",
    BASIC_USER:label("visitor"),
    BASIC_PASSWORD:label("browser"),
    DEMO_GATEWAY_SECRET:label("upstream"),
    LIMITER:{getByName:()=>({allow:()=>true})}
};
const basic = (user,pass)=>"Basic "+btoa(user+":"+pass);
const authorized = basic(env.BASIC_USER,env.BASIC_PASSWORD);
function visit(path="/",auth=authorized,opts={}) {
    const headers=new Headers({"CF-Connecting-IP":"192.0.2.1",...opts.headers});
    if (auth) headers.set("Authorization",auth);
    return new Request(env.PUBLIC_ORIGIN+path,{...opts,headers});
}
const post = (body="{}",origin=env.PUBLIC_ORIGIN,type="application/json",auth=authorized)=>
    visit("/api/demo-orders",auth,{method:"POST",body,headers:{
        ...(origin ? {origin} : {}),"Content-Type":type,
        "X-Verdant-Gateway":"untrusted","Cookie":"discard","Proxy-Authorization":"discard",
        "Cf-Access-Jwt-Assertion":"discard","X-Forwarded-For":"discard"
    }});

function harness(reply=()=>Response.json({ok:true})) {
    const calls=[];
    const proxy=createProxy((url,init)=>{
        calls.push({url,...init});
        return reply();
    },timingSafeEqual);
    return {calls,proxy};
}

test("missing, weak or reused settings never open the gate",async ()=>{
    for (const key of Object.keys(env))
        assert.equal((await worker.fetch(visit(),{...env,[key]:undefined})).status,503);
    const {proxy,calls}=harness();
    for (const bad of [{BASIC_USER:"short"},{BASIC_PASSWORD:"x".repeat(48)},
        {BASIC_PASSWORD:env.DEMO_GATEWAY_SECRET},{DEMO_GATEWAY_SECRET:"short"},
        {BASIC_USER:env.BASIC_USER+":"},{PUBLIC_ORIGIN:"http://demo.example.workers.dev"},
        {RENDER_ORIGIN:"http://example.onrender.com"},{RENDER_ORIGIN:"https://example.onrender.com.other.invalid"},
        {RENDER_ORIGIN:"https://example.onrender.com/path"}])
        assert.equal((await proxy(visit(),{...env,...bad})).status,503);
    assert.equal(calls.length,0);
});

test("all supported routes require Basic auth, no redirects or cacheable challenges",async ()=>{
    const {proxy,calls}=harness();
    for (const request of [visit("/",null),visit("/styles.css",null),visit("/app.js",null),
        visit("/api/products",null),post("{}",env.PUBLIC_ORIGIN,"application/json",null),
        visit("/","Basic !!!"),visit("/","Bearer discard"),visit("/",authorized+", "+authorized),
        visit("/",basic(env.BASIC_USER,"wrong")),visit("/",basic("wrong",env.BASIC_PASSWORD))]) {
        const res=await proxy(request,env);
        assert.equal(res.status,401);
        assert.match(res.headers.get("WWW-Authenticate"),/^Basic /);
        assert.match(res.headers.get("Cache-Control"),/no-store/);
    }
    assert.equal(calls.length,0);
});

test("HTTPS only, no preview, origin or route bypass",async ()=>{
    const {proxy,calls}=harness();
    for(const url of ["http://demo.example.workers.dev/","https://other.example.workers.dev/"]) {
        const res=await proxy(new Request(url),env);
        assert.equal(res.status,403);
        assert.equal(res.headers.has("WWW-Authenticate"),false);
    }
    for (const req of [visit("//wrong.invalid/"),visit("/healthz"),visit("/api/demo-orders"),
        visit("/other"),visit("/",authorized,{method:"OPTIONS"})])
        assert.equal((await proxy(req,env)).status,404);
    assert.equal((await proxy(post("{}",""),env)).status,403);
    assert.equal((await proxy(post("{}","https://wrong.invalid"),env)).status,403);
    assert.equal((await proxy(post("{}",env.PUBLIC_ORIGIN,"text/plain"),env)).status,415);
    assert.equal((await proxy(post("x".repeat(16385)),env)).status,413);
    assert.equal((await proxy(visit("/api/products?q="+env.BASIC_PASSWORD),env)).status,400);
    assert.equal(calls.length,0);
});

test("limiter is mandatory even before authentication and errors fail closed",async ()=>{
    const {proxy,calls}=harness();
    for (const answer of [false,undefined,null,1,{},new Error("offline")]) {
        let checked;
        const LIMITER={getByName:name=>({allow:(key,isOrder)=>{
            checked={name,key,isOrder};
            if (answer instanceof Error) throw answer;
            return answer;
        }})};
        const res=await proxy(post("{}",env.PUBLIC_ORIGIN,"application/json",null),{...env,LIMITER});
        assert.equal(checked.name,"verdant");
        assert.match(checked.key,/^[0-9a-f]{64}$/);
        assert.equal(checked.isOrder,true);
        assert.equal(res.status,answer===false?429:503);
        if (answer===false) assert.equal(res.headers.get("Retry-After"),"60");
        assert.match(res.headers.get("Cache-Control"),/no-store/);
    }
    assert.equal((await proxy(new Request(env.PUBLIC_ORIGIN),env)).status,503);
    assert.equal(calls.length,0);
});

test("SQLite-backed limiter enforces per-peer request and order windows",t=>{
    const conf=JSON.parse(readFileSync(new URL("./wrangler.jsonc",import.meta.url)));
    assert.equal(conf.durable_objects.bindings[0].name,"LIMITER");
    assert.deepEqual(conf.migrations[0].new_sqlite_classes,["DemoLimiter"]);
    const db=new DatabaseSync(":memory:");
    t.after(()=>db.close());
    const sql={exec(query,...args){
        const rows=db.prepare(query).all(...args);
        return {toArray:()=>rows};
    }};
    initialize(sql);
    for(let n=0;n<10;n++) assert.ok(allow(sql,"one",true,0));
    assert.equal(allow(sql,"one",true,1),false);
    for(let n=10;n<60;n++) assert.ok(allow(sql,"one",false,1));
    initialize(sql);
    assert.equal(allow(sql,"one",false,59999),false);
    assert.ok(allow(sql,"two",true,59999));
    assert.ok(allow(sql,"one",true,60000));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM limits").get().n,1);
});

test("approved visitor gets assets, catalog and order through fixed no-store upstream",async ()=>{
    for (const [path,type] of [["/","text/html"],["/app.js","text/javascript"],["/styles.css","text/css"],
        ["/api/products?q=fern%20green&category=Trailing","application/json"]]) {
        const {proxy,calls}=harness(()=>new Response("ok",{headers:{"Content-Type":type}}));
        const res=await proxy(visit(path),env);
        assert.equal(res.status,200);
        assert.equal(calls[0].url,env.RENDER_ORIGIN+path);
        assert.equal(calls[0].cache,"no-store");
        assert.match(res.headers.get("Cache-Control"),/no-store/);
    }
    const {proxy,calls}=harness(()=>Response.json({id:1},{status:201,headers:{
        "X-Verdant-Gateway":env.DEMO_GATEWAY_SECRET,"Set-Cookie":"discard",
        "Location":"https://wrong.invalid","X-Other":authorized,"Cache-Control":"public"
    }}));
    const res=await proxy(post('{"items":[]}'),env);
    assert.equal(res.status,201);
    assert.deepEqual(await res.json(),{id:1});
    assert.equal(calls[0].url,env.RENDER_ORIGIN+"/api/demo-orders");
    assert.equal(calls[0].method,"POST");
    assert.equal(calls[0].body,'{"items":[]}');
    assert.deepEqual(Object.fromEntries(calls[0].headers),{
        "content-type":"application/json",origin:env.PUBLIC_ORIGIN,
        "x-verdant-gateway":env.DEMO_GATEWAY_SECRET
    });
    for(const header of ["set-cookie","x-verdant-gateway","location","x-other","authorization"])
        assert.equal(res.headers.has(header),false);
    assert.match(res.headers.get("Cache-Control"),/no-store/);
});

test("redirects, upstream exceptions and reflected values fail without disclosure",async ()=>{
    for(const reply of [
        ()=>Response.redirect("https://wrong.invalid/",307),
        ()=>Response.json({echo:env.DEMO_GATEWAY_SECRET}),
        ()=>Response.json({echo:env.BASIC_PASSWORD}),
        ()=>Response.json({echo:authorized}),
        ()=>{throw Error(env.DEMO_GATEWAY_SECRET);}
    ]) {
        const {proxy,calls}=harness(reply);
        const res=await proxy(post(),env);
        assert.deepEqual(calls.map(c=>c.redirect),["manual"]);
        assert.equal(res.status,502);
        assert.equal(res.headers.has("location"),false);
        assert.deepEqual(await res.json(),{error:"Request unavailable."});
    }
});
