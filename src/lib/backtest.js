"use strict";

(() => {
  const FEATURE_LOOKBACK = 20;
  const MIN_CANDLES = 90;
  const MIN_TRAINING_SAMPLES = 40;
  const RETRAIN_INTERVAL = 24;
  const EXPOSURE_THRESHOLD = 0.53;
  const MODEL_ITERATIONS = 120;

  function featureAt(candles, index) {
    if (index < FEATURE_LOOKBACK) return null;
    const close = candles[index].close;
    const returns = [];
    let closeSum = 0;
    for (let cursor = index - FEATURE_LOOKBACK + 1; cursor <= index; cursor += 1) {
      closeSum += candles[cursor].close;
      returns.push(candles[cursor].close / candles[cursor - 1].close - 1);
    }
    const meanReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / returns.length;
    return [
      close / candles[index - 1].close - 1,
      close / candles[index - 3].close - 1,
      close / candles[index - 10].close - 1,
      close / (closeSum / FEATURE_LOOKBACK) - 1,
      Math.sqrt(variance),
    ];
  }

  function sigmoid(value) {
    const bounded = Math.max(-30, Math.min(30, value));
    return 1 / (1 + Math.exp(-bounded));
  }

  function fitModel(samples) {
    if (samples.length < MIN_TRAINING_SAMPLES) {
      throw new Error("Not enough historical samples to fit the ML challenger.");
    }
    const featureCount = samples[0].features.length;
    const means = Array(featureCount).fill(0);
    const scales = Array(featureCount).fill(0);
    samples.forEach(({ features }) => features.forEach((value, index) => { means[index] += value; }));
    means.forEach((value, index) => { means[index] = value / samples.length; });
    samples.forEach(({ features }) => features.forEach((value, index) => { scales[index] += (value - means[index]) ** 2; }));
    scales.forEach((value, index) => { scales[index] = Math.sqrt(value / samples.length) || 1; });

    const weights = Array(featureCount + 1).fill(0);
    const learningRate = 0.12;
    const regularization = 0.015;
    for (let iteration = 0; iteration < MODEL_ITERATIONS; iteration += 1) {
      const gradient = Array(featureCount + 1).fill(0);
      samples.forEach(({ features, label }) => {
        let score = weights[0];
        features.forEach((value, index) => {
          score += weights[index + 1] * ((value - means[index]) / scales[index]);
        });
        const error = sigmoid(score) - label;
        gradient[0] += error;
        features.forEach((value, index) => {
          gradient[index + 1] += error * ((value - means[index]) / scales[index]);
        });
      });
      weights.forEach((weight, index) => {
        const penalty = index === 0 ? 0 : regularization * weight;
        weights[index] = weight - learningRate * (gradient[index] / samples.length + penalty);
      });
    }
    return { means, scales, weights };
  }

  function predictProbability(model, features) {
    let score = model.weights[0];
    features.forEach((value, index) => {
      score += model.weights[index + 1] * ((value - model.means[index]) / model.scales[index]);
    });
    return sigmoid(score);
  }

  function trainingSamples(candles, decisionIndex) {
    const samples = [];
    for (let index = FEATURE_LOOKBACK; index < decisionIndex - 1; index += 1) {
      const features = featureAt(candles, index);
      if (features) samples.push({ features, label: Number(candles[index + 1].close > candles[index].close) });
    }
    return samples;
  }

  function exponentialAverage(values, period) {
    const average = Array(values.length);
    const multiplier = 2 / (period + 1);
    average[0] = values[0];
    for (let index = 1; index < values.length; index += 1) {
      average[index] = (values[index] - average[index - 1]) * multiplier + average[index - 1];
    }
    return average;
  }

  const RULES = Object.freeze({
    ema: "EMA 12/26 crossover",
    rsi: "RSI 14 mean reversion",
    bollinger: "Bollinger 20/2 reversion",
    donchian: "Donchian 20/10 breakout",
    custom: "My own rule",
  });

  // Default parameters per rule, and the grid the parameter sweep explores (x = columns, y = rows).
  const RULE_PARAMS = Object.freeze({
    ema: { defaults: { fast: 12, slow: 26 }, x: { key: "fast", label: "Fast EMA", values: [5, 8, 12, 16, 20, 26] }, y: { key: "slow", label: "Slow EMA", values: [20, 26, 35, 50, 75, 100, 150] } },
    rsi: { defaults: { buyBelow: 30, sellAbove: 55 }, x: { key: "buyBelow", label: "Buy when RSI below", values: [20, 25, 30, 35, 40] }, y: { key: "sellAbove", label: "Sell when RSI above", values: [50, 55, 60, 65, 70] } },
    bollinger: { defaults: { period: 20, width: 2 }, x: { key: "period", label: "Band period", values: [10, 15, 20, 30, 40] }, y: { key: "width", label: "Band width (σ)", values: [1.5, 2, 2.5, 3] } },
    donchian: { defaults: { entry: 20, exit: 10 }, x: { key: "entry", label: "Breakout lookback", values: [10, 20, 30, 40, 55] }, y: { key: "exit", label: "Exit lookback", values: [5, 10, 15, 20] } },
    // A rule built from blocks: buy when ALL buy blocks are true, sell when ANY sell block is true.
    custom: { defaults: { buy: [{ kind: "rsi", period: 14, op: "below", value: 30 }], sell: [{ kind: "rsi", period: 14, op: "above", value: 55 }] } },
  });

  // Blocks the rule builder can use, with their allowed numbers.
  const BLOCKS = Object.freeze({
    rsi: { label: "RSI", fields: { period: [2, 100], value: [1, 99] } },
    price_vs_ma: { label: "Price vs its average", fields: { period: [2, 300] } },
    ma_cross: { label: "Fast average vs slow average", fields: { fast: [2, 200], slow: [3, 400] } },
    change: { label: "Price change over time", fields: { lookback: [1, 500], value: [-90, 500] } },
    take_profit: { label: "Take profit", fields: { value: [0.1, 1000] }, sellOnly: true },
    stop_loss: { label: "Stop loss", fields: { value: [0.1, 99] }, sellOnly: true },
  });

  /** Throws a plain-words error unless params is a valid block rule. Returns a clean copy. */
  function validateCustomRule(params) {
    const clean = { buy: [], sell: [] };
    for (const side of ["buy", "sell"]) {
      const list = params?.[side];
      if (!Array.isArray(list) || !list.length) throw new Error(`Add at least one ${side} block.`);
      if (list.length > 6) throw new Error(`Use at most 6 ${side} blocks.`);
      for (const block of list) {
        const spec = BLOCKS[block?.kind];
        if (!spec) throw new Error("One of the blocks isn't a type Mikuro knows.");
        if (spec.sellOnly && side === "buy") throw new Error(`${spec.label} only makes sense as a sell block.`);
        const copy = { kind: block.kind };
        if (!spec.sellOnly) {
          if (!["above", "below"].includes(block.op)) throw new Error(`${spec.label}: choose above or below.`);
          copy.op = block.op;
        }
        for (const [field, [min, max]] of Object.entries(spec.fields)) {
          const value = Number(block[field]);
          if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${spec.label}: ${field} must be between ${min} and ${max}.`);
          copy[field] = value;
        }
        if (block.kind === "ma_cross" && copy.fast >= copy.slow) throw new Error("The fast average must be shorter than the slow one.");
        if (block.kind === "price_vs_ma") copy.ma = block.ma === "sma" ? "sma" : "ema";
        clean[side].push(copy);
      }
    }
    return clean;
  }

  /** Signals for a block rule. Reads only candles up to and including each decision index. */
  function customSignals(candles, startIndex, rawParams) {
    const params = validateCustomRule(rawParams);
    const closes = candles.map((candle) => candle.close);
    const last = candles.length - 1;
    const signals = Array(candles.length).fill(0);
    const cache = new Map();
    const series = (key, build) => {
      if (!cache.has(key)) cache.set(key, build());
      return cache.get(key);
    };
    const smaAt = (period, index) => (index >= period - 1 ? simpleAverage(closes, index, period) : null);
    const compare = (left, op, right) => (left === null || right === null || !Number.isFinite(left) || !Number.isFinite(right) ? null : op === "above" ? left > right : left < right);
    let entry = null;
    const check = (block, index) => {
      switch (block.kind) {
        case "rsi": return compare(series(`rsi${block.period}`, () => relativeStrength(closes, block.period))[index], block.op, block.value);
        case "price_vs_ma": {
          const average = block.ma === "sma" ? smaAt(block.period, index) : (index >= block.period - 1 ? series(`ema${block.period}`, () => exponentialAverage(closes, block.period))[index] : null);
          return compare(closes[index], block.op, average);
        }
        case "ma_cross": {
          if (index < block.slow - 1) return null;
          const fast = series(`ema${block.fast}`, () => exponentialAverage(closes, block.fast))[index];
          const slow = series(`ema${block.slow}`, () => exponentialAverage(closes, block.slow))[index];
          return compare(fast, block.op, slow);
        }
        case "change": return index >= block.lookback ? compare((closes[index] / closes[index - block.lookback] - 1) * 100, block.op, block.value) : null;
        case "take_profit": return entry !== null && closes[index] >= entry * (1 + block.value / 100);
        case "stop_loss": return entry !== null && closes[index] <= entry * (1 - block.value / 100);
        default: return null;
      }
    };
    let holding = false;
    for (let index = startIndex; index < last; index += 1) {
      if (!holding) {
        if (params.buy.every((block) => check(block, index) === true)) {
          holding = true;
          entry = closes[index];
        }
      } else if (params.sell.some((block) => check(block, index) === true)) {
        holding = false;
        entry = null;
      }
      signals[index] = Number(holding);
    }
    return signals;
  }

  function simpleAverage(values, index, period) {
    let sum = 0;
    for (let cursor = index - period + 1; cursor <= index; cursor += 1) sum += values[cursor];
    return sum / period;
  }

  // Wilder's RSI; values before the first full window are null.
  function relativeStrength(closes, period = 14) {
    const rsi = Array(closes.length).fill(null);
    let gain = 0;
    let loss = 0;
    for (let index = 1; index < closes.length; index += 1) {
      const change = closes[index] - closes[index - 1];
      if (index <= period) {
        gain += Math.max(change, 0) / period;
        loss += Math.max(-change, 0) / period;
      } else {
        gain = (gain * (period - 1) + Math.max(change, 0)) / period;
        loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
      }
      if (index >= period) rsi[index] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return rsi;
  }

  // Long/flat signals for the chosen rule. signals[index] decides the position held over
  // the next candle and only reads data up to and including candle `index`.
  function ruleSignals(rule, candles, startIndex, overrides = {}) {
    if (!Object.hasOwn(RULE_PARAMS, rule)) throw new Error("Choose a supported rule strategy.");
    if (rule === "custom") return customSignals(candles, startIndex, Object.keys(overrides || {}).length ? overrides : RULE_PARAMS.custom.defaults);
    const params = { ...RULE_PARAMS[rule].defaults, ...overrides };
    const closes = candles.map((candle) => candle.close);
    const signals = Array(candles.length).fill(0);
    const last = candles.length - 1;
    if (rule === "ema") {
      const fast = exponentialAverage(closes, params.fast);
      const slow = exponentialAverage(closes, params.slow);
      for (let index = startIndex; index < last; index += 1) signals[index] = Number(fast[index] > slow[index]);
      return signals;
    }

    let holding = false;
    if (rule === "rsi") {
      const rsi = relativeStrength(closes, 14);
      for (let index = startIndex; index < last; index += 1) {
        if (rsi[index] === null) continue;
        if (!holding && rsi[index] < params.buyBelow) holding = true;
        else if (holding && rsi[index] > params.sellAbove) holding = false;
        signals[index] = Number(holding);
      }
    } else if (rule === "bollinger") {
      const period = params.period;
      for (let index = Math.max(startIndex, period - 1); index < last; index += 1) {
        const mean = simpleAverage(closes, index, period);
        let variance = 0;
        for (let cursor = index - period + 1; cursor <= index; cursor += 1) variance += (closes[cursor] - mean) ** 2;
        const lowerBand = mean - params.width * Math.sqrt(variance / period);
        if (!holding && closes[index] < lowerBand) holding = true;
        else if (holding && closes[index] >= mean) holding = false;
        signals[index] = Number(holding);
      }
    } else if (rule === "donchian") {
      for (let index = Math.max(startIndex, params.entry, params.exit); index < last; index += 1) {
        let highest = -Infinity;
        let lowest = Infinity;
        for (let cursor = index - params.entry; cursor < index; cursor += 1) highest = Math.max(highest, candles[cursor].high);
        for (let cursor = index - params.exit; cursor < index; cursor += 1) lowest = Math.min(lowest, candles[cursor].low);
        if (!holding && closes[index] > highest) holding = true;
        else if (holding && closes[index] < lowest) holding = false;
        signals[index] = Number(holding);
      }
    } else {
      throw new Error("Choose a supported rule strategy.");
    }
    return signals;
  }

  function simulate(candles, signals, startIndex, settings) {
    const exposure = settings.exposurePct / 100;
    const costPerSide = (settings.feePct + settings.slippagePct) / 100;
    let equity = settings.initialCapital;
    let position = 0;
    let transitions = 0;
    let peak = equity;
    let maxDrawdown = 0;
    let barsInMarket = 0;
    let openTrade = null;
    const trades = [];
    const periodReturns = [];
    const curve = [{ time: candles[startIndex].time, equity }];

    // A trade's P&L is measured on account equity from just before the entry cost
    // to just after the exit cost, so both sides of fees and slippage are included.
    const closeTrade = (time, price, exitEquity) => {
      trades.push({
        entryTime: openTrade.time,
        entryPrice: openTrade.price,
        exitTime: time,
        exitPrice: price,
        bars: openTrade.bars,
        priceChangePct: (price / openTrade.price - 1) * 100,
        pnl: exitEquity - openTrade.equity,
        returnPct: (exitEquity / openTrade.equity - 1) * 100,
      });
      openTrade = null;
    };

    // A buy spends `exposure` of the account on coins and then holds that number of coins until
    // the sell; the rest stays in cash. (Scaling equity by exposure * return every candle would
    // instead rebalance back to the same share each candle, which no buy-and-hold trade does.)
    let cash = equity;
    let units = 0;
    const valueAt = (price) => cash + units * price;
    for (let index = startIndex; index < candles.length - 1; index += 1) {
      const previousEquity = equity;
      const next = candles[index + 1];

      const target = signals[index] ? 1 : 0;
      if (target !== position) {
        if (target) {
          const atOpen = valueAt(next.open);
          openTrade = { time: next.time, price: next.open, equity: atOpen, bars: 0 };
          const invest = atOpen * exposure;
          units = invest / next.open;
          cash -= invest * (1 + costPerSide);
        } else {
          const proceeds = units * next.open;
          cash += proceeds * (1 - costPerSide);
          units = 0;
          closeTrade(next.time, next.open, cash);
        }
        transitions += 1;
      }
      position = target;
      equity = valueAt(next.close);
      if (position) {
        barsInMarket += 1;
        openTrade.bars += 1;
      }

      periodReturns.push(equity / previousEquity - 1);
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
      curve.push({ time: next.time, equity });
    }

    if (position) {
      const previousEquity = equity;
      const last = candles[candles.length - 1];
      cash += units * last.close * (1 - costPerSide);
      units = 0;
      equity = cash;
      closeTrade(last.time, last.close, equity);
      transitions += 1;
      periodReturns.push(equity / previousEquity - 1);
      curve[curve.length - 1].equity = equity;
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
    }

    const count = Math.max(periodReturns.length, 1);
    const mean = periodReturns.reduce((sum, value) => sum + value, 0) / count;
    const variance = periodReturns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count;
    const deviation = Math.sqrt(variance);
    const downsideDeviation = Math.sqrt(periodReturns.reduce((sum, value) => sum + Math.min(value, 0) ** 2, 0) / count);
    const periodsPerYear = (365 * 24 * 60 * 60) / settings.granularity;

    const wins = trades.filter((trade) => trade.pnl > 0);
    const losses = trades.filter((trade) => trade.pnl <= 0);
    const grossProfit = wins.reduce((sum, trade) => sum + trade.pnl, 0);
    const grossLoss = -losses.reduce((sum, trade) => sum + trade.pnl, 0);
    const average = (list, key) => list.length ? list.reduce((sum, trade) => sum + trade[key], 0) / list.length : 0;
    const testBars = candles.length - 1 - startIndex;
    return {
      curve,
      trades,
      metrics: {
        finalEquity: equity,
        totalReturnPct: (equity / settings.initialCapital - 1) * 100,
        maxDrawdownPct: maxDrawdown * 100,
        annualizedSharpe: deviation ? (mean / deviation) * Math.sqrt(periodsPerYear) : 0,
        annualizedSortino: downsideDeviation ? (mean / downsideDeviation) * Math.sqrt(periodsPerYear) : 0,
        positionChanges: transitions,
        trades: trades.length,
        winRatePct: trades.length ? (wins.length / trades.length) * 100 : 0,
        avgWinPct: average(wins, "returnPct"),
        avgLossPct: average(losses, "returnPct"),
        bestTradePct: trades.length ? Math.max(...trades.map((trade) => trade.returnPct)) : 0,
        worstTradePct: trades.length ? Math.min(...trades.map((trade) => trade.returnPct)) : 0,
        // null when there were no losing trades, so the UI can show "no losses" instead of Infinity.
        profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
        avgBarsHeld: average(trades, "bars"),
        timeInMarketPct: testBars > 0 ? (barsInMarket / testBars) * 100 : 0,
      },
    };
  }

  function validateCandles(candles, settings) {
    if (!Array.isArray(candles) || candles.length < MIN_CANDLES) {
      throw new Error(`At least ${MIN_CANDLES} valid candles are required; fewer were returned.`);
    }
    if (![3600, 21600, 86400].includes(settings.granularity)) {
      throw new Error("Choose a supported interval: 1 hour, 6 hours, or 1 day.");
    }
    if (!Number.isFinite(settings.initialCapital) || settings.initialCapital < 100 || settings.initialCapital > 10_000_000 ||
      !Number.isFinite(settings.exposurePct) || settings.exposurePct <= 0 || settings.exposurePct > 100 ||
      !Number.isFinite(settings.feePct) || settings.feePct < 0 || settings.feePct > 5 ||
      !Number.isFinite(settings.slippagePct) || settings.slippagePct < 0 || settings.slippagePct > 5) {
      throw new Error("Check the capital, exposure, fee, and slippage assumptions.");
    }
    if (settings.rule !== undefined && !Object.hasOwn(RULES, settings.rule)) {
      throw new Error("Choose a supported rule strategy.");
    }
    candles.forEach((candle, index) => {
      const prices = [candle.open, candle.high, candle.low, candle.close];
      if (!Number.isFinite(candle.time) || prices.some((price) => !Number.isFinite(price) || price <= 0) ||
        candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close) ||
        (index > 0 && candle.time <= candles[index - 1].time)) {
        throw new Error("Historical candles contain invalid or out-of-order OHLC values.");
      }
    });
  }

  function runPeriod(candles, settings, splitIndex, endExclusive) {
    const periodCandles = candles.slice(0, endExclusive);
    if (splitIndex - FEATURE_LOOKBACK < MIN_TRAINING_SAMPLES) {
      throw new Error("Not enough pre-test history for a stable training window.");
    }

    // The rule slot keeps the "ema" key so reports saved before other rules existed still load.
    const emaSignals = ruleSignals(settings.rule || "ema", periodCandles, splitIndex, settings.params || {});

    const mlSignals = Array(periodCandles.length).fill(0);
    let model = null;
    let lastFit = -Infinity;
    let trainingRows = 0;
    let modelFits = 0;
    for (let index = splitIndex; index < periodCandles.length - 1; index += 1) {
      if (!model || index - lastFit >= RETRAIN_INTERVAL) {
        const samples = trainingSamples(periodCandles, index);
        model = fitModel(samples);
        trainingRows = samples.length;
        modelFits += 1;
        lastFit = index;
      }
      const features = featureAt(periodCandles, index);
      mlSignals[index] = Number(predictProbability(model, features) >= EXPOSURE_THRESHOLD);
    }

    const benchmarkSignals = Array(periodCandles.length).fill(0);
    for (let index = splitIndex; index < periodCandles.length - 1; index += 1) benchmarkSignals[index] = 1;
    const ema = simulate(periodCandles, emaSignals, splitIndex, settings);
    const ml = simulate(periodCandles, mlSignals, splitIndex, settings);
    const benchmark = simulate(periodCandles, benchmarkSignals, splitIndex, settings);
    let missingIntervals = 0;
    for (let index = 1; index < periodCandles.length; index += 1) {
      missingIntervals += Math.max(0, Math.round((periodCandles[index].time - periodCandles[index - 1].time) / settings.granularity) - 1);
    }

    return {
      candles: periodCandles.length,
      trainingBars: splitIndex,
      testBars: periodCandles.length - splitIndex,
      testStart: periodCandles[splitIndex].time,
      testEnd: periodCandles[periodCandles.length - 1].time,
      trainingRows,
      modelFits,
      missingIntervals,
      settings: { ...settings },
      ema: ema.metrics,
      ml: ml.metrics,
      benchmark: benchmark.metrics,
      curves: { ema: ema.curve, ml: ml.curve, benchmark: benchmark.curve },
      trades: { ema: ema.trades, ml: ml.trades, benchmark: benchmark.trades },
    };
  }

  function run(candles, settings) {
    validateCandles(candles, settings);
    const splitIndex = Math.floor(candles.length * 70 / 100);
    return runPeriod(candles, settings, splitIndex, candles.length);
  }

  function runWalkForward(candles, settings, foldCount = 4) {
    validateCandles(candles, settings);
    if (!Number.isInteger(foldCount) || foldCount < 2 || foldCount > 8) {
      throw new Error("Walk-forward testing supports 2 to 8 folds.");
    }

    const initialTrainingBars = Math.max(FEATURE_LOOKBACK + MIN_TRAINING_SAMPLES, Math.floor(candles.length * 70 / 100));
    if (candles.length - initialTrainingBars < foldCount) {
      throw new Error("Not enough candles for four chronological walk-forward folds.");
    }
    const results = [];
    for (let fold = 0; fold < foldCount; fold += 1) {
      const start = initialTrainingBars + Math.floor((candles.length - initialTrainingBars) * fold / foldCount);
      const end = initialTrainingBars + Math.floor((candles.length - initialTrainingBars) * (fold + 1) / foldCount);
      const result = runPeriod(candles, settings, start, end + 1);
      results.push({
        fold: fold + 1,
        trainingBars: result.trainingBars,
        testBars: result.testBars,
        testStart: result.testStart,
        testEnd: result.testEnd,
        ema: result.ema,
        ml: result.ml,
        benchmark: result.benchmark,
      });
    }

    const strategies = ["ema", "ml", "benchmark"];
    const summary = Object.fromEntries(strategies.map((strategy) => {
      const returns = results.map((fold) => fold[strategy].totalReturnPct);
      const meanReturnPct = returns.reduce((sum, value) => sum + value, 0) / returns.length;
      const returnStdDevPct = Math.sqrt(returns.reduce((sum, value) => sum + (value - meanReturnPct) ** 2, 0) / returns.length);
      return [strategy, {
        meanReturnPct,
        returnStdDevPct,
        profitableFolds: returns.filter((value) => value > 0).length,
        folds: results.length,
      }];
    }));

    return { foldCount, initialTrainingBars, folds: results, summary };
  }

  // Parameter sweep: every grid combination is scored on the training window (first 70%) and,
  // separately, on the unseen test window. Ranking uses training only, so the test column shows
  // how much of the "best" setting was overfitting.
  const SWEEP_WARMUP = 50;

  function sweep(candles, settings) {
    validateCandles(candles, settings);
    const rule = settings.rule || "ema";
    const grid = RULE_PARAMS[rule];
    if (!grid.x) throw new Error("The settings sweep works with the built-in ideas. For your own rule, change its numbers and test again.");
    const splitIndex = Math.floor(candles.length * 70 / 100);
    if (splitIndex - SWEEP_WARMUP < 20) throw new Error("Not enough training history for a parameter sweep.");
    const trainCandles = candles.slice(0, splitIndex + 1);
    const cells = [];
    for (const y of grid.y.values) {
      for (const x of grid.x.values) {
        const params = { ...grid.defaults, [grid.x.key]: x, [grid.y.key]: y };
        if (rule === "ema" && params.fast >= params.slow) {
          cells.push({ x, y, valid: false });
          continue;
        }
        if (rule === "rsi" && params.buyBelow >= params.sellAbove) {
          cells.push({ x, y, valid: false });
          continue;
        }
        const train = simulate(trainCandles, ruleSignals(rule, trainCandles, SWEEP_WARMUP, params), SWEEP_WARMUP, settings);
        const test = simulate(candles, ruleSignals(rule, candles, splitIndex, params), splitIndex, settings);
        cells.push({
          x, y, valid: true,
          trainReturnPct: train.metrics.totalReturnPct,
          trainTrades: train.metrics.trades,
          testReturnPct: test.metrics.totalReturnPct,
          testTrades: test.metrics.trades,
        });
      }
    }
    const valid = cells.filter((cell) => cell.valid);
    const best = valid.reduce((top, cell) => (cell.trainReturnPct > top.trainReturnPct ? cell : top), valid[0]);
    const defaults = valid.find((cell) => cell.x === grid.defaults[grid.x.key] && cell.y === grid.defaults[grid.y.key]);
    const testRank = [...valid].sort((left, right) => right.testReturnPct - left.testReturnPct).indexOf(best) + 1;
    return {
      rule,
      x: grid.x,
      y: grid.y,
      cells,
      best,
      defaults,
      bestTestRank: testRank,
      combinations: valid.length,
      trainBars: splitIndex - SWEEP_WARMUP,
      testBars: candles.length - splitIndex,
    };
  }

  function trainMlModel(candles, decisionIndex = candles.length - 1) {
    if (!Array.isArray(candles) || decisionIndex < FEATURE_LOOKBACK + MIN_TRAINING_SAMPLES + 1 ||
      decisionIndex >= candles.length) {
      throw new Error("Not enough past observations to train the ML challenger.");
    }
    const samples = trainingSamples(candles, decisionIndex);
    return { model: fitModel(samples), trainingRows: samples.length };
  }

  function predictMlProbability(model, candles, index = candles.length - 1) {
    const features = featureAt(candles, index);
    if (!features) throw new Error("Not enough observations to calculate ML features.");
    return predictProbability(model, features);
  }

  globalThis.MikuroBacktest = Object.freeze({
    run,
    runWalkForward,
    trainMlModel,
    predictMlProbability,
    ruleSignals,
    validateCustomRule,
    blocks: BLOCKS,
    sweep,
    rules: RULES,
    ruleParams: RULE_PARAMS,
    minimumCandles: MIN_CANDLES,
    minimumMlObservations: FEATURE_LOOKBACK + MIN_TRAINING_SAMPLES + 2,
  });
})();
