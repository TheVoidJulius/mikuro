import { percent, price } from "./format.js";

// Turns what is happening in the app into a pose and one short, plain sentence for Mikuro.
export function homeMood({ feed, assets, engine, lastEvent }) {
  if (lastEvent && Date.now() - Date.parse(lastEvent.at) < 20_000) {
    if (lastEvent.kind === "alert") return { pose: "shocked", line: lastEvent.detail };
    if (lastEvent.kind === "buy") return { pose: "cool", line: `${lastEvent.title}. Fingers crossed!` };
    if (lastEvent.kind === "sell") return { pose: "proud", line: `${lastEvent.title}. Cash is safe again.` };
    if (lastEvent.kind === "stop") return { pose: "angry", line: "A safety limit stopped practice. That's what limits are for." };
  }
  if (feed.status === "off") return { pose: "sleep", line: "Prices are asleep. Wake them up and I'll keep watch." };
  if (feed.status === "connecting") return { pose: "confused", line: "Calling Coinbase for fresh prices…" };
  if (feed.status === "error") return { pose: "dizzy", line: `Something went wrong: ${feed.error}` };
  if (engine?.enabled) return { pose: "laptop", line: `I'm practicing with ${engine.productId.split("-")[0]} right now. Pretend money only.` };
  const movers = assets.filter((asset) => Number.isFinite(asset.change24h));
  if (!movers.length) return { pose: "smug", line: "Prices are live. Pick a coin to look closer." };
  const best = movers.reduce((top, asset) => (asset.change24h > top.change24h ? asset : top));
  const worst = movers.reduce((low, asset) => (asset.change24h < low.change24h ? asset : low));
  const average = movers.reduce((sum, asset) => sum + asset.change24h, 0) / movers.length;
  if (average > 3) return { pose: "laugh", line: `Green everywhere! ${best.short} is up ${percent(best.change24h, 1)} today.` };
  if (average > 0) return { pose: "proud", line: `A calm, slightly happy day. ${best.short} leads at ${percent(best.change24h, 1)}.` };
  if (average < -3) return { pose: "shocked", line: `Ouch, a red day. ${worst.short} is down ${percent(worst.change24h, 1)}.` };
  return { pose: "smug", line: `A slow, slightly red day. ${worst.short} is at ${price(worst.price)}.` };
}

export function practiceMood(engine, feed) {
  if (!engine) return { pose: "arms", line: "Give me some pretend money and a coin, and I'll show you how a trading bot thinks." };
  if (engine.halted) return { pose: "angry", line: engine.haltReason || "Practice is stopped." };
  if (!engine.enabled) {
    if (engine.status === "paused-reload") return { pose: "sleep", line: "I napped when the page reloaded. Press Resume to keep practicing." };
    if (engine.status === "paused-feed") return { pose: "sleep", line: "Prices went to sleep, so I paused. Wake them up, then resume." };
    return { pose: "lie", line: "Paused. Your pretend coins and cash are safe." };
  }
  if (feed.status !== "live") return { pose: "confused", line: "My prices look old, so I'm waiting before I do anything." };
  if (engine.status === "warming") {
    const left = Math.max(0, 26 - engine.samples.length);
    return { pose: "laptop", line: `Learning the rhythm: ${left} more price check${left === 1 ? "" : "s"} (one every 30 s) before my first move.` };
  }
  if (engine.status === "wide-spread") return { pose: "confused", line: "Buyers and sellers are far apart right now, so I'm sitting this one out." };
  if (engine.quantity > 0) return { pose: "cool", line: "I'm holding coins. I'll sell when my signal turns." };
  return { pose: "laptop", line: "Watching the market. I'll buy when my signal says go." };
}

const size = (value) => `${Math.abs(value).toFixed(2)}%`;

export function verdict(result, ruleName, coinShort) {
  const rule = result.ema.totalReturnPct;
  const hold = result.benchmark.totalReturnPct;
  const beat = rule > hold;
  if (rule > 0 && beat) return { pose: "laugh", line: `"${ruleName}" made ${percent(rule)} and beat just holding ${coinShort} (${percent(hold)}). Nice, but one test is not proof.` };
  if (rule > 0) return { pose: "proud", line: `"${ruleName}" made ${percent(rule)}, but simply holding ${coinShort} did better (${percent(hold)}).` };
  if (beat) return { pose: "cool", line: `"${ruleName}" lost ${size(rule)}, but holding ${coinShort} lost more (${size(hold)}). It dodged some of the fall.` };
  if (rule < -10) return { pose: "shocked", line: `Yikes. "${ruleName}" lost ${size(rule)} here. Good thing this was pretend!` };
  return { pose: "confused", line: `"${ruleName}" lost ${size(rule)}, and holding ${coinShort} did ${percent(hold)}. This idea didn't fit this period.` };
}
