"use strict";

// Coinbase Exchange public WebSocket ticker: parsing and reconnect timing, kept pure for tests.
(() => {
  const URL = "wss://ws-feed.exchange.coinbase.com";
  const positive = (value) => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  };

  function subscribeMessage(productIds) {
    return JSON.stringify({ type: "subscribe", product_ids: productIds, channels: ["ticker"] });
  }

  // Returns a normalized tick, or null for anything that is not a usable ticker message.
  function parseTicker(raw) {
    let message;
    try {
      message = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
    if (!message || message.type !== "ticker" || typeof message.product_id !== "string") return null;
    const price = positive(message.price);
    const time = Date.parse(message.time);
    if (!price || !Number.isFinite(time)) return null;
    const open24h = positive(message.open_24h);
    return {
      productId: message.product_id,
      price,
      bid: positive(message.best_bid),
      ask: positive(message.best_ask),
      volume: positive(message.volume_24h),
      open24h,
      change24hPct: open24h ? (price / open24h - 1) * 100 : null,
      time,
    };
  }

  // 1s, 2s, 4s … capped at 30s, so a flaky connection does not hammer Coinbase.
  function reconnectDelay(attempt) {
    return Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt));
  }

  globalThis.MikuroStream = Object.freeze({ url: URL, subscribeMessage, parseTicker, reconnectDelay });
})();
