"use strict";

// Pure helpers for the AI explainer: validate what the browser sends and build the prompt.
// Kept separate from the HTTP handler so they can be unit-tested without network access.

const MAX_BODY_BYTES = 8_000;
const STRATEGY_KEYS = ["rule", "ml", "benchmark"];
const METRIC_KEYS = [
  "totalReturnPct", "maxDrawdownPct", "annualizedSharpe", "annualizedSortino", "trades", "winRatePct",
  "avgWinPct", "avgLossPct", "profitFactor", "avgHoldingHours", "timeInMarketPct",
];

const SYSTEM_PROMPT = `You explain backtest results from Mikuro, a paper-trading research tool, to a curious non-expert.
You receive one backtest summary as JSON: the market, period, candle interval, costs, exposure, and metrics for three strategies (a rule strategy, an experimental logistic-regression "ML challenger", and buy-and-hold), plus walk-forward fold results and, if run, a parameter sweep.

Explain what most likely drove each strategy's result: the market's own move over the test window, how often each strategy was in the market, how many trades it made and how much fees and slippage cost it, and its drawdown. Then name the one or two biggest reasons to distrust the result (for example very few trades, a short test window, costs eating the returns, unstable walk-forward folds, or a sweep winner that failed on unseen data).

Rules:
- Use only the numbers provided; do not invent data or claim knowledge of later prices.
- Never recommend buying, selling, or holding any asset, and never predict future prices or say a strategy "will" work.
- Plain text only: no markdown, headings, bullet symbols or bold. Three short paragraphs, under 220 words in total.`;

function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function cleanText(value, max = 60) {
  return typeof value === "string" ? value.replace(/[^\w .,:/()%+\-·&]/g, "").slice(0, max) : null;
}

// Returns a normalized summary or throws an Error with a user-safe message.
function validateSummary(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Send a backtest summary as JSON.");
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) throw new Error("The backtest summary is too large.");
  const product = cleanText(body.product, 20);
  if (!product || !/^[A-Z0-9]+-USD$/.test(product)) throw new Error("Unknown market in the backtest summary.");

  const strategies = {};
  for (const key of STRATEGY_KEYS) {
    const source = body.strategies?.[key];
    if (!source || typeof source !== "object") throw new Error(`Missing ${key} results in the backtest summary.`);
    const metrics = { name: cleanText(source.name) || key };
    for (const metric of METRIC_KEYS) metrics[metric] = finiteOrNull(source[metric]);
    if (metrics.totalReturnPct === null) throw new Error(`Missing ${key} return in the backtest summary.`);
    strategies[key] = metrics;
  }

  const folds = Array.isArray(body.walkForward) ? body.walkForward.slice(0, 8).map((fold) => ({
    rule: finiteOrNull(fold?.rule), ml: finiteOrNull(fold?.ml), benchmark: finiteOrNull(fold?.benchmark),
  })) : [];

  const sweep = body.sweep && typeof body.sweep === "object" ? {
    combinations: finiteOrNull(body.sweep.combinations),
    best: cleanText(body.sweep.best, 80),
    bestTrainReturnPct: finiteOrNull(body.sweep.bestTrainReturnPct),
    bestTestReturnPct: finiteOrNull(body.sweep.bestTestReturnPct),
    bestTestRank: finiteOrNull(body.sweep.bestTestRank),
    defaultTestReturnPct: finiteOrNull(body.sweep.defaultTestReturnPct),
  } : null;

  return {
    product,
    period: cleanText(body.period, 60),
    interval: cleanText(body.interval, 20),
    testCandles: finiteOrNull(body.testCandles),
    feePct: finiteOrNull(body.feePct),
    slippagePct: finiteOrNull(body.slippagePct),
    exposurePct: finiteOrNull(body.exposurePct),
    strategies,
    walkForward: folds,
    sweep,
  };
}

function buildMessages(summary) {
  return [{
    role: "user",
    content: `Explain this backtest.\n\n${JSON.stringify(summary, null, 2)}`,
  }];
}

// Strip any markdown the model adds anyway, so the page can render plain paragraphs.
function toPlainText(text) {
  return String(text)
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "")
    .trim();
}

module.exports = { MAX_BODY_BYTES, SYSTEM_PROMPT, validateSummary, buildMessages, toPlainText };
