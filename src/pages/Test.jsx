import { useState } from "react";
import LineChart from "../components/LineChart.jsx";
import Mascot from "../components/Mascot.jsx";
import { CoinBadge } from "../components/Shell.jsx";
import BacktestDetails from "../components/BacktestDetails.jsx";
import RuleBuilder, { DEFAULT_RULE, ruleProblem } from "../components/RuleBuilder.jsx";
import { Backtest } from "../lib/engines.js";
import { PRODUCTS, coinFor, loadBacktestCandles } from "../lib/coinbase.js";
import { verdict } from "../lib/mood.js";
import { money, percent, roundMoney, shortDate, tone } from "../lib/format.js";
import { log, toast, track } from "../store.js";

export const IDEAS = [
  { rule: "ema", name: "Ride the trend", pose: "cool", text: "Buy when the short-term average climbs above the long-term one. Sell when it drops back." },
  { rule: "rsi", name: "Buy the dip", pose: "smug", text: "Buy after a sharp fall (RSI under 30). Sell once the price recovers." },
  { rule: "bollinger", name: "Snap back", pose: "confused", text: "Buy when the price drops below its usual range. Sell when it's back in the middle." },
  { rule: "donchian", name: "Breakout", pose: "shocked", text: "Buy when the price beats its 20-candle high. Sell if it falls under its 10-candle low." },
  { rule: "custom", name: "Build my own", pose: "laptop", text: "Snap together your own buy and sell blocks, then test them like any other idea." },
];
const SPANS = [
  { days: 30, label: "1 month", granularity: 3600 },
  { days: 90, label: "3 months", granularity: 21600 },
  { days: 180, label: "6 months", granularity: 21600 },
];
const INTERVALS = { 3600: "1 hour", 21600: "6 hours", 86400: "1 day" };
export const SERIES = [
  { key: "ema", color: "var(--accent)" },
  { key: "ml", color: "var(--accent-3)" },
  { key: "benchmark", color: "var(--accent-2)" },
];

export default function Test() {
  const [productId, setProductId] = useState("BTC-USD");
  const [rule, setRule] = useState("ema");
  const [custom, setCustom] = useState(DEFAULT_RULE);
  const customProblem = rule === "custom" ? ruleProblem(custom) : "";
  const [span, setSpan] = useState(SPANS[1]);
  const [advanced, setAdvanced] = useState({ granularity: 21600, capital: 10000, exposure: 25, fee: 0.6, slippage: 0.1 });
  const [run, setRun] = useState({ status: "idle", progress: 0, error: "" });
  const [result, setResult] = useState(null);

  const idea = IDEAS.find((item) => item.rule === rule);
  const coin = coinFor(productId);
  const granularity = advanced.granularity || span.granularity;

  const start = async () => {
    const settings = {
      granularity,
      initialCapital: Number(advanced.capital),
      exposurePct: Number(advanced.exposure),
      feePct: Number(advanced.fee),
      slippagePct: Number(advanced.slippage),
      rule,
      ...(rule === "custom" ? { params: Backtest.validateCustomRule(custom) } : {}),
    };
    setRun({ status: "loading", progress: 0, error: "" });
    try {
      const candles = await loadBacktestCandles(productId, span.days, granularity, Backtest.minimumCandles,
        (progress) => setRun((current) => ({ ...current, progress })));
      setRun({ status: "thinking", progress: 1, error: "" });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const outcome = Backtest.run(candles, settings);
      outcome.walkForward = Backtest.runWalkForward(candles, settings, 4);
      outcome.product = productId;
      outcome.candlesData = candles;
      setResult(outcome);
      setRun({ status: "done", progress: 1, error: "" });
      track("testRun", { idea: rule });
      if (outcome.ema.totalReturnPct > outcome.benchmark.totalReturnPct) track("testBeatHold");
      log("test", `Tested "${idea.name}" on ${coin.short}`, `${percent(outcome.ema.totalReturnPct)} vs holding ${percent(outcome.benchmark.totalReturnPct)} over ${span.label}`);
      requestAnimationFrame(() => document.getElementById("test-result")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (error) {
      setRun({ status: "error", progress: 0, error: error.message });
      toast(error.message, { error: true });
    }
  };

  const busy = run.status === "loading" || run.status === "thinking";
  return (
    <>
      <header className="page-head">
        <Mascot pose="laptop" size={150} say="Pick three things and I'll replay real history for you." side="left" />
        <div>
          <h1 className="page-title">Test an idea</h1>
          <p className="lede">See how a simple trading rule would have done on real past prices. No money involved.</p>
        </div>
      </header>

      <ol className="wizard">
        <li className="step">
          <h2><span className="step-no">1</span>Pick a coin</h2>
          <div className="choice-row">
            {PRODUCTS.map((id) => {
              const item = coinFor(id);
              return (
                <button key={id} className={`choice coin-choice ${id === productId ? "is-active" : ""}`} aria-pressed={id === productId} onClick={() => setProductId(id)}>
                  <CoinBadge coin={item} size={34} /><span>{item.name}</span>
                </button>
              );
            })}
          </div>
        </li>
        <li className="step">
          <h2><span className="step-no">2</span>Pick an idea</h2>
          <div className="idea-grid">
            {IDEAS.map((item) => (
              <button key={item.rule} className={`idea ${item.rule === rule ? "is-active" : ""}`} aria-pressed={item.rule === rule} onClick={() => setRule(item.rule)}>
                <Mascot pose={item.pose} size={84} decorative />
                <strong>{item.name}</strong>
                <span>{item.text}</span>
              </button>
            ))}
          </div>
          {rule === "custom" && <RuleBuilder rule={custom} onChange={setCustom} />}
        </li>
        <li className="step">
          <h2><span className="step-no">3</span>How far back?</h2>
          <div className="choice-row">
            {SPANS.map((item) => (
              <button key={item.days} className={`choice ${item.days === span.days ? "is-active" : ""}`} aria-pressed={item.days === span.days}
                onClick={() => { setSpan(item); setAdvanced((current) => ({ ...current, granularity: item.granularity })); }}>
                {item.label}
              </button>
            ))}
          </div>
          <details className="advanced">
            <summary>Advanced settings</summary>
            <div className="field-grid">
              <label>Candle size
                <select value={granularity} onChange={(event) => setAdvanced({ ...advanced, granularity: Number(event.target.value) })}>
                  {Object.entries(INTERVALS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label>Starting money ($)<input type="number" min="100" max="10000000" step="100" value={advanced.capital} onChange={(event) => setAdvanced({ ...advanced, capital: event.target.value })} /></label>
              <label>Most I'll invest at once (%)<input type="number" min="1" max="100" value={advanced.exposure} onChange={(event) => setAdvanced({ ...advanced, exposure: event.target.value })} /></label>
              <label>Fee per trade (%)<input type="number" min="0" max="5" step="0.01" value={advanced.fee} onChange={(event) => setAdvanced({ ...advanced, fee: event.target.value })} /></label>
              <label>Slippage per trade (%)<input type="number" min="0" max="5" step="0.01" value={advanced.slippage} onChange={(event) => setAdvanced({ ...advanced, slippage: event.target.value })} /></label>
            </div>
            <p className="hint">Fees and slippage are guesses you can change; real costs depend on your exchange. The first 70% of the history trains, the last 30% is the test.</p>
          </details>
        </li>
      </ol>

      <div className="run-bar">
        <p>Testing <strong>{idea.name}</strong> on <strong>{coin.name}</strong> over the last <strong>{span.label}</strong>.</p>
        <button className="btn btn-primary btn-big" onClick={start} disabled={busy || Boolean(customProblem)}>{busy ? "Testing…" : "Run the test"}</button>
      </div>
      {busy && (
        <div className="panel loading-panel" role="status">
          <Mascot pose={run.status === "thinking" ? "confused" : "laptop"} size={120} decorative />
          <div>
            <p>{run.status === "thinking" ? "Crunching the numbers…" : "Downloading real price history from Coinbase…"}</p>
            <div className="progress"><span style={{ width: `${Math.round(run.progress * 100)}%` }} /></div>
          </div>
        </div>
      )}
      {run.status === "error" && (
        <div className="panel empty"><Mascot pose="dizzy" size={120} decorative /><p>{run.error}</p><button className="btn" onClick={start}>Try again</button></div>
      )}
      {result && !busy && <Result result={result} />}
    </>
  );
}

function Result({ result }) {
  const idea = IDEAS.find((item) => item.rule === (result.settings.rule || "ema"));
  const coin = coinFor(result.product);
  const ruleName = idea.rule === "custom" ? "Your rule" : idea.name;
  const mood = verdict(result, ruleName, coin.short);
  const names = { ema: ruleName, ml: "Robot guess", benchmark: `Just hold ${coin.short}` };
  const notes = {
    ema: `${result.ema.trades} trade${result.ema.trades === 1 ? "" : "s"}`,
    ml: "An experimental learning model",
    benchmark: "Buy once, never sell",
  };
  return (
    <section id="test-result" className="result" aria-labelledby="result-title">
      <div className="verdict">
        <Mascot pose={mood.pose} size={200} say={mood.line} side="left" />
      </div>
      <h2 id="result-title" className="section-title">What {roundMoney(result.settings.initialCapital)} would have become</h2>
      <p className="hint">{shortDate(result.testStart)} to {shortDate(result.testEnd)}, starting with {money(result.settings.initialCapital)}, after fees.</p>
      <div className="score-row">
        {SERIES.map(({ key, color }) => (
          <div key={key} className={`score score-${key}`} style={{ "--score": color }}>
            <span>{names[key]}</span>
            <strong>{money(result[key].finalEquity)}</strong>
            <em className={tone(result[key].totalReturnPct)}>{percent(result[key].totalReturnPct)}</em>
            <small>{notes[key]}</small>
          </div>
        ))}
      </div>
      <div className="panel">
        <LineChart
          label="Money over the test period for each strategy"
          series={SERIES.map(({ key, color }) => ({ key, label: names[key], color, points: result.curves[key].map((point) => ({ t: point.time, v: point.equity })) }))}
          baseline={result.settings.initialCapital} height={300} formatValue={(value) => money(value)}
          formatTime={(time, long) => new Date(time * 1000).toLocaleString([], long ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" })}
        />
        <p className="hint">The dotted line is where you started. Hover or tap the chart to see each day.</p>
      </div>
      <BacktestDetails result={result} names={names} />
    </section>
  );
}
