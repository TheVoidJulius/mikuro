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

test("trade-level stats reconcile with equity and position changes", () => {
  const result = globalThis.MikuroBacktest.run(makeCandles(), settings);

  for (const strategy of ["ema", "ml", "benchmark"]) {
    const metrics = result[strategy];
    const trades = result.trades[strategy];
    // Equity only moves while a trade is open, so trade P&L must add up to the total change.
    const tradePnl = trades.reduce((sum, trade) => sum + trade.pnl, 0);
    assert(Math.abs(tradePnl - (metrics.finalEquity - settings.initialCapital)) < 1e-6, strategy);
    assert.equal(metrics.trades, trades.length);
    assert.equal(metrics.positionChanges, trades.length * 2);
    const wins = trades.filter((trade) => trade.pnl > 0).length;
    assert.equal(metrics.winRatePct, trades.length ? (wins / trades.length) * 100 : 0);
    assert(metrics.timeInMarketPct >= 0 && metrics.timeInMarketPct <= 100);
    assert(Number.isFinite(metrics.annualizedSortino));
    for (const trade of trades) {
      assert(trade.exitTime >= trade.entryTime);
      assert(trade.bars >= 1);
    }
  }
});

test("buy-and-hold is one trade held for the whole test window", () => {
  const result = globalThis.MikuroBacktest.run(makeCandles(), settings);
  const [trade] = result.trades.benchmark;

  assert.equal(result.trades.benchmark.length, 1);
  assert.equal(result.benchmark.timeInMarketPct, 100);
  assert.equal(trade.bars, result.testBars - 1);
  assert.equal(trade.exitTime, result.testEnd);
});

test("profit factor is null when no trade lost money", () => {
  const rising = Array.from({ length: 200 }, (_, index) => {
    const open = 100 * 1.001 ** index;
    const close = open * 1.001;
    return { time: 1_700_000_000 + index * 3600, open, high: close, low: open, close };
  });
  const result = globalThis.MikuroBacktest.run(rising, { ...settings, granularity: 3600, feePct: 0, slippagePct: 0 });

  assert.equal(result.benchmark.winRatePct, 100);
  assert.equal(result.benchmark.profitFactor, null);
  assert.equal(result.benchmark.avgLossPct, 0);
});

test("every rule strategy runs and only uses data up to its decision candle", () => {
  const candles = makeCandles();
  for (const rule of Object.keys(globalThis.MikuroBacktest.rules)) {
    const result = globalThis.MikuroBacktest.run(candles, { ...settings, rule });
    assert(Number.isFinite(result.ema.totalReturnPct), rule);
    assert.equal(result.settings.rule, rule);

    // Adding future candles must not change any earlier decision.
    const full = globalThis.MikuroBacktest.ruleSignals(rule, candles, 100);
    for (const cut of [150, 220, 300]) {
      const partial = globalThis.MikuroBacktest.ruleSignals(rule, candles.slice(0, cut + 2), 100);
      assert.deepEqual(partial.slice(100, cut + 1), full.slice(100, cut + 1), `${rule} at ${cut}`);
    }
  }
});

test("mean-reversion and breakout rules actually trade on a swinging series", () => {
  const candles = makeCandles();
  for (const rule of ["rsi", "bollinger", "donchian"]) {
    const signals = globalThis.MikuroBacktest.ruleSignals(rule, candles, 30);
    assert(signals.some(Boolean), `${rule} never entered`);
    assert(!signals.slice(30, -1).every(Boolean), `${rule} never exited`);
  }
});

test("rejects unknown rule strategies", () => {
  assert.throws(() => globalThis.MikuroBacktest.run(makeCandles(), { ...settings, rule: "magic" }), /supported rule strategy/);
});

test("parameter sweep scores every grid cell and agrees with a normal backtest at the defaults", () => {
  const candles = makeCandles();
  const sweepable = Object.keys(globalThis.MikuroBacktest.rules).filter((rule) => globalThis.MikuroBacktest.ruleParams[rule].x);
  for (const rule of sweepable) {
    const result = globalThis.MikuroBacktest.sweep(candles, { ...settings, rule });
    const grid = globalThis.MikuroBacktest.ruleParams[rule];

    assert.equal(result.cells.length, grid.x.values.length * grid.y.values.length, rule);
    const valid = result.cells.filter((cell) => cell.valid);
    assert.equal(result.combinations, valid.length);
    for (const cell of valid) {
      assert(Number.isFinite(cell.trainReturnPct) && Number.isFinite(cell.testReturnPct), `${rule} ${cell.x}/${cell.y}`);
    }
    // Best is chosen on training data only.
    assert.equal(result.best.trainReturnPct, Math.max(...valid.map((cell) => cell.trainReturnPct)));
    assert(result.bestTestRank >= 1 && result.bestTestRank <= valid.length);

    const normal = globalThis.MikuroBacktest.run(candles, { ...settings, rule });
    assert(Math.abs(result.defaults.testReturnPct - normal.ema.totalReturnPct) < 1e-9, `${rule} defaults mismatch`);
  }
});

test("sweep skips impossible combinations", () => {
  const result = globalThis.MikuroBacktest.sweep(makeCandles(), { ...settings, rule: "ema" });
  const impossible = result.cells.filter((cell) => !cell.valid);
  assert(impossible.length > 0);
  assert(impossible.every((cell) => cell.x >= cell.y));
});

const B = () => globalThis.MikuroBacktest;

test("a block rule can rebuild the built-in RSI dip rule exactly", () => {
  const candles = makeCandles();
  const builtIn = B().ruleSignals("rsi", candles, 30);
  const custom = B().ruleSignals("custom", candles, 30, {
    buy: [{ kind: "rsi", period: 14, op: "below", value: 30 }],
    sell: [{ kind: "rsi", period: 14, op: "above", value: 55 }],
  });
  assert.deepEqual(custom, builtIn);
});

test("a block rule can rebuild the EMA trend rule once both averages exist", () => {
  const candles = makeCandles();
  const builtIn = B().ruleSignals("ema", candles, 30);
  const custom = B().ruleSignals("custom", candles, 30, {
    buy: [{ kind: "ma_cross", fast: 12, slow: 26, op: "above" }],
    sell: [{ kind: "ma_cross", fast: 12, slow: 26, op: "below" }],
  });
  assert.deepEqual(custom.slice(30, -1), builtIn.slice(30, -1));
});

test("take profit and stop loss close a position at the right moves", () => {
  const prices = [100, 100, 100, 100, 112, 112, 100, 100, 85, 85];
  const candles = prices.map((close, index) => ({ time: index, open: close, high: close, low: close, close }));
  const signals = B().ruleSignals("custom", candles, 0, {
    buy: [{ kind: "change", lookback: 1, op: "below", value: 1 }],
    sell: [{ kind: "take_profit", value: 10 }, { kind: "stop_loss", value: 10 }],
  });
  // Buys at 1 (needs one candle of history), takes profit at 4 (+12%), buys at 5 (112),
  // stops out at 6 (100 is >10% below 112), buys at 7, stops out at 8 (85 is >10% below 100).
  assert.deepEqual(signals, [0, 1, 1, 1, 0, 1, 0, 1, 0, 0]);
});

test("block rules are validated with plain-words errors", () => {
  assert.throws(() => B().validateCustomRule({ buy: [], sell: [{ kind: "stop_loss", value: 5 }] }), /at least one buy block/);
  assert.throws(() => B().validateCustomRule({ buy: [{ kind: "take_profit", value: 5 }], sell: [{ kind: "stop_loss", value: 5 }] }), /only makes sense as a sell block/);
  assert.throws(() => B().validateCustomRule({ buy: [{ kind: "rsi", period: 14, op: "sideways", value: 30 }], sell: [{ kind: "stop_loss", value: 5 }] }), /above or below/);
  assert.throws(() => B().validateCustomRule({ buy: [{ kind: "ma_cross", fast: 50, slow: 20, op: "above" }], sell: [{ kind: "stop_loss", value: 5 }] }), /fast average must be shorter/);
  assert.throws(() => B().validateCustomRule({ buy: [{ kind: "magic" }], sell: [{ kind: "stop_loss", value: 5 }] }), /isn't a type/);
  assert.throws(() => B().sweep(makeCandles(), { ...settings, rule: "custom" }), /built-in ideas/);
});

test("a block rule runs through a full backtest like any other rule", () => {
  const result = B().run(makeCandles(), { ...settings, rule: "custom" });
  assert(Number.isFinite(result.ema.totalReturnPct));
});

test("a backtest uses the custom rule's own blocks, not the defaults", () => {
  const candles = makeCandles();
  const never = B().run(candles, { ...settings, rule: "custom", params: { buy: [{ kind: "rsi", period: 14, op: "below", value: 1 }], sell: [{ kind: "stop_loss", value: 5 }] } });
  const often = B().run(candles, { ...settings, rule: "custom", params: { buy: [{ kind: "rsi", period: 14, op: "below", value: 70 }], sell: [{ kind: "rsi", period: 14, op: "above", value: 72 }] } });
  assert.equal(never.ema.trades, 0);
  assert(often.ema.trades > 0);
});

test("a partial-exposure trade holds the coins it bought instead of rebalancing every candle", () => {
  const candles = makeCandles();
  const result = globalThis.MikuroBacktest.run(candles, settings);
  const split = Math.floor((candles.length * 70) / 100);
  const exposure = settings.exposurePct / 100;
  const cost = (settings.feePct + settings.slippagePct) / 100;
  const entry = candles[split + 1].open;
  const exit = candles[candles.length - 1].close;
  const coins = (settings.initialCapital * exposure) / entry;
  const expected = settings.initialCapital * (1 - exposure * (1 + cost)) + coins * exit * (1 - cost);
  assert.ok(Math.abs(result.benchmark.finalEquity - expected) < 1e-6, `${result.benchmark.finalEquity} vs ${expected}`);
});
