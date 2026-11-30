import { useCallback, useEffect, useState } from "react";
import { connectFeed, feedWasOn, getState, track, useStore } from "./store.js";
import { BottomNav, Marquee, PAGES, Toasts, TopBar } from "./components/Shell.jsx";
import Tour from "./components/Tour.jsx";
import Home from "./pages/Home.jsx";
import Prices from "./pages/Prices.jsx";
import Test from "./pages/Test.jsx";
import Practice from "./pages/Practice.jsx";
import Bot from "./pages/Bot.jsx";

// Hash routes like #/prices/ETH-USD keep every page linkable without a server router.
function readRoute() {
  const [page = "home", param = ""] = window.location.hash.replace(/^#\/?/, "").split("/");
  return { page: PAGES.some((item) => item.id === page) ? page : "home", param };
}

export default function App() {
  const theme = useStore((state) => state.theme);
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector("meta[name='theme-color']")?.setAttribute("content", theme === "dark" ? "#09070C" : "#FFFFFF");
  }, [theme]);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener("hashchange", onHash);
    // Someone who turned prices on before gets them back without asking again.
    if (feedWasOn()) connectFeed({ quiet: true });
    // Opening the app counts toward streaks, and the current theme counts as tried.
    track("opened");
    track("themeUsed", { theme: getState().theme });
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = useCallback((page, param = "") => {
    window.location.hash = `/${page}${param ? `/${param}` : ""}`;
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);

  useEffect(() => {
    const titles = { home: "Mikuro", prices: "Prices · Mikuro", test: "Test an idea · Mikuro", practice: "Practice · Mikuro", bot: "Auto bot · Mikuro" };
    document.title = titles[route.page];
  }, [route.page]);

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <div className="frame">
        <TopBar route={route.page} go={go} />
        <Marquee go={go} />
        <main id="main" className={`page page-${route.page}`} key={route.page}>
          {route.page === "home" && <Home go={go} />}
          {route.page === "prices" && <Prices go={go} productParam={route.param} />}
          {route.page === "test" && <Test go={go} />}
          {route.page === "practice" && <Practice go={go} />}
          {route.page === "bot" && <Bot />}
        </main>
        <footer className="footer">
          <p>The website uses real Coinbase prices and pretend money, and never places orders itself. Real trades only happen through the optional Mikuro Bot, on your own computer with your own keys. Not financial advice.</p>
          <a href="https://github.com/TheVoidJulius/mikuro" target="_blank" rel="noreferrer">Source on GitHub</a>
        </footer>
      </div>
      <BottomNav route={route.page} go={go} />
      <Toasts />
      <Tour go={go} />
    </div>
  );
}
