// Read-only Coinbase Exchange public market data. No keys, cookies or account endpoints.
const API = "https://api.exchange.coinbase.com";

export const PRODUCTS = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "ADA-USD"];
export const COINS = {
  BTC: { name: "Bitcoin", hue: "btc" },
  ETH: { name: "Ethereum", hue: "eth" },
  SOL: { name: "Solana", hue: "sol" },
  XRP: { name: "XRP", hue: "xrp" },
  ADA: { name: "Cardano", hue: "ada" },
};
export const POLL_INTERVAL = 30_000;
export const CHART_RANGES = {
  "1D": { label: "Day", granularity: 300, seconds: 24 * 3600 },
  "1W": { label: "Week", granularity: 3600, seconds: 7 * 24 * 3600 },
  "1M": { label: "Month", granularity: 21600, seconds: 30 * 24 * 3600 },
  "3M": { label: "3 months", granularity: 86400, seconds: 90 * 24 * 3600 },
};
const MAX_BACKTEST_CANDLES = 2_400;
const PAGE_DELAY = 250;

export async function fetchJson(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`${API}${path}`, {
      headers: { Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 429) throw new Error("Coinbase is asking us to slow down. Try again in a minute.");
      throw new Error(`Coinbase answered with an error (${response.status}).`);
    }
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Coinbase took too long to answer.");
    if (error instanceof TypeError) throw new Error("Couldn't reach Coinbase. Check your internet connection.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function coinFor(productId) {
  const short = productId.split("-")[0];
  return { productId, short, symbol: `${short}/USD`, ...(COINS[short] || { name: short, hue: "btc" }) };
}

export async function loadAssets() {
  const products = await fetchJson("/products");
  if (!Array.isArray(products)) throw new Error("Coinbase sent an unexpected market list.");
  const live = new Set(products
    .filter((product) => PRODUCTS.includes(product.id) && product.quote_currency === "USD" &&
      product.status === "online" && product.trading_disabled !== true)
    .map((product) => product.id));
  const assets = PRODUCTS.filter((id) => live.has(id)).map((id) => ({
    ...coinFor(id), price: null, bid: null, ask: null, volume: null, change24h: null, time: null,
  }));
  if (!assets.length) throw new Error("None of Mikuro's coins are available on Coinbase right now.");
  return assets;
}

export async function loadTicker(productId) {
  const ticker = await fetchJson(`/products/${encodeURIComponent(productId)}/ticker`);
  const price = Number(ticker.price);
  const time = Date.parse(ticker.time);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(time)) throw new Error(`Bad price for ${productId}.`);
  const positive = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null);
  return { price, bid: positive(ticker.bid), ask: positive(ticker.ask), volume: positive(ticker.volume), time };
}

function parseCandles(rows) {
  if (!Array.isArray(rows)) throw new Error("Coinbase sent unexpected price history.");
  return rows
    .filter((row) => Array.isArray(row) && row.length >= 5)
    .map((row) => ({ time: Number(row[0]), low: Number(row[1]), high: Number(row[2]), open: Number(row[3]), close: Number(row[4]) }))
    .filter((candle) => Number.isFinite(candle.time) &&
      [candle.low, candle.high, candle.open, candle.close].every((value) => Number.isFinite(value) && value > 0) &&
      candle.high >= Math.max(candle.open, candle.close) && candle.low <= Math.min(candle.open, candle.close));
}

export async function loadChartCandles(productId, rangeKey) {
  const range = CHART_RANGES[rangeKey];
  const end = new Date();
  const start = new Date(end.getTime() - range.seconds * 1000);
  const query = new URLSearchParams({ granularity: String(range.granularity), start: start.toISOString(), end: end.toISOString() });
  const candles = parseCandles(await fetchJson(`/products/${encodeURIComponent(productId)}/candles?${query}`))
    .sort((left, right) => left.time - right.time);
  if (candles.length < 2) throw new Error("Not enough price history for this range yet.");
  return candles;
}

// Pages through Coinbase's 300-candle limit for a backtest window.
export async function loadBacktestCandles(productId, days, granularity, minimum, onProgress) {
  const endMs = Date.now();
  const startMs = endMs - days * 24 * 3600 * 1000;
  const expected = Math.ceil((endMs - startMs) / 1000 / granularity) + 2;
  if (expected < minimum) throw new Error("That's too short a history for this candle size. Pick more days or smaller candles.");
  if (expected > MAX_BACKTEST_CANDLES) throw new Error("That's too many candles. Pick fewer days or bigger candles.");
  const stepMs = granularity * 1000;
  const byTime = new Map();
  let pageStart = startMs - stepMs;
  let pages = 0;
  const totalPages = Math.ceil((endMs - pageStart) / (stepMs * 299));
  while (pageStart < endMs) {
    const pageEnd = Math.min(endMs, pageStart + stepMs * 299);
    const query = new URLSearchParams({ granularity: String(granularity), start: new Date(pageStart).toISOString(), end: new Date(pageEnd).toISOString() });
    for (const candle of parseCandles(await fetchJson(`/products/${encodeURIComponent(productId)}/candles?${query}`))) {
      if (candle.time * 1000 >= startMs - stepMs && candle.time * 1000 + stepMs <= endMs) byTime.set(candle.time, candle);
    }
    pages += 1;
    onProgress?.(pages / totalPages, byTime.size);
    pageStart = pageEnd;
    if (pageStart < endMs) await new Promise((resolve) => setTimeout(resolve, PAGE_DELAY));
  }
  const candles = [...byTime.values()].sort((left, right) => left.time - right.time);
  if (candles.length < minimum) throw new Error(`Coinbase only had ${candles.length} candles; I need at least ${minimum}.`);
  return candles;
}
