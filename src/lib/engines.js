// The tested logic modules are plain scripts that register themselves on globalThis (so Node's
// test runner can require them). Importing them here runs them once and re-exports the APIs.
import "./backtest.js";
import "./paper-engine.js";
import "./alerts.js";
import "./stream.js";

export const Backtest = globalThis.MikuroBacktest;
export const PaperEngine = globalThis.MikuroPaperEngine;
export const Alerts = globalThis.MikuroAlerts;
export const Stream = globalThis.MikuroStream;
