import { connectFeed, disconnectFeed, openTour, setTheme, useStore } from "../store.js";
import { percent, price, tone } from "../lib/format.js";
import { posePath } from "./Mascot.jsx";
import Account from "./Account.jsx";

export const PAGES = [
  { id: "home", label: "Home", hint: "What's happening" },
  { id: "prices", label: "Prices", hint: "Coins and alerts" },
  { id: "test", label: "Test", hint: "Try an idea on history" },
  { id: "practice", label: "Practice", hint: "Pretend-money bot" },
  { id: "bot", label: "Bot", hint: "Your auto-trading bot" },
];

const ICONS = {
  home: <path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-5.5h-5V21H5a1 1 0 0 1-1-1z" />,
  prices: <path d="M4 18 9.5 12l3.5 3.5L20 8m0 0h-4.5M20 8v4.5" />,
  test: <path d="M9 4h6M10 4v5.2L5.3 17.6A2.3 2.3 0 0 0 7.3 21h9.4a2.3 2.3 0 0 0 2-3.4L14 9.2V4M7.5 15h9" />,
  practice: <path d="M12 4a8 8 0 1 0 8 8M12 8v4l2.5 2.5M16 4h4v4" />,
  bot: <path d="M8 8h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 8V4m-2 0h4M9.5 13h.01M14.5 13h.01M2 13v2m20-2v2" />,
};

export function NavIcon({ id }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true">{ICONS[id]}</svg>;
}

export function CoinBadge({ coin, size = 40 }) {
  return <span className={`coin-badge coin-${coin.hue}`} style={{ "--coin-size": `${size}px` }} aria-hidden="true">{coin.short.slice(0, 1)}</span>;
}

export function FeedButton({ big = false }) {
  const feed = useStore((state) => state.feed);
  if (feed.status === "connecting") return <button className={`btn ${big ? "btn-big" : ""}`} disabled>Waking prices…</button>;
  if (feed.status === "off" || feed.status === "error") {
    return <button className={`btn btn-primary ${big ? "btn-big" : ""}`} onClick={() => connectFeed()}>{feed.status === "error" ? "Try again" : "Wake up live prices"}</button>;
  }
  return null;
}

function LivePill() {
  const feed = useStore((state) => state.feed);
  const labels = { off: "Prices asleep", connecting: "Waking…", live: "Live", stale: "Delayed", error: "Offline" };
  const on = feed.status === "live" || feed.status === "stale";
  return (
    <button
      className={`live-pill is-${feed.status}`}
      onClick={() => (on ? disconnectFeed() : connectFeed())}
      title={on ? "Turn live prices off" : "Turn live prices on"}
      aria-label={`${labels[feed.status]}. ${on ? "Turn live prices off" : "Turn live prices on"}`}
    >
      <span className="live-dot" aria-hidden="true" />{labels[feed.status]}
    </button>
  );
}

function ThemeSwitch() {
  const theme = useStore((state) => state.theme);
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button className="theme-switch" onClick={() => setTheme(next)} aria-label={`Switch to ${next === "dark" ? "night" : "day"} Mikuro`} title={`Switch to ${next === "dark" ? "night" : "day"} Mikuro`}>
      <img src={posePath(next, "smug")} alt="" />
    </button>
  );
}

export function TopBar({ route, go }) {
  const theme = useStore((state) => state.theme);
  return (
    <header className="topbar">
      <a className="brand" href="#/" onClick={(event) => { event.preventDefault(); go("home"); }} aria-label="Mikuro home">
        <img className="brand-face" src={posePath(theme, "smug")} alt="" />
        <span className="brand-word">Mikuro</span>
      </a>
      <nav className="topnav" aria-label="Main">
        {PAGES.map((page) => (
          <a key={page.id} href={`#/${page.id}`} data-tour={`nav-${page.id}`} className={route === page.id ? "is-active" : ""} aria-current={route === page.id ? "page" : undefined}
            onClick={(event) => { event.preventDefault(); go(page.id); }}>
            <NavIcon id={page.id} />{page.label}
          </a>
        ))}
      </nav>
      <div className="topbar-tools">
        <span data-tour="live"><LivePill /></span>
        <button className="icon-btn" onClick={openTour} aria-label="Show me around" title="Show me around">?</button>
        <ThemeSwitch />
        <Account />
      </div>
    </header>
  );
}

export function BottomNav({ route, go }) {
  return (
    <nav className="bottomnav" aria-label="Main">
      {PAGES.map((page) => (
        <a key={page.id} href={`#/${page.id}`} data-tour={`nav-${page.id}`} className={route === page.id ? "is-active" : ""} aria-current={route === page.id ? "page" : undefined}
          onClick={(event) => { event.preventDefault(); go(page.id); }}>
          <NavIcon id={page.id} /><span>{page.label}</span>
        </a>
      ))}
    </nav>
  );
}

export function Marquee({ go }) {
  const assets = useStore((state) => state.assets);
  const feed = useStore((state) => state.feed);
  if (!assets.length || feed.status === "off") {
    return (
      <div className="marquee is-idle">
        <span>Prices are asleep · Mikuro only fetches them when you say so</span>
        <FeedButton />
      </div>
    );
  }
  const items = assets.map((asset) => (
    <button key={asset.productId} className="ticker" onClick={() => go("prices", asset.productId)}>
      <b>{asset.short}</b><span>{price(asset.price)}</span><em className={tone(asset.change24h)}>{Number.isFinite(asset.change24h) ? percent(asset.change24h, 1) : ""}</em>
    </button>
  ));
  return (
    <div className="marquee" aria-label="Live prices">
      <div className="marquee-track">
        <div className="marquee-run">{items}</div>
        <div className="marquee-run" aria-hidden="true">{items}</div>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((state) => state.toasts);
  const theme = useStore((state) => state.theme);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((item) => (
        <div key={item.id} className={`toast ${item.error ? "is-error" : ""}`}>
          <img src={posePath(theme, item.mood)} alt="" />
          <p>{item.message}</p>
        </div>
      ))}
    </div>
  );
}
