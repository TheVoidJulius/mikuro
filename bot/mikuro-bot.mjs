// Mikuro Bot: an auto-trading bot that runs on YOUR computer with YOUR exchange keys.
// Modes: dry-run (simulated fills, default) → testnet (exchange play money) → live (real money).
// Start: `npm start` inside the bot folder. Stop: Ctrl+C, or the Kill button on the Bot page.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ccxt from "ccxt";
import {
  CANDLE_HISTORY, applyFill, decide, equity, fillFromOrder, freshState, halt, planOrder, quoteProblem, riskBreach, rollDay, validateConfig,
} from "./core.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "data");
mkdirSync(DATA, { recursive: true });
const VERSION = "1.0.0";

// ---------- config and secrets ----------
function readEnv(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, "utf8").split(/\r?\n/)
    .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.replace(/^["']|["']$/g, "")]));
}
const env = { ...readEnv(join(HERE, ".env")), ...process.env };
const configPath = join(HERE, "config.json");
if (!existsSync(configPath)) {
  console.error("No bot/config.json yet. Copy config.example.json to config.json and edit it (see docs/LIVE-TRADING.md).");
  process.exit(1);
}
let config;
try {
  config = validateConfig(JSON.parse(readFileSync(configPath, "utf8")), env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

// ---------- exchange ----------
const exchange = new ccxt[config.exchange]({
  apiKey: config.mode === "dry-run" ? undefined : env.EXCHANGE_API_KEY,
  secret: config.mode === "dry-run" ? undefined : env.EXCHANGE_API_SECRET,
  password: env.EXCHANGE_API_PASSPHRASE || undefined, // KuCoin and OKX also need a passphrase
  enableRateLimit: true,
  options: { defaultType: "spot" },
});
if (config.mode === "testnet") {
  try {
    exchange.setSandboxMode(true);
  } catch {
    console.error(`${config.exchange} has no testnet in CCXT. Use dry-run instead, or an exchange with a testnet (binance, bybit, okx).`);
    process.exit(1);
  }
}

// ---------- state ----------
const statePath = join(DATA, `state-${config.exchange}-${config.mode}-${config.symbol.replace("/", "-")}.json`);
const ordersLog = join(DATA, "orders.jsonl");
let state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : freshState(config);
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
let lastPrice = state.entryPrice || null;
let lastCheck = { at: null, message: "Starting up…" };
// Dry-run wallet, rebuilt from saved state so a restart keeps simulated cash and coins.
let sim = { quote: config.limits.capitalQuote + state.realizedPnl - state.positionQty * state.entryPrice, base: state.positionQty };

const tokenPath = join(DATA, "control-token.txt");
if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(24).toString("hex"));
const controlToken = readFileSync(tokenPath, "utf8").trim();

const log = (message) => {
  lastCheck = { at: new Date().toISOString(), message };
  console.log(`[${lastCheck.at.slice(11, 19)}] ${message}`);
};

// ---------- one check of the market ----------
let market;
async function balances() {
  if (config.mode === "dry-run") return { quoteFree: sim.quote, baseFree: sim.base };
  const [base, quote] = config.symbol.split("/");
  const result = await exchange.fetchBalance();
  return { quoteFree: result.free?.[quote] ?? 0, baseFree: result.free?.[base] ?? 0 };
}

async function placeOrder(plan) {
  const fee = (market.taker ?? 0.001);
  if (config.mode === "dry-run") {
    const amount = plan.action === "buy" ? plan.cost / plan.price : plan.amount;
    const cost = amount * plan.price;
    if (plan.action === "buy") { sim.quote -= cost * (1 + fee); sim.base += amount; } else { sim.quote += cost * (1 - fee); sim.base -= amount; }
    return { id: `sim-${Date.now()}`, side: plan.action, amount, price: plan.price, cost, fee: cost * fee, time: new Date().toISOString(), simulated: true };
  }
  // A client order id derived from the candle makes a retried request a duplicate the exchange rejects.
  const params = { clientOrderId: `mikuro${state.lastActedCandle}${plan.action}`.slice(0, 32) };
  let order;
  if (plan.action === "buy") {
    order = exchange.has.createMarketBuyOrderWithCost
      ? await exchange.createMarketBuyOrderWithCost(config.symbol, Number(exchange.costToPrecision(config.symbol, plan.cost)), params)
      : await exchange.createOrder(config.symbol, "market", "buy", Number(exchange.amountToPrecision(config.symbol, plan.cost / plan.price)), undefined, params);
  } else {
    order = await exchange.createOrder(config.symbol, "market", "sell", Number(exchange.amountToPrecision(config.symbol, plan.amount)), undefined, params);
  }
  // Market orders usually fill at once; fetch it back for the real fill numbers when possible.
  if ((!order.filled || !order.average) && exchange.has.fetchOrder) {
    try { order = await exchange.fetchOrder(order.id, config.symbol); } catch { /* keep the create response */ }
  }
  return { ...fillFromOrder(order, plan, config.symbol, fee), time: new Date().toISOString() };
}

async function check() {
  try {
    const candlesRaw = await exchange.fetchOHLCV(config.symbol, config.timeframe, undefined, CANDLE_HISTORY);
    const now = Date.now();
    // Drop the candle that is still forming: decisions use closed candles only.
    const closed = candlesRaw
      .map(([time, open, high, low, close]) => ({ time: Math.floor(time / 1000), open, high, low, close }))
      .filter((candle) => (candle.time + config.timeframeSeconds) * 1000 <= now);
    const ticker = await exchange.fetchTicker(config.symbol);
    lastPrice = ticker.last;
    rollDay(state, config, lastPrice, now);
    state.peakEquity = Math.max(state.peakEquity, equity(state, config, lastPrice));

    const breach = riskBreach(state, config, lastPrice);
    if (breach && !state.halted) {
      halt(state, breach.kind, breach.reason);
      log(`SAFETY STOP: ${breach.reason}`);
      if (state.positionQty > 0) await flatten("safety stop");
    } else if (state.halted && state.positionQty > 0) {
      // A stop whose sale failed (exchange error, network) must not leave coins held forever.
      log(`Still stopped (${state.haltReason}) and holding coins; trying to sell again.`);
      await flatten(`retry after ${state.haltKind || "stop"}`);
    }

    const decision = decide(closed, config.strategy);
    state.lastDecision = { at: new Date(now).toISOString(), want: decision.want, reason: decision.reason };
    const problem = quoteProblem(ticker, closed[closed.length - 1]?.close, config, now);
    if (problem) {
      log(`Waiting: ${problem}`);
    } else {
      const plan = planOrder({ state, config, decision, ticker, balances: await balances(), market: { minCost: market.limits?.cost?.min || 0, minAmount: market.limits?.amount?.min || 0 } });
      if (plan.action === "none") {
        log(plan.reason);
      } else {
        log(`${plan.action.toUpperCase()} ${config.symbol}: ${plan.reason}`);
        state.lastActedCandle = decision.candleTime; // set before sending so a crash cannot double-send
        save();
        const fill = await placeOrder(plan);
        applyFill(state, fill, decision.candleTime);
        appendFileSync(ordersLog, `${JSON.stringify({ mode: config.mode, exchange: config.exchange, symbol: config.symbol, ...fill })}\n`);
        log(fill.amount > 0
          ? `Filled ${fill.side} ${fill.amount} at ${fill.price}${fill.simulated ? " (simulated)" : ""}.`
          : `Sent ${fill.side} order ${fill.id} but could not read a fill (status ${fill.status || "unknown"}). Check your exchange account.`);
      }
    }
    save();
  } catch (error) {
    log(`Problem talking to ${config.exchange}: ${error.message}`);
  }
}

// Market checks and the kill switch talk to the exchange with awaits in between. Run them one at a
// time so a slow check cannot overlap the next timer tick or a Kill press: overlapping runs could
// read the same position and both send a sell, or buy just after the kill switch sold.
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}
let checkPending = false;
function scheduleCheck() {
  if (checkPending) return queue; // the previous check is still running; skip this tick
  checkPending = true;
  return serial(async () => {
    try { await check(); } finally { checkPending = false; }
  });
}

async function flatten(why) {
  if (state.positionQty <= 0 || !lastPrice) return;
  try {
    const ticker = await exchange.fetchTicker(config.symbol);
    const { baseFree } = await balances();
    const amount = Math.min(state.positionQty, baseFree);
    if (amount <= 0) return;
    const fill = await placeOrder({ action: "sell", amount, price: ticker.bid, reason: why });
    applyFill(state, fill, state.lastActedCandle);
    appendFileSync(ordersLog, `${JSON.stringify({ mode: config.mode, exchange: config.exchange, symbol: config.symbol, reason: why, ...fill })}\n`);
    log(`Sold the bot's ${fill.amount} ${config.symbol.split("/")[0]} (${why}).`);
  } catch (error) {
    log(`Could not sell after ${why}: ${error.message}. Check your exchange account.`);
  }
  save();
}

// ---------- local control panel (only for this computer) ----------
const allowedOrigins = new Set(config.allowedOrigins || ["https://mikuro.vercel.app", "http://localhost:5173"]);
function status() {
  const value = equity(state, config, lastPrice);
  return {
    version: VERSION,
    mode: config.mode,
    exchange: config.exchange,
    symbol: config.symbol,
    timeframe: config.timeframe,
    strategy: config.strategy,
    limits: config.limits,
    paused: state.paused,
    halted: state.halted,
    haltReason: state.haltReason,
    lastPrice,
    equity: value,
    profit: value - config.limits.capitalQuote,
    todayProfit: value - state.dayStartEquity,
    positionQty: state.positionQty,
    entryPrice: state.entryPrice,
    feesPaid: state.feesPaid,
    tradesToday: state.tradesToday,
    lastDecision: state.lastDecision,
    lastCheck,
    nextCheckInSeconds: config.checkEverySeconds,
    orders: state.orders.slice(0, 25),
  };
}

const port = Number(env.MIKURO_BOT_PORT || 8787);
// Only answer requests addressed to this computer by name, which blocks DNS-rebinding tricks
// where a website points its own domain at 127.0.0.1 to read the dashboard and its token.
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const dashboard = readFileSync(join(HERE, "dashboard.html"), "utf8").replace("__CONTROL_TOKEN__", controlToken);

const server = createServer(async (req, res) => {
  if (!allowedHosts.has(req.headers.host)) return res.writeHead(421, { "Content-Type": "text/plain" }).end("Wrong host.");
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Private-Network", "true"); // lets the https site reach this local server
  }
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const send = (code, body) => res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));
  const own = origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
  if (origin && !own && !allowedOrigins.has(origin)) return send(403, { error: "This site is not allowed to control the bot." });
  const path = new URL(req.url, "http://localhost").pathname;
  if (req.method === "GET" && path === "/") {
    // The bot's own dashboard. Same origin as the API, so browsers never block it.
    // It embeds the control token, so another site must never be able to read it, even an
    // allowed one: a cross-origin fetch of this page would hand that site the token.
    if (origin && !own) return send(403, { error: "Open the dashboard directly in your browser." });
    return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'self'; img-src 'self' https://mikuro.vercel.app; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" }).end(dashboard);
  }
  if (req.headers.authorization !== `Bearer ${controlToken}`) return send(401, { error: "Wrong or missing control token." });

  if (req.method === "GET" && path === "/status") return send(200, status());
  if (req.method === "POST" && path === "/pause") { state.paused = true; save(); log("Paused from the Bot page."); return send(200, status()); }
  if (req.method === "POST" && path === "/resume") { state.paused = false; save(); log("Resumed from the Bot page."); return send(200, status()); }
  if (req.method === "POST" && path === "/kill") {
    halt(state, "kill", "Kill switch pressed.");
    log("KILL SWITCH: no more orders. Selling the bot's coins.");
    await serial(() => flatten("kill switch"));
    save();
    return send(200, status());
  }
  if (req.method === "POST" && path === "/reset") {
    if (state.positionQty > 0) return send(409, { error: "The bot still holds coins. Press Kill first so it sells them." });
    state = freshState(config);
    sim = { quote: config.limits.capitalQuote, base: 0 };
    save();
    log("State reset from the Bot page.");
    return send(200, status());
  }
  return send(404, { error: "Unknown command." });
});

// ---------- start ----------
try {
  await exchange.loadMarkets();
  market = exchange.market(config.symbol);
} catch (error) {
  console.error(`Could not load ${config.symbol} on ${config.exchange}: ${error.message}`);
  process.exit(1);
}
if (config.mode !== "dry-run") {
  // Fail fast if the keys are wrong, before any trading decision.
  try { await exchange.fetchBalance(); } catch (error) {
    console.error(`Your ${config.exchange} keys were rejected: ${error.message}`);
    process.exit(1);
  }
}
server.listen(port, "127.0.0.1", () => {
  const banner = { "dry-run": "DRY RUN · simulated money", testnet: "TESTNET · exchange play money", live: "LIVE · REAL MONEY" }[config.mode];
  console.log(`\n  Mikuro Bot ${VERSION} · ${banner}`);
  console.log(`  ${config.exchange} ${config.symbol} · ${config.strategy.rule} on ${config.timeframe} candles · checks every ${config.checkEverySeconds}s`);
  console.log(`  Limits: ${config.limits.capitalQuote} capital, ${config.limits.maxOrderQuote} max order, ${config.limits.maxDailyLossPct}% daily loss, ${config.limits.maxDrawdownPct}% drawdown`);
  console.log(`\n  Dashboard: open http://127.0.0.1:${port} in your browser`);
  console.log(`  (Or connect the Bot page on mikuro.vercel.app with address http://127.0.0.1:${port} and token ${controlToken})\n`);
});
await scheduleCheck();
const timer = setInterval(scheduleCheck, config.checkEverySeconds * 1000);
process.on("SIGINT", () => {
  clearInterval(timer);
  save();
  console.log("\nStopped. The bot's coins (if any) stay in your exchange account.");
  process.exit(0);
});
