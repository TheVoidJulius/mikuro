"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

require("./stream.js");

const { parseTicker, reconnectDelay, subscribeMessage } = globalThis.MikuroStream;

test("parses a Coinbase ticker message", () => {
  const tick = parseTicker(JSON.stringify({
    type: "ticker", product_id: "BTC-USD", price: "60621.68", open_24h: "59292.03",
    best_bid: "60621.68", best_ask: "60621.69", volume_24h: "5066.2", time: "2026-11-30T00:30:00.123Z",
  }));

  assert.equal(tick.productId, "BTC-USD");
  assert.equal(tick.price, 60621.68);
  assert.equal(tick.ask, 60621.69);
  assert.equal(tick.time, Date.parse("2026-11-30T00:30:00.123Z"));
  assert(Math.abs(tick.change24hPct - (60621.68 / 59292.03 - 1) * 100) < 1e-9);
});

test("ignores non-ticker, malformed and unusable messages", () => {
  assert.equal(parseTicker("{not json"), null);
  assert.equal(parseTicker({ type: "subscriptions", channels: [] }), null);
  assert.equal(parseTicker({ type: "ticker", product_id: "BTC-USD", price: "0", time: "2026-11-30T00:00:00Z" }), null);
  assert.equal(parseTicker({ type: "ticker", product_id: "BTC-USD", price: "1", time: "not a date" }), null);
  const noOpen = parseTicker({ type: "ticker", product_id: "ETH-USD", price: "1", time: "2026-11-30T00:00:00Z" });
  assert.equal(noOpen.change24hPct, null);
  assert.equal(noOpen.bid, null);
});

test("backs off reconnects exponentially up to 30 seconds", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10].map(reconnectDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test("builds a ticker subscription", () => {
  assert.deepEqual(JSON.parse(subscribeMessage(["BTC-USD"])), { type: "subscribe", product_ids: ["BTC-USD"], channels: ["ticker"] });
});
