"use strict";

// Price alerts: pure helpers so the trigger rules can be unit-tested without a browser.
(() => {
  const MAX_ALERTS = 20;
  const DIRECTIONS = ["above", "below"];

  function create(productId, direction, price, now = Date.now()) {
    if (typeof productId !== "string" || !/^[A-Z0-9]+-USD$/.test(productId)) throw new Error("Choose a Coinbase USD market.");
    if (!DIRECTIONS.includes(direction)) throw new Error("Choose whether the price should go above or below the target.");
    if (!Number.isFinite(price) || price <= 0 || price > 10_000_000) throw new Error("Enter a target price greater than zero.");
    return {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      productId,
      direction,
      price,
      createdAt: new Date(now).toISOString(),
      triggeredAt: null,
      triggeredPrice: null,
    };
  }

  function isValid(alert) {
    return Boolean(alert) && typeof alert.id === "string" && typeof alert.productId === "string" &&
      DIRECTIONS.includes(alert.direction) && Number.isFinite(alert.price) && alert.price > 0 &&
      typeof alert.createdAt === "string" &&
      (alert.triggeredAt === null || typeof alert.triggeredAt === "string");
  }

  function crossed(alert, price) {
    return alert.direction === "above" ? price >= alert.price : price <= alert.price;
  }

  // Returns a new list with newly hit alerts marked, plus the alerts that fired this time.
  // Each alert fires once; quotes is a { productId: price } map of the latest snapshots.
  function evaluate(alerts, quotes, now = Date.now()) {
    const fired = [];
    const next = alerts.map((alert) => {
      const price = quotes[alert.productId];
      if (alert.triggeredAt || !Number.isFinite(price) || !crossed(alert, price)) return alert;
      const hit = { ...alert, triggeredAt: new Date(now).toISOString(), triggeredPrice: price };
      fired.push(hit);
      return hit;
    });
    return { alerts: next, fired };
  }

  globalThis.MikuroAlerts = Object.freeze({ create, isValid, evaluate, crossed, maxAlerts: MAX_ALERTS });
})();
