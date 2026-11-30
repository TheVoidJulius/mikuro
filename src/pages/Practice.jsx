import { useState } from "react";
import LineChart from "../components/LineChart.jsx";
import Mascot from "../components/Mascot.jsx";
import { CoinBadge, FeedButton } from "../components/Shell.jsx";
import { PaperEngine } from "../lib/engines.js";
import { PRODUCTS, coinFor } from "../lib/coinbase.js";
import { practiceMood } from "../lib/mood.js";
import { money, percent, price, timeAgo, tone } from "../lib/format.js";
import { pausePractice, resetPractice, startPractice, stopPractice, toast, useStore } from "../store.js";

const BRAINS = [
  { id: "ema-12-26", name: "Ride the trend", pose: "cool", text: "Buys when the short-term average rises above the long-term one." },
  { id: "ml-challenger", name: "Robot guess", pose: "confused", text: "An experimental learning model that guesses the next move. Often wrong!" },
];

export default function Practice() {
  const engine = useStore((state) => state.engine);
  useStore((state) => state.engineTick);
  const feed = useStore((state) => state.feed);
  const assets = useStore((state) => state.assets);
  const mood = practiceMood(engine, feed);

  return (
    <>
      <header className="page-head">
        <Mascot pose={mood.pose} size={170} say={mood.line} side="left" />
        <div>
          <h1 className="page-title">Practice</h1>
          <p className="lede">I trade pretend money on live prices, so you can watch how a trading bot thinks. It only runs while this page is open.</p>
        </div>
      </header>
      {engine ? <Account engine={engine} feed={feed} assets={assets} /> : <Setup feed={feed} />}
    </>
  );
}

function Setup({ feed }) {
  const [productId, setProductId] = useState("BTC-USD");
  const [brain, setBrain] = useState(BRAINS[0].id);
  const [money0, setMoney0] = useState(10000);
  const defaults = PaperEngine.defaults;
  const [limits, setLimits] = useState({ exposurePct: defaults.exposurePct, feePct: defaults.feePct, slippagePct: defaults.slippagePct, maxDailyLossPct: defaults.maxDailyLossPct, maxDrawdownPct: defaults.maxDrawdownPct, maxSpreadPct: defaults.maxSpreadPct });
  const live = feed.status === "live" || feed.status === "stale";

  const go = () => {
    try {
      const config = PaperEngine.validateSettings({ ...defaults, ...Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, Number(value)])), strategy: brain, startingCapital: Number(money0) });
      startPractice(config, productId);
      toast("Practice started! I'll explain each move.", { mood: "laugh" });
    } catch (error) {
      toast(error.message, { error: true });
    }
  };
  const field = (key, label, step = 0.1) => (
    <label key={key}>{label}<input type="number" step={step} value={limits[key]} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })} /></label>
  );

  return (
    <ol className="wizard">
      <li className="step">
        <h2><span className="step-no">1</span>Which coin should I trade?</h2>
        <div className="choice-row">
          {PRODUCTS.map((id) => {
            const coin = coinFor(id);
            return <button key={id} className={`choice coin-choice ${id === productId ? "is-active" : ""}`} aria-pressed={id === productId} onClick={() => setProductId(id)}><CoinBadge coin={coin} size={34} /><span>{coin.name}</span></button>;
          })}
        </div>
      </li>
      <li className="step">
        <h2><span className="step-no">2</span>How should I decide?</h2>
        <div className="idea-grid idea-grid-2">
          {BRAINS.map((item) => (
            <button key={item.id} className={`idea ${item.id === brain ? "is-active" : ""}`} aria-pressed={item.id === brain} onClick={() => setBrain(item.id)}>
              <Mascot pose={item.pose} size={84} decorative />
              <strong>{item.name}</strong><span>{item.text}</span>
            </button>
          ))}
        </div>
      </li>
      <li className="step">
        <h2><span className="step-no">3</span>How much pretend money?</h2>
        <div className="choice-row">
          {[1000, 10000, 100000].map((amount) => (
            <button key={amount} className={`choice ${Number(money0) === amount ? "is-active" : ""}`} aria-pressed={Number(money0) === amount} onClick={() => setMoney0(amount)}>{money(amount).replace(".00", "")}</button>
          ))}
        </div>
        <details className="advanced">
          <summary>Safety limits and costs</summary>
          <div className="field-grid">
            {field("exposurePct", "Most I'll invest at once (%, up to 25)", 1)}
            {field("maxDailyLossPct", "Stop if I lose this much in a day (%)")}
            {field("maxDrawdownPct", "Stop if I fall this far from my best (%)")}
            {field("maxSpreadPct", "Skip when buyers and sellers are this far apart (%)", 0.05)}
            {field("feePct", "Fee per trade (%)", 0.01)}
            {field("slippagePct", "Slippage per trade (%)", 0.01)}
          </div>
        </details>
      </li>
      <li className="step step-go">
        {live ? <button className="btn btn-primary btn-big" onClick={go}>Start practicing</button> : (
          <div className="inline-empty"><p>I need live prices to practice.</p><FeedButton big /></div>
        )}
      </li>
    </ol>
  );
}

function Account({ engine, feed, assets }) {
  const coin = coinFor(engine.productId);
  const live = assets.find((asset) => asset.productId === engine.productId);
  const mark = live?.price ?? engine.lastPrice;
  const account = PaperEngine.summary(engine, mark);
  const brain = BRAINS.find((item) => item.id === engine.config.strategy);
  const prices = engine.samples.slice(-120);
  const canResume = !engine.enabled && !engine.halted;

  return (
    <>
      <section className="account-hero">
        <div className="account-main">
          <p className="hint">My pretend account · {brain?.name} on {coin.name}</p>
          <p className="big-number">{money(account.equity)}</p>
          <p className={`account-change ${tone(account.totalPnl)}`}>{account.totalPnl >= 0 ? "Up" : "Down"} {money(Math.abs(account.totalPnl))} ({percent((account.totalPnl / engine.startingCapital) * 100)}) since I started with {money(engine.startingCapital)}</p>
        </div>
        <dl className="account-facts">
          <div><dt>Cash</dt><dd>{money(account.cash)}</dd></div>
          <div><dt>{coin.short} held</dt><dd>{account.quantity ? account.quantity.toFixed(6) : "none"}</dd></div>
          <div><dt>{coin.short} price</dt><dd>{price(mark)}</dd></div>
          <div><dt>Status</dt><dd>{engine.enabled ? "Trading" : engine.halted ? "Stopped" : "Paused"}</dd></div>
        </dl>
        <div className="account-actions">
          {engine.enabled && <button className="btn" onClick={pausePractice}>Pause</button>}
          {canResume && (feed.status === "live" ? <button className="btn btn-primary" onClick={() => { try { startPractice(engine.config, engine.productId); } catch (error) { toast(error.message, { error: true }); } }}>Resume</button> : <FeedButton />)}
          {!engine.halted && <button className="btn btn-danger" onClick={() => { if (window.confirm("Stop practice now? I'll sell any pretend coins and this account can't be restarted.")) stopPractice(); }}>Emergency stop</button>}
          {!engine.enabled && <button className="btn btn-ghost" onClick={() => { if (window.confirm("Clear this practice account and start over? Its trade history will be removed.")) resetPractice(); }}>Start a new account</button>}
        </div>
      </section>

      {prices.length > 2 && (
        <section className="panel">
          <h2>What I've seen</h2>
          <p className="hint">The {coin.short} prices I checked, one every 30 seconds{engine.status === "warming" ? `. I need ${Math.max(0, 26 - engine.samples.length)} more before my first move.` : "."}</p>
          <LineChart compact area height={160} label={`${coin.name} prices sampled by the practice bot`}
            series={[{ key: "p", label: coin.short, color: "var(--accent)", points: prices.map((sample) => ({ t: sample.time / 1000, v: sample.price })) }]}
            formatValue={(value) => price(value)} formatTime={(time) => new Date(time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} />
        </section>
      )}

      <section className="panel">
        <h2>My moves</h2>
        {engine.trades.length ? (
          <ol className="moves">
            {engine.trades.map((trade) => (
              <li key={trade.id} className={trade.side === "BUY" ? "is-buy" : "is-sell"}>
                <span className="move-side">{trade.side === "BUY" ? "Bought" : "Sold"}</span>
                <span><strong>{trade.quantity.toFixed(6)} {coin.short} at {money(trade.price)}</strong><small>{trade.reason}</small></span>
                <time dateTime={trade.timestamp}>{timeAgo(trade.timestamp)}</time>
              </li>
            ))}
          </ol>
        ) : <p className="hint">No moves yet. I'll only trade when my signal says so, and I'll explain why here.</p>}
      </section>
    </>
  );
}
