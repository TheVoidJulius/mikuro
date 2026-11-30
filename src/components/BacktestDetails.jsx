import { useState } from "react";
import LineChart from "./LineChart.jsx";
import Mascot from "./Mascot.jsx";
import { Backtest } from "../lib/engines.js";
import { money, percent, price, holding, tone } from "../lib/format.js";
import { log, toast, track } from "../store.js";

const COLORS = { ema: "var(--accent)", ml: "var(--accent-3)", benchmark: "var(--accent-2)" };
const KEYS = ["ema", "ml", "benchmark"];

function drawdowns(curve) {
  let peak = -Infinity;
  return curve.map((point) => {
    peak = Math.max(peak, point.equity);
    return { t: point.time, v: -(1 - point.equity / peak) * 100 };
  });
}

/** Everything a curious or expert user may want, hidden until they ask for it. */
export default function BacktestDetails({ result, names }) {
  return (
    <details className="details">
      <summary><span>Show the details</span><small>Stats, every trade, robustness checks, settings sweep and an AI explanation</small></summary>
      <div className="details-body">
        <Drawdown result={result} names={names} />
        <Stats result={result} names={names} />
        <Trades result={result} names={names} />
        <WalkForward result={result} names={names} />
        <Sweep result={result} />
        <Explainer result={result} names={names} />
      </div>
    </details>
  );
}

function Drawdown({ result, names }) {
  return (
    <section className="panel">
      <h3>Biggest dips along the way</h3>
      <p className="hint">How far each strategy fell from its best point. Closer to zero is calmer.</p>
      <LineChart label="Drawdown from peak" height={170}
        series={KEYS.map((key) => ({ key, label: names[key], color: COLORS[key], points: drawdowns(result.curves[key]) }))}
        formatValue={(value) => `${value.toFixed(1)}%`}
        formatTime={(time) => new Date(time * 1000).toLocaleDateString([], { month: "short", day: "numeric" })} />
    </section>
  );
}

function Stats({ result, names }) {
  const g = result.settings.granularity;
  const rows = [
    ["Total return", "after fees", (m) => <span className={tone(m.totalReturnPct)}>{percent(m.totalReturnPct)}</span>],
    ["Biggest dip", "worst fall from a high", (m) => `−${m.maxDrawdownPct.toFixed(2)}%`],
    ["Sharpe", "return per unit of bumpiness", (m) => m.annualizedSharpe.toFixed(2)],
    ["Sortino", "same, counting only bad bumps", (m) => (Number.isFinite(m.annualizedSortino) ? m.annualizedSortino.toFixed(2) : "—")],
    ["Trades", "buy-and-sell round trips", (m) => m.trades],
    ["Win rate", "trades that made money", (m) => (m.trades ? `${m.winRatePct.toFixed(0)}%` : "—")],
    ["Average win / loss", "per trade", (m) => (m.trades ? <>{m.winRatePct > 0 ? <span className="up">{percent(m.avgWinPct)}</span> : "—"} / {m.winRatePct < 100 ? <span className="down">{percent(m.avgLossPct)}</span> : "—"}</> : "—")],
    ["Profit factor", "money won ÷ money lost", (m) => (!m.trades ? "—" : m.profitFactor === null ? "no losses" : m.profitFactor.toFixed(2))],
    ["Average hold", "per trade", (m) => (m.trades ? holding(m.avgBarsHeld, g) : "—")],
    ["Time in the market", "share of the test", (m) => `${m.timeInMarketPct.toFixed(0)}%`],
  ];
  return (
    <section className="panel">
      <h3>The numbers</h3>
      <div className="table-wrap">
        <table className="stats">
          <thead><tr><th scope="col">Measure</th>{KEYS.map((key) => <th scope="col" key={key}><i style={{ background: COLORS[key] }} />{names[key]}</th>)}</tr></thead>
          <tbody>{rows.map(([label, hint, cell]) => (
            <tr key={label}><th scope="row">{label}<small>{hint}</small></th>{KEYS.map((key) => <td key={key}>{cell(result[key])}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

function Trades({ result, names }) {
  const [key, setKey] = useState("ema");
  const [all, setAll] = useState(false);
  const trades = [...result.trades[key]].reverse();
  const shown = all ? trades : trades.slice(0, 12);
  const when = (seconds) => new Date(seconds * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  const downloadCsv = () => {
    const cell = (value) => (/[",\n\r]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));
    const rows = [["trade", "strategy", "entry_time_utc", "exit_time_utc", "candles_held", "entry_price", "exit_price", "price_change_pct", "pnl_usd", "account_return_pct"],
      ...result.trades[key].map((trade, index) => [index + 1, names[key], new Date(trade.entryTime * 1000).toISOString(), new Date(trade.exitTime * 1000).toISOString(), trade.bars,
        trade.entryPrice.toFixed(2), trade.exitPrice.toFixed(2), trade.priceChangePct.toFixed(4), trade.pnl.toFixed(2), trade.returnPct.toFixed(4)])];
    const url = URL.createObjectURL(new Blob([rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `mikuro-trades-${result.product.toLowerCase()}-${key === "ema" ? result.settings.rule : key}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Downloaded ${result.trades[key].length} pretend trades.`, { mood: "proud" });
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Every trade</h3>
        <div className="segmented" role="group" aria-label="Strategy">
          {KEYS.map((item) => <button key={item} className={item === key ? "is-active" : ""} aria-pressed={item === key} onClick={() => { setKey(item); setAll(false); }}>{names[item]} · {result.trades[item].length}</button>)}
        </div>
      </div>
      {trades.length ? (
        <>
          <div className="table-wrap">
            <table className="trades">
              <thead><tr><th scope="col">Bought</th><th scope="col">Sold</th><th scope="col">Held</th><th scope="col">Price move</th><th scope="col">Profit</th></tr></thead>
              <tbody>{shown.map((trade, index) => (
                <tr key={`${trade.entryTime}-${index}`}>
                  <td>{when(trade.entryTime)}<small>{price(trade.entryPrice)}</small></td>
                  <td>{when(trade.exitTime)}<small>{price(trade.exitPrice)}</small></td>
                  <td>{holding(trade.bars, result.settings.granularity)}</td>
                  <td className={tone(trade.priceChangePct)}>{percent(trade.priceChangePct)}</td>
                  <td className={tone(trade.pnl)}>{trade.pnl >= 0 ? "+" : "−"}{money(Math.abs(trade.pnl))}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="row-actions">
            {trades.length > 12 && <button className="btn btn-ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${trades.length}`}</button>}
            <button className="btn" onClick={downloadCsv}>Download as CSV</button>
          </div>
          <p className="hint">Newest first. Trades fill at the next candle's open, with fees and slippage on both sides.</p>
        </>
      ) : <p className="hint">This strategy never traded in the test window.</p>}
    </section>
  );
}

function WalkForward({ result, names }) {
  const folds = result.walkForward.folds;
  return (
    <section className="panel">
      <h3>Does it hold up? (4 back-to-back tests)</h3>
      <p className="hint">The test period cut into four slices, each scored on its own. A good idea wins in most slices, not just one.</p>
      <div className="fold-grid">
        {KEYS.map((key) => {
          const wins = folds.filter((fold) => fold[key].totalReturnPct > 0).length;
          return (
            <div key={key} className="fold">
              <span><i style={{ background: COLORS[key] }} />{names[key]}</span>
              <div className="fold-bars">{folds.map((fold) => (
                <b key={fold.fold} className={tone(fold[key].totalReturnPct)} title={`Slice ${fold.fold}: ${percent(fold[key].totalReturnPct)}`}
                  style={{ height: `${Math.min(100, 12 + Math.abs(fold[key].totalReturnPct) * 8)}%` }} />
              ))}</div>
              <small>{wins} of {folds.length} slices made money</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Sweep({ result }) {
  const [view, setView] = useState("train");
  const [sweep, setSweep] = useState(null);
  const [busy, setBusy] = useState(false);
  const grid = Backtest.ruleParams[result.settings.rule || "ema"];
  if (!grid.x) {
    return (
      <section className="panel">
        <h3>Try every setting</h3>
        <p className="hint">The settings sweep works with the built-in ideas. For your own rule, change a number in the builder and test again; if a tiny change flips the result, the rule is fragile.</p>
      </section>
    );
  }

  const runSweep = () => {
    setBusy(true);
    setTimeout(() => {
      try {
        const outcome = Backtest.sweep(result.candlesData, result.settings);
        setSweep(outcome);
        if (outcome.best.trainReturnPct > 0 && outcome.bestTestRank > Math.ceil(outcome.combinations / 3)) track("overfitSpotted");
        log("test", "Tried every setting", `${outcome.combinations} versions of ${Backtest.rules[outcome.rule]}`);
      } catch (error) {
        toast(error.message, { error: true });
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  if (!sweep) {
    return (
      <section className="panel">
        <h3>Try every setting</h3>
        <p className="hint">I'll test {grid.x.values.length * grid.y.values.length} versions of this idea ({grid.x.label.toLowerCase()} × {grid.y.label.toLowerCase()}), pick the best on the training part, and check it on the unseen part. It's the easiest way to spot a lucky fluke.</p>
        <button className="btn" onClick={runSweep} disabled={busy}>{busy ? "Testing every setting…" : "Try every setting"}</button>
      </section>
    );
  }
  const key = view === "test" ? "testReturnPct" : "trainReturnPct";
  const valid = sweep.cells.filter((cell) => cell.valid);
  const scale = Math.max(0.01, ...valid.map((cell) => Math.abs(cell[key])));
  const best = sweep.best;
  const failed = sweep.bestTestRank > Math.ceil(sweep.combinations / 3);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Every setting, side by side</h3>
        <div className="segmented" role="group" aria-label="Which part of history">
          <button className={view === "train" ? "is-active" : ""} aria-pressed={view === "train"} onClick={() => setView("train")}>Training part</button>
          <button className={view === "test" ? "is-active" : ""} aria-pressed={view === "test"} onClick={() => setView("test")}>Unseen part</button>
        </div>
      </div>
      <div className="table-wrap">
        <table className="heatmap">
          <thead><tr><th scope="col">{grid.y.label} ↓ / {grid.x.label} →</th>{sweep.x.values.map((x) => <th scope="col" key={x}>{x}</th>)}</tr></thead>
          <tbody>{sweep.y.values.map((y) => (
            <tr key={y}><th scope="row">{y}</th>{sweep.x.values.map((x) => {
              const cell = sweep.cells.find((item) => item.x === x && item.y === y);
              if (!cell.valid) return <td key={x} className="is-off">—</td>;
              const value = cell[key];
              const strength = Math.round((Math.abs(value) / scale) * 60 + 8);
              return (
                <td key={x} className={`${cell === best ? "is-best" : ""} ${cell === sweep.defaults ? "is-default" : ""}`}
                  style={{ background: `color-mix(in srgb, ${value >= 0 ? "var(--up)" : "var(--down)"} ${strength}%, transparent)` }}
                  title={`Training ${percent(cell.trainReturnPct)} · unseen ${percent(cell.testReturnPct)}`}>
                  {percent(value, 1)}{cell === best && <i aria-label="best on training">★</i>}
                </td>
              );
            })}</tr>
          ))}</tbody>
        </table>
      </div>
      <div className="sweep-verdict">
        <Mascot pose={best.trainReturnPct <= 0 ? "confused" : failed ? "shocked" : "proud"} size={90} decorative />
        <p>
          The best on training was <strong>{grid.x.label} {best.x}, {grid.y.label} {best.y}</strong> ({percent(best.trainReturnPct)}).
          On the unseen part it made <strong className={tone(best.testReturnPct)}>{percent(best.testReturnPct)}</strong>, ranking {sweep.bestTestRank} of {sweep.combinations}.{" "}
          {best.trainReturnPct <= 0 ? "No setting made money even in training, so this idea didn't suit this period."
            : failed ? "It didn't hold up. That's overfitting: the 'best' setting was mostly luck." : "It held up reasonably this time. Encouraging, not proof."}
        </p>
      </div>
      <p className="hint">The star marks the training winner; the outlined cell is the default setting.</p>
    </section>
  );
}

function summaryFor(result, names) {
  const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const intervals = { 3600: "1 hour", 21600: "6 hours", 86400: "1 day" };
  const metrics = (key) => {
    const m = result[key];
    return {
      name: names[key], totalReturnPct: m.totalReturnPct, maxDrawdownPct: m.maxDrawdownPct, annualizedSharpe: m.annualizedSharpe,
      annualizedSortino: m.annualizedSortino, trades: m.trades, winRatePct: m.winRatePct, avgWinPct: m.avgWinPct, avgLossPct: m.avgLossPct,
      profitFactor: m.profitFactor, avgHoldingHours: (m.avgBarsHeld * result.settings.granularity) / 3600, timeInMarketPct: m.timeInMarketPct,
    };
  };
  return {
    product: result.product,
    period: `${date.format(new Date(result.testStart * 1000))} to ${date.format(new Date(result.testEnd * 1000))}`,
    interval: intervals[result.settings.granularity],
    testCandles: result.testBars,
    feePct: result.settings.feePct,
    slippagePct: result.settings.slippagePct,
    exposurePct: result.settings.exposurePct,
    strategies: { rule: metrics("ema"), ml: metrics("ml"), benchmark: metrics("benchmark") },
    walkForward: result.walkForward.folds.map((fold) => ({ rule: fold.ema.totalReturnPct, ml: fold.ml.totalReturnPct, benchmark: fold.benchmark.totalReturnPct })),
  };
}

function Explainer({ result, names }) {
  const [state, setState] = useState({ status: "idle", text: "", error: "" });
  const ask = async () => {
    setState({ status: "loading", text: "", error: "" });
    try {
      const response = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(summaryFor(result, names)) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if ([404, 405, 501].includes(response.status) && !data.error) throw new Error("The AI explainer only runs on the live site.");
        throw new Error(data.message || data.error || `The explainer returned an error (${response.status}).`);
      }
      setState({ status: "done", text: data.explanation, error: "" });
    } catch (error) {
      setState({ status: "error", text: "", error: error.message });
    }
  };
  return (
    <section className="panel explainer">
      <h3>Ask the AI why</h3>
      <p className="hint">Sends these numbers (nothing personal) to Claude for a plain-words explanation and reasons to be skeptical. It explains; it never tells you what to buy.</p>
      {state.status === "done" && <div className="explain-text">{state.text.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}
      {state.status === "error" && <p className="warn">{state.error}</p>}
      <button className="btn" onClick={ask} disabled={state.status === "loading"}>{state.status === "loading" ? "Asking…" : state.status === "done" ? "Ask again" : "Explain this result"}</button>
    </section>
  );
}
