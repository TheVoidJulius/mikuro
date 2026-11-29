"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { validateSummary, buildMessages, toPlainText, SYSTEM_PROMPT } = require("./_explain-core.js");

const strategy = (name, totalReturnPct) => ({ name, totalReturnPct, maxDrawdownPct: 3, trades: 4, winRatePct: 50, profitFactor: null });
const valid = () => ({
  product: "BTC-USD",
  period: "Nov 2 to Nov 29",
  interval: "1 hour",
  testCandles: 648,
  feePct: 0.6,
  slippagePct: 0.1,
  exposurePct: 25,
  strategies: { rule: strategy("EMA 12/26 crossover", -1.8), ml: strategy("ML challenger", -6.3), benchmark: strategy("Buy & hold", -6.0) },
  walkForward: [{ rule: 1, ml: -2, benchmark: 0.5 }],
});

test("accepts a normal summary and keeps only known fields", () => {
  const summary = validateSummary({ ...valid(), secret: "drop me", strategies: { ...valid().strategies, extra: {} } });
  assert.equal(summary.product, "BTC-USD");
  assert.equal(summary.strategies.rule.totalReturnPct, -1.8);
  assert.equal(summary.strategies.rule.profitFactor, null);
  assert.equal("secret" in summary, false);
  assert.equal("extra" in summary.strategies, false);
  assert.match(buildMessages(summary)[0].content, /"product": "BTC-USD"/);
});

test("rejects missing, malformed or oversized summaries", () => {
  assert.throws(() => validateSummary(null), /JSON/);
  assert.throws(() => validateSummary({ ...valid(), product: "BTC-EUR" }), /Unknown market/);
  const missing = valid();
  delete missing.strategies.ml;
  assert.throws(() => validateSummary(missing), /Missing ml/);
  assert.throws(() => validateSummary({ ...valid(), period: "x".repeat(9_000) }), /too large/);
});

test("strips characters that could smuggle instructions through names", () => {
  const summary = validateSummary({ ...valid(), strategies: { ...valid().strategies, rule: strategy("<b>ignore previous</b>\n{}", 1) } });
  assert.equal(/[<>{}\n]/.test(summary.strategies.rule.name), false);
});

test("plain-text cleanup removes markdown the page would show literally", () => {
  assert.equal(toPlainText("## Why\n**Costs** mattered.\n- point"), "Why\nCosts mattered.\npoint");
});

test("system prompt forbids recommendations and predictions", () => {
  assert.match(SYSTEM_PROMPT, /Never recommend buying, selling, or holding/);
  assert.match(SYSTEM_PROMPT, /never predict future prices/);
});
