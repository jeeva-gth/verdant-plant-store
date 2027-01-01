"use strict";
const {createHash, timingSafeEqual} = require("node:crypto");

function digest(text) {
    return createHash("sha256").update(text, "utf8").digest();
}

// Keep the raw environment value out of the returned settings.
function configure(value) {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(value))
        throw new Error("DEMO_GATEWAY_SECRET is missing or invalid");
    return digest(value);
}

function accepts(headers, expected) {
    const values = headers["x-verdant-gateway"];
    return Buffer.isBuffer(expected) && expected.length === 32 &&
        Array.isArray(values) && values.length === 1 &&
        typeof values[0] === "string" && values[0].length <= 128 &&
        timingSafeEqual(digest(values[0]), expected);
}

module.exports = {configure, accepts};
