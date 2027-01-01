"use strict";

class OrderError extends Error {}

// Called inside the storage transaction with the authoritative product.
function addLine(order, product, id, quantity) {
    if (!product || !Number.isSafeInteger(product.stock) || product.stock < quantity ||
        !Number.isSafeInteger(product.price) || product.price < 0)
        throw new OrderError("A plant is unavailable in that quantity.");
    order.total += product.price * quantity;
    if (!Number.isSafeInteger(order.total)) throw new OrderError("Invalid order total.");
    order.items.push({id, name: product.name, price: product.price, quantity});
}

module.exports = {OrderError, addLine};
