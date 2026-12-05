// Mikuro Bot core: pure decision, sizing and risk logic. No network, no exchange calls,
// so every rule here is unit-tested with plain data (see core.test.mjs).
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
require("../src/lib/backtest.js"); // registers globalThis.MikuroBacktest (same rules as the Test page)
const Backtest = globalThis.MikuroBacktest;

export const LIVE_CONFIRMATION = "I UNDERSTAND THIS TRADES REAL MONEY";
export const MODES = ["dry-run", "testnet", "live"];
export const EXCHANGES = ["binance", "bybit", "kucoin", "okx", "coinbase", "kraken"];
const TIMEFRAMES = { "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

// Hard limits. They have ceilings in code so a typo in the config cannot remove them.
const LIMIT_RANGES = {
  capitalQuote: [10, 1_000_000],      // money (in the quote coin, e.g. USDT) the bot may use in total
  maxOrderQuote: [5, 100_000],        // largest single buy
  maxDailyLossPct: [0.5, 20],         // stop for the day after losing this share of capital
  maxDrawdownPct: [1, 50],            // stop for good after falling this far from the best point
  maxTradesPerDay: [1, 50],
  maxSpreadPct: [0.01, 2],            // skip when bid/ask are too far apart
  maxPriceJumpPct: [0.5, 20],         // refuse to trade if the live price is far from the last candle
  maxTickerAgeSeconds: [5, 300],
};

// Closed candles the bot asks the exchange for on each check (some exchanges cap a request at 300).
export const CANDLE_HISTORY = 300;
// The longest lookback a rule may use, leaving room for the candle still forming and a few
// missing ones. A longer lookback never has enough data, so the rule would silently never trade.
const MAX_LOOKBACK = CANDLE_HISTORY - 20;

// Allowed settings for the built-in rules (same names as the website's settings sweep).
const BUILT_IN_PARAMS = {
  ema: { fast: [2, MAX_LOOKBACK], slow: [3, MAX_LOOKBACK] },
  rsi: { buyBelow: [1, 99], sellAbove: [1, 99] },
  bollinger: { period: [2, MAX_LOOKBACK], width: [0.1, 10] },
  donchian: { entry: [1, MAX_LOOKBACK], exit: [1, MAX_LOOKBACK] },
};
const PERIOD_KEYS = new Set(["fast", "slow", "period", "entry", "exit", "lookback"]);

function strategyProblems(strategy) {
  const errors = [];
  const params = strategy?.params ?? {};
  if (typeof params !== "object" || Array.isArray(params)) return ["strategy.params must be an object."];
  if (strategy.rule === "custom") {
    let clean;
    try { clean = Backtest.validateCustomRule(params); } catch (error) { return [`strategy.params: ${error.message}`]; }
    for (const block of [...clean.buy, ...clean.sell]) {
      for (const key of ["period", "slow", "lookback"]) {
        if (block[key] > MAX_LOOKBACK) errors.push(`strategy.params: a ${block.kind} block looks back ${block[key]} candles, but the bot only fetches ${CANDLE_HISTORY}; use ${MAX_LOOKBACK} or less.`);
      }
    }
    return errors;
  }
  const allowed = BUILT_IN_PARAMS[strategy.rule];
  if (!allowed) return errors;
  for (const [key, value] of Object.entries(params)) {
    const range = allowed[key];
    if (!range) { errors.push(`strategy.params.${key} is not a setting of the ${strategy.rule} rule (use ${Object.keys(allowed).join(", ")}).`); continue; }
    if (typeof value !== "number" || !Number.isFinite(value) || value < range[0] || value > range[1] || (PERIOD_KEYS.has(key) && !Number.isInteger(value))) {
      errors.push(`strategy.params.${key} must be a ${PERIOD_KEYS.has(key) ? "whole " : ""}number between ${range[0]} and ${range[1]}.`);
    }
  }
  const merged = { ...Backtest.ruleParams[strategy.rule].defaults, ...params };
  if (strategy.rule === "ema" && merged.fast >= merged.slow) errors.push("strategy.params: fast must be smaller than slow.");
  if (strategy.rule === "rsi" && merged.buyBelow >= merged.sellAbove) errors.push("strategy.params: buyBelow must be smaller than sellAbove.");
  return errors;
}

export function validateConfig(config, env = {}) {
  const errors = [];
  if (!MODES.includes(config.mode)) errors.push(`mode must be one of ${MODES.join(", ")}.`);
  if (!EXCHANGES.includes(config.exchange)) errors.push(`exchange must be one of ${EXCHANGES.join(", ")}.`);
  if (typeof config.symbol !== "string" || !/^[A-Z0-9]+\/[A-Z0-9]+$/.test(config.symbol)) errors.push('symbol must look like "BTC/USDT".');
  if (!TIMEFRAMES[config.timeframe]) errors.push(`timeframe must be one of ${Object.keys(TIMEFRAMES).join(", ")}.`);
  if (!Object.hasOwn(Backtest.rules, config.strategy?.rule)) errors.push(`strategy.rule must be one of ${Object.keys(Backtest.rules).join(", ")}.`);
  // Custom rules are pasted from the website's "Copy for Mikuro Bot" button.
  if (Object.hasOwn(Backtest.rules, config.strategy?.rule)) errors.push(...strategyProblems(config.strategy));
  const limits = config.limits || {};
  for (const [key, [min, max]] of Object.entries(LIMIT_RANGES)) {
    if (!Number.isFinite(limits[key]) || limits[key] < min || limits[key] > max) errors.push(`limits.${key} must be between ${min} and ${max}.`);
  }
  if (limits.maxOrderQuote > limits.capitalQuote) errors.push("limits.maxOrderQuote cannot be larger than limits.capitalQuote.");
  if (!Number.isFinite(config.checkEverySeconds) || config.checkEverySeconds < 15 || config.checkEverySeconds > 3600) errors.push("checkEverySeconds must be between 15 and 3600.");
  if (config.mode !== "dry-run" && (!env.EXCHANGE_API_KEY || !env.EXCHANGE_API_SECRET)) {
    errors.push("testnet and live modes need EXCHANGE_API_KEY and EXCHANGE_API_SECRET in bot/.env.");
  }
  if (config.mode === "live" && config.liveConfirmation !== LIVE_CONFIRMATION) {
    errors.push(`live mode needs "liveConfirmation": "${LIVE_CONFIRMATION}" in the config.`);
  }
  if (errors.length) throw new Error(`Config problems:\n- ${errors.join("\n- ")}`);
  return { ...config, timeframeSeconds: TIMEFRAMES[config.timeframe] };
}

export function freshState(config, now = Date.now()) {
  return {
    version: 1,
    exchange: config.exchange,
    symbol: config.symbol,
    mode: config.mode,
    positionQty: 0,          // coins this bot bought and still holds (never the user's other coins)
    entryPrice: 0,
    realizedPnl: 0,
    feesPaid: 0,
    peakEquity: config.limits.capitalQuote,
    day: dayKey(now),
    dayStartEquity: config.limits.capitalQuote,
    tradesToday: 0,
    lastActedCandle: 0,
    paused: false,
    halted: false,
    haltKind: "",
    haltReason: "",
    lastDecision: null,
    orders: [],
  };
}

export const dayKey = (time) => new Date(time).toISOString().slice(0, 10);

/** Bot equity: its capital plus realized and unrealized profit on the coins it holds. */
export function equity(state, config, price) {
  const unrealized = state.positionQty * ((price || state.entryPrice) - state.entryPrice);
  return config.limits.capitalQuote + state.realizedPnl + unrealized;
}

/**
 * What the strategy wants after the latest closed candle. Candles must be closed ones only.
 * ruleSignals decides the position for the *next* candle using data up to and including each
 * candle, so a copy of the last candle is appended to get the decision for the newest one.
 */
export function decide(candles, strategy) {
  if (!Array.isArray(candles) || candles.length < 60) return { want: "wait", reason: "Not enough price history yet." };
  const series = [...candles, { ...candles[candles.length - 1] }];
  const signals = Backtest.ruleSignals(strategy.rule, series, 0, strategy.params || {});
  const index = candles.length - 1;
  return {
    want: signals[index] ? "long" : "flat",
    candleTime: candles[index].time,
    reason: `${Backtest.rules[strategy.rule]} says ${signals[index] ? "hold coins" : "stay in cash"} after the ${new Date(candles[index].time * 1000).toISOString().slice(11, 16)} UTC candle.`,
  };
}

/** Rolls the daily counters over at UTC midnight. Mutates and returns state. */
export function rollDay(state, config, price, now = Date.now()) {
  const today = dayKey(now);
  if (state.day !== today) {
    state.day = today;
    state.tradesToday = 0;
    state.dayStartEquity = equity(state, config, price);
    if (state.halted && state.haltKind === "daily") {
      state.halted = false;
      state.haltKind = "";
      state.haltReason = "";
    }
  }
  return state;
}

/**
 * Hard risk limits. Returns null when trading may continue, else { kind, reason }.
 * A "daily" stop lifts at the next UTC day; a "drawdown" stop stays until the user resets the bot.
 */
export function riskBreach(state, config, price) {
  const value = equity(state, config, price);
  const peak = Math.max(state.peakEquity, value);
  const dailyLossPct = ((state.dayStartEquity - value) / state.dayStartEquity) * 100;
  const drawdownPct = ((peak - value) / peak) * 100;
  if (drawdownPct >= config.limits.maxDrawdownPct) return { kind: "drawdown", reason: `Drawdown limit hit (${drawdownPct.toFixed(2)}% below the best point).` };
  if (dailyLossPct >= config.limits.maxDailyLossPct) return { kind: "daily", reason: `Daily loss limit hit (${dailyLossPct.toFixed(2)}% today). Trading resumes tomorrow (UTC).` };
  return null;
}

export function halt(state, kind, reason) {
  state.halted = true;
  state.haltKind = kind;
  state.haltReason = reason;
  return state;
}

/** Checks the live quote before any order: fresh, tight spread, close to the last candle. */
export function quoteProblem(ticker, lastClose, config, now = Date.now()) {
  const { bid, ask, last, timestamp } = ticker || {};
  if (![bid, ask, last].every((value) => Number.isFinite(value) && value > 0)) return "The exchange sent an incomplete price.";
  if (Number.isFinite(timestamp) && now - timestamp > config.limits.maxTickerAgeSeconds * 1000) return "The latest price is too old.";
  const spreadPct = ((ask - bid) / ((ask + bid) / 2)) * 100;
  if (spreadPct > config.limits.maxSpreadPct) return `Spread is ${spreadPct.toFixed(3)}%, above the ${config.limits.maxSpreadPct}% limit.`;
  const jumpPct = Math.abs(last / lastClose - 1) * 100;
  if (jumpPct > config.limits.maxPriceJumpPct) return `Price moved ${jumpPct.toFixed(2)}% from the last candle; waiting for things to settle.`;
  return "";
}

/**
 * Turns a decision into at most one order. Pure: the caller places it.
 * balances = { quoteFree, baseFree }, market = { minCost, minAmount }.
 */
export function planOrder({ state, config, decision, ticker, balances, market }) {
  if (state.halted) return { action: "none", reason: `Stopped: ${state.haltReason}` };
  if (state.paused) return { action: "none", reason: "Paused." };
  if (decision.want === "wait") return { action: "none", reason: decision.reason };
  if (decision.candleTime <= state.lastActedCandle) return { action: "none", reason: "Already acted on this candle." };

  if (decision.want === "long" && state.positionQty === 0) {
    // The daily cap limits new risk only; it never blocks the sale that closes a position.
    if (state.tradesToday >= config.limits.maxTradesPerDay) return { action: "none", reason: "Daily trade limit reached." };
    const room = config.limits.capitalQuote + state.realizedPnl;
    const cost = Math.min(config.limits.maxOrderQuote, room, balances.quoteFree * 0.995);
    if (!(cost > 0) || cost < (market.minCost || 0)) {
      return { action: "none", reason: `Not enough ${config.symbol.split("/")[1]} for a buy (need at least ${market.minCost || 0}).` };
    }
    return { action: "buy", cost, price: ticker.ask, reason: decision.reason };
  }
  if (decision.want === "flat" && state.positionQty > 0) {
    // Only ever sell coins this bot bought, even if the account holds more.
    const amount = Math.min(state.positionQty, balances.baseFree);
    if (!(amount > 0) || amount < (market.minAmount || 0)) return { action: "none", reason: "Holding too little to sell." };
    return { action: "sell", amount, price: ticker.bid, reason: decision.reason };
  }
  return { action: "none", reason: decision.want === "long" ? "Already holding; keeping the position." : "Already in cash; nothing to do." };
}

/**
 * Reads an exchange order (CCXT shape) into a fill. Fees are always returned in the quote coin.
 * Many exchanges (Binance, for one) take a buy's fee out of the coins received, so the bot holds
 * `filled - fee`. Counting the full `filled` would leave the bot believing it owns dust it can
 * never sell, which blocks every later buy ("Already holding").
 */
export function fillFromOrder(order, plan, symbol, takerFee = 0.001) {
  const [base, quote] = symbol.split("/");
  let amount = order.filled || order.amount || 0;
  const price = order.average || order.price || plan.price;
  const feeCost = Number(order.fee?.cost);
  let fee;
  if (order.fee?.currency === quote && Number.isFinite(feeCost)) {
    fee = feeCost;
  } else if (order.fee?.currency === base && Number.isFinite(feeCost)) {
    if (plan.action === "buy") amount = Math.max(0, amount - feeCost);
    fee = feeCost * price;
  } else {
    fee = amount * price * takerFee;
  }
  return { id: order.id, side: plan.action, amount, price, cost: amount * price, fee, status: order.status };
}

/** Updates state after a filled order. fill = { side, amount, price, cost, fee, id, time }. */
export function applyFill(state, fill, candleTime) {
  // An order the exchange reports with no filled amount or price (still open, or the fill could
  // not be read back) must not touch the position: 0 coins would make entryPrice 0/0 = NaN, and a
  // NaN equity silently disables every risk limit.
  const filled = Number.isFinite(fill.amount) && fill.amount > 0 && Number.isFinite(fill.price) && fill.price > 0;
  if (!filled) {
    state.lastActedCandle = candleTime;
    state.orders = [{ ...fill, unfilled: true }, ...state.orders].slice(0, 100);
    return state;
  }
  if (fill.side === "buy") {
    const total = state.positionQty * state.entryPrice + fill.amount * fill.price;
    state.positionQty += fill.amount;
    state.entryPrice = total / state.positionQty;
  } else {
    state.realizedPnl += fill.amount * (fill.price - state.entryPrice);
    state.positionQty = Math.max(0, state.positionQty - fill.amount);
    if (state.positionQty < 1e-12) {
      state.positionQty = 0;
      state.entryPrice = 0;
    }
  }
  state.realizedPnl -= fill.fee || 0;
  state.feesPaid += fill.fee || 0;
  state.tradesToday += 1;
  state.lastActedCandle = candleTime;
  state.orders = [{ ...fill }, ...state.orders].slice(0, 100);
  return state;
}
