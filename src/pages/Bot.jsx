import { useCallback, useEffect, useState } from "react";
import Mascot from "../components/Mascot.jsx";
import { timeAgo, tone } from "../lib/format.js";
import { log, toast } from "../store.js";

const KEY = "mikuro-bot-connection";
const GUIDE = "https://github.com/TheVoidJulius/mikuro/blob/main/docs/LIVE-TRADING.md";
const MODE = {
  "dry-run": { label: "Dry run", note: "Simulated money. No orders reach the exchange.", pose: "laptop" },
  testnet: { label: "Testnet", note: "Exchange play money. Real orders, fake coins.", pose: "cool" },
  live: { label: "LIVE · real money", note: "Real orders with real money, within your limits.", pose: "shocked" },
};
const EXCHANGES = [
  { name: "Binance", india: "Yes (FIU-IND registered)", notes: "Not for the US, Canada or the Netherlands. Has a testnet." },
  { name: "Bybit", india: "Yes (FIU-IND registered)", notes: "Not for the US, Canada, Singapore and others; UK access is limited. Has a testnet." },
  { name: "KuCoin", india: "Yes (FIU-IND registered)", notes: "Not for the US and some other countries. No testnet in Mikuro." },
  { name: "OKX", india: "Check first", notes: "Not for the US (except its own US app) and some others. Has a demo mode." },
  { name: "Coinbase", india: "Yes (FIU-IND registered)", notes: "Strong in the US, UK and EU. No testnet in Mikuro." },
  { name: "Kraken", india: "Check first", notes: "US, UK, EU and many others. No testnet in Mikuro." },
];

function readConnection() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { url: "http://127.0.0.1:8787", token: "" }; } catch { return { url: "http://127.0.0.1:8787", token: "" }; }
}

export default function Bot() {
  const [connection, setConnection] = useState(readConnection);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const call = useCallback(async (path, method = "GET", target = connection) => {
    const response = await fetch(`${target.url.replace(/\/$/, "")}${path}`, { method, headers: { Authorization: `Bearer ${target.token}` } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `The bot answered with an error (${response.status}).`);
    return data;
  }, [connection]);

  useEffect(() => {
    if (!connection.token) return undefined;
    let stopped = false;
    const refresh = () => call("/status").then((data) => { if (!stopped) { setStatus(data); setError(""); } })
      .catch((problem) => { if (!stopped) { setStatus(null); setError(problem.message === "Failed to fetch" ? "I can't reach your bot. Is it running on this computer?" : problem.message); } });
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { stopped = true; clearInterval(timer); };
  }, [connection, call]);

  const connect = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { url: String(form.get("url")).trim(), token: String(form.get("token")).trim() };
    setBusy(true);
    try {
      const data = await call("/status", "GET", next);
      localStorage.setItem(KEY, JSON.stringify(next));
      setConnection(next);
      setStatus(data);
      toast(`Connected to your bot (${MODE[data.mode].label}).`, { mood: "laugh" });
    } catch (problem) {
      toast(problem.message === "Failed to fetch" ? "I can't reach your bot at that address. Is it running?" : problem.message, { error: true });
    } finally {
      setBusy(false);
    }
  };

  const command = async (path, confirmText, done) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try {
      setStatus(await call(path, "POST"));
      toast(done, { mood: path === "/kill" ? "angry" : "proud" });
      log(path === "/kill" ? "stop" : "practice", `Bot: ${done}`);
    } catch (problem) {
      toast(problem.message, { error: true });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = () => {
    localStorage.removeItem(KEY);
    setConnection({ url: connection.url, token: "" });
    setStatus(null);
  };

  const mode = status ? MODE[status.mode] : null;
  const say = !status ? "I can trade on your own exchange account, from your own computer. Your keys never leave it."
    : status.halted ? `I've stopped: ${status.haltReason}`
      : status.paused ? "Paused. I won't place any orders until you resume."
        : status.lastCheck?.message || "Watching the market.";

  return (
    <>
      <header className="page-head">
        <Mascot pose={!status ? "arms" : status.halted ? "angry" : status.paused ? "sleep" : mode.pose} size={170} say={say} />
        <div>
          <h1 className="page-title">Auto bot</h1>
          <p className="lede">Mikuro Bot trades for you on your own exchange account: dry run first, then testnet, then real money if you choose. Hard safety limits are always on.</p>
        </div>
      </header>

      {status ? (
        <>
          <section className={`bot-hero bot-${status.mode}`}>
            <div>
              <p className="bot-mode">{mode.label}</p>
              <p className="hint">{mode.note}</p>
              <p className="big-number">{status.equity.toFixed(2)} <small>{status.symbol.split("/")[1]}</small></p>
              <p className={tone(status.profit)}>{status.profit >= 0 ? "Up" : "Down"} {Math.abs(status.profit).toFixed(2)} since the start · today {status.todayProfit >= 0 ? "+" : "−"}{Math.abs(status.todayProfit).toFixed(2)}</p>
            </div>
            <dl className="account-facts">
              <div><dt>Exchange</dt><dd>{status.exchange} · {status.symbol}</dd></div>
              <div><dt>Holding</dt><dd>{status.positionQty ? `${status.positionQty.toPrecision(4)} ${status.symbol.split("/")[0]}` : "Cash only"}</dd></div>
              <div><dt>Price</dt><dd>{status.lastPrice?.toLocaleString() ?? "—"}</dd></div>
              <div><dt>Trades today</dt><dd>{status.tradesToday} of {status.limits.maxTradesPerDay}</dd></div>
            </dl>
            <div className="account-actions">
              {status.paused ? <button className="btn btn-primary" disabled={busy || status.halted} onClick={() => command("/resume", "", "Resumed")}>Resume</button>
                : <button className="btn" disabled={busy || status.halted} onClick={() => command("/pause", "", "Paused")}>Pause</button>}
              {!status.halted && <button className="btn btn-danger" disabled={busy} onClick={() => command("/kill", "Kill switch: stop the bot and sell the coins it bought? It won't trade again until you reset it.", "Kill switch pressed")}>Kill switch</button>}
              {status.halted && status.positionQty === 0 && <button className="btn" disabled={busy} onClick={() => command("/reset", "Reset the bot? Its counters and history start fresh.", "Bot reset")}>Reset</button>}
              <button className="btn btn-ghost" onClick={disconnect}>Disconnect</button>
            </div>
          </section>

          <section className="home-grid">
            <div className="panel">
              <h2>What I'm thinking</h2>
              <p className="bot-thought">{status.lastDecision?.reason || "Waiting for enough candles…"}</p>
              <p className="hint">Strategy: {status.strategy.rule} on {status.timeframe} candles. Last check {status.lastCheck?.at ? timeAgo(status.lastCheck.at) : "—"}.</p>
            </div>
            <div className="panel">
              <h2>Safety limits</h2>
              <ul className="limits">
                <li><span>Money the bot may use</span><b>{status.limits.capitalQuote} {status.symbol.split("/")[1]}</b></li>
                <li><span>Biggest single buy</span><b>{status.limits.maxOrderQuote}</b></li>
                <li><span>Stop for the day after losing</span><b>{status.limits.maxDailyLossPct}%</b></li>
                <li><span>Stop for good after falling</span><b>{status.limits.maxDrawdownPct}%</b></li>
                <li><span>Fees paid so far</span><b>{status.feesPaid.toFixed(4)}</b></li>
              </ul>
              <p className="hint">Change limits in bot/config.json and restart the bot.</p>
            </div>
            <div className="panel panel-wide">
              <h2>Orders</h2>
              {status.orders.length ? (
                <ol className="moves">
                  {status.orders.map((order) => (
                    <li key={order.id} className={order.side === "buy" ? "is-buy" : "is-sell"}>
                      <span className="move-side">{order.side === "buy" ? "Bought" : "Sold"}</span>
                      <span><strong>{Number(order.amount).toPrecision(4)} at {Number(order.price).toLocaleString()}</strong><small>{order.simulated ? "Simulated fill" : `Order ${order.id}`}</small></span>
                      <time dateTime={order.time}>{timeAgo(order.time)}</time>
                    </li>
                  ))}
                </ol>
              ) : <p className="hint">No orders yet. I only trade when my strategy changes its mind, at most once per candle.</p>}
            </div>
          </section>
        </>
      ) : (
        <>
          <ol className="wizard">
            <li className="step">
              <h2><span className="step-no">1</span>Pick an exchange you can use</h2>
              <div className="table-wrap">
                <table className="exchange-table">
                  <thead><tr><th scope="col">Exchange</th><th scope="col">India</th><th scope="col">Good to know</th></tr></thead>
                  <tbody>{EXCHANGES.map((item) => <tr key={item.name}><th scope="row">{item.name}</th><td>{item.india}</td><td>{item.notes}</td></tr>)}</tbody>
                </table>
              </div>
              <p className="hint">Rules change often. Always check the exchange's own terms for your country, and never use a VPN to get around them. <a href={GUIDE} target="_blank" rel="noreferrer">Full country guide</a></p>
            </li>
            <li className="step">
              <h2><span className="step-no">2</span>Run Mikuro Bot on your computer</h2>
              <ol className="setup-steps">
                <li>Install <a href="https://nodejs.org" target="_blank" rel="noreferrer">Node.js</a> (version 20 or newer) and download Mikuro from GitHub.</li>
                <li>In the <code>bot</code> folder, copy <code>config.example.json</code> to <code>config.json</code>. It starts in <b>dry run</b> with simulated money.</li>
                <li>For testnet or live, copy <code>.env.example</code> to <code>.env</code> and paste an API key with <b>trading only, no withdrawals</b>.</li>
                <li>Run <code>npm install</code> then <code>npm start</code>.</li>
              </ol>
              <p className="hint">Your keys stay in that .env file on your computer. Mikuro's website never sees them.</p>
            </li>
            <li className="step">
              <h2><span className="step-no">3</span>Watch and control it</h2>
              <p>Your bot has its own dashboard, served from your computer, with Pause, Resume and the Kill switch.</p>
              <a className="btn btn-primary" href="http://127.0.0.1:8787/" target="_blank" rel="noreferrer">Open my bot's dashboard</a>
              <p className="hint">Or connect this page with the address and token the bot printed. Some browsers block websites from talking to your own computer; if this doesn't connect, use the dashboard instead.</p>
              <form className="connect-form" onSubmit={connect}>
                <label>Bot address<input name="url" defaultValue={connection.url} required /></label>
                <label>Token<input name="token" defaultValue={connection.token} required placeholder="Paste the token the bot printed" autoComplete="off" /></label>
                <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
              </form>
              {error && <p className="warn">{error}</p>}

            </li>
          </ol>
          <p className="hint risk-note">Trading can lose money, including all of the money you give the bot. Past results from tests don't promise future profits. In India, crypto profits are taxed at 30% with 1% TDS on sales. Mikuro is a tool, not financial advice.</p>
        </>
      )}
    </>
  );
}
