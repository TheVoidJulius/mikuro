import Mascot from "../components/Mascot.jsx";
import Badges from "../components/Badges.jsx";
import { CoinBadge, FeedButton } from "../components/Shell.jsx";
import { homeMood } from "../lib/mood.js";
import { money, percent, price, timeAgo, tone } from "../lib/format.js";
import { PaperEngine } from "../lib/engines.js";
import { useStore } from "../store.js";

const ACTIONS = [
  { id: "prices", pose: "smug", title: "Check prices", text: "See every coin move, and set alerts." },
  { id: "test", pose: "laptop", title: "Test an idea", text: "Replay real history in three taps." },
  { id: "practice", pose: "cool", title: "Practice trading", text: "Let me trade pretend money live." },
];

const DIARY_ICONS = { feed: "⚡", alert: "!", buy: "↗", sell: "↘", stop: "■", practice: "▶", test: "✓", badge: "★" };

export default function Home({ go }) {
  const feed = useStore((state) => state.feed);
  const assets = useStore((state) => state.assets);
  const engine = useStore((state) => state.engine);
  useStore((state) => state.engineTick);
  const lastEvent = useStore((state) => state.lastEvent);
  const activity = useStore((state) => state.activity);
  const mood = homeMood({ feed, assets, engine, lastEvent });
  const account = engine ? PaperEngine.summary(engine, assets.find((asset) => asset.productId === engine.productId)?.price ?? engine.lastPrice) : null;

  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <h1 id="hero-title" className="wordmark" aria-label="Mikuro">
          <span aria-hidden="true">MIKURO</span>
        </h1>
        <p className="hero-kana" aria-hidden="true">ミクロ</p>
        <div className="hero-cat">
          <Mascot pose={mood.pose} size={300} say={mood.line} side="left" />
        </div>
        <div className="hero-copy">
          <p className="hero-tagline">Small cat. Big (pretend) trades.</p>
          <p className="hero-lede">Watch real crypto prices, test trading ideas on real history, and practice with pretend money. I'll explain everything in plain words.</p>
          <FeedButton big />
        </div>
      </section>

      <section className="actions" aria-label="What do you want to do?">
        {ACTIONS.map((action) => (
          <button key={action.id} className={`action action-${action.id}`} onClick={() => go(action.id)}>
            <span className="action-text">
              <strong>{action.title}</strong>
              <span>{action.text}</span>
            </span>
            <Mascot pose={action.pose} size={120} decorative />
          </button>
        ))}
      </section>

      <section className="home-grid">
        <div className="panel">
          <div className="panel-head">
            <h2>Today's coins</h2>
            {feed.status === "live" && <span className="hint">{feed.streaming ? "Updating live" : "Updates every 30 s"}</span>}
          </div>
          {assets.length ? (
            <ul className="coin-list">
              {assets.map((asset) => (
                <li key={asset.productId}>
                  <button className="coin-row" onClick={() => go("prices", asset.productId)}>
                    <CoinBadge coin={asset} />
                    <span className="coin-name"><strong>{asset.name}</strong><small>{asset.short}</small></span>
                    <span className="coin-price"><strong>{price(asset.price)}</strong><small className={tone(asset.change24h)}>{Number.isFinite(asset.change24h) ? `${percent(asset.change24h)} today` : "…"}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty">
              <Mascot pose={feed.status === "connecting" ? "confused" : "sleep"} size={120} decorative />
              <p>{feed.status === "connecting" ? "Fetching coins…" : "No prices yet. Wake them up and I'll list the coins here."}</p>
              <FeedButton />
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <h2>My practice account</h2>
            <button className="link" onClick={() => go("practice")}>Open</button>
          </div>
          {account ? (
            <div className="mini-account">
              <p className="big-number">{money(account.equity)}</p>
              <p className={tone(account.totalPnl)}>{account.totalPnl >= 0 ? "Up" : "Down"} {money(Math.abs(account.totalPnl))} since the start</p>
              <p className="hint">{engine.enabled ? `Trading ${engine.productId.split("-")[0]} now` : engine.halted ? "Stopped" : "Paused"} · {engine.trades.length} pretend trades</p>
            </div>
          ) : (
            <div className="empty">
              <Mascot pose="arms" size={110} decorative />
              <p>No practice account yet. Start one with pretend money in Practice.</p>
              <button className="btn" onClick={() => go("practice")}>Start practicing</button>
            </div>
          )}
        </div>

        <Badges />

        <div className="panel panel-wide">
          <div className="panel-head"><h2>Mikuro's diary</h2></div>
          {activity.length ? (
            <ol className="diary">
              {activity.slice(0, 8).map((item, index) => (
                <li key={`${item.at}-${index}`} className={`diary-${item.kind}`}>
                  <span className="diary-icon" aria-hidden="true">{DIARY_ICONS[item.kind] || "•"}</span>
                  <span><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span>
                  <time dateTime={item.at}>{item.at ? timeAgo(item.at) : ""}</time>
                </li>
              ))}
            </ol>
          ) : <p className="hint">Things I do (alerts, practice trades, tests) will show up here.</p>}
        </div>
      </section>
    </>
  );
}
