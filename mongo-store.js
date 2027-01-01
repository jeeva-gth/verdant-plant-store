"use strict";
const {addLine} = require("./order");

const transaction = {
    readPreference: "primary",
    readConcern: {level: "snapshot"},
    writeConcern: {w: "majority"},
};

function mongoStore(client, database) {
    const db = client.db(database);
    const products = db.collection("products");
    const orders = db.collection("orders");
    const counters = db.collection("counters");
    const atomic = work => client.withSession(session =>
        session.withTransaction(() => work(session), transaction));

    return {
        close: () => client.close(),
        initialize(rows) {
            // An actual transaction also checks deployment support before listening.
            return atomic(async session => {
                const marker = await counters.findOne({_id:"orders"}, {session});
                const existing = await products.findOne({}, {session, projection:{_id:1}});
                if (marker) {
                    if (!existing || !Number.isSafeInteger(marker.value) || marker.value < 0)
                        throw new Error("Incomplete demo database");
                    return;
                }
                if (existing || await orders.findOne({}, {session, projection:{_id:1}}))
                    throw new Error("Refusing to seed an unrecognized database");
                await counters.insertOne({_id:"orders", value:0}, {session});
                await products.insertMany(rows.map(([_id,name,category,price,image,note,stock]) =>
                    ({_id,name,category,price,image,note,stock})), {session});
            });
        },
        async catalog({q, category, limit, offset}) {
            const filter = {};
            if (category) filter.category = category;
            if (q) filter.name = {$regex:q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options:"i"};
            const total = await products.countDocuments(filter);
            const docs = await products.find(filter, {
                projection:{name:1,category:1,price:1,image:1,note:1,stock:1}
            }).sort({_id:1}).skip(offset).limit(limit).toArray();
            return {total, items:docs.map(({_id,...fields})=>({...fields,id:_id}))};
        },
        place(merged) {
            return atomic(async session => {
                // withTransaction can replay this entire callback after a write conflict.
                const order = {items:[], total:0, created_at:new Date().toISOString()};
                for (const [id,quantity] of merged) {
                    const product = await products.findOneAndUpdate(
                        {_id:id, stock:{$gte:quantity}}, {$inc:{stock:-quantity}},
                        {session, returnDocument:"before", includeResultMetadata:false}
                    );
                    addLine(order,product,id,quantity);
                }
                const counter = await counters.findOneAndUpdate(
                    {_id:"orders"}, {$inc:{value:1}},
                    {session,returnDocument:"after",includeResultMetadata:false}
                );
                if (!Number.isSafeInteger(counter?.value) || counter.value < 1)
                    throw new Error("Invalid order sequence");
                await orders.insertOne({_id:counter.value,...order}, {session});
                return {id:counter.value,total:order.total};
            });
        }
    };
}

async function connect(uri, database, rows) {
    // Only accept Atlas SRV URLs. Never include the connection string in errors.
    if (!uri || !URL.canParse(uri)) throw new Error("Missing or invalid MONGODB_URI");
    const url = new URL(uri);
    if (url.protocol !== "mongodb+srv:" || !url.hostname.endsWith(".mongodb.net") ||
        !url.username || !url.password || url.port || url.hash ||
        [...url.searchParams.keys()].some(key=>!["appName","retryWrites","w"].includes(key)))
        throw new Error("Expected an Atlas SRV connection string");
    const {MongoClient} = require("mongodb");
    const client = new MongoClient(uri, {
        tls:true, maxPoolSize:5, serverSelectionTimeoutMS:10000, waitQueueTimeoutMS:5000
    });
    try {
        await client.connect();
        const store = mongoStore(client,database);
        await store.initialize(rows);
        return store;
    } catch {
        await client.close();
        throw new Error("Atlas initialization failed");
    }
}

module.exports = {connect,mongoStore};
