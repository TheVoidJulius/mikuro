import assert from "node:assert/strict";
import test from "node:test";
import {
  LIVE_CONFIRMATION, applyFill, decide, equity, fillFromOrder, freshState, halt, planOrder, quoteProblem, riskBreach, rollDay, validateConfig,
} from "./core.mjs";

const config = validateConfig({
  mode: "dry-run",
  exchange: "binance",
  symbol: "BTC/USDT",
  timeframe: "1h",
  strategy: { rule: "ema" },
  checkEverySeconds: 60,
  limits: { capitalQuote: 100, maxOrderQuote: 50, maxDailyLossPct: 3, maxDrawdownPct: 10, maxTradesPerDay: 6, maxSpreadPct: 0.3, maxPriceJumpPct: 3, maxTickerAgeSeconds: 60 },
});
const env = { EXCHANGE_API_KEY: "k", EXCHANGE_API_SECRET: "s" };

function candles(count, priceAt) {
  return Array.from({ length: count }, (_, index) => {
    const close = priceAt(index);
    const open = index ? priceAt(index - 1) : close;
    return { time: 1_700_000_000 + index * 3600, open, high: Math.max(open, close) * 1.001, low: Math.min(open, close) * 0.999, close };
  });
}
const ticker = (price, extra = {}) => ({ bid: price * 0.9999, ask: price * 1.0001, last: price, timestamp: Date.now(), ...extra });
const market = { minCost: 5, minAmount: 0.00001 };

test("config: live mode needs keys and the exact confirmation phrase", () => {
  const live = { ...config, mode: "live" };
  assert.throws(() => validateConfig(live, {}), /EXCHANGE_API_KEY/);
  assert.throws(() => validateConfig(live, env), /liveConfirmation/);
  assert.doesNotThrow(() => validateConfig({ ...live, liveConfirmation: LIVE_CONFIRMATION }, env));
});

test("config: limits cannot be removed or set absurdly", () => {
  assert.throws(() => validateConfig({ ...config, limits: { ...config.limits, maxDailyLossPct: 0 } }), /maxDailyLossPct/);
  assert.throws(() => validateConfig({ ...config, limits: { ...config.limits, maxOrderQuote: 500 } }), /maxOrderQuote/);
  assert.throws(() => validateConfig({ ...config, symbol: "btc-usdt" }), /symbol/);
});

test("decide: rising prices mean hold coins, falling prices mean stay in cash", () => {
  assert.equal(decide(candles(120, (i) => 100 + i), config.strategy).want, "long");
  assert.equal(decide(candles(120, (i) => 300 - i), config.strategy).want, "flat");
  assert.equal(decide(candles(20, (i) => 100 + i), config.strategy).want, "wait");
});

test("decide: never peeks at candles after the decision candle", () => {
  const history = candles(200, (i) => 100 + 10 * Math.sin(i / 7));
  for (const cut of [80, 120, 160]) {
    const early = decide(history.slice(0, cut), config.strategy);
    const replay = decide(history.slice(0, cut), config.strategy);
    assert.equal(early.want, replay.want);
    assert.equal(early.candleTime, history[cut - 1].time);
  }
});

test("plan: buys at most maxOrderQuote, then acts once per candle", () => {
  const state = freshState(config);
  const decision = { want: "long", candleTime: 10, reason: "up" };
  const plan = planOrder({ state, config, decision, ticker: ticker(100), balances: { quoteFree: 1000, baseFree: 0 }, market });
  assert.equal(plan.action, "buy");
  assert.equal(plan.cost, 50);
  applyFill(state, { side: "buy", amount: 0.5, price: 100, cost: 50, fee: 0.05 }, 10);
  assert.equal(planOrder({ state, config, decision, ticker: ticker(100), balances: { quoteFree: 950, baseFree: 0.5 }, market }).action, "none");
});

test("plan: never sells more than the bot bought, even if the account holds more", () => {
  const state = freshState(config);
  applyFill(state, { side: "buy", amount: 0.2, price: 100, cost: 20, fee: 0 }, 5);
  const plan = planOrder({ state, config, decision: { want: "flat", candleTime: 6, reason: "down" }, ticker: ticker(100), balances: { quoteFree: 0, baseFree: 3 }, market });
  assert.equal(plan.action, "sell");
  assert.equal(plan.amount, 0.2);
});

test("plan: skips buys below the exchange minimum and when paused or halted", () => {
  const state = freshState(config);
  const decision = { want: "long", candleTime: 10, reason: "up" };
  assert.equal(planOrder({ state, config, decision, ticker: ticker(100), balances: { quoteFree: 3, baseFree: 0 }, market }).action, "none");
  state.paused = true;
  assert.equal(planOrder({ state, config, decision, ticker: ticker(100), balances: { quoteFree: 1000, baseFree: 0 }, market }).reason, "Paused.");
  state.paused = false;
  halt(state, "kill", "Kill switch");
  assert.match(planOrder({ state, config, decision, ticker: ticker(100), balances: { quoteFree: 1000, baseFree: 0 }, market }).reason, /Stopped/);
});

test("plan: respects the daily trade limit", () => {
  const state = freshState(config);
  state.tradesToday = config.limits.maxTradesPerDay;
  assert.equal(planOrder({ state, config, decision: { want: "long", candleTime: 10 }, ticker: ticker(100), balances: { quoteFree: 1000, baseFree: 0 }, market }).reason, "Daily trade limit reached.");
});

test("plan: the daily trade limit never blocks selling an open position", () => {
  const state = freshState(config);
  state.positionQty = 0.5;
  state.entryPrice = 100;
  state.tradesToday = config.limits.maxTradesPerDay;
  const plan = planOrder({ state, config, decision: { want: "flat", candleTime: 10 }, ticker: ticker(100), balances: { quoteFree: 0, baseFree: 0.5 }, market });
  assert.equal(plan.action, "sell");
  assert.equal(plan.amount, 0.5);
});

test("fills: profit and fees are tracked on the bot's own position", () => {
  const state = freshState(config);
  applyFill(state, { side: "buy", amount: 0.5, price: 100, cost: 50, fee: 0.05 }, 1);
  applyFill(state, { side: "sell", amount: 0.5, price: 110, cost: 55, fee: 0.055 }, 2);
  assert.equal(state.positionQty, 0);
  assert(Math.abs(state.realizedPnl - (5 - 0.105)) < 1e-9);
  assert.equal(state.tradesToday, 2);
  assert.equal(state.orders.length, 2);
});

test("risk: daily loss halts until the next UTC day, drawdown halts for good", () => {
  const state = freshState(config, Date.parse("2026-12-01T10:00:00Z"));
  applyFill(state, { side: "buy", amount: 0.5, price: 100, cost: 50, fee: 0 }, 1);
  const daily = riskBreach(state, config, 93); // 0.5 * -7 = -3.5 on 100 capital
  assert.equal(daily.kind, "daily");
  halt(state, daily.kind, daily.reason);
  rollDay(state, config, 93, Date.parse("2026-12-02T00:01:00Z"));
  assert.equal(state.halted, false);

  const deep = riskBreach(state, config, 78); // equity 89 vs peak 100: an 11% drawdown
  assert.equal(deep.kind, "drawdown");
  halt(state, deep.kind, deep.reason);
  rollDay(state, config, 78, Date.parse("2026-12-03T00:01:00Z"));
  assert.equal(state.halted, true);
  assert.equal(riskBreach(freshState(config), config, 100), null);
});

test("quotes: stale, wide or jumpy prices block trading", () => {
  const now = Date.now();
  assert.equal(quoteProblem(ticker(100), 100, config, now), "");
  assert.match(quoteProblem(ticker(100, { timestamp: now - 120_000 }), 100, config, now), /too old/);
  assert.match(quoteProblem({ bid: 99, ask: 101, last: 100, timestamp: now }, 100, config, now), /Spread/);
  assert.match(quoteProblem(ticker(110), 100, config, now), /moved/);
  assert.match(quoteProblem({ bid: 0, ask: 1, last: 1 }, 1, config, now), /incomplete/);
});

test("equity: counts capital, realized profit and the open position", () => {
  const state = freshState(config);
  applyFill(state, { side: "buy", amount: 1, price: 50, cost: 50, fee: 0 }, 1);
  assert.equal(equity(state, config, 60), 110);
});

test("config: accepts a custom rule from the website and rejects a broken one", () => {
  const custom = { rule: "custom", params: { buy: [{ kind: "rsi", period: 14, op: "below", value: 30 }], sell: [{ kind: "stop_loss", value: 3 }] } };
  assert.doesNotThrow(() => validateConfig({ ...config, strategy: custom }));
  assert.throws(() => validateConfig({ ...config, strategy: { rule: "custom", params: { buy: [], sell: [] } } }), /strategy.params: Add at least one buy block/);
});

test("decide: a custom rule drives the bot's decisions", () => {
  const custom = { rule: "custom", params: { buy: [{ kind: "change", lookback: 5, op: "above", value: 1 }], sell: [{ kind: "change", lookback: 5, op: "below", value: -1 }] } };
  assert.equal(decide(candles(120, (i) => 100 + i), custom).want, "long");
  assert.equal(decide(candles(120, (i) => 300 - i), custom).want, "flat");
});

test("fills: an order with no readable fill leaves the position and equity finite", () => {
  const state = freshState(config);
  applyFill(state, { side: "buy", amount: 0, price: 30_000, cost: 0, fee: 0, id: "o1" }, 1_700_000_000);
  assert.equal(state.positionQty, 0);
  assert.equal(state.entryPrice, 0);
  assert.equal(state.lastActedCandle, 1_700_000_000);
  assert.equal(state.orders[0].unfilled, true);
  assert.ok(Number.isFinite(equity(state, config, 31_000)));
  assert.equal(riskBreach(state, config, 31_000), null);
});

test("fills: a buy fee taken in the base coin is removed from the coins the bot holds", () => {
  const plan = { action: "buy", price: 50_000 };
  const fill = fillFromOrder({ id: "1", filled: 0.001, average: 50_000, fee: { currency: "BTC", cost: 0.000001 } }, plan, "BTC/USDT");
  assert.equal(fill.amount, 0.000999);
  assert.ok(Math.abs(fill.fee - 0.05) < 1e-9);
  const quoteFee = fillFromOrder({ id: "2", filled: 0.001, average: 50_000, fee: { currency: "USDT", cost: 0.05 } }, plan, "BTC/USDT");
  assert.equal(quoteFee.amount, 0.001);
  assert.equal(quoteFee.fee, 0.05);
  // After buying and selling exactly what it holds, the bot is flat again, not stuck with dust.
  const state = freshState(config);
  applyFill(state, fill, 1);
  applyFill(state, fillFromOrder({ id: "3", filled: fill.amount, average: 50_000, fee: { currency: "USDT", cost: 0.05 } }, { action: "sell", price: 50_000 }, "BTC/USDT"), 2);
  assert.equal(state.positionQty, 0);
});

test("config: built-in rule settings must be real numbers in range", () => {
  const withParams = (rule, params) => ({ ...config, strategy: { rule, params } });
  assert.doesNotThrow(() => validateConfig(withParams("ema", { fast: 8, slow: 50 })));
  assert.doesNotThrow(() => validateConfig(withParams("rsi", {})));
  // A string would be concatenated inside the EMA formula (2 / ("12" + 1)) and silently skew it.
  assert.throws(() => validateConfig(withParams("ema", { fast: "12" })), /strategy.params.fast/);
  assert.throws(() => validateConfig(withParams("ema", { fast: 30, slow: 20 })), /fast must be smaller/);
  assert.throws(() => validateConfig(withParams("rsi", { buyBelow: 60, sellAbove: 40 })), /buyBelow must be smaller/);
  assert.throws(() => validateConfig(withParams("donchian", { entry: 20.5 })), /whole number/);
  assert.throws(() => validateConfig(withParams("bollinger", { lenght: 20 })), /not a setting/);
});

test("config: rejects lookbacks longer than the candles the bot fetches", () => {
  const custom = (block) => ({ ...config, strategy: { rule: "custom", params: { buy: [block], sell: [{ kind: "stop_loss", value: 3 }] } } });
  assert.throws(() => validateConfig(custom({ kind: "ma_cross", fast: 50, slow: 400, op: "above" })), /looks back 400 candles/);
  assert.throws(() => validateConfig(custom({ kind: "change", lookback: 500, op: "above", value: 1 })), /looks back 500 candles/);
  assert.doesNotThrow(() => validateConfig(custom({ kind: "ma_cross", fast: 50, slow: 200, op: "above" })));
  assert.throws(() => validateConfig({ ...config, strategy: { rule: "ema", params: { slow: 400 } } }), /strategy.params.slow/);
});
