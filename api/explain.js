"use strict";

// Vercel serverless function: POST /api/explain with a backtest summary, returns a plain-English
// explanation from Claude. The API key stays server-side in the ANTHROPIC_API_KEY env var.
const Anthropic = require("@anthropic-ai/sdk").default;
const { SYSTEM_PROMPT, validateSummary, buildMessages, toPlainText } = require("./_explain-core.js");

const MODEL = "claude-opus-5-5";
const RATE_LIMIT = { windowMs: 10 * 60_000, max: 5 };
// Best effort only: each serverless instance keeps its own counts.
const recentRequests = new Map();

function rateLimited(ip, now = Date.now()) {
  const times = (recentRequests.get(ip) || []).filter((time) => now - time < RATE_LIMIT.windowMs);
  times.push(now);
  recentRequests.set(ip, times);
  if (recentRequests.size > 5_000) recentRequests.clear();
  return times.length > RATE_LIMIT.max;
}

function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { error: "Use POST." });
  }
  if (!sameSite(req)) return send(res, 403, { error: "Requests are only accepted from the Mikuro site." });
  if (!process.env.ANTHROPIC_API_KEY) {
    return send(res, 503, { error: "not_configured", message: "The AI explainer is not set up yet. Add ANTHROPIC_API_KEY in the Vercel project settings." });
  }
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) return send(res, 429, { error: "Too many explanations requested. Try again in a few minutes." });

  let summary;
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    summary = validateSummary(body);
  } catch (error) {
    return send(res, 400, { error: error.message || "Invalid backtest summary." });
  }

  const client = new Anthropic();
  try {
    // Server-side fallback: if a safety classifier declines, the API retries on a fallback model.
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM_PROMPT,
      messages: buildMessages(summary),
    });
    if (response.stop_reason === "refusal") {
      return send(res, 422, { error: "The explainer declined this request." });
    }
    const text = response.content.filter((block) => block.type === "text").map((block) => block.text).join("\n\n");
    if (!text.trim()) return send(res, 502, { error: "The explainer returned an empty answer." });
    return send(res, 200, { explanation: toPlainText(text), model: response.model });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      return send(res, 503, { error: "not_configured", message: "The ANTHROPIC_API_KEY in Vercel was rejected. Check the key." });
    }
    if (error instanceof Anthropic.RateLimitError) return send(res, 429, { error: "The AI service is busy. Try again shortly." });
    if (error instanceof Anthropic.APIError) {
      console.error("Anthropic API error", error.status, error.message);
      return send(res, 502, { error: "The AI service returned an error. Try again later." });
    }
    console.error("Explainer failed", error);
    return send(res, 500, { error: "The explainer failed unexpectedly." });
  }
};
