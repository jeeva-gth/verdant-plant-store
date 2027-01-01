import test from "node:test";
import assert from "node:assert/strict";
import worker, {createProxy,validClaims} from "./proxy.mjs";

// Public test labels only. No account, keys, tokens or network.
const env = {
    PUBLIC_ORIGIN:"https://demo.example.workers.dev",
    RENDER_ORIGIN:"https://example.onrender.com",
    ACCESS_ISSUER:"https://example.cloudflareaccess.com",
    ACCESS_AUD:"0".repeat(64),
    DEMO_GATEWAY_SECRET:"PUBLIC_TEST_LABEL_NEVER_USE_FOR_ACCESS"
};
const visit = (path="/",opts={})=>new Request(env.PUBLIC_ORIGIN+path,opts);
const post = (body="{}",origin=env.PUBLIC_ORIGIN,type="application/json")=>
    visit("/api/demo-orders",{method:"POST",body,headers:{
        ...(origin ? {origin} : {}),"Content-Type":type,
        "X-Verdant-Gateway":"untrusted","cookie":"discard","authorization":"discard",
        "Cf-Access-Jwt-Assertion":"discard","X-Forwarded-For":"discard"
    }});

test("default Worker rejects missing assertion, missing bindings and invalid origins",async ()=>{
    assert.equal((await worker.fetch(visit(),env)).status,403);
    for (const key of Object.keys(env))
        assert.equal((await worker.fetch(visit(),{...env,[key]:undefined})).status,503);
    const forbidden = createProxy(()=>assert.fail(),()=>true);
    for (const RENDER_ORIGIN of ["http://example.onrender.com","https://example.onrender.com.other.invalid","https://example.onrender.com/path"])
        assert.equal((await forbidden(visit(),{...env,RENDER_ORIGIN})).status,503);
    assert.equal((await forbidden(new Request("https://wrong.invalid/"),env)).status,403);
});

test("application claims require the correct issuer, audience, user and lifetime",()=>{
    const claims = {iss:env.ACCESS_ISSUER,aud:[env.ACCESS_AUD],email:"visitor",type:"app",iat:2,exp:10};
    assert.equal(validClaims(claims,env,5),true);
    for (const change of [{iss:"wrong"},{aud:["wrong"]},{type:"org"},{email:""},{iat:6},{nbf:7},{exp:5}])
        assert.equal(validClaims({...claims,...change},env,5),false);
});

test("no upstream call on rejected access, bad paths, origin, type or size",async ()=>{
    let count=0;
    const send=()=>{count++;return Response.json({});};
    const proxy=createProxy(send,()=>true);
    assert.equal((await createProxy(send,()=>false)(visit(),env)).status,403);
    assert.equal((await createProxy(send,()=>{throw Error();})(visit(),env)).status,502);
    for (const req of [visit("//wrong.invalid/"),visit("/healthz"),visit("/api/demo-orders"),visit("/other")])
        assert.equal((await proxy(req,env)).status,404);
    assert.equal((await proxy(post("{}",""),env)).status,403);
    assert.equal((await proxy(post("{}","https://wrong.invalid"),env)).status,403);
    assert.equal((await proxy(post("{}",env.PUBLIC_ORIGIN,"text/plain"),env)).status,415);
    assert.equal((await proxy(post("x".repeat(16385)),env)).status,413);
    assert.equal(count,0);
});

test("fixed upstream, fresh private header, original visitor origin and JSON",async ()=>{
    const seen=[];
    const proxy=createProxy((url,init)=>{
        seen.push({url,...init});
        return Response.json({id:1},{status:201,headers:{
            "X-Verdant-Gateway":env.DEMO_GATEWAY_SECRET,"Set-Cookie":"discard",
            "Location":"https://wrong.invalid","X-Other":env.DEMO_GATEWAY_SECRET
        }});
    },()=>true);
    const res=await proxy(post('{"items":[]}'),env);
    assert.equal(res.status,201);
    assert.deepEqual(await res.json(),{id:1});
    assert.equal(seen[0].url,env.RENDER_ORIGIN+"/api/demo-orders");
    assert.equal(seen[0].method,"POST");
    assert.equal(seen[0].body,'{"items":[]}');
    assert.deepEqual(Object.fromEntries(seen[0].headers),{
        "content-type":"application/json",origin:env.PUBLIC_ORIGIN,
        "x-verdant-gateway":env.DEMO_GATEWAY_SECRET
    });
    for(const header of ["set-cookie","x-verdant-gateway","location","x-other"])
        assert.equal(res.headers.has(header),false);
    const path="/api/products?q=fern%20green&category=Trailing";
    await proxy(visit(path),env);
    assert.equal(seen[1].url,env.RENDER_ORIGIN+path);
});

test("redirects, upstream exceptions and reflected bindings fail without disclosure",async ()=>{
    for(const reply of [
        ()=>Response.redirect("https://wrong.invalid/",307),
        ()=>Response.json({echo:env.DEMO_GATEWAY_SECRET}),
        ()=>{throw Error(env.DEMO_GATEWAY_SECRET);}
    ]) {
        const calls=[];
        const res=await createProxy((url,init)=>{calls.push(init.redirect);return reply();},()=>true)(post(),env);
        assert.deepEqual(calls,["manual"]);
        assert.equal(res.status,502);
        assert.equal(res.headers.has("location"),false);
        assert.ok(!(await res.text()).includes(env.DEMO_GATEWAY_SECRET));
    }
});
