"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {mongoStore} = require("./mongo-store");
const {config, prepare, createServer} = require("./server");
const {OrderError} = require("./order");

const rows = [
    [1,"Fern [mini]","Trailing",699,"a","green",2],
    [2,"Fig","Statement",1899,"b","tall",1]
];

// Driver substitute. Concurrent snapshots conflict at commit. Only the winner
// publishes its changes, and a losing callback runs again on the new state.
function fixture() {
    const state = {data:{products:[],orders:[],counters:[]}, attempts:0};
    const client = {
        close() {},
        async withSession(fn) {
            const session = {
                async withTransaction(work, options) {
                    assert.equal(options.writeConcern.w,"majority");
                    assert.equal(options.readConcern.level,"snapshot");
                    for (let n=0;n<3;n++) {
                        state.attempts++;
                        const original = state.data;
                        session.snapshot = structuredClone(original);
                        const result = await work();
                        if (original !== state.data) continue;
                        state.data = session.snapshot;
                        return result;
                    }
                    throw Error("retry limit");
                }
            };
            return fn(session);
        },
        db() { return {collection}; }
    };
    function collection(name) {
        const matches = filter => state.data[name].filter(p =>
            (!filter.category || p.category===filter.category) &&
            (!filter.name || new RegExp(filter.name.$regex,filter.name.$options).test(p.name)));
        return {
            async findOne(filter,{session}) {
                return session.snapshot[name].find(p=>!filter._id || p._id===filter._id);
            },
            async insertMany(docs,{session}) { session.snapshot[name].push(...docs); },
            async insertOne(doc,{session}) {
                if (name==="orders" && state.failInsert) throw Error("insert failed");
                session.snapshot[name].push(doc);
            },
            async findOneAndUpdate(filter,update,{session,returnDocument,includeResultMetadata}) {
                assert.equal(includeResultMetadata,false);
                const doc = session.snapshot[name].find(p=>p._id===filter._id);
                if (!doc) return null;
                const before = {...doc};
                if (name==="products") {
                    assert.equal(filter.stock.$gte,-update.$inc.stock);
                    if (doc.stock < filter.stock.$gte) return null;
                    doc.stock += update.$inc.stock;
                } else doc.value += update.$inc.value;
                return returnDocument==="before" ? before : doc;
            },
            countDocuments:filter=>matches(filter).length,
            find(filter) {
                let docs = matches(filter);
                return {
                    sort() { docs.sort((a,b)=>a._id-b._id); return this; },
                    skip(n) { docs=docs.slice(n); return this; },
                    limit(n) { docs=docs.slice(0,n); return this; },
                    toArray() { return docs; }
                };
            }
        };
    }
    return {state,store:mongoStore(client,"test")};
}

test("MongoDB selection fails closed without gateway, database or URI", async ()=>{
    const env = {DB_BACKEND:"mongodb",MONGODB_DB:"verdant_demo"};
    assert.equal(config({}).backend,"sqlite");
    assert.throws(()=>config({DB_BACKEND:"mongo"}),/DB_BACKEND/);
    assert.throws(()=>config({...env,MONGODB_DB:"admin"}),/MONGODB_DB/);
    assert.throws(()=>config({...env,HOST:"0.0.0.0",PUBLIC_ORIGIN:"https://demo.example"}),/GATEWAY/);
    assert.throws(()=>createServer(config(env)),/not connected/);
    await assert.rejects(prepare(env),/MONGODB_URI/);
});

test("transactional bootstrap is repeatable and search is literal", async ()=>{
    const {state,store} = fixture();
    await store.initialize(rows);
    await store.place(new Map([[1,1]]));
    await store.initialize(rows);
    const page = await store.catalog({q:"[MINI]",category:"Trailing",limit:1,offset:0});
    assert.equal(page.total,1);
    assert.equal(page.items[0].id,1);
    assert.equal(page.items[0].stock,1);
    assert.equal((await store.catalog({q:".*",limit:1,offset:0})).total,0);
    state.data.counters=[];
    await assert.rejects(store.initialize(rows),/unrecognized/);
});

test("stock, price, missing product and insert failures roll back every write", async ()=>{
    const {state,store} = fixture();
    await store.initialize(rows);
    const original = structuredClone(state.data);
    for (const line of [[2,2],[99,1]]) {
        await assert.rejects(store.place(new Map([[1,1],line])),OrderError);
        assert.deepEqual(state.data,original);
    }
    state.failInsert=true;
    await assert.rejects(store.place(new Map([[1,2]])),/insert failed/);
    assert.deepEqual(state.data,original);
    for (const price of [-1,0.5,Number.MAX_SAFE_INTEGER]) {
        state.data.products[0].price=price;
        await assert.rejects(store.place(new Map([[1,2]])),OrderError);
        assert.equal(state.data.products[0].stock,2);
    }
});

test("concurrent callback replay cannot oversell or duplicate order lines", async ()=>{
    const {state,store} = fixture();
    await store.initialize(rows);
    const buy = ()=>store.place(new Map([[1,1]]));
    const results = await Promise.all([buy(),buy()]);
    assert.deepEqual(results.map(r=>r.total),[699,699]);
    assert.ok(state.attempts>=4);
    const last = ()=>store.place(new Map([[2,1]]));
    const outcomes = await Promise.allSettled([last(),last()]);
    assert.equal(outcomes.filter(r=>r.status==="fulfilled").length,1);
    assert.ok(outcomes.some(r=>r.reason instanceof OrderError));
    assert.deepEqual(state.data.products.map(p=>p.stock),[0,0]);
    assert.deepEqual(state.data.orders.map(o=>[o._id,o.items.length]),[[1,1],[2,1],[3,1]]);
});

test("HTTP checkout with MongoDB adapter merges lines and ignores client prices", async t=>{
    const {state,store} = fixture();
    await store.initialize(rows);
    const server = createServer({backend:"mongodb"},store);
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const origin = "http://127.0.0.1:"+server.address().port;
    const line = {id:1,quantity:1,price:0};
    const res = await fetch(origin+"/api/demo-orders",{
        method:"POST",headers:{origin,"Content-Type":"application/json"},
        body:JSON.stringify({items:[line,line,{id:2,quantity:1}],total:0})
    });
    assert.equal(res.status,201);
    assert.deepEqual(await res.json(),{id:1,total:3297});
    assert.equal(state.data.orders[0].items.length,2);
    const page = await (await fetch(origin+"/api/products?offset=1&limit=1")).json();
    assert.equal(page.total,2);
    assert.equal(page.items[0].stock,0);
});
