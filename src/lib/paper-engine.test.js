"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

require("./paper-engine.js");
require("./backtest.js");

const engine = globalThis.MikuroPaperEngine;
const settings = { ...engine.defaults };

function arm(product = "BTC-USD", overrides = {}) {
  const state = engine.createState({ ...settings, ...overrides }, product);
  state.enabled = true;
  return state;
}

function quote(price, timestamp, productId = "BTC-USD") {
  return { productId, price, bid: price * 0.9999, ask: price * 1.0001, timestamp };
}

function feed(state, prices, start = 1_800_000_000_000) {
  return prices.map((price, index) => {
    const time = start + index * 30_000;
    return engine.step(state, quote(price, time), time);
  });
}

test("waits for fresh samples, ignores duplicates, and creates a bounded simulated fill", () => {
  const state = arm();
  const rising = Array.from({ length: 28 }, (_, index) => 100 + index * 0.2);
  const results = feed(state, rising);

  assert.equal(state.samples.length, rising.length);
  assert.equal(state.trades.length, 1);
  assert.equal(state.trades[0].side, "BUY");
  assert(state.quantity > 0);
  assert(state.cash >= 0);
  assert(results.some((result) => result.action === "buy"));

  const finalTime = 1_800_000_000_000 + (rising.length - 1) * 30_000;
  const duplicate = engine.step(state, quote(rising.at(-1), finalTime), finalTime);
  assert.equal(duplicate.action, "none");
  assert.equal(state.samples.length, rising.length);
  assert(engine.summary(state).equity > 0);
});

test("rejects stale market data and trips the maximum daily loss guard", () => {
  const state = arm();
  let time = 1_800_000_000_000;
  for (let index = 0; index < 28; index += 1) {
    const price = 100 + index * 0.2;
    engine.step(state, quote(price, time), time);
    time += 30_000;
  }
  assert(state.quantity > 0);

  const stale = engine.step(state, quote(103, time - 200_000), time);
  assert.equal(stale.action, "none");
  assert.equal(state.quantity > 0, true);

  const lossQuote = quote(88, time);
  const result = engine.step(state, lossQuote, time);
  assert.equal(result.action, "sell");
  assert.equal(state.halted, true);
  assert.equal(state.enabled, false);
  assert.equal(state.quantity, 0);
  assert.match(state.haltReason, /loss limit/);
});

test("emergency stop blocks future trades and flattens only with a fresh quote", () => {
  const state = arm();
  feed(state, Array.from({ length: 28 }, (_, index) => 100 + index * 0.2));
  assert(state.quantity > 0);
  const time = state.lastQuoteTime + 30_000;
  const result = engine.halt(state, quote(106, time), time);

  assert.equal(result.action, "sell");
  assert.equal(state.quantity, 0);
  assert.equal(state.halted, true);
  assert.equal(engine.step(state, quote(107, time + 30_000), time + 30_000).action, "none");
});

test("validates risk settings and retains an open position when the stop quote is stale", () => {
  assert.throws(() => engine.createState({ ...settings, exposurePct: 26 }, "BTC-USD"), /exposurePct/);
  const state = arm();
  feed(state, Array.from({ length: 28 }, (_, index) => 100 + index * 0.2));
  const result = engine.halt(state, quote(106, state.lastQuoteTime - 300_000), state.lastQuoteTime);

  assert.equal(result.action, "halt");
  assert(state.quantity > 0);
  assert.equal(state.halted, true);
});

test("warms and refits the experimental ML paper challenger using earlier snapshots", () => {
  const state = arm("BTC-USD", { strategy: "ml-challenger" });
  let time = 1_800_000_000_000;
  for (let index = 0; index < 61; index += 1) {
    const price = 100 + index * 0.02 + 2 * Math.sin(index / 4);
    engine.step(state, quote(price, time), time);
    time += 30_000;
  }
  assert.equal(state.signal, "warming");
  assert.equal(state.mlModel, null);

  for (let index = 61; index < 70; index += 1) {
    const price = 100 + index * 0.02 + 2 * Math.sin(index / 4);
    engine.step(state, quote(price, time), time);
    time += 30_000;
  }
  assert(Number.isFinite(state.modelProbability));
  assert(state.trainingRows >= 40);
  assert.equal(state.lastMlFitSamples, 62);
});

test("the 12-snapshot EMA uses the whole history, the same way as the 26-snapshot one", () => {
  const state = arm();
  const prices = Array.from({ length: 60 }, (_, index) => 100 + Math.sin(index / 4));
  feed(state, prices);
  const fullEma = (period) => prices.reduce((average, price, index) => (index ? average + (price - average) * (2 / (period + 1)) : price), 0);
  assert.ok(Math.abs(state.fastEma - fullEma(12)) < 1e-9);
  assert.ok(Math.abs(state.slowEma - fullEma(26)) < 1e-9);
});

test("the ML challenger keeps refitting after the sample history reaches its cap", () => {
  const prices = Array.from({ length: 2_100 }, (_, index) => 100 + Math.sin(index / 5) * 0.5);
  const fitsAt = [];
  let fits = 0;
  // No costs and wide limits, so the risk guards do not stop the run before the cap.
  const again = arm("BTC-USD", { strategy: "ml-challenger", feePct: 0, slippagePct: 0, maxDailyLossPct: 25, maxDrawdownPct: 50 });
  prices.forEach((price, index) => {
    const before = again.lastMlFitSamples;
    const time = 1_800_000_000_000 + index * 30_000;
    engine.step(again, quote(price, time), time);
    if (again.lastMlFitSamples !== before) { fits += 1; fitsAt.push(index + 1); }
  });
  assert.equal(again.samples.length, 2_000);
  assert.ok(fitsAt[fitsAt.length - 1] > 2_000, `last refit was at snapshot ${fitsAt[fitsAt.length - 1]}`);
  assert.ok(fits > 80);
});
