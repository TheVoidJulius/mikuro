"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

require("./backtest.js");

const settings = {
  granularity: 21_600,
  initialCapital: 10_000,
  exposurePct: 25,
  feePct: 0.6,
  slippagePct: 0.1,
};

function makeCandles(count = 360) {
  return Array.from({ length: count }, (_, index) => {
    const priceAt = (offset) => 100 * Math.exp(0.0002 * offset + 0.04 * Math.sin(offset / 11) + 0.01 * Math.cos(offset / 3));
    const open = priceAt(Math.max(index - 1, 0));
    const close = priceAt(index);
    return {
      time: 1_700_000_000 + index * settings.granularity,
      open,
      high: Math.max(open, close) * 1.002,
      low: Math.min(open, close) * 0.998,
      close,
    };
  });
}

test("runs chronological out-of-sample comparisons with finite metrics", () => {
  const result = globalThis.MikuroBacktest.run(makeCandles(), settings);

  assert.equal(result.candles, 360);
  assert.equal(result.trainingBars, 252);
  assert.equal(result.testBars, 108);
  assert.equal(result.modelFits, 5);
  for (const strategy of ["ema", "ml", "benchmark"]) {
    assert(Number.isFinite(result[strategy].totalReturnPct));
    assert(Number.isFinite(result[strategy].maxDrawdownPct));
    assert(Number.isFinite(result[strategy].annualizedSharpe));
    assert.equal(result.curves[strategy].length, result.testBars);
  }
});

test("includes costs in strategy equity", () => {
  const noCost = globalThis.MikuroBacktest.run(makeCandles(), { ...settings, feePct: 0, slippagePct: 0 });
  const withCost = globalThis.MikuroBacktest.run(makeCandles(), settings);

  for (const strategy of ["ema", "ml", "benchmark"]) {
    assert(withCost[strategy].finalEquity <= noCost[strategy].finalEquity);
  }
});

test("rejects short histories and invalid candles", () => {
  assert.throws(() => globalThis.MikuroBacktest.run(makeCandles(80), settings), /At least 90 valid candles/);
  const invalid = makeCandles();
  invalid[10].low = invalid[10].high + 1;
  assert.throws(() => globalThis.MikuroBacktest.run(invalid, settings), /invalid or out-of-order OHLC/);
});

test("runs four expanding walk-forward folds without reusing test return intervals", () => {
  const candles = makeCandles();
  const result = globalThis.MikuroBacktest.runWalkForward(candles, settings);

  assert.equal(result.foldCount, 4);
  assert.equal(result.folds.length, 4);
  assert.equal(result.folds[0].trainingBars, 252);
  assert.equal(result.folds[0].testStart, candles[252].time);
  assert.equal(result.folds.at(-1).testEnd, candles.at(-1).time);
  result.folds.forEach((fold, index) => {
    assert(fold.testBars > 0);
    for (const strategy of ["ema", "ml", "benchmark"]) {
      assert(Number.isFinite(fold[strategy].totalReturnPct));
      assert(Number.isFinite(fold[strategy].maxDrawdownPct));
    }
    if (index > 0) assert.equal(fold.testStart, result.folds[index - 1].testEnd);
  });
  for (const strategy of ["ema", "ml", "benchmark"]) {
    assert.equal(result.summary[strategy].folds, 4);
    assert(Number.isFinite(result.summary[strategy].returnStdDevPct));
  }
});

test("rejects unsupported walk-forward fold counts", () => {
  assert.throws(() => globalThis.MikuroBacktest.runWalkForward(makeCandles(), settings, 1), /2 to 8 folds/);
  assert.throws(() => globalThis.MikuroBacktest.runWalkForward(makeCandles(), settings, 9), /2 to 8 folds/);
});

test("ML paper model fitting ignores observations at and after its decision point", () => {
  const original = makeCandles();
  const changedFuture = makeCandles();
  changedFuture.slice(252).forEach((candle) => {
    candle.open *= 1.7;
    candle.high *= 1.7;
    candle.low *= 1.7;
    candle.close *= 1.7;
  });
  const left = globalThis.MikuroBacktest.trainMlModel(original, 252);
  const right = globalThis.MikuroBacktest.trainMlModel(changedFuture, 252);

  assert.deepEqual(left, right);
  const probability = globalThis.MikuroBacktest.predictMlProbability(left.model, original, 252);
  assert(probability >= 0 && probability <= 1);
});
