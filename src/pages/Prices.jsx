import { useEffect, useState } from "react";
import LineChart from "../components/LineChart.jsx";
import Mascot from "../components/Mascot.jsx";
import { CoinBadge, FeedButton } from "../components/Shell.jsx";
import { CHART_RANGES, PRODUCTS, coinFor, loadChartCandles } from "../lib/coinbase.js";
import { percent, price, tone } from "../lib/format.js";
import { addAlert, removeAlert, toast, useStore } from "../store.js";

export default function Prices({ go, productParam }) {
  const feed = useStore((state) => state.feed);
  const assets = useStore((state) => state.assets);
  const productId = PRODUCTS.includes(productParam) ? productParam : "BTC-USD";
  const asset = assets.find((item) => item.productId === productId) || coinFor(productId);
  const [range, setRange] = useState("1W");
  const [chart, setChart] = useState({ status: "idle", candles: [], error: "" });
  const live = feed.status === "live" || feed.status === "stale";

  useEffect(() => {
    if (!live) return undefined;
    let cancelled = false;
    setChart((current) => ({ ...current, status: "loading", error: "" }));
    loadChartCandles(productId, range)
      .then((candles) => !cancelled && setChart({ status: "ready", candles, error: "" }))
      .catch((error) => !cancelled && setChart({ status: "error", candles: [], error: error.message }));
    return () => { cancelled = true; };
  }, [productId, range, live]);

  const first = chart.candles[0]?.close;
  const rangeChange = Number.isFinite(first) && Number.isFinite(asset.price) ? (asset.price / first - 1) * 100 : null;
  const timeFormat = (seconds, long) => new Date(seconds * 1000).toLocaleString([], range === "1D" || long
    ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });

  return (
    <>
      <div className="coin-tabs" role="tablist" aria-label="Coins">
        {PRODUCTS.map((id) => {
          const coin = assets.find((item) => item.productId === id) || coinFor(id);
          return (
            <button key={id} role="tab" aria-selected={id === productId} className={`coin-tab ${id === productId ? "is-active" : ""}`} onClick={() => go("prices", id)}>
              <CoinBadge coin={coin} size={30} />
              <span><strong>{coin.short}</strong><small className={tone(coin.change24h)}>{Number.isFinite(coin.change24h) ? percent(coin.change24h, 1) : coin.name}</small></span>
            </button>
          );
        })}
      </div>

      <section className="price-hero">
        <div className="price-head">
          <CoinBadge coin={asset} size={64} />
          <div>
            <h1 className="page-title">{asset.name}</h1>
            <p className="big-price">{price(asset.price)}</p>
            <p className={`price-change ${tone(asset.change24h)}`}>
              {Number.isFinite(asset.change24h) ? `${percent(asset.change24h)} in the last 24 hours` : live ? "Waiting for the first live tick…" : "Prices are asleep"}
            </p>
          </div>
        </div>
        {live ? (
          <div className="panel chart-panel">
            <div className="panel-head">
              <h2>{CHART_RANGES[range].label} chart{Number.isFinite(rangeChange) && <span className={`chip ${tone(rangeChange)}`}>{percent(rangeChange)}</span>}</h2>
              <div className="segmented" role="group" aria-label="Chart range">
                {Object.entries(CHART_RANGES).map(([key, value]) => (
                  <button key={key} className={key === range ? "is-active" : ""} aria-pressed={key === range} onClick={() => setRange(key)}>{value.label}</button>
                ))}
              </div>
            </div>
            {chart.status === "ready" ? (
              <LineChart
                label={`${asset.name} price over the last ${CHART_RANGES[range].label.toLowerCase()}`}
                series={[{ key: "price", label: asset.short, color: "var(--accent)", points: chart.candles.map((candle) => ({ t: candle.time, v: candle.close })) }]}
                area height={300} formatValue={(value) => price(value)} formatTime={timeFormat}
              />
            ) : chart.status === "error" ? (
              <div className="empty"><Mascot pose="dizzy" size={100} decorative /><p>{chart.error}</p></div>
            ) : (
              <div className="empty"><Mascot pose="laptop" size={110} decorative /><p>Drawing the chart…</p></div>
            )}
          </div>
        ) : (
          <div className="panel empty">
            <Mascot pose="sleep" size={150} decorative />
            <p>The chart needs live prices. I only ask Coinbase for them after you say so.</p>
            <FeedButton big />
          </div>
        )}
      </section>

      <AlertsPanel />
    </>
  );
}

function AlertsPanel() {
  const alerts = useStore((state) => state.alerts);
  const assets = useStore((state) => state.assets);
  const [productId, setProductId] = useState("BTC-USD");
  const [direction, setDirection] = useState("above");
  const [target, setTarget] = useState("");
  const [notify, setNotify] = useState(() => ("Notification" in window ? Notification.permission : "unsupported"));
  const current = assets.find((item) => item.productId === productId);

  const submit = (event) => {
    event.preventDefault();
    try {
      addAlert(productId, direction, Number(target));
      toast(`Got it! I'll shout when ${productId.split("-")[0]} goes ${direction} ${price(Number(target))}.`, { mood: "proud" });
      setTarget("");
    } catch (error) {
      toast(error.message, { error: true });
    }
  };

  return (
    <section className="panel alerts" aria-labelledby="alerts-title">
      <div className="panel-head">
        <h2 id="alerts-title">Tell me when…</h2>
        {notify === "default" && alerts.some((alert) => !alert.triggeredAt) && (
          <button className="link" onClick={async () => setNotify(await Notification.requestPermission())}>Also notify my device</button>
        )}
      </div>
      <form className="alert-sentence" onSubmit={submit}>
        <span>Tell me when</span>
        <select value={productId} onChange={(event) => setProductId(event.target.value)} aria-label="Coin">
          {PRODUCTS.map((id) => <option key={id} value={id}>{coinFor(id).name}</option>)}
        </select>
        <span>goes</span>
        <select value={direction} onChange={(event) => setDirection(event.target.value)} aria-label="Direction">
          <option value="above">above</option>
          <option value="below">below</option>
        </select>
        <label className="money-input">
          <span aria-hidden="true">$</span>
          <input inputMode="decimal" type="number" min="0" step="any" required value={target} onChange={(event) => setTarget(event.target.value)}
            placeholder={Number.isFinite(current?.price) ? String(Math.round(current.price * (direction === "above" ? 1.05 : 0.95))) : "price"} aria-label="Target price in US dollars" />
        </label>
        <button className="btn btn-primary" type="submit">Watch it</button>
      </form>
      {alerts.length ? (
        <ul className="alert-list">
          {alerts.map((alert) => {
            const coin = coinFor(alert.productId);
            return (
              <li key={alert.id} className={alert.triggeredAt ? "is-fired" : ""}>
                <CoinBadge coin={coin} size={30} />
                <span>
                  <strong>{coin.name} {alert.direction} {price(alert.price)}</strong>
                  <small>{alert.triggeredAt ? `Spotted at ${price(alert.triggeredPrice)}` : "Watching…"}</small>
                </span>
                <button className="link" onClick={() => removeAlert(alert.id)} aria-label={`Remove ${coin.name} alert`}>Remove</button>
              </li>
            );
          })}
        </ul>
      ) : <p className="hint">No alerts yet. Alerts check prices while this page is open, and each one shouts once.</p>}
    </section>
  );
}
