"use strict";

(() => {
  const DEFAULTS = Object.freeze({
    strategy: "ema-12-26",
    startingCapital: 10_000,
    exposurePct: 25,
    feePct: 0.6,
    slippagePct: 0.1,
    maxDailyLossPct: 3,
    maxDrawdownPct: 10,
    maxSpreadPct: 0.5,
    maxQuoteAgeSeconds: 120,
  });
  const SAMPLE_LIMIT = 2_000;

  function validateSettings(settings) {
    const ranges = {
      startingCapital: [100, 10_000_000],
      exposurePct: [1, 25],
      feePct: [0, 5],
      slippagePct: [0, 5],
      maxDailyLossPct: [0.1, 25],
      maxDrawdownPct: [0.5, 50],
      maxSpreadPct: [0.01, 5],
      maxQuoteAgeSeconds: [30, 600],
    };
    for (const [key, [min, max]] of Object.entries(ranges)) {
      if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
        throw new Error(`${key} must be between ${min} and ${max}.`);
      }
    }
    if (!["ema-12-26", "ml-challenger"].includes(settings.strategy)) {
      throw new Error("Choose the EMA crossover or experimental ML challenger.");
    }
    return { ...settings };
  }

  function createState(settings, productId) {
    const config = validateSettings(settings);
    if (typeof productId !== "string" || !/^[A-Z0-9]+-USD$/.test(productId)) {
      throw new Error("Choose a supported USD spot market for paper simulation.");
    }
    return {
      version: 1,
      productId,
      config,
      enabled: false,
      halted: false,
      status: "stopped",
      haltReason: "",
      startingCapital: config.startingCapital,
      cash: config.startingCapital,
      quantity: 0,
      averageEntryPrice: 0,
      realizedPnl: 0,
      equityPeak: config.startingCapital,
      dayStartEquity: config.startingCapital,
      dayKey: "",
      lastPrice: null,
      lastQuoteTime: 0,
      samples: [],
      trades: [],
      signal: "warming",
      modelProbability: null,
      mlModel: null,
      lastMlFitSamples: 0,
      sampleCount: 0,
      trainingRows: 0,
      fastEma: null,
      slowEma: null,
      signalStrengthPct: null,
      volatilityRatio: null,
      driftFlag: false,
      updatedAt: null,
    };
  }

  function ema(values, period) {
    const multiplier = 2 / (period + 1);
    let average = values[0];
    for (let index = 1; index < values.length; index += 1) {
      average += (values[index] - average) * multiplier;
    }
    return average;
  }

  function accountEquity(state, price = state.lastPrice) {
    return state.cash + (state.quantity && Number.isFinite(price) ? state.quantity * price : 0);
  }

  function normalizeQuote(state, quote, now) {
    if (!quote || quote.productId !== state.productId ||
      ![quote.price, quote.bid, quote.ask, quote.timestamp].every(Number.isFinite) ||
      quote.price <= 0 || quote.bid <= 0 || quote.ask < quote.bid ||
      quote.timestamp <= 0 || quote.timestamp > now + 10_000) {
      return null;
    }
    if (now - quote.timestamp > state.config.maxQuoteAgeSeconds * 1_000) return null;
    return quote;
  }

  function recordFill(state, side, quote, reason) {
    const config = state.config;
    const slippage = config.slippagePct / 100;
    const feeRate = config.feePct / 100;
    let quantity;
    let price;
    let fee;
    let realizedPnl = 0;

    if (side === "BUY") {
      price = quote.ask * (1 + slippage);
      const budget = Math.min(accountEquity(state, quote.bid) * config.exposurePct / 100, state.cash);
      quantity = budget / (price * (1 + feeRate));
      if (!Number.isFinite(quantity) || quantity <= 0) return null;
      const notional = quantity * price;
      fee = notional * feeRate;
      state.cash -= notional + fee;
      state.quantity += quantity;
      state.averageEntryPrice = price;
    } else {
      if (state.quantity <= 0) return null;
      quantity = state.quantity;
      price = quote.bid * (1 - slippage);
      const notional = quantity * price;
      fee = notional * feeRate;
      state.cash += notional - fee;
      realizedPnl = state.cash + (state.quantity - quantity) * price - state.startingCapital - state.realizedPnl;
      state.realizedPnl += realizedPnl;
      state.quantity = 0;
      state.averageEntryPrice = 0;
    }

    const trade = {
      id: `${quote.timestamp}-${side}-${state.trades.length}`,
      side,
      productId: state.productId,
      quantity,
      price,
      fee,
      reason,
      timestamp: new Date(quote.timestamp).toISOString(),
    };
    state.trades.unshift(trade);
    state.trades = state.trades.slice(0, 100);
    return trade;
  }

  function dailyKey(timestamp) {
    return new Date(timestamp).toISOString().slice(0, 10);
  }

  function step(state, quote, now = Date.now()) {
    if (!state.enabled || state.halted) return { action: "none", reason: "Engine is not armed." };
    const validQuote = normalizeQuote(state, quote, now);
    if (!validQuote) {
      state.status = "waiting-stale";
      return { action: "none", reason: "Quote is invalid or older than the configured freshness limit." };
    }

    const spreadPct = ((validQuote.ask - validQuote.bid) / ((validQuote.ask + validQuote.bid) / 2)) * 100;
    if (validQuote.timestamp <= state.lastQuoteTime) {
      state.status = "running";
      return { action: "none", reason: "Duplicate market snapshot ignored." };
    }

    state.lastQuoteTime = validQuote.timestamp;
    state.lastPrice = validQuote.price;
    state.updatedAt = new Date(now).toISOString();
    // samples is capped at SAMPLE_LIMIT, so count snapshots separately for the refit schedule.
    state.sampleCount = (state.sampleCount ?? state.samples.length) + 1;
    state.samples.push({ time: validQuote.timestamp, price: validQuote.price });
    state.samples = state.samples.slice(-SAMPLE_LIMIT);

    const equity = accountEquity(state, validQuote.bid);
    const key = dailyKey(now);
    if (key !== state.dayKey) {
      state.dayKey = key;
      state.dayStartEquity = equity;
    }
    state.equityPeak = Math.max(state.equityPeak, equity);
    const dailyLossPct = Math.max(0, (state.dayStartEquity - equity) / state.dayStartEquity * 100);
    const drawdownPct = Math.max(0, (state.equityPeak - equity) / state.equityPeak * 100);
    const riskReason = dailyLossPct >= state.config.maxDailyLossPct
      ? `Daily loss limit reached (${dailyLossPct.toFixed(2)}%).`
      : drawdownPct >= state.config.maxDrawdownPct
        ? `Maximum drawdown limit reached (${drawdownPct.toFixed(2)}%).`
        : "";

    if (riskReason) {
      const fill = state.quantity > 0 ? recordFill(state, "SELL", validQuote, riskReason) : null;
      state.enabled = false;
      state.halted = true;
      state.haltReason = riskReason;
      state.status = "risk-halted";
      return { action: fill ? "sell" : "halt", reason: riskReason, fill, dailyLossPct, drawdownPct };
    }

    if (spreadPct > state.config.maxSpreadPct) {
      state.status = "wide-spread";
      return { action: "none", reason: `Spread ${spreadPct.toFixed(3)}% exceeds the configured limit.` };
    }

    if (state.samples.length < 26) {
      state.status = "warming";
      state.signal = "warming";
      return { action: "none", reason: `${26 - state.samples.length} fresh snapshots remain before the EMA signal is available.` };
    }

    const prices = state.samples.map((sample) => sample.price);
    const returns = prices.slice(-26).slice(1).map((price, index) => price / prices.slice(-26)[index] - 1);
    const volatility = (values) => {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    };
    const longVolatility = volatility(returns);
    const shortVolatility = volatility(returns.slice(-5));
    state.volatilityRatio = longVolatility ? shortVolatility / longVolatility : null;
    state.driftFlag = Number.isFinite(state.volatilityRatio) &&
      (state.volatilityRatio > 2 || state.volatilityRatio < 0.5);
    if (state.config.strategy === "ml-challenger") {
      if (state.samples.length < MikuroBacktest.minimumMlObservations) {
        state.status = "warming";
        state.signal = "warming";
        return { action: "none", reason: `${MikuroBacktest.minimumMlObservations - state.samples.length} snapshots remain before ML training is available.` };
      }
      if (!state.mlModel || state.sampleCount - state.lastMlFitSamples >= 24) {
        const training = MikuroBacktest.trainMlModel(prices.map((close) => ({ close })));
        state.mlModel = training.model;
        state.trainingRows = training.trainingRows;
        state.lastMlFitSamples = state.sampleCount;
      }
      const candlePrices = prices.map((close) => ({ close }));
      state.modelProbability = MikuroBacktest.predictMlProbability(state.mlModel, candlePrices);
      state.fastEma = null;
      state.slowEma = null;
      state.signalStrengthPct = null;
      state.signal = state.modelProbability >= 0.53 ? "long" : "flat";
    } else {
      // Both averages run over the same history, like the backtest's EMA 12/26 rule.
      state.fastEma = ema(prices, 12);
      state.slowEma = ema(prices, 26);
      state.signalStrengthPct = Math.abs(state.fastEma - state.slowEma) / validQuote.price * 100;
      state.modelProbability = null;
      state.signal = state.fastEma > state.slowEma ? "long" : "flat";
    }
    state.status = state.driftFlag ? "drift-watch" : "running";
    const reason = state.config.strategy === "ml-challenger"
      ? `Experimental ML score ${state.modelProbability.toFixed(3)} ${state.modelProbability >= 0.53 ? "above" : "below"} the 0.53 entry threshold`
      : `12/26 EMA ${state.signal === "long" ? "bullish" : "neutral or bearish"} signal`;

    if (state.signal === "long" && state.quantity === 0) {
      const fill = recordFill(state, "BUY", validQuote, reason);
      if (fill) return { action: "buy", reason, fill, dailyLossPct, drawdownPct };
    } else if (state.signal === "flat" && state.quantity > 0) {
      const fill = recordFill(state, "SELL", validQuote, reason);
      if (fill) return { action: "sell", reason, fill, dailyLossPct, drawdownPct };
    }

    return { action: "none", reason, dailyLossPct, drawdownPct, spreadPct };
  }

  function pause(state) {
    state.enabled = false;
    if (!state.halted) state.status = "paused";
  }

  function halt(state, quote, now = Date.now()) {
    let fill = null;
    const validQuote = normalizeQuote(state, quote, now);
    if (state.quantity > 0 && validQuote) fill = recordFill(state, "SELL", validQuote, "Emergency stop");
    state.enabled = false;
    state.halted = true;
    state.haltReason = fill || state.quantity === 0
      ? "Emergency stop engaged."
      : "Emergency stop engaged; position retained because a fresh quote was unavailable.";
    state.status = "halted";
    return { action: fill ? "sell" : "halt", fill, reason: state.haltReason };
  }

  function summary(state, markPrice = state.lastPrice) {
    const equity = accountEquity(state, markPrice);
    return {
      equity,
      cash: state.cash,
      quantity: state.quantity,
      realizedPnl: state.realizedPnl,
      unrealizedPnl: state.quantity ? state.quantity * ((markPrice || 0) - state.averageEntryPrice) : 0,
      totalPnl: equity - state.startingCapital,
    };
  }

  globalThis.MikuroPaperEngine = Object.freeze({
    defaults: DEFAULTS,
    createState,
    validateSettings,
    step,
    pause,
    halt,
    summary,
  });
})();
