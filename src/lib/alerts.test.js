"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

require("./alerts.js");

const { create, evaluate, isValid } = globalThis.MikuroAlerts;

test("fires an above alert once the price reaches the target, and only once", () => {
  const alert = create("BTC-USD", "above", 70_000, 0);
  let result = evaluate([alert], { "BTC-USD": 69_999 }, 1_000);
  assert.equal(result.fired.length, 0);

  result = evaluate(result.alerts, { "BTC-USD": 70_000 }, 2_000);
  assert.equal(result.fired.length, 1);
  assert.equal(result.fired[0].triggeredPrice, 70_000);
  assert.equal(result.alerts[0].triggeredAt, new Date(2_000).toISOString());

  result = evaluate(result.alerts, { "BTC-USD": 71_000 }, 3_000);
  assert.equal(result.fired.length, 0);
});

test("below alerts fire at or under the target and ignore other markets", () => {
  const alerts = [create("ETH-USD", "below", 1_500, 0), create("SOL-USD", "below", 50, 0)];
  const { fired, alerts: next } = evaluate(alerts, { "ETH-USD": 1_499.5, "BTC-USD": 1 }, 1_000);

  assert.deepEqual(fired.map((alert) => alert.productId), ["ETH-USD"]);
  assert.equal(next[1].triggeredAt, null);
});

test("skips markets with no usable quote", () => {
  const alert = create("ADA-USD", "below", 1, 0);
  assert.equal(evaluate([alert], { "ADA-USD": Number.NaN }).fired.length, 0);
  assert.equal(evaluate([alert], {}).fired.length, 0);
});

test("validates new and stored alerts", () => {
  assert.throws(() => create("BTC-EUR", "above", 1), /Coinbase USD market/);
  assert.throws(() => create("BTC-USD", "sideways", 1), /above or below/);
  assert.throws(() => create("BTC-USD", "above", 0), /greater than zero/);
  assert(isValid(create("BTC-USD", "above", 1)));
  assert(!isValid({ id: "x", productId: "BTC-USD", direction: "above", price: -1, createdAt: "", triggeredAt: null }));
});
