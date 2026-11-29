"use strict";

(() => {
  const STORAGE_KEY = "mikuro-paper-workspace-v1";
  const LEGACY_STORAGE_KEYS = {
    [STORAGE_KEY]: "orbit-paper-workspace-v1",
    "mikuro-paper-paused": "orbit-paper-paused",
    "mikuro-research-assumptions": "orbit-research-assumptions",
  };
  const DEFAULT_ASSETS = [
    { symbol: "BTC/USD", short: "BTC", name: "Bitcoin", price: 67420, change: 2.41, tint: "btc" },
    { symbol: "ETH/USD", short: "ETH", name: "Ethereum", price: 3528.4, change: 1.18, tint: "eth" },
    { symbol: "SOL/USD", short: "SOL", name: "Solana", price: 147.82, change: -0.84, tint: "sol" },
    { symbol: "SPY", short: "SPY", name: "S&P 500 ETF", price: 582.17, change: 0.63, tint: "spy" },
    { symbol: "NVDA", short: "NVDA", name: "NVIDIA", price: 142.56, change: 1.92, tint: "nvda" },
  ];
  const COINBASE_API = "https://api.exchange.coinbase.com";
  const COINBASE_PRODUCT_PREFERENCES = ["BTC-USD", "ETH-USD", "SOL-USD", "XRP-USD", "ADA-USD"];
  const COINBASE_PRODUCT_NAMES = {
    BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", XRP: "XRP", ADA: "Cardano",
  };
  const COINBASE_POLL_INTERVAL = 30_000;
  const BACKTEST_MAX_CANDLES = 2_400;
  const BACKTEST_REQUEST_DELAY = 250;
  const CHART_RANGES = {
    "1D": { granularity: 300, durationSeconds: 24 * 60 * 60 },
    "1W": { granularity: 3600, durationSeconds: 7 * 24 * 60 * 60 },
    "1M": { granularity: 21600, durationSeconds: 30 * 24 * 60 * 60 },
    "3M": { granularity: 86400, durationSeconds: 90 * 24 * 60 * 60 },
  };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

  function getStored(key) {
    try {
      const currentValue = localStorage.getItem(key);
      const legacyKey = LEGACY_STORAGE_KEYS[key];
      return currentValue === null && legacyKey ? localStorage.getItem(legacyKey) : currentValue;
    } catch (error) {
      console.error(`Could not read ${key} from browser storage.`, error);
      showToast("Browser storage is unavailable. Changes may not persist.", true);
      return null;
    }
  }

  function setStored(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (error) {
      console.error(`Could not write ${key} to browser storage.`, error);
      showToast("Browser storage could not save this change.", true);
      return false;
    }
  }

  function readState() {
    try {
      const saved = getStored(STORAGE_KEY);
      if (!saved) return { orders: [], strategies: [], activity: [], backtests: [], paperEngine: null };
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== "object") throw new Error("Saved workspace has an invalid format.");
      const paperEngine = isValidPaperEngine(parsed.paperEngine) ? parsed.paperEngine : null;
      if (parsed.paperEngine && !paperEngine) {
        console.error("Saved paper-engine state is invalid and will not be resumed.");
        showToast("Saved paper-engine state is invalid. The account was not resumed; other workspace data was preserved.", true);
      }
      return {
        orders: Array.isArray(parsed.orders) ? parsed.orders.filter(isValidOrder) : [],
        strategies: Array.isArray(parsed.strategies) ? parsed.strategies.filter(isValidStrategy) : [],
        activity: Array.isArray(parsed.activity) ? parsed.activity.filter(isValidActivity) : [],
        backtests: Array.isArray(parsed.backtests) ? parsed.backtests.filter(isValidBacktestReport).slice(0, 10) : [],
        paperEngine,
      };
    } catch (error) {
      console.error("Could not read the local demo workspace.", error);
      showToast("Saved demo data could not be read. The workspace started empty.", true);
      return { orders: [], strategies: [], activity: [], backtests: [], paperEngine: null };
    }
  }

  function isValidBacktestReport(value) {
    const validMetrics = (metrics) => metrics &&
      ["totalReturnPct", "maxDrawdownPct", "annualizedSharpe", "positionChanges", "finalEquity"]
        .every((key) => Number.isFinite(metrics[key]));
    return value && typeof value.id === "string" && typeof value.product === "string" &&
      typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt)) &&
      Number.isFinite(value.candles) && validMetrics(value.ema) && validMetrics(value.ml) &&
      validMetrics(value.benchmark) && value.settings && value.walkForward &&
      Array.isArray(value.walkForward.folds) && value.walkForward.folds.length >= 2 &&
      value.walkForward.folds.every((fold) => validMetrics(fold.ema) && validMetrics(fold.ml) && validMetrics(fold.benchmark));
  }

  function isValidPaperEngine(value) {
    if (!value || value.version !== 1 || typeof value.productId !== "string" ||
      typeof value.config !== "object" || !Array.isArray(value.samples) || !Array.isArray(value.trades) ||
      !Number.isFinite(value.cash) || !Number.isFinite(value.quantity) ||
      !Number.isFinite(value.startingCapital) || !Number.isFinite(value.equityPeak) ||
      !Number.isFinite(value.dayStartEquity) || !Number.isFinite(value.lastQuoteTime) ||
      !Number.isFinite(value.lastMlFitSamples) ||
      !["warming", "long", "flat"].includes(value.signal) || typeof value.enabled !== "boolean" ||
      typeof value.halted !== "boolean") return false;
    try {
      MikuroPaperEngine.validateSettings(value.config);
      if (value.mlModel && !["weights", "means", "scales"].every((key) =>
        Array.isArray(value.mlModel[key]) && value.mlModel[key].every(Number.isFinite))) return false;
      return /^[A-Z0-9]+-USD$/.test(value.productId) &&
        value.samples.every((sample) => Number.isFinite(sample.time) && Number.isFinite(sample.price) && sample.price > 0) &&
        value.trades.every((trade) => trade && ["BUY", "SELL"].includes(trade.side) &&
          Number.isFinite(trade.quantity) && Number.isFinite(trade.price) && typeof trade.timestamp === "string");
    } catch (error) {
      console.error("Saved paper-engine state has invalid risk settings.", error);
      return false;
    }
  }

  function isValidOrder(value) {
    return value && typeof value.id === "string" && typeof value.symbol === "string" &&
      ["BUY", "SELL"].includes(value.side) && Number.isFinite(value.quantity) &&
      Number.isFinite(value.price) && Number.isFinite(value.total) && typeof value.createdAt === "string";
  }

  function isValidStrategy(value) {
    return value && typeof value.id === "string" && typeof value.name === "string" &&
      typeof value.market === "string" && typeof value.timeframe === "string" &&
      typeof value.hypothesis === "string" && typeof value.createdAt === "string";
  }

  function isValidActivity(value) {
    return value && typeof value.title === "string" && typeof value.detail === "string" &&
      typeof value.time === "string" && typeof value.icon === "string";
  }

  let state = readState();
  let currentAsset = DEFAULT_ASSETS[0];
  let currentRange = "1W";
  let modalReturnFocus = null;
  let liveModeRequested = false;
  let liveAssets = [];
  let chartCandles = [];
  let chartError = "";
  let chartRequestId = 0;
  let quoteTimer = 0;
  let feedState = "disconnected";
  let feedLastUpdated = 0;
  let feedError = "";
  let connectRequestId = 0;
  let lastBacktestResult = null;
  let lastBacktestCandles = null;
  let lastSweep = null;
  let priceAlerts = [];
  let stream = null;
  let streamOpen = false;
  let streamAttempt = 0;
  let streamRetryTimer = 0;
  let streamRenderPending = false;
  const paperEngineNeedsRearm = Boolean(state.paperEngine && state.paperEngine.enabled);
  if (state.paperEngine) {
    state.paperEngine.enabled = false;
    if (paperEngineNeedsRearm) state.paperEngine.status = "paused-reload";
  }

  function saveState() {
    return setStored(STORAGE_KEY, JSON.stringify(state));
  }

  function setTheme(theme, persist = false) {
    const activeTheme = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = activeTheme;
    const button = $("#themeToggle");
    const nextTheme = activeTheme === "light" ? "dark" : "light";
    button.setAttribute("aria-label", `Switch to ${nextTheme} theme`);
    button.setAttribute("title", `Switch to ${nextTheme} theme`);
    button.setAttribute("aria-pressed", String(activeTheme === "light"));
    button.innerHTML = activeTheme === "light"
      ? `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.7"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
    $("meta[name='theme-color']").setAttribute("content", activeTheme === "light" ? "#f5f2f5" : "#101014");
    renderChart();
    if (lastBacktestResult && !$("#backtestResults").hidden) renderBacktestChart(lastBacktestResult);
    if (persist) setStored("mikuro-theme", activeTheme);
  }

  function addActivity(icon, title, detail) {
    state.activity.unshift({ icon, title, detail, time: "JUST NOW" });
    state.activity = state.activity.slice(0, 30);
    saveState();
    renderActivity();
  }

  function formatPrice(price) {
    return new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(price);
  }

  function money(amount) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(amount);
  }

  function getMarketAssets() {
    return liveModeRequested ? liveAssets : DEFAULT_ASSETS;
  }

  function formatMarketPrice(price) {
    return Number.isFinite(price) ? money(price) : "—";
  }

  function formatPercent(change) {
    if (!Number.isFinite(change)) return "—";
    return `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;
  }

  function renderChart() {
    const svg = $("#priceChart");
    const styles = getComputedStyle(document.documentElement);
    const gridColor = styles.getPropertyValue("--chart-grid").trim();
    const mutedColor = styles.getPropertyValue("--chart-muted").trim();
    const accentColor = styles.getPropertyValue("--lime").trim();
    const surfaceColor = styles.getPropertyValue("--surface-raised").trim();
    let values;
    if (liveModeRequested) {
      values = chartCandles.map((candle) => candle.close);
    } else {
      const seed = currentAsset.symbol.split("").reduce((sum, character) => sum + character.charCodeAt(0), 0);
      const rangeOffset = { "1D": 0.2, "1W": 1, "1M": 2.3, "3M": 3.2 }[currentRange] || 1;
      values = Array.from({ length: 60 }, (_, index) => {
        const wave = Math.sin((index + seed) * 0.44) * 11 + Math.sin((index + seed) * 0.16) * 14;
        const trend = index * (0.28 + (seed % 7) * 0.045) * rangeOffset;
        const choppiness = Math.cos(index * 1.41 + seed) * (2 + (seed % 4));
        return 95 + wave + trend + choppiness;
      });
    }

    svg.replaceChildren();
    [35, 85, 135, 185].forEach((y) => {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", "0"); line.setAttribute("x2", "760"); line.setAttribute("y1", String(y)); line.setAttribute("y2", String(y));
      line.setAttribute("stroke", gridColor); line.setAttribute("stroke-dasharray", "3 5");
      svg.append(line);
    });
    if (values.length < 2) {
      const message = document.createElementNS(SVG_NS, "text");
      message.setAttribute("x", "380"); message.setAttribute("y", "115");
      message.setAttribute("fill", mutedColor); message.setAttribute("font-size", "12");
      message.setAttribute("text-anchor", "middle");
      message.textContent = chartError || (feedState === "error" ? "Coinbase market data unavailable" : feedState === "connecting" ? "Connecting to Coinbase…" : "Waiting for market data…");
      svg.append(message);
      return;
    }

    const min = Math.min(...values);
    const max = Math.max(...values);
    const padding = Math.max((max - min) * 0.12, max * 0.001);
    const lower = min - padding;
    const upper = max + padding;
    const points = values.map((value, index) => `${(index / (values.length - 1)) * 760},${205 - ((value - lower) / (upper - lower)) * 180}`);
    const chartLine = points.join(" ");
    const areaPath = `M ${points[0]} L ${points.slice(1).join(" L ")} L 760,220 L 0,220 Z`;
    const defs = document.createElementNS(SVG_NS, "defs");
    const gradient = document.createElementNS(SVG_NS, "linearGradient");
    gradient.setAttribute("id", "chartFill");
    gradient.setAttribute("x1", "0"); gradient.setAttribute("y1", "0"); gradient.setAttribute("x2", "0"); gradient.setAttribute("y2", "1");
    const stopTop = document.createElementNS(SVG_NS, "stop");
    stopTop.setAttribute("offset", "0%"); stopTop.setAttribute("stop-color", accentColor); stopTop.setAttribute("stop-opacity", ".16");
    const stopBottom = document.createElementNS(SVG_NS, "stop");
    stopBottom.setAttribute("offset", "100%"); stopBottom.setAttribute("stop-color", accentColor); stopBottom.setAttribute("stop-opacity", "0");
    gradient.append(stopTop, stopBottom);
    defs.append(gradient);
    svg.prepend(defs);
    const area = document.createElementNS(SVG_NS, "path");
    area.setAttribute("d", areaPath); area.setAttribute("fill", "url(#chartFill)");
    const stroke = document.createElementNS(SVG_NS, "polyline");
    stroke.setAttribute("points", chartLine); stroke.setAttribute("fill", "none");
    stroke.setAttribute("stroke", accentColor); stroke.setAttribute("stroke-width", "2");
    stroke.setAttribute("stroke-linecap", "round"); stroke.setAttribute("stroke-linejoin", "round");
    const last = document.createElementNS(SVG_NS, "circle");
    last.setAttribute("cx", "760"); last.setAttribute("cy", String(205 - ((values.at(-1) - lower) / (upper - lower)) * 180));
    last.setAttribute("r", "3.5"); last.setAttribute("fill", accentColor); last.setAttribute("stroke", surfaceColor); last.setAttribute("stroke-width", "2");
    svg.append(area, stroke, last);
  }

  function renderChartLabels() {
    const demo = !liveModeRequested;
    const status = demo ? "Example data" : feedState === "connected" ? "Coinbase snapshot" : feedState === "stale" ? "Snapshot delayed" : feedState === "error" ? "Feed unavailable" : "Waiting for feed";
    $("#chartDataTag").textContent = demo ? "DEMO" : "COINBASE";
    $("#marketDataState").textContent = status;
    $("#marketDataState").parentElement.classList.toggle("is-delayed", feedState === "stale" || feedState === "error");
    $("#chartCaption").textContent = demo
      ? "Illustrative price series · Not real-time market data"
      : chartError
        ? `Historical chart unavailable · ${chartError}`
        : chartCandles.length
          ? `Coinbase Exchange candles · ${currentRange} · snapshot data, not an execution feed`
          : feedState === "connecting" ? "Connecting to Coinbase public market data…" : "Loading Coinbase historical candles…";
    $("#chartLegend").textContent = demo ? "Demo series" : "Coinbase historical close";
    $("#chartLegendNote").textContent = demo ? "· not connected" : `· ${currentRange} · read-only`;
    $("#priceChart").setAttribute("aria-label", demo ? "Illustrative, simulated price chart" : "Coinbase historical candle closes");

    const rangeReturn = chartCandles.length > 1
      ? ((chartCandles.at(-1).close - chartCandles[0].open) / chartCandles[0].open) * 100
      : null;
    const changeValue = demo ? currentAsset.change : rangeReturn;
    const label = demo ? "example 24h change" : `${currentRange} candle change`;
    const change = $("#priceChange");
    change.textContent = `${formatPercent(changeValue)}${Number.isFinite(changeValue) ? ` · ${currentRange}` : ""}`;
    change.className = `price-change${Number.isFinite(changeValue) ? changeValue >= 0 ? " positive" : " negative" : ""}`;
    change.setAttribute("aria-label", `${label}: ${formatPercent(changeValue)}`);
    $("#chartPrice").textContent = formatMarketPrice(currentAsset.price);
    $("#marketDataValue").textContent = demo ? "Demo only" : feedState === "connected" ? "Coinbase" : feedState === "stale" ? "Delayed" : feedState === "error" ? "Unavailable" : "Connecting";
    $("#marketDataFoot").textContent = demo ? "NO LIVE PRICES" : feedState === "connected" ? "PUBLIC DATA ONLY" : feedState === "stale" ? "LAST PRICE MAY BE STALE" : feedState === "error" ? "CHECK FEED STATUS" : "WAITING FOR FIRST PRICE";
    renderChart();
  }

  function updateChartAsset(asset, loadCandles = true) {
    const changed = asset.symbol !== currentAsset.symbol;
    currentAsset = asset;
    $("#chartAssetName").textContent = asset.symbol.replace("/", " / ");
    $("#assetSelectButton").innerHTML = `${escapeHtml(asset.symbol.replace("/", " / "))} <span>⌄</span>`;
    if (changed || loadCandles) {
      chartCandles = [];
      chartError = "";
    }
    renderChartLabels();
    if (loadCandles && liveModeRequested && feedState !== "connecting") void loadCoinbaseCandles();
  }

  function liveChangeTone(asset) {
    return Number.isFinite(asset.change24h) ? (asset.change24h >= 0 ? "positive" : "negative") : "";
  }

  function liveChangeText(asset) {
    if (Number.isFinite(asset.change24h)) return `${formatPercent(asset.change24h)} · 24h`;
    return asset.time ? "last trade" : "waiting";
  }

  function renderWatchlist() {
    const assets = getMarketAssets();
    $("#marketNavCount").textContent = String(assets.length).padStart(2, "0");
    $("#watchlistFooterLabel").textContent = liveModeRequested ? "Browse Coinbase markets" : "Browse demo markets";
    if (assets.length === 0) {
      $("#watchlistBody").innerHTML = `<div class="market-loading">${feedState === "error" ? "No live assets available. Check feed status." : "Loading Coinbase USD spot markets…"}</div>`;
      return;
    }
    $("#watchlistBody").innerHTML = assets.map((asset) => `
      <button class="watchlist-row" data-asset="${escapeHtml(asset.symbol)}" aria-label="View ${escapeHtml(asset.name)} ${liveModeRequested ? "Coinbase" : "demo"} chart">
        <span class="asset-avatar asset-${asset.tint}">${asset.short.slice(0, 1)}</span>
        <span class="watch-copy"><strong class="watch-symbol">${escapeHtml(asset.symbol)}</strong><small class="watch-name">${escapeHtml(asset.name)} · ${liveModeRequested ? "Coinbase" : "demo"}</small></span>
        <span class="watch-price">${formatMarketPrice(asset.price)}<small class="watch-change ${liveModeRequested ? liveChangeTone(asset) : asset.change >= 0 ? "positive" : "negative"}">${liveModeRequested ? liveChangeText(asset) : `${formatPercent(asset.change)} · example`}</small></span>
      </button>`).join("");
  }

  function makeSparkline(index, positive) {
    const points = Array.from({ length: 20 }, (_, i) => {
      const value = 18 + Math.sin((i + index * 3) * .75) * 8 + Math.sin((i + index) * .31) * 7 + (positive ? i * .48 : -i * .24);
      return `${i * 4},${Math.max(3, Math.min(34, 20 - value / 2))}`;
    }).join(" ");
    return `<svg class="market-spark" viewBox="0 0 76 38" aria-hidden="true"><polyline points="${points}" fill="none" stroke="${positive ? "#81d69a" : "#ff7366"}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function renderMarkets() {
    const assets = getMarketAssets();
    if (assets.length === 0) {
      $("#marketGrid").innerHTML = `<div class="market-loading">${feedState === "error" ? "Coinbase market list unavailable. Check feed status or return to demo." : "Loading Coinbase USD spot markets…"}</div>`;
      return;
    }
    $("#marketGrid").innerHTML = assets.map((asset, index) => `
      <button class="surface market-tile" data-asset="${escapeHtml(asset.symbol)}">
        <span class="market-tile-top"><span class="asset-avatar asset-${asset.tint}">${asset.short.slice(0, 1)}</span><span class="market-tile-symbol"><strong>${escapeHtml(asset.symbol)}</strong><span>${escapeHtml(asset.name)} · ${liveModeRequested ? "Coinbase spot" : "demo"}</span></span></span>
        <span class="market-tile-price">${formatMarketPrice(asset.price)}</span>
        <span class="market-tile-bottom"><small class="market-tile-note">${liveModeRequested ? (asset.time ? "Last trade" : "Waiting for first ticker") : "Example value · not a quote"}</small><small class="watch-change ${liveModeRequested ? liveChangeTone(asset) : asset.change >= 0 ? "positive" : "negative"}">${liveModeRequested ? (Number.isFinite(asset.change24h) ? `${formatPercent(asset.change24h)} · 24h` : asset.time ? new Date(asset.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—") : formatPercent(asset.change)}</small></span>
        ${liveModeRequested ? "" : makeSparkline(index, asset.change >= 0)}
      </button>`).join("");
  }

  function updateFeedUi() {
    const labels = {
      disconnected: ["Data feed not connected", "Not linked"],
      connecting: ["Connecting to Coinbase…", "Connecting"],
      connected: [streamOpen ? "Coinbase · live stream" : "Coinbase · public data", "Connected"],
      stale: ["Coinbase · delayed snapshot", "Delayed"],
      error: ["Coinbase feed unavailable", "Unavailable"],
    };
    const [label] = labels[feedState] || labels.disconnected;
    const feedErrorMessage = (feedError || "check the connection and try again").replace(/[.!?]+$/, "");
    const pill = $("#connectionPill");
    $("#connectionLabel").textContent = label;
    pill.setAttribute("aria-label", label);
    pill.classList.toggle("is-connected", feedState === "connected");
    pill.classList.toggle("is-delayed", feedState === "stale" || feedState === "error");
    const timestamp = feedLastUpdated ? new Date(feedLastUpdated).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
    $("#bannerLabel").textContent = liveModeRequested ? "Coinbase public feed" : "Demo workspace";
    $("#bannerMessage").textContent = !liveModeRequested
      ? "Example figures are illustrative only. No live market data or exchange is connected."
      : feedState === "connecting"
        ? "Requesting read-only public market data. Your browser connects directly; no keys are sent."
        : feedState === "connected"
          ? streamOpen
            ? `Real-time public ticker stream, with a 30-second snapshot backup (last ${timestamp}). No account is connected; no orders can be sent.`
            : `Read-only USD spot snapshots · updated ${timestamp}. No account is connected; no orders can be sent.`
          : feedState === "stale"
              ? `Ticker refresh failed: ${feedErrorMessage}. Last successful snapshot: ${timestamp}; treat displayed prices as stale.`
              : `Live data unavailable: ${feedErrorMessage}. Demo prices are hidden.`;
    $("#marketPageSubtitle").textContent = liveModeRequested
      ? "Public Coinbase USD spot snapshots. Check the per-asset timestamp; no account or order access is connected."
      : "A sample watchlist to explore. Prices below are fictional demo values.";
    $("#marketsFootTitle").textContent = !liveModeRequested
      ? "No real market feed is connected."
      : feedState === "connected" ? "Coinbase public market snapshots connected."
        : feedState === "stale" ? "Coinbase data refresh is delayed."
          : feedState === "error" ? "Coinbase public market data is unavailable."
            : "Connecting to Coinbase public market data.";
    $("#marketsFootMessage").textContent = !liveModeRequested
      ? "These example assets and chart values are UI placeholders. Choose a venue and data provider in Settings before using real market information."
      : feedState === "connected"
        ? `Prices are last trades, not executable quotes. ${streamOpen ? "They stream in real time; the paper engine still samples every" : "Polling every"} ${COINBASE_POLL_INTERVAL / 1000} seconds${streamOpen ? "" : " is for research only"}. Nothing here places orders. Verify local account availability and terms directly with Coinbase.`
        : feedState === "stale"
          ? `${feedErrorMessage}. Displayed quotes are stale and must not be used for execution. The app does not place or cancel orders.`
          : feedState === "error" ? `${feedErrorMessage}. No demo prices are displayed after a real-data connection attempt fails.`
            : "Only public read-only endpoints are used. No API keys, account information, or trade requests are sent.";
    const connectButton = $("[data-connect-coinbase]");
    if (connectButton) {
      connectButton.disabled = feedState === "connecting";
      connectButton.textContent = feedState === "connecting" ? "Connecting…" : "Connect Coinbase public feed";
    }
    const disconnectButton = $("[data-disconnect-coinbase]");
    if (disconnectButton) disconnectButton.hidden = !liveModeRequested;
  }

  function renderMarketViews() {
    renderWatchlist();
    renderMarkets();
    updateFeedUi();
    renderChartLabels();
    renderAlerts();
  }

  const ALERTS_KEY = "mikuro-price-alerts-v1";

  function readAlerts() {
    try {
      const list = JSON.parse(getStored(ALERTS_KEY) || "[]");
      return Array.isArray(list) ? list.filter(MikuroAlerts.isValid).slice(0, MikuroAlerts.maxAlerts) : [];
    } catch (error) {
      console.error("Saved price alerts could not be read.", error);
      return [];
    }
  }

  function saveAlerts() {
    setStored(ALERTS_KEY, JSON.stringify(priceAlerts));
  }

  function alertSymbol(productId) {
    return productId.replace("-", " / ");
  }

  function renderAlerts() {
    const list = $("#alertsList");
    if (!list) return;
    const notifyButton = $("#alertsNotifyButton");
    notifyButton.hidden = !("Notification" in window) || Notification.permission !== "default" || !priceAlerts.some((alert) => !alert.triggeredAt);
    const timeFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
    list.innerHTML = priceAlerts.length ? priceAlerts.map((alert) => {
      const live = liveAssets.find((asset) => asset.productId === alert.productId);
      const now = liveModeRequested && Number.isFinite(live?.price) ? ` · now ${money(live.price)}` : "";
      const detail = alert.triggeredAt
        ? `Hit ${money(alert.triggeredPrice)} on ${timeFormat.format(new Date(alert.triggeredAt))}`
        : `Waiting${now}`;
      return `<div class="alert-row"><div><strong>${escapeHtml(alertSymbol(alert.productId))} ${alert.direction === "above" ? "≥" : "≤"} ${money(alert.price)}</strong><small>${escapeHtml(detail)}</small></div><span class="alert-status ${alert.triggeredAt ? "is-fired" : ""}">${alert.triggeredAt ? "FIRED" : "ACTIVE"}</span><button class="button button-small button-quiet" type="button" data-delete-alert="${escapeHtml(alert.id)}" aria-label="Delete alert for ${escapeHtml(alertSymbol(alert.productId))}">Remove</button></div>`;
    }).join("") : "";
    $("#alertsNote").textContent = liveModeRequested
      ? "Checking the Coinbase public feed every 30 seconds while this page is open. Each alert fires once; it does not place orders."
      : "Alerts check the Coinbase public feed every 30 seconds while this page is open, and each one fires once. Connect the feed to start checking.";
  }

  function addPriceAlert(form) {
    if (!form.reportValidity()) return;
    try {
      if (priceAlerts.length >= MikuroAlerts.maxAlerts) throw new Error(`Remove an alert first; up to ${MikuroAlerts.maxAlerts} are kept.`);
      const values = Object.fromEntries(new FormData(form));
      const alert = MikuroAlerts.create(String(values.product), String(values.direction), Number(values.price));
      const live = liveAssets.find((asset) => asset.productId === alert.productId);
      if (liveModeRequested && Number.isFinite(live?.price) && MikuroAlerts.crossed(alert, live.price)) {
        throw new Error(`${alertSymbol(alert.productId)} is already ${alert.direction === "above" ? "at or above" : "at or below"} that price (${money(live.price)}).`);
      }
      priceAlerts.unshift(alert);
      saveAlerts();
      form.elements.namedItem("price").value = "";
      renderAlerts();
      showToast(`Alert added: ${alertSymbol(alert.productId)} ${alert.direction} ${money(alert.price)}.`);
    } catch (error) {
      showToast(error.message, true);
    }
  }

  function checkPriceAlerts() {
    const quotes = Object.fromEntries(liveAssets.filter((asset) => Number.isFinite(asset.price)).map((asset) => [asset.productId, asset.price]));
    const { alerts, fired } = MikuroAlerts.evaluate(priceAlerts, quotes);
    if (!fired.length) {
      renderAlerts();
      return;
    }
    priceAlerts = alerts;
    saveAlerts();
    renderAlerts();
    fired.forEach((alert) => {
      const message = `${alertSymbol(alert.productId)} is ${alert.direction === "above" ? "at or above" : "at or below"} ${money(alert.price)} — last trade ${money(alert.triggeredPrice)}.`;
      showToast(message);
      addActivity("◎", "Price alert fired", message);
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          new Notification("Mikuro price alert", { body: message, icon: "/icons/icon-192.png", tag: alert.id });
        } catch (error) {
          console.warn("System notification could not be shown.", error);
        }
      }
    });
  }

  async function fetchCoinbaseJson(path) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(`${COINBASE_API}${path}`, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 429) throw new Error("Coinbase rate limit reached. Wait before retrying.");
        throw new Error(`Coinbase returned HTTP ${response.status}.`);
      }
      return await response.json();
    } catch (error) {
      if (error.name === "AbortError") throw new Error("Coinbase request timed out after 8 seconds.");
      if (error instanceof TypeError) {
        throw new Error("Network or browser CORS error while requesting public Coinbase data.");
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function coinbaseAssetsFromProducts(products) {
    if (!Array.isArray(products)) throw new Error("Coinbase returned an unexpected product catalog.");
    const eligible = products.filter((product) =>
      COINBASE_PRODUCT_PREFERENCES.includes(product.id) &&
      product.quote_currency === "USD" &&
      product.status === "online" &&
      product.trading_disabled !== true,
    );
    const byId = new Map(eligible.map((product) => [product.id, product]));
    return COINBASE_PRODUCT_PREFERENCES
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((product) => {
        const base = product.base_currency;
        return {
          productId: product.id,
          symbol: `${base}/USD`,
          short: base,
          name: COINBASE_PRODUCT_NAMES[base] || product.display_name || base,
          price: null,
          change: null,
          bid: null,
          ask: null,
          volume: null,
          time: null,
          tint: ({ BTC: "btc", ETH: "eth", SOL: "sol", XRP: "spy", ADA: "nvda" })[base] || "btc",
        };
      });
  }

  async function refreshCoinbaseQuotes(requestId = connectRequestId) {
    const responses = await Promise.allSettled(liveAssets.map(async (asset) => {
      const ticker = await fetchCoinbaseJson(`/products/${encodeURIComponent(asset.productId)}/ticker`);
      const price = Number(ticker.price);
      const timestamp = Date.parse(ticker.time);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp)) {
        throw new Error(`Invalid ticker response for ${asset.productId}.`);
      }
      return { asset, price, timestamp, bid: Number(ticker.bid), ask: Number(ticker.ask), volume: Number(ticker.volume) };
    }));
    if (requestId !== connectRequestId || !liveModeRequested) return 0;

    let updated = 0;
    const failures = [];
    responses.forEach((result, index) => {
      if (result.status === "rejected") {
        failures.push(liveAssets[index].productId);
        console.error(`Coinbase ticker unavailable for ${liveAssets[index].productId}.`, result.reason);
        return;
      }
      const { asset, price, timestamp, bid, ask, volume } = result.value;
      asset.price = price;
      asset.bid = Number.isFinite(bid) && bid > 0 ? bid : null;
      asset.ask = Number.isFinite(ask) && ask > 0 ? ask : null;
      asset.volume = Number.isFinite(volume) ? volume : null;
      asset.time = new Date(timestamp).toISOString();
      updated += 1;
    });

    if (updated === 0) throw new Error("Coinbase returned no valid ticker snapshots.");
    feedLastUpdated = Date.now();
    feedError = failures.length ? `Ticker unavailable for ${failures.join(", ")}.` : "";
    feedState = failures.length ? "stale" : "connected";
    renderMarketViews();
    updateChartAsset(currentAsset, false);
    advancePaperEngine();
    checkPriceAlerts();
    return updated;
  }

  async function loadCoinbaseCandles(requestId = connectRequestId) {
    if (!liveModeRequested || !currentAsset.productId) return;
    const chartId = ++chartRequestId;
    const range = CHART_RANGES[currentRange];
    chartCandles = [];
    chartError = "";
    renderChartLabels();

    const end = new Date();
    const start = new Date(end.getTime() - range.durationSeconds * 1000);
    const query = new URLSearchParams({
      granularity: String(range.granularity),
      start: start.toISOString(),
      end: end.toISOString(),
    });
    try {
      const rows = await fetchCoinbaseJson(`/products/${encodeURIComponent(currentAsset.productId)}/candles?${query}`);
      if (requestId !== connectRequestId || chartId !== chartRequestId || !liveModeRequested) return;
      if (!Array.isArray(rows)) throw new Error("Coinbase returned an unexpected candle response.");
      chartCandles = rows
        .filter((row) => Array.isArray(row) && row.length >= 5)
        .map((row) => ({
          time: Number(row[0]),
          low: Number(row[1]),
          high: Number(row[2]),
          open: Number(row[3]),
          close: Number(row[4]),
        }))
        .filter((candle) =>
          Number.isFinite(candle.time) &&
          [candle.low, candle.high, candle.open, candle.close].every((value) => Number.isFinite(value) && value > 0),
        )
        .sort((left, right) => left.time - right.time);
      if (chartCandles.length < 2) throw new Error("Coinbase returned fewer than two candles for this range.");
      renderChartLabels();
    } catch (error) {
      if (requestId !== connectRequestId || chartId !== chartRequestId) return;
      console.error(`Coinbase historical candles unavailable for ${currentAsset.productId}.`, error);
      chartCandles = [];
      chartError = error.message || "Coinbase candle request failed.";
      renderChartLabels();
      showToast(`Historical chart unavailable: ${chartError}`, true);
    }
  }

  async function loadBacktestCandles(productId, startMs, endMs, granularity) {
    const granularityMs = granularity * 1000;
    const candleMap = new Map();
    const pageSpanMs = granularityMs * 299;
    let pageStartMs = startMs - granularityMs;

    while (pageStartMs < endMs) {
      const pageEndMs = Math.min(endMs, pageStartMs + pageSpanMs);
      const query = new URLSearchParams({
        granularity: String(granularity),
        start: new Date(pageStartMs).toISOString(),
        end: new Date(pageEndMs).toISOString(),
      });
      const rows = await fetchCoinbaseJson(`/products/${encodeURIComponent(productId)}/candles?${query}`);
      if (!Array.isArray(rows)) throw new Error("Coinbase returned an unexpected candle response.");
      rows.forEach((row) => {
        if (!Array.isArray(row) || row.length < 5) return;
        const time = Number(row[0]);
        const candle = {
          time,
          low: Number(row[1]),
          high: Number(row[2]),
          open: Number(row[3]),
          close: Number(row[4]),
        };
        const prices = [candle.low, candle.high, candle.open, candle.close];
        if (!Number.isFinite(time) || time * 1000 < startMs - granularityMs ||
          time * 1000 + granularityMs > endMs ||
          prices.some((price) => !Number.isFinite(price) || price <= 0) ||
          candle.high < Math.max(candle.open, candle.close) ||
          candle.low > Math.min(candle.open, candle.close)) return;
        candleMap.set(time, candle);
      });

      pageStartMs = pageEndMs;
      if (pageStartMs < endMs) await new Promise((resolve) => window.setTimeout(resolve, BACKTEST_REQUEST_DELAY));
    }

    const candles = [...candleMap.values()].sort((left, right) => left.time - right.time);
    if (candles.length < MikuroBacktest.minimumCandles) {
      throw new Error(`Coinbase returned ${candles.length} complete candles; at least ${MikuroBacktest.minimumCandles} are required.`);
    }
    return candles;
  }

  const BACKTEST_SERIES = [
    { key: "ema", label: "EMA rule", token: "--lime" },
    { key: "ml", label: "ML challenger", token: "--blue" },
    { key: "benchmark", label: "Buy & hold", token: "--green" },
  ];

  // The rule slot is stored under "ema" for backward compatibility; its label follows the chosen rule.
  function ruleLabel(settings) {
    return MikuroBacktest.rules[settings?.rule || "ema"] || MikuroBacktest.rules.ema;
  }

  function seriesLabel(key, settings) {
    return key === "ema" ? ruleLabel(settings) : BACKTEST_SERIES.find((series) => series.key === key).label;
  }

  function svgElement(name, attributes) {
    const element = document.createElementNS(SVG_NS, name);
    Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
    return element;
  }

  function drawdownSeries(curve) {
    let peak = -Infinity;
    return curve.map((point) => {
      peak = Math.max(peak, point.equity);
      return (1 - point.equity / peak) * 100;
    });
  }

  function compactMoney(value) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);
  }

  function renderBacktestChart(result) {
    const svg = $("#backtestEquityChart");
    const drawdownSvg = $("#backtestDrawdownChart");
    const styles = getComputedStyle(document.documentElement);
    const color = (token) => styles.getPropertyValue(token).trim();
    const gridColor = color("--chart-grid");
    const length = result.curves.ema.length;
    const xAt = (index) => (index / Math.max(length - 1, 1)) * 760;

    // Equity chart: plot area spans y 25–205 of the 220-high viewBox.
    const allValues = BACKTEST_SERIES.flatMap(({ key }) => result.curves[key].map((point) => point.equity));
    const min = Math.min(...allValues);
    const max = Math.max(...allValues);
    const padding = Math.max((max - min) * 0.12, max * 0.001);
    const lower = min - padding;
    const upper = max + padding;
    const yAt = (equity) => 205 - ((equity - lower) / (upper - lower)) * 180;
    svg.replaceChildren();
    const gridLines = [35, 85, 135, 185];
    gridLines.forEach((y) => svg.append(svgElement("line", { x1: 0, x2: 760, y1: y, y2: y, stroke: gridColor, "stroke-dasharray": "3 5" })));
    svg.append(svgElement("line", {
      x1: 0, x2: 760, y1: yAt(result.settings.initialCapital), y2: yAt(result.settings.initialCapital),
      stroke: color("--muted-2"), "stroke-width": 1, "stroke-dasharray": "1 4", "vector-effect": "non-scaling-stroke", opacity: 0.8,
    }));
    BACKTEST_SERIES.forEach(({ key, token }) => {
      const points = result.curves[key].map((point, index) => `${xAt(index)},${yAt(point.equity)}`);
      const line = svgElement("polyline", {
        points: points.join(" "), fill: "none", stroke: color(token), "stroke-width": key === "ml" ? 2.5 : 1.8,
        "stroke-linecap": "round", "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke",
      });
      line.dataset.series = key;
      svg.append(line);
    });

    // Drawdown chart: 0% at the top, deepest drawdown at the bottom of a 90-high viewBox.
    const drawdowns = Object.fromEntries(BACKTEST_SERIES.map(({ key }) => [key, drawdownSeries(result.curves[key])]));
    const deepest = Math.max(0.5, ...Object.values(drawdowns).flat()) * 1.1;
    const ddY = (value) => 4 + (value / deepest) * 82;
    drawdownSvg.replaceChildren();
    drawdownSvg.append(svgElement("line", { x1: 0, x2: 760, y1: 4, y2: 4, stroke: gridColor, "vector-effect": "non-scaling-stroke" }));
    BACKTEST_SERIES.forEach(({ key, token }) => {
      const points = drawdowns[key].map((value, index) => `${xAt(index)},${ddY(value)}`);
      drawdownSvg.append(svgElement("polyline", {
        points: points.join(" "), fill: "none", stroke: color(token), "stroke-width": 1.5,
        "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke", opacity: 0.9,
      }));
    });

    // HTML labels, because the SVGs stretch (preserveAspectRatio="none") and would distort text.
    $("#backtestEquityAxis").innerHTML = gridLines.map((y) =>
      `<span style="top:${(y / 220) * 100}%">${compactMoney(lower + ((205 - y) / 180) * (upper - lower))}</span>`).join("");
    $("#backtestDrawdownAxis").innerHTML = `<span style="top:${(4 / 90) * 100}%">0%</span><span style="top:${(86 / 90) * 100}%">-${deepest.toFixed(1)}%</span>`;
    const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const curve = result.curves.ema;
    $("#backtestDates").innerHTML = [0, Math.floor((length - 1) / 2), length - 1]
      .map((index) => `<span>${dateFormat.format(new Date(curve[index].time * 1000))}</span>`).join("");

    // Hover readout shared by both charts.
    const tooltip = $("#backtestTooltip");
    const plots = [...document.querySelectorAll(".backtest-plot")];
    const timeFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: result.settings.granularity < 86400 ? "short" : undefined, timeZone: "UTC" });
    const cursors = [svg, drawdownSvg].map((target) => {
      const line = svgElement("line", { x1: 0, x2: 0, y1: 0, y2: target === svg ? 220 : 90, stroke: color("--muted"), "stroke-width": 1, "vector-effect": "non-scaling-stroke", visibility: "hidden" });
      target.append(line);
      return line;
    });
    const hide = () => {
      tooltip.hidden = true;
      cursors.forEach((line) => line.setAttribute("visibility", "hidden"));
    };
    const show = (event) => {
      const box = event.currentTarget.querySelector("svg").getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const index = Math.round(fraction * (length - 1));
      cursors.forEach((line) => {
        line.setAttribute("x1", xAt(index));
        line.setAttribute("x2", xAt(index));
        line.setAttribute("visibility", "visible");
      });
      tooltip.innerHTML = `<strong>${escapeHtml(timeFormat.format(new Date(curve[index].time * 1000)))} UTC</strong>${BACKTEST_SERIES.map(({ key }) =>
        `<span><i class="legend-${key}"></i>${escapeHtml(seriesLabel(key, result.settings))}<b>${money(result.curves[key][index].equity)}</b><em>${drawdowns[key][index] > 0.005 ? `-${drawdowns[key][index].toFixed(2)}%` : "at peak"}</em></span>`).join("")}`;
      tooltip.hidden = false;
      const card = tooltip.offsetParent.getBoundingClientRect();
      const left = event.clientX - card.left;
      tooltip.style.left = `${Math.min(Math.max(left + 14, 8), card.width - tooltip.offsetWidth - 8)}px`;
      tooltip.style.top = `${event.clientY - card.top + 14}px`;
    };
    plots.forEach((plot) => {
      plot.onpointermove = show;
      plot.onpointerdown = show;
      plot.onpointerleave = hide;
    });
    hide();
  }

  function holdingTime(bars, granularity) {
    const hours = (bars * granularity) / 3600;
    return hours < 48 ? `${hours.toFixed(hours < 10 ? 1 : 0)}h` : `${(hours / 24).toFixed(1)}d`;
  }

  const TRADE_PAGE_SIZE = 20;

  function csvCell(value) {
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  function downloadTradesCsv(result, strategy) {
    const iso = (time) => new Date(time * 1000).toISOString();
    const rows = [
      ["trade", "strategy", "entry_time_utc", "exit_time_utc", "candles_held", "entry_price", "exit_price", "price_change_pct", "pnl_usd", "account_return_pct"],
      ...result.trades[strategy].map((trade, index) => [
        index + 1, seriesLabel(strategy, result.settings), iso(trade.entryTime), iso(trade.exitTime), trade.bars,
        trade.entryPrice.toFixed(2), trade.exitPrice.toFixed(2), trade.priceChangePct.toFixed(4), trade.pnl.toFixed(2), trade.returnPct.toFixed(4),
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const slug = strategy === "ema" ? result.settings.rule || "ema" : strategy === "ml" ? "ml" : "buy-and-hold";
    link.download = `mikuro-trades-${result.product.toLowerCase()}-${slug}-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    showToast(`${result.trades[strategy].length} simulated trades downloaded.`);
  }

  function renderBacktestTrades(result, strategy, showAll = false) {
    const trades = [...result.trades[strategy]].reverse();
    const visible = showAll ? trades : trades.slice(0, TRADE_PAGE_SIZE);
    const percent = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
    const tone = (value) => value > 0 ? "positive" : value < 0 ? "negative" : "";
    const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: result.settings.granularity < 86400 ? "2-digit" : undefined, minute: result.settings.granularity < 86400 ? "2-digit" : undefined, hourCycle: "h23", timeZone: "UTC" });
    const date = (time) => escapeHtml(dateFormat.format(new Date(time * 1000)));
    document.querySelectorAll("[data-trade-strategy]").forEach((button) => {
      const selected = button.dataset.tradeStrategy === strategy;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    $("#backtestTrades").innerHTML = !trades.length
      ? `<p class="activity-empty">This strategy stayed out of the market for the whole test window.</p>`
      : `<div class="position-table-wrap"><table class="position-table backtest-table trade-table"><thead><tr><th>#</th><th>ENTRY (UTC)</th><th>EXIT (UTC)</th><th>HELD</th><th>ENTRY PRICE</th><th>EXIT PRICE</th><th>PRICE MOVE</th><th>P&amp;L</th><th>ACCOUNT</th></tr></thead><tbody>${visible.map((trade, index) => `
          <tr><td>${trades.length - index}</td><td>${date(trade.entryTime)}</td><td>${date(trade.exitTime)}</td><td>${holdingTime(trade.bars, result.settings.granularity)}</td><td>${money(trade.entryPrice)}</td><td>${money(trade.exitPrice)}</td><td class="${tone(trade.priceChangePct)}">${percent(trade.priceChangePct)}</td><td class="${tone(trade.pnl)}">${trade.pnl >= 0 ? "+" : "-"}${money(Math.abs(trade.pnl))}</td><td class="${tone(trade.returnPct)}">${percent(trade.returnPct)}</td></tr>`).join("")}
        </tbody></table></div>
        ${trades.length > TRADE_PAGE_SIZE ? `<button class="button button-small button-quiet trade-toggle" type="button" data-trade-toggle="${showAll ? "less" : "all"}">${showAll ? `Show latest ${TRADE_PAGE_SIZE}` : `Show all ${trades.length} trades`}</button>` : ""}`;
    $("#backtestTrades").dataset.strategy = strategy;
  }

  function saveBacktestReport(product, result) {
    const report = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      product,
      candles: result.candles,
      trainingBars: result.trainingBars,
      testBars: result.testBars,
      testStart: result.testStart,
      testEnd: result.testEnd,
      trainingRows: result.trainingRows,
      modelFits: result.modelFits,
      missingIntervals: result.missingIntervals,
      settings: result.settings,
      ema: result.ema,
      ml: result.ml,
      benchmark: result.benchmark,
      walkForward: result.walkForward,
    };
    state.backtests.unshift(report);
    state.backtests = state.backtests.slice(0, 10);
    const persisted = saveState();
    renderBacktestArchive();
    return persisted;
  }

  function renderBacktestArchive() {
    const container = $("#backtestArchive");
    if (!state.backtests.length) {
      container.innerHTML = `<p class="activity-empty">Run a comparison to save its settings, data range, and summary metrics on this device.</p>`;
      return;
    }
    container.innerHTML = state.backtests.map((report) => `
      <div class="report-archive-row">
        <div><strong>${escapeHtml(report.product)}</strong><small>${escapeHtml(new Date(report.createdAt).toLocaleString())} · ${report.candles} candles · ${report.walkForward.folds.length} folds</small></div>
        <div class="report-archive-metrics"><span>${escapeHtml((report.settings?.rule || "ema").toUpperCase())} ${report.ema.totalReturnPct >= 0 ? "+" : ""}${report.ema.totalReturnPct.toFixed(2)}%</span><span>ML ${report.ml.totalReturnPct >= 0 ? "+" : ""}${report.ml.totalReturnPct.toFixed(2)}%</span></div>
        <button class="button button-small button-outline" type="button" data-export-backtest="${escapeHtml(report.id)}">Download JSON</button>
      </div>`).join("");
  }

  function exportBacktestReport(reportId) {
    const report = state.backtests.find((item) => item.id === reportId);
    if (!report) {
      showToast("Saved report is unavailable in this browser.", true);
      return;
    }
    const exportData = {
      ...report,
      schemaVersion: 1,
      disclaimer: "Historical research only. Simulated results are not investment advice or evidence of future performance. No orders were placed.",
      methodology: `70/30 chronological holdout plus four expanding walk-forward folds; ${ruleLabel(report.settings)} rule (stored under "ema") and logistic-regression challenger; editable fee/slippage assumptions; no fills, leverage, or market-impact model.`,
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mikuro-backtest-${report.product.toLowerCase()}-${report.createdAt.slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    showToast("Saved backtest report downloaded.");
  }

  function renderBacktestResults(product, result, reportSaved) {
    const container = $("#backtestResults");
    lastBacktestResult = result;
    result.product = product;
    const tone = (value) => value >= 0 ? "positive" : "negative";
    const percent = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
    const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
    const startDate = dateFormat.format(new Date(result.testStart * 1000));
    const endDate = dateFormat.format(new Date(result.testEnd * 1000));
    const metrics = BACKTEST_SERIES.map(({ key }) => [seriesLabel(key, result.settings), result[key], key]);
    container.innerHTML = `
      <div class="backtest-result-heading">
        <div><div class="card-kicker">OUT-OF-SAMPLE RESULTS</div><h2>${escapeHtml(product)}</h2><p>${startDate} – ${endDate} · ${result.testBars} test candles</p></div>
        <span class="backtest-mode">70% train · 30% test</span>
      </div>
      <div class="backtest-metrics">
        ${metrics.map(([label, values]) => `<article class="surface backtest-metric"><span>${escapeHtml(label)}</span><strong class="${tone(values.totalReturnPct)}">${percent(values.totalReturnPct)}</strong><small>${money(values.finalEquity)} ending value</small></article>`).join("")}
      </div>
      <article class="surface explain-card">
        <div class="section-title-row"><div><div class="card-kicker">AI EXPLAINER · CLAUDE</div><h2>What drove these results?</h2></div><button class="button button-small button-outline" type="button" data-explain-backtest>Explain with AI</button></div>
        <div id="explainBody"><p class="backtest-disclosure">Sends these summary numbers (no account data) to Claude for a plain-English explanation and the main reasons to be skeptical. It explains; it does not recommend trades.</p></div>
      </article>
      <article class="surface backtest-chart-card">
        <div class="section-title-row"><div><div class="card-kicker">HYPOTHETICAL EQUITY</div><h2>Strategy comparison</h2></div><span class="table-muted">${result.candles} candles loaded</span></div>
        <div class="backtest-plot"><svg id="backtestEquityChart" class="backtest-chart" viewBox="0 0 760 220" preserveAspectRatio="none" role="img" aria-label="Out-of-sample equity curves for the rule strategy, logistic regression, and buy-and-hold"></svg><div class="backtest-axis" id="backtestEquityAxis" aria-hidden="true"></div></div>
        <div class="backtest-subchart-label">Drawdown from peak</div>
        <div class="backtest-plot backtest-plot-drawdown"><svg id="backtestDrawdownChart" class="backtest-drawdown-chart" viewBox="0 0 760 90" preserveAspectRatio="none" role="img" aria-label="Drawdown from each strategy's running peak"></svg><div class="backtest-axis" id="backtestDrawdownAxis" aria-hidden="true"></div></div>
        <div class="backtest-dates" id="backtestDates" aria-hidden="true"></div>
        <div class="backtest-tooltip" id="backtestTooltip" role="status" hidden></div>
        <div class="backtest-legend"><span><i class="legend-ema"></i>${escapeHtml(ruleLabel(result.settings))}</span><span><i class="legend-ml"></i>ML challenger</span><span><i class="legend-benchmark"></i>Buy &amp; hold</span><span class="table-muted">Dotted line: starting capital · hover or tap for values</span></div>
      </article>
      <article class="surface backtest-detail-card">
        <div class="section-title-row"><div><div class="card-kicker">TEST METRICS</div><h2>Costs included · ${result.settings.exposurePct}% max exposure</h2></div></div>
        <div class="position-table-wrap"><table class="position-table backtest-table stats-table"><thead><tr><th>METRIC</th>${metrics.map(([label]) => `<th>${escapeHtml(label.toUpperCase())}</th>`).join("")}</tr></thead><tbody>
          ${statRows(result).map(([label, hint, cell]) => `<tr><td><strong>${label}</strong><small>${hint}</small></td>${metrics.map(([, values]) => cell(values)).join("")}</tr>`).join("")}
        </tbody></table></div>
        <p class="backtest-disclosure">Fees ${result.settings.feePct.toFixed(2)}% and slippage ${result.settings.slippagePct.toFixed(2)}% per side are user-entered estimates. The logistic model uses five lagged price/volatility features, retrains every 24 candles on past data, and is experimental—not an AI trading recommendation. ${result.modelFits} model fits · ${result.trainingRows} latest training rows.${result.missingIntervals ? ` ${result.missingIntervals} missing candle intervals were present; returns span those gaps.` : ""} No orders, fills, or live positions were created. ${reportSaved ? "Report saved locally." : "Report could not be saved to browser storage."}</p>
      </article>`;
    const foldRows = result.walkForward.folds.map((fold) => `
      <tr><td>${fold.fold}</td><td>${fold.testBars}</td><td class="${tone(fold.ema.totalReturnPct)}">${percent(fold.ema.totalReturnPct)}</td><td class="${tone(fold.ml.totalReturnPct)}">${percent(fold.ml.totalReturnPct)}</td><td class="${tone(fold.benchmark.totalReturnPct)}">${percent(fold.benchmark.totalReturnPct)}</td></tr>`).join("");
    container.insertAdjacentHTML("beforeend", `
      <article class="surface backtest-detail-card">
        <div class="section-title-row"><div><div class="card-kicker">ROBUSTNESS CHECK</div><h2>Expanding walk-forward · ${result.walkForward.foldCount} test folds</h2></div><span class="backtest-mode">Not a validation guarantee</span></div>
        <div class="position-table-wrap"><table class="position-table backtest-table"><thead><tr><th>FOLD</th><th>TEST CANDLES</th><th>RULE RETURN</th><th>ML RETURN</th><th>BUY &amp; HOLD</th></tr></thead><tbody>${foldRows}</tbody></table></div>
        <p class="backtest-disclosure">${metrics.map(([label, , key]) => {
          const stats = result.walkForward.summary[key];
          return `${escapeHtml(label)}: ${stats.profitableFolds}/${stats.folds} profitable folds; mean ${percent(stats.meanReturnPct)}, fold return deviation ${stats.returnStdDevPct.toFixed(2)}%.`;
        }).join(" ")} Each fold starts from a separate paper balance; variation is descriptive, not statistical proof.</p>
      </article>`);
    container.querySelector(".backtest-detail-card").insertAdjacentHTML("afterend", `
      <article class="surface backtest-detail-card">
        <div class="section-title-row"><div><div class="card-kicker">SIMULATED TRADES · TEST WINDOW</div><h2>Trade list</h2></div>
          <div class="timeframe-select trade-strategy-select" role="group" aria-label="Strategy">${metrics.map(([label, , key]) =>
            `<button type="button" data-trade-strategy="${key}">${escapeHtml(label)} · ${result.trades[key].length}</button>`).join("")}</div></div>
        <div id="backtestTrades"></div>
        <button class="button button-small button-outline trade-csv" type="button" data-trade-csv>Download trades as CSV</button>
        <p class="backtest-disclosure trade-note">Newest first. Entries and exits fill at the next candle's open; a position still open at the end is closed at the final close. P&amp;L and account return include fees and slippage on both sides, at ${result.settings.exposurePct}% exposure.</p>
      </article>`);
    const grid = MikuroBacktest.ruleParams[result.settings.rule || "ema"];
    container.querySelector(".trade-note").closest("article").insertAdjacentHTML("afterend", `
      <article class="surface backtest-detail-card sweep-card">
        <div class="section-title-row"><div><div class="card-kicker">PARAMETER SWEEP · OVERFITTING CHECK</div><h2>${escapeHtml(ruleLabel(result.settings))} settings</h2></div>
          <div class="timeframe-select sweep-window-select" role="group" aria-label="Window" hidden><button type="button" data-sweep-window="train">Training · picks best</button><button type="button" data-sweep-window="test">Test · unseen</button></div></div>
        <div id="sweepBody"><p class="backtest-disclosure">Tries ${grid.x.values.length * grid.y.values.length} combinations of ${escapeHtml(grid.x.label.toLowerCase())} and ${escapeHtml(grid.y.label.toLowerCase())} on the same candles. The best setting is picked on the training window only, then checked on the unseen test window.</p>
          <button class="button button-outline" type="button" data-run-sweep>Run parameter sweep</button></div>
      </article>`);
    container.hidden = false;
    renderBacktestChart(result);
    renderBacktestTrades(result, "ema");
  }

  function runParameterSweep() {
    if (!lastBacktestCandles || !lastBacktestResult) return;
    const body = $("#sweepBody");
    body.innerHTML = `<p class="backtest-disclosure">Running every combination…</p>`;
    // Let the status paint before the synchronous sweep runs.
    window.setTimeout(() => {
      try {
        lastSweep = MikuroBacktest.sweep(lastBacktestCandles, lastBacktestResult.settings);
        renderSweep("train");
        addActivity("▦", "Parameter sweep completed", `${lastSweep.combinations} ${ruleLabel(lastBacktestResult.settings)} settings · historical research only`);
      } catch (error) {
        body.innerHTML = `<p class="backtest-disclosure">${escapeHtml(error.message)}</p>`;
      }
    }, 30);
  }

  function renderSweep(view) {
    const sweep = lastSweep;
    if (!sweep) return;
    const key = view === "test" ? "testReturnPct" : "trainReturnPct";
    const valid = sweep.cells.filter((cell) => cell.valid);
    const scale = Math.max(0.01, ...valid.map((cell) => Math.abs(cell[key])));
    const percent = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
    const fmt = (value) => String(value);
    const cellFor = (x, y) => sweep.cells.find((cell) => cell.x === x && cell.y === y);
    document.querySelectorAll("[data-sweep-window]").forEach((button) => {
      const selected = button.dataset.sweepWindow === view;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    $(".sweep-window-select").hidden = false;
    const rows = sweep.y.values.map((y) => `<tr><th scope="row">${fmt(y)}</th>${sweep.x.values.map((x) => {
      const cell = cellFor(x, y);
      if (!cell.valid) return `<td class="sweep-cell is-invalid" title="Not a valid combination">—</td>`;
      const value = cell[key];
      const strength = Math.round((Math.abs(value) / scale) * 55 + 8);
      const color = value >= 0 ? "var(--green)" : "var(--red)";
      const classes = ["sweep-cell", cell === sweep.best ? "is-best" : "", cell === sweep.defaults ? "is-default" : ""].join(" ");
      const label = `${sweep.x.label} ${x}, ${sweep.y.label.toLowerCase()} ${y}: training ${percent(cell.trainReturnPct)} (${cell.trainTrades} trades), test ${percent(cell.testReturnPct)} (${cell.testTrades} trades)`;
      return `<td class="${classes}" style="background: color-mix(in srgb, ${color} ${strength}%, transparent)" title="${escapeHtml(label)}">${percent(value)}${cell === sweep.best ? "<i>★</i>" : ""}</td>`;
    }).join("")}</tr>`).join("");
    const best = sweep.best;
    const defaults = sweep.defaults;
    const settingName = (cell) => `${sweep.x.label} ${cell.x} / ${sweep.y.label} ${cell.y}`;
    const verdict = best.trainReturnPct <= 0
      ? "No setting made money even on the training window, so this rule did not suit this period."
      : sweep.bestTestRank > Math.ceil(sweep.combinations / 3)
        ? "The training winner did not hold up, which is a sign of overfitting."
        : "The training winner held up reasonably on unseen data this time. That is encouraging, not proof.";
    $("#sweepBody").innerHTML = `
      <div class="position-table-wrap"><table class="sweep-table">
        <thead><tr><th class="sweep-corner">${escapeHtml(sweep.y.label)} ↓ · ${escapeHtml(sweep.x.label)} →</th>${sweep.x.values.map((x) => `<th scope="col">${fmt(x)}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="sweep-legend"><span><i class="sweep-key is-best">★</i>Best on training</span><span><i class="sweep-key is-default"></i>Default setting</span><span class="table-muted">Hover a cell for both windows and trade counts</span></div>
      <p class="sweep-summary">Best on training: <strong>${escapeHtml(settingName(best))}</strong> at <span class="${best.trainReturnPct >= 0 ? "positive" : "negative"}">${percent(best.trainReturnPct)}</span>. On the unseen test window it made <span class="${best.testReturnPct >= 0 ? "positive" : "negative"}">${percent(best.testReturnPct)}</span>, ranking ${sweep.bestTestRank} of ${sweep.combinations}${defaults ? `; the default setting made <span class="${defaults.testReturnPct >= 0 ? "positive" : "negative"}">${percent(defaults.testReturnPct)}</span>` : ""}. ${verdict}</p>
      <p class="backtest-disclosure">Training window: ${sweep.trainBars} candles; test window: ${sweep.testBars} candles. Costs and ${lastBacktestResult.settings.exposurePct}% exposure included. Picking the best of many settings inflates the training result; judge it by the test window.</p>`;
  }

  function explainSummary(result) {
    const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const intervals = { 3600: "1 hour", 21600: "6 hours", 86400: "1 day" };
    const metrics = (key) => {
      const values = result[key];
      return {
        name: seriesLabel(key, result.settings),
        totalReturnPct: values.totalReturnPct,
        maxDrawdownPct: values.maxDrawdownPct,
        annualizedSharpe: values.annualizedSharpe,
        annualizedSortino: values.annualizedSortino,
        trades: values.trades,
        winRatePct: values.winRatePct,
        avgWinPct: values.avgWinPct,
        avgLossPct: values.avgLossPct,
        profitFactor: values.profitFactor,
        avgHoldingHours: Number.isFinite(values.avgBarsHeld) ? (values.avgBarsHeld * result.settings.granularity) / 3600 : null,
        timeInMarketPct: values.timeInMarketPct,
      };
    };
    const sweep = lastSweep && lastSweep.rule === (result.settings.rule || "ema") ? {
      combinations: lastSweep.combinations,
      best: `${lastSweep.x.label} ${lastSweep.best.x} / ${lastSweep.y.label} ${lastSweep.best.y}`,
      bestTrainReturnPct: lastSweep.best.trainReturnPct,
      bestTestReturnPct: lastSweep.best.testReturnPct,
      bestTestRank: lastSweep.bestTestRank,
      defaultTestReturnPct: lastSweep.defaults?.testReturnPct ?? null,
    } : undefined;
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
      sweep,
    };
  }

  async function explainBacktest(button) {
    if (!lastBacktestResult) return;
    const body = $("#explainBody");
    button.disabled = true;
    body.innerHTML = `<p class="backtest-disclosure">Asking Claude… this can take up to half a minute.</p>`;
    try {
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(explainSummary(lastBacktestResult)),
      });
      const data = await response.json().catch(() => ({}));
      if ([404, 405, 501].includes(response.status) && !data.error) throw new Error("The AI explainer only runs on the deployed site, not on a local static server.");
      if (!response.ok) throw new Error(data.message || data.error || `The explainer returned an error (${response.status}).`);
      body.innerHTML = `<div class="explain-text">${String(data.explanation).split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph.trim())}</p>`).join("")}</div>
        <p class="backtest-disclosure">Written by ${escapeHtml(data.model || "Claude")} from the numbers above. AI explanations can be wrong; this is not financial advice.</p>`;
      button.textContent = "Explain again";
    } catch (error) {
      body.innerHTML = `<p class="backtest-disclosure explain-error">${escapeHtml(error.message || "The explainer is unavailable.")}</p>`;
    } finally {
      button.disabled = false;
    }
  }

  function statRows(result) {
    const percent = (value) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
    const tone = (value) => value > 0 ? "positive" : value < 0 ? "negative" : "";
    // Reports saved before trade stats existed lack these fields; show a dash instead of "NaN".
    const has = (value) => Number.isFinite(value);
    const cell = (values, key, format, className = "") => `<td class="${className}">${has(values[key]) ? format(values[key]) : "—"}</td>`;
    return [
      ["Total return", "after costs", (v) => cell(v, "totalReturnPct", percent, tone(v.totalReturnPct))],
      ["Max drawdown", "worst fall from a peak", (v) => cell(v, "maxDrawdownPct", (x) => `-${x.toFixed(2)}%`)],
      ["Sharpe", "annualized, per candle", (v) => cell(v, "annualizedSharpe", (x) => x.toFixed(2))],
      ["Sortino", "Sharpe, downside only", (v) => cell(v, "annualizedSortino", (x) => x.toFixed(2))],
      ["Trades", "round trips", (v) => cell(v, "trades", (x) => String(x))],
      ["Win rate", "trades with profit", (v) => cell(v, "winRatePct", (x) => v.trades ? `${x.toFixed(0)}%` : "—")],
      ["Avg win / loss", "account return per trade", (v) => `<td>${v.trades ? `${v.winRatePct > 0 ? `<span class="positive">${percent(v.avgWinPct)}</span>` : "—"} / ${v.winRatePct < 100 ? `<span class="${tone(v.avgLossPct)}">${percent(v.avgLossPct)}</span>` : "—"}` : "—"}</td>`],
      ["Best / worst trade", "account return", (v) => `<td>${v.trades ? `<span class="${tone(v.bestTradePct)}">${percent(v.bestTradePct)}</span> / <span class="${tone(v.worstTradePct)}">${percent(v.worstTradePct)}</span>` : "—"}</td>`],
      ["Profit factor", "gross profit ÷ gross loss", (v) => `<td>${!v.trades ? "—" : v.profitFactor === null ? "no losses" : v.profitFactor.toFixed(2)}</td>`],
      ["Avg holding", "per trade", (v) => cell(v, "avgBarsHeld", (x) => v.trades ? holdingTime(x, result.settings.granularity) : "—")],
      ["Time in market", "share of test candles", (v) => cell(v, "timeInMarketPct", (x) => `${x.toFixed(0)}%`)],
    ];
  }

  async function runHistoricalBacktest(form) {
    if (!form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    const productId = String(values.product);
    const days = Number(values.days);
    const settings = {
      granularity: Number(values.granularity),
      initialCapital: Number(values.capital),
      exposurePct: Number(values.exposure),
      feePct: Number(values.fee),
      slippagePct: Number(values.slippage),
      rule: String(values.rule || "ema"),
    };
    const status = $("#backtestStatus");
    const button = $("#runBacktestButton");
    status.classList.remove("is-error");
    $("#backtestEmpty").hidden = true;
    $("#backtestResults").hidden = true;

    try {
      if (!COINBASE_PRODUCT_PREFERENCES.includes(productId) || ![30, 90, 180].includes(days)) {
        throw new Error("Choose a supported Coinbase USD market and history range.");
      }
      if (![3600, 21600, 86400].includes(settings.granularity)) {
        throw new Error("Choose a supported candle interval.");
      }
      const durationSeconds = days * 24 * 60 * 60;
      const expectedCandles = Math.ceil(durationSeconds / settings.granularity) + 2;
      if (expectedCandles < MikuroBacktest.minimumCandles) {
        throw new Error(`This range and interval produce fewer than ${MikuroBacktest.minimumCandles} candles. Choose a longer history or faster interval.`);
      }
      if (expectedCandles > BACKTEST_MAX_CANDLES) {
        throw new Error(`This range needs more than ${BACKTEST_MAX_CANDLES} candles. Shorten the range or choose a slower interval.`);
      }

      button.disabled = true;
      status.textContent = "Checking Coinbase product and loading completed candles…";
      const products = await fetchCoinbaseJson("/products");
      const asset = coinbaseAssetsFromProducts(products).find((item) => item.productId === productId);
      if (!asset) throw new Error(`${productId} is not currently listed as an available Coinbase USD spot product.`);

      const endMs = Date.now();
      const startMs = endMs - durationSeconds * 1000;
      const candles = await loadBacktestCandles(productId, startMs, endMs, settings.granularity);
      lastBacktestCandles = candles;
      lastSweep = null;
      const result = MikuroBacktest.run(candles, settings);
      result.walkForward = MikuroBacktest.runWalkForward(candles, settings, 4);
      const reportSaved = saveBacktestReport(productId, result);
      renderBacktestResults(productId, result, reportSaved);
      status.textContent = `Completed · ${candles.length} candles · historical research only.`;
      addActivity("◒", `Historical comparison completed · ${productId}`, `${candles.length} candles · no orders placed`);
      showToast("Out-of-sample comparison complete. No orders were placed.");
    } catch (error) {
      console.error("Could not complete the historical backtest.", error);
      status.textContent = `Test unavailable: ${error.message || "Historical data could not be processed."}`;
      status.classList.add("is-error");
      $("#backtestEmpty").hidden = false;
      showToast(status.textContent, true);
    } finally {
      button.disabled = false;
    }
  }

  // Real-time layer on top of the 30-second polling. Polling stays the paper engine's clock;
  // the stream only refreshes displayed prices and price alerts between polls.
  function startStream(requestId) {
    stopStream();
    if (!("WebSocket" in window) || requestId !== connectRequestId || !liveAssets.length) return;
    let socket;
    try {
      socket = new WebSocket(MikuroStream.url);
    } catch (error) {
      console.warn("Live price stream unavailable; snapshots continue.", error);
      return;
    }
    stream = socket;
    socket.onopen = () => {
      socket.send(MikuroStream.subscribeMessage(liveAssets.map((asset) => asset.productId)));
      streamOpen = true;
      streamAttempt = 0;
      updateFeedUi();
    };
    socket.onmessage = (event) => {
      const tick = MikuroStream.parseTicker(event.data);
      if (!tick) return;
      const asset = liveAssets.find((item) => item.productId === tick.productId);
      if (!asset) return;
      asset.price = tick.price;
      if (tick.bid) asset.bid = tick.bid;
      if (tick.ask) asset.ask = tick.ask;
      if (tick.volume) asset.volume = tick.volume;
      if (Number.isFinite(tick.change24hPct)) asset.change24h = tick.change24hPct;
      asset.time = new Date(tick.time).toISOString();
      scheduleStreamRender();
    };
    socket.onclose = () => {
      if (stream !== socket) return;
      stream = null;
      streamOpen = false;
      updateFeedUi();
      if (!liveModeRequested || requestId !== connectRequestId) return;
      streamRetryTimer = window.setTimeout(() => startStream(requestId), MikuroStream.reconnectDelay(streamAttempt));
      streamAttempt += 1;
    };
    socket.onerror = () => console.warn("Live price stream error; it will reconnect and snapshots continue.");
  }

  function stopStream() {
    if (streamRetryTimer) window.clearTimeout(streamRetryTimer);
    streamRetryTimer = 0;
    const socket = stream;
    stream = null;
    streamOpen = false;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
    }
  }

  // Ticks can arrive many times a second; redraw at most once per second.
  function scheduleStreamRender() {
    if (streamRenderPending) return;
    streamRenderPending = true;
    window.setTimeout(() => {
      streamRenderPending = false;
      if (!liveModeRequested) return;
      renderWatchlist();
      renderMarkets();
      renderChartLabels();
      checkPriceAlerts();
    }, 1_000);
  }

  async function connectCoinbaseFeed() {
    if (feedState === "connecting") return;
    if (quoteTimer) window.clearInterval(quoteTimer);
    streamAttempt = 0;
    stopStream();
    const requestId = ++connectRequestId;
    liveModeRequested = true;
    feedState = "connecting";
    feedLastUpdated = 0;
    feedError = "";
    liveAssets = [];
    chartCandles = [];
    chartError = "";
    currentAsset = DEFAULT_ASSETS[0];
    renderMarketViews();
    showToast("Connecting to Coinbase public market data. Your browser IP is visible to Coinbase; no keys or account data are sent.");

    try {
      const products = await fetchCoinbaseJson("/products");
      if (requestId !== connectRequestId) return;
      liveAssets = coinbaseAssetsFromProducts(products);
      if (liveAssets.length === 0) {
        throw new Error("No supported USD spot products are currently available in Coinbase's public catalog.");
      }
      currentAsset = liveAssets[0];
      renderMarketViews();
      const count = await refreshCoinbaseQuotes(requestId);
      if (requestId !== connectRequestId) return;
      if (count === 0) throw new Error("Coinbase did not return usable ticker data.");
      await loadCoinbaseCandles(requestId);
      if (requestId !== connectRequestId) return;
      quoteTimer = window.setInterval(async () => {
        try {
          await refreshCoinbaseQuotes(requestId);
        } catch (error) {
          if (requestId !== connectRequestId) return;
          console.error("Coinbase market-data refresh failed.", error);
          feedError = error.message || "Ticker refresh failed.";
          feedState = feedLastUpdated ? "stale" : "error";
          updateFeedUi();
          renderChartLabels();
          showToast(feedError, true);
        }
      }, COINBASE_POLL_INTERVAL);
      startStream(requestId);
      addActivity("⌁", "Coinbase public data connected", "Read-only USD spot market snapshots · no account or order access");
    } catch (error) {
      if (requestId !== connectRequestId) return;
      console.error("Could not connect to Coinbase public market data.", error);
      feedState = "error";
      feedError = error.message || "Public market data request failed.";
      renderMarketViews();
      showToast(`Coinbase feed unavailable: ${feedError}`, true);
    }
  }

  function disconnectCoinbaseFeed() {
    connectRequestId += 1;
    chartRequestId += 1;
    if (quoteTimer) window.clearInterval(quoteTimer);
    quoteTimer = 0;
    stopStream();
    liveModeRequested = false;
    liveAssets = [];
    chartCandles = [];
    chartError = "";
    feedState = "disconnected";
    feedLastUpdated = 0;
    feedError = "";
    if (state.paperEngine?.enabled) {
      MikuroPaperEngine.pause(state.paperEngine);
      state.paperEngine.status = "paused-feed-disconnected";
      saveState();
      addActivity("Ⅱ", "Paper engine paused · public feed disconnected", "No further simulated fills until the feed is reconnected and the engine is manually re-armed");
    }
    currentAsset = DEFAULT_ASSETS[0];
    renderMarketViews();
    renderPaperEngine();
    addActivity("⌁", "Coinbase public data disconnected", "Returned to clearly labeled demo figures");
    showToast("Coinbase data disconnected. Demo figures are clearly labeled again.");
  }

  function renderActivity() {
    const entries = state.activity.slice(0, 10);
    const markup = entries.length ? entries.map((item) => `
      <div class="activity-row">
        <span class="activity-icon ${item.tone === "alert" ? "activity-alert" : ""}">${escapeHtml(item.icon)}</span>
        <span class="activity-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></span>
        <time class="activity-time">${escapeHtml(item.time)}</time>
      </div>`).join("") : `<p class="activity-empty">No activity recorded yet.</p>`;
    $("#recentActivity").innerHTML = markup;
    $("#fullActivityList").innerHTML = markup;
  }

  function renderPositions() {
    const fillCount = state.paperEngine ? state.paperEngine.trades.length : 0;
    $("#positionCount").textContent = String(fillCount);
    $("#positionsBadge").textContent = String(state.orders.length);
    const container = $("#portfolioPositions");
    if (state.orders.length === 0) {
      container.className = "table-empty";
      container.innerHTML = `<span aria-hidden="true">◉</span><strong>No paper order entries yet</strong><p>Record a practice order to see it in this local log. Nothing is sent to a broker.</p><button class="button button-small" data-open-modal="order">Create a paper order</button>`;
      return;
    }
    container.className = "position-table-wrap";
    container.innerHTML = `<table class="position-table"><thead><tr><th>ASSET</th><th>SIDE</th><th>QUANTITY</th><th>REFERENCE PRICE</th><th>NOTE VALUE</th><th></th></tr></thead><tbody>${state.orders.map((order) => `<tr><td><strong>${escapeHtml(order.symbol)}</strong><small>Unfilled · paper note</small></td><td><span class="side-pill ${order.side === "BUY" ? "side-buy" : "side-sell"}">${order.side}</span></td><td>${order.quantity}</td><td>${money(order.price)}</td><td>${money(order.total)}</td><td><button class="remove-position" data-remove-order="${escapeHtml(order.id)}" aria-label="Remove paper order entry">×</button></td></tr>`).join("")}</tbody></table><p class="table-disclaimer">Unfilled local notes only. They are separate from the simulated paper engine.</p>`;
  }

  function paperQuote(productId) {
    const asset = liveAssets.find((item) => item.productId === productId);
    if (!asset || !Number.isFinite(asset.price) || !Number.isFinite(asset.bid) ||
      !Number.isFinite(asset.ask) || !asset.time) return null;
    return {
      productId,
      price: asset.price,
      bid: asset.bid,
      ask: asset.ask,
      timestamp: Date.parse(asset.time),
    };
  }

  function renderPaperTrades() {
    const container = $("#paperEngineTrades");
    const trades = state.paperEngine?.trades || [];
    if (!trades.length) {
      container.className = "table-empty";
      container.innerHTML = `<span aria-hidden="true">◉</span><strong>No simulated fills</strong><p>Paper fills, costs, and positions will be tracked here if you arm the engine with fresh public data.</p>`;
      return;
    }
    container.className = "position-table-wrap";
    container.innerHTML = `<table class="position-table"><thead><tr><th>TIME (UTC)</th><th>MARKET</th><th>SIDE</th><th>QUANTITY</th><th>SIMULATED PRICE</th><th>FEE</th><th>REASON</th></tr></thead><tbody>${trades.map((trade) => `<tr><td>${escapeHtml(new Date(trade.timestamp).toLocaleString("en-US", { timeZone: "UTC" }))}</td><td><strong>${escapeHtml(trade.productId)}</strong></td><td><span class="side-pill ${trade.side === "BUY" ? "side-buy" : "side-sell"}">${trade.side}</span></td><td>${trade.quantity.toFixed(8)}</td><td>${money(trade.price)}</td><td>${money(trade.fee)}</td><td>${escapeHtml(trade.reason)}</td></tr>`).join("")}</tbody></table><p class="table-disclaimer">Simulated prices include the configured slippage; fees and fills are hypothetical. This browser log is not an exchange audit trail.</p>`;
  }

  function renderPaperEngine() {
    const engine = state.paperEngine;
    const form = $("#paperEngineForm");
    const locked = Boolean(engine);
    form.querySelectorAll("input, select").forEach((input) => { input.disabled = locked; });
    if (engine) {
      $("#paperEngineProduct").value = engine.productId;
      Object.entries(engine.config).forEach(([key, value]) => {
        const input = form.elements.namedItem(key);
        if (input) input.value = String(value);
      });
    }

    const engineStatus = !engine ? "Stopped" : engine.halted ? "Halted" :
      engine.enabled ? engine.status === "waiting-stale" ? "Waiting for fresh data" :
        engine.status === "warming" ? "Warming up" : "Running" : engine.status === "paused-reload" ? "Paused after reload" : "Paused";
    $("#paperEngineBadge").textContent = engineStatus;
    $("#paperEngineStart").disabled = Boolean(engine?.enabled || engine?.halted) || !liveModeRequested;
    $("#paperEnginePause").disabled = !engine?.enabled;
    $("#paperEngineKill").disabled = !engine || engine.halted;
    $("#paperEngineConnect").hidden = Boolean(liveModeRequested);

    const quote = engine ? paperQuote(engine.productId) : null;
    const isFresh = quote && Date.now() - quote.timestamp <= engine.config.maxQuoteAgeSeconds * 1_000 &&
      feedLastUpdated && Date.now() - feedLastUpdated <= 2 * COINBASE_POLL_INTERVAL;
    $("#paperEngineFreshness").textContent = !liveModeRequested ? "Disconnected" :
      !isFresh ? "Stale or unavailable · entries blocked" : `Fresh · ${new Date(quote.timestamp).toLocaleTimeString()}`;
    $("#paperEngineSignal").textContent = engine
      ? engine.signal === "warming" ? `${engine.samples.length}/${engine.config.strategy === "ml-challenger" ? MikuroBacktest.minimumMlObservations : 26} snapshots · warming` :
        `${engine.config.strategy === "ml-challenger" ? "ML" : "EMA"} ${engine.signal === "long" ? "long" : "flat"}`
      : "Warming up";
    $("#paperEngineStrength").textContent = engine?.config.strategy === "ml-challenger" && Number.isFinite(engine.modelProbability)
      ? `${(engine.modelProbability * 100).toFixed(1)}% raw model score · uncalibrated`
      : engine && Number.isFinite(engine.signalStrengthPct)
        ? `${engine.signalStrengthPct.toFixed(3)}% EMA gap · not a probability`
        : "Collecting samples";
    $("#paperEngineDrift").textContent = engine && Number.isFinite(engine.volatilityRatio)
      ? `${engine.volatilityRatio.toFixed(2)}× recent/base ${engine.driftFlag ? "· changed" : "· stable"}`
      : "Insufficient return history";
    $("#paperEngineRisk").textContent = engine?.halted ? engine.haltReason :
      engine?.driftFlag ? `Volatility regime changed · ${engine.volatilityRatio.toFixed(2)}× recent/base` :
        engine?.enabled ? "Daily loss and drawdown limits active" : "Limits active";
    if (engine?.halted) {
      $("#riskStatusValue").textContent = "Halted";
      $("#sidebarGuardLabel").textContent = "KILL SWITCH";
    } else if (engine?.enabled) {
      $("#riskStatusValue").textContent = "Paper bot";
      $("#sidebarGuardLabel").textContent = "PAPER ARMED";
    } else if (getStored("mikuro-paper-paused") === "true") {
      $("#riskStatusValue").textContent = "Paused";
      $("#sidebarGuardLabel").textContent = "ENTRY PAUSED";
    } else {
      $("#riskStatusValue").textContent = "Protected";
      $("#sidebarGuardLabel").textContent = "PAPER ONLY";
    }
    $("#paperEngineMessage").textContent = engine
      ? engine.halted ? engine.haltReason :
        engine.enabled && !isFresh ? "Market snapshot is stale; new entries are blocked until fresh data returns." :
          engine.enabled ? engine.status === "warming" ? "Collecting distinct ticker timestamps. Strategy signals are unavailable during warm-up." : "Paper automation is armed in this open tab. No broker orders can be sent." :
            engine.status === "paused-reload" ? "Reload recovery: account and audit state were restored, but automation stays paused until you re-arm it." :
              "Paper engine is paused. Existing simulated cash, positions, and trades remain saved locally."
      : liveModeRequested ? "Public data is connected. Review limits and explicitly start paper automation." :
        "Connect the read-only public feed, then explicitly arm paper automation.";
    $("#paperPortfolioStatus").textContent = engine
      ? engine.enabled ? `${engineStatus} · ${engine.productId}` : `${engineStatus} · ${engine.productId}`
      : "No paper account started";
    if (!engine) {
      $("#paperPortfolioEquity").textContent = "—";
      $("#paperPortfolioCash").textContent = "—";
      $("#paperPortfolioPosition").textContent = "None";
      $("#paperPortfolioPnl").textContent = "Paper account not started";
    } else {
      const summary = MikuroPaperEngine.summary(engine);
      $("#paperPortfolioEquity").textContent = money(summary.equity);
      $("#paperPortfolioCash").textContent = money(summary.cash);
      $("#paperPortfolioPosition").textContent = engine.quantity > 0
        ? `${engine.quantity.toFixed(8)} ${engine.productId.split("-")[0]}`
        : "None";
      $("#paperPortfolioPnl").textContent = `${summary.totalPnl >= 0 ? "+" : ""}${money(summary.totalPnl)} total · ${money(summary.unrealizedPnl)} unrealized`;
    }
    const overviewStatus = $("#overviewEngineStatus");
    overviewStatus.classList.toggle("is-running", Boolean(engine?.enabled));
    overviewStatus.classList.toggle("is-halted", Boolean(engine?.halted));
    overviewStatus.innerHTML = `<span></span> ${escapeHtml(engineStatus)}`;
    $("#overviewEngineSignal").textContent = engine
      ? engine.halted ? "Risk stop engaged" : `${engine.productId} · ${engine.signal === "warming" ? "warming up" : engine.signal}`
      : "No strategy is running";
    $("#overviewEngineDetail").textContent = engine
      ? engine.halted ? engine.haltReason : `${engine.config.strategy === "ml-challenger" ? `${engine.trainingRows} past training rows` : `${engine.samples.length} distinct ticker snapshots`} · paper only · ${engine.driftFlag ? "volatility drift watch" : "descriptive signal, not confidence"}`
      : "Paper automation requires an explicit start and fresh public market data.";
    renderPaperTrades();
  }

  function settingsForPaperEngine() {
    const form = $("#paperEngineForm");
    if (!form.reportValidity()) return null;
    const values = Object.fromEntries(new FormData(form));
    return MikuroPaperEngine.validateSettings({
      strategy: String(values.strategy),
      startingCapital: Number(values.startingCapital),
      exposurePct: Number(values.exposurePct),
      feePct: Number(values.feePct),
      slippagePct: Number(values.slippagePct),
      maxDailyLossPct: Number(values.maxDailyLossPct),
      maxDrawdownPct: Number(values.maxDrawdownPct),
      maxSpreadPct: Number(values.maxSpreadPct),
      maxQuoteAgeSeconds: MikuroPaperEngine.defaults.maxQuoteAgeSeconds,
    });
  }

  function startPaperEngine() {
    try {
      if (!liveModeRequested || feedState === "disconnected") {
        throw new Error("Connect the public Coinbase data feed before starting paper automation.");
      }
      const config = state.paperEngine
        ? { ...state.paperEngine.config }
        : settingsForPaperEngine();
      if (!config) return;
      const productId = state.paperEngine ? state.paperEngine.productId : $("#paperEngineProduct").value;
      const quote = paperQuote(productId);
      if (feedState !== "connected" || !quote ||
        Date.now() - quote.timestamp > config.maxQuoteAgeSeconds * 1_000 ||
        Date.now() - feedLastUpdated > 2 * COINBASE_POLL_INTERVAL) {
        throw new Error("The selected market needs a fresh Coinbase public snapshot before the paper engine can start.");
      }
      if (state.paperEngine) {
        if (state.paperEngine.halted) throw new Error("This paper account hit a hard risk stop or emergency stop and cannot be re-armed. Preserve the audit record; do not reset it to bypass the limit.");
        if (state.paperEngine.productId !== productId ||
          JSON.stringify(state.paperEngine.config) !== JSON.stringify(config)) {
          throw new Error("This saved paper account has fixed market and risk settings. Its limits cannot be changed after creation.");
        }
      } else {
        state.paperEngine = MikuroPaperEngine.createState(config, productId);
      }
      state.paperEngine.enabled = true;
      state.paperEngine.status = state.paperEngine.samples.length >= 26 ? "running" : "warming";
      const persisted = saveState();
      addActivity("◈", `Paper automation armed · ${productId}`, "12/26 EMA · local simulated fills only · no broker order access");
      renderPaperEngine();
      showToast(persisted
        ? "Paper engine armed. It runs only in this open tab and never sends orders."
        : "Paper engine was armed for this session, but browser storage could not persist its state.", !persisted);
    } catch (error) {
      console.error("Could not start the paper engine.", error);
      showToast(error.message || "Paper engine could not be started.", true);
    }
  }

  function advancePaperEngine() {
    const engine = state.paperEngine;
    if (!engine?.enabled) {
      renderPaperEngine();
      return;
    }
    const quote = paperQuote(engine.productId);
    const previousTime = engine.lastQuoteTime;
    const result = MikuroPaperEngine.step(engine, quote, Date.now());
    if (engine.lastQuoteTime !== previousTime || result.action !== "none" ||
      result.reason.startsWith("Quote is invalid")) {
      saveState();
    }
    if (result.fill) {
      addActivity(result.fill.side === "BUY" ? "↗" : "↘",
        `Simulated ${result.fill.side.toLowerCase()} fill · ${result.fill.productId}`,
        `${result.fill.quantity.toFixed(8)} at ${money(result.fill.price)} · ${result.fill.reason}`);
    } else if (engine.halted) {
      addActivity("⛨", "Paper engine risk stop", engine.haltReason);
    }
    renderPositions();
    renderPaperEngine();
  }

  function pausePaperEngine() {
    if (!state.paperEngine?.enabled) return;
    MikuroPaperEngine.pause(state.paperEngine);
    saveState();
    addActivity("Ⅱ", "Paper engine paused", "Simulated position and account state retained locally; no real orders were affected");
    renderPaperEngine();
    showToast("Paper engine paused. Its local simulated position remains open.");
  }

  function emergencyStopPaperEngine() {
    if (!state.paperEngine || state.paperEngine.halted) return;
    const result = MikuroPaperEngine.halt(state.paperEngine, paperQuote(state.paperEngine.productId), Date.now());
    const persisted = saveState();
    addActivity("⛨", "Paper engine emergency stop", result.reason);
    renderPositions();
    renderPaperEngine();
    showToast(persisted ? result.reason : `${result.reason} Browser storage could not save the stop state.`, !persisted);
  }

  function renderStrategies() {
    const container = $("#strategyGrid");
    if (state.strategies.length === 0) {
      container.innerHTML = `<article class="surface strategy-empty"><span class="strategy-empty-icon">◈</span><strong>No strategy hypotheses yet</strong><p>Start by writing down a testable idea and the reason its edge might persist.</p><button class="button button-small" data-open-modal="strategy">Write your first hypothesis</button></article><article class="surface strategy-empty strategy-next-step"><span class="strategy-empty-icon">↗</span><strong>Next step: define your venue</strong><p>Asset class, data quality, trading costs, and market hours come before a backtest.</p><button class="button button-small button-outline" data-open-modal="settings">Open workspace setup</button></article>`;
      return;
    }
    container.innerHTML = state.strategies.map((strategy) => `<article class="surface strategy-card"><div class="strategy-card-head"><h3>${escapeHtml(strategy.name)}</h3><span class="draft-tag">UNTESTED</span></div><p>${escapeHtml(strategy.hypothesis)}</p><div class="strategy-card-meta"><span>${escapeHtml(strategy.market)}</span><span>${escapeHtml(strategy.timeframe)}</span><span>Not backtested</span></div></article>`).join("");
  }

  function showToast(message, isError = false) {
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " toast-error" : ""}`;
    toast.textContent = message;
    $("#toastRegion").append(toast);
    window.setTimeout(() => toast.remove(), 3400);
  }

  function showView(name) {
    if (!$(`[data-view-panel="${name}"]`)) return;
    $$("[data-view-panel]").forEach((panel) => panel.classList.toggle("is-visible", panel.dataset.viewPanel === name));
    $$(".nav-link[data-view]").forEach((link) => {
      const isActive = link.dataset.view === name;
      link.classList.toggle("is-active", isActive);
      if (isActive) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    const title = name[0].toUpperCase() + name.slice(1);
    $("#breadcrumbCurrent").textContent = title;
    document.title = `Mikuro — ${title}`;
    if (name === "portfolio") renderPositions();
    if (name === "portfolio") renderPaperEngine();
    if (name === "strategies") renderStrategies();
    if (name === "activity") renderActivity();
  }

  function openModal(type) {
    const backdrop = $("#modalBackdrop");
    const content = $("#modalContent");
    const templates = {
      order: orderModalMarkup(),
      risk: riskModalMarkup(),
      settings: settingsModalMarkup(),
      strategy: strategyModalMarkup(),
      markets: marketsModalMarkup(),
      activity: activityModalMarkup(),
    };
    content.innerHTML = templates[type] || templates.settings;
    backdrop.hidden = false;
    document.body.style.overflow = "hidden";
    modalReturnFocus = document.activeElement;
    $("#modalClose").focus();
    if (type === "order") {
      const selectedAsset = getMarketAssets().find((asset) => asset.symbol === currentAsset.symbol) || currentAsset;
      $("#orderSymbol").value = selectedAsset.symbol;
      $("#orderPrice").value = Number.isFinite(selectedAsset.price) ? selectedAsset.price.toFixed(2) : "";
      $("#orderQuantity").value = "0.01";
      updateOrderEstimate();
    }
    if (type === "settings") hydrateSettingsForm();
    if (type === "risk") hydrateRiskForm();
  }

  function closeModal() {
    $("#modalBackdrop").hidden = true;
    document.body.style.overflow = "";
    if (modalReturnFocus && typeof modalReturnFocus.focus === "function") modalReturnFocus.focus();
  }

  function orderModalMarkup() {
    const paused = getStored("mikuro-paper-paused") === "true";
    const assets = getMarketAssets();
    const quoteDescription = !liveModeRequested
      ? "Reference price is a fictional example. An order note never places an order or represents a fill."
      : feedState === "connected"
        ? "Reference price is the last public Coinbase trade. It is not an executable quote or guaranteed fill."
        : "Coinbase data is unavailable. Reconnect or return to demo before recording an order note.";
    const cannotSubmit = paused || assets.length === 0;
    return `<div class="modal-kicker">PAPER ORDER NOTE · NO TRADE ACCESS</div><h2 id="modalTitle">Record a paper order</h2><p class="modal-description">Add an unfilled practice order note to this browser only. This does not simulate execution or change a portfolio.</p><div class="modal-callout"><span>⛨</span><span><strong>Practice only.</strong> No broker order endpoint or account connection is used.</span></div>${paused ? `<div class="modal-callout"><span>Ⅱ</span><span>Paper-order entry is paused. Resume it in Risk controls before recording an order note.</span></div>` : ""}${assets.length === 0 ? `<div class="modal-callout"><span>⌁</span><span>No market is available. Reconnect the public feed or return to the clearly labeled demo.</span></div>` : ""}<form id="orderForm"><div class="form-grid"><div class="form-field"><label for="orderSymbol">Asset</label><select id="orderSymbol" name="symbol" required>${assets.map((asset) => `<option value="${escapeHtml(asset.symbol)}">${escapeHtml(asset.symbol)}</option>`).join("")}</select></div><div class="form-field"><label for="orderSide">Practice action</label><select id="orderSide" name="side"><option value="BUY">Buy (paper)</option><option value="SELL">Sell (paper)</option></select></div><div class="form-field"><label for="orderQuantity">Quantity</label><input id="orderQuantity" name="quantity" type="number" min="0.000001" max="1000000" step="any" inputmode="decimal" required /></div><div class="form-field"><label for="orderPrice">Reference price (USD)</label><input id="orderPrice" name="price" type="number" min="0.01" max="100000000" step="any" inputmode="decimal" required /><small>${quoteDescription}</small></div><div class="form-field full"><label>Illustrative order estimate</label><div class="modal-callout" id="orderEstimate" aria-live="polite">$0.00 · local demo ledger only</div></div></div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Cancel</button><button class="button button-primary" type="submit" ${cannotSubmit ? "disabled" : ""}>Save local order note</button></div></form>`;
  }

  function riskModalMarkup() {
    return `<div class="modal-kicker">SAFETY FIRST</div><h2 id="modalTitle">Risk controls</h2><p class="modal-description">Paper trading is for testing the interface, not proof a strategy works. These controls affect only local paper-order notes.</p><div class="risk-list"><div class="risk-list-row"><span>◉</span><div><strong>Live trading disabled</strong><p>Coinbase public data is read-only. There is no account connection or order endpoint.</p></div></div><div class="risk-list-row"><span>⊘</span><div><strong>Maximum saved practice orders</strong><p>5 local order notes. Orders are not matched against market liquidity.</p></div></div><div class="risk-list-row"><span>⌁</span><div><strong>Market data is not an execution quote</strong><p>Public last-trade snapshots can be delayed and do not guarantee a fill or a price.</p></div></div><div class="risk-list-row"><span>Ⅱ</span><div><strong>Pause paper entry</strong><p>Stops new demo notes in this browser. Does not connect to, cancel, or alter any real account.</p></div></div></div><div class="form-field" style="margin-top:14px"><label for="paperPauseToggle">Paper order entry</label><select id="paperPauseToggle"><option value="active">Available (paper only)</option><option value="paused">Paused</option></select></div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Close</button><button class="button button-primary" type="button" id="saveRiskControls">Save demo controls</button></div>`;
  }

  function settingsModalMarkup() {
    const live = liveModeRequested;
    return `<div class="modal-kicker">WORKSPACE SETUP</div><h2 id="modalTitle">Choose your research context</h2><p class="modal-description">Connect optional public Coinbase market snapshots, then document assumptions before evaluating a strategy.</p><div class="modal-callout"><span>⛨</span><span>The connection uses public read-only endpoints. Your browser IP is visible to Coinbase. No cookies, API keys, account data, or order requests are sent.</span></div><div class="feed-controls"><button class="button button-primary" type="button" data-connect-coinbase ${feedState === "connecting" ? "disabled" : ""}>${feedState === "connecting" ? "Connecting…" : "Connect Coinbase public feed"}</button>${live ? `<button class="button button-quiet" type="button" data-disconnect-coinbase>Disconnect and return to demo</button>` : ""}<p>Public snapshots refresh every 30 seconds; this is research data, not a low-latency execution feed. Check venue availability, fees, and terms directly before relying on any data.</p></div><form id="settingsForm"><div class="form-grid"><div class="form-field"><label for="assetClass">Asset class</label><select id="assetClass" name="assetClass"><option value="">Choose one</option><option>US equities</option><option>Crypto spot</option><option>Crypto futures</option><option>FX</option><option>Other / undecided</option></select></div><div class="form-field"><label for="venue">Intended venue</label><input id="venue" name="venue" maxlength="80" placeholder="Exchange / broker name" autocomplete="off" /></div><div class="form-field full"><label for="dataSource">Data source to research</label><input id="dataSource" name="dataSource" maxlength="100" placeholder="Provider name or undecided" autocomplete="off" /><small>Research notes only. Never enter API keys, passwords, or other secrets.</small></div><div class="form-field full"><label for="tradeHours">Trading hours / timezone</label><input id="tradeHours" name="tradeHours" maxlength="100" placeholder="e.g. 24/7 spot market, UTC" /></div></div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Close</button><button class="button button-outline" type="submit">Save research assumptions</button></div></form>`;
  }

  function strategyModalMarkup() {
    return `<div class="modal-kicker">HYPOTHESIS ONLY · NO BACKTEST</div><h2 id="modalTitle">Write a strategy hypothesis</h2><p class="modal-description">Be specific enough that another person could test the rules and explain why the edge might persist. Saving does not validate the idea.</p><form id="strategyForm"><div class="form-grid"><div class="form-field full"><label for="strategyName">Short name</label><input id="strategyName" name="name" maxlength="60" required placeholder="e.g. Trend continuation after..." /></div><div class="form-field"><label for="strategyMarket">Market / asset</label><input id="strategyMarket" name="market" maxlength="60" required placeholder="e.g. BTC/USD" /></div><div class="form-field"><label for="strategyTimeframe">Intended timeframe</label><select id="strategyTimeframe" name="timeframe"><option>Intraday</option><option>1–5 days</option><option>1–4 weeks</option><option>Longer term</option></select></div><div class="form-field full"><label for="strategyHypothesis">Hypothesis and testable rules</label><textarea id="strategyHypothesis" name="hypothesis" maxlength="500" required placeholder="What is the edge, who is on the other side, and what measurable entry/exit would test it?"></textarea><small>Do not include performance claims until tested on clean, held-out data.</small></div></div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Save untested hypothesis</button></div></form>`;
  }

  function marketsModalMarkup() {
    return `<div class="modal-kicker">MARKET DATA</div><h2 id="modalTitle">${liveModeRequested ? "Coinbase public feed" : "Choose a research data source"}</h2><p class="modal-description">${liveModeRequested ? "The read-only public feed does not connect an account or provide executable quotes." : "The default watchlist is illustrative only. Connect Coinbase to request its public read-only market data."}</p><div class="feed-options"><div class="feed-option"><span>01</span><div><strong>Public endpoints only</strong><small>No API keys, cookies, account details, or private routes.</small></div></div><div class="feed-option"><span>02</span><div><strong>Snapshot updates every 30 seconds</strong><small>Useful for research UI checks, not a low-latency execution feed.</small></div></div><div class="feed-option"><span>03</span><div><strong>Availability not verified</strong><small>Check Coinbase account access, product availability, and terms for your region directly.</small></div></div></div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Close</button><button class="button button-primary" type="button" data-modal-action="settings">Open feed settings</button></div>`;
  }

  function activityModalMarkup() {
    const entries = state.activity.slice(0, 6);
    const activity = entries.length
      ? entries.map((item) => `<div class="activity-row"><span class="activity-icon">${escapeHtml(item.icon)}</span><span class="activity-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></span><time class="activity-time">${escapeHtml(item.time)}</time></div>`).join("")
      : `<p class="activity-empty">No activity recorded yet.</p>`;
    return `<div class="modal-kicker">WORKSPACE ACTIVITY</div><h2 id="modalTitle">Local activity log</h2><p class="modal-description">Recent actions are saved only in this browser. No activity is uploaded.</p><div class="activity-list">${activity}</div><div class="modal-actions"><button class="button button-quiet" type="button" data-close-modal>Close</button><button class="button button-primary" type="button" data-modal-action="activity">Open activity</button></div>`;
  }

  function hydrateSettingsForm() {
    try {
      const savedData = getStored("mikuro-research-assumptions");
      const saved = JSON.parse(savedData || "{}");
      if (!savedData) {
        $("#assetClass").value = "Crypto spot";
        $("#venue").value = "Coinbase Exchange";
        $("#dataSource").value = "Coinbase Exchange public market data";
        $("#tradeHours").value = "24/7 spot market · UTC";
      }
      for (const [key, value] of Object.entries(saved)) {
        const input = $("#settingsForm").elements.namedItem(key);
        if (input && typeof value === "string") input.value = value;
      }
    } catch (error) {
      console.error("Could not load research assumptions.", error);
      showToast("Could not load saved assumptions.", true);
    }
  }

  function hydrateRiskForm() {
    $("#paperPauseToggle").value = getStored("mikuro-paper-paused") === "true" ? "paused" : "active";
  }

  function updateOrderEstimate() {
    const quantity = Number($("#orderQuantity")?.value);
    const price = Number($("#orderPrice")?.value);
    const estimate = $("#orderEstimate");
    if (!estimate) return;
    estimate.textContent = Number.isFinite(quantity) && Number.isFinite(price) && quantity > 0 && price > 0
      ? `${money(quantity * price)} · unfilled local order note only`
      : "Enter a valid quantity and price · no order will be executed";
  }

  function submitOrder(form) {
    if (getStored("mikuro-paper-paused") === "true") {
      showToast("Paper order entry is paused. Resume it in Risk controls first.", true);
      return;
    }
    if (state.orders.length >= 5) {
      showToast("Demo limit reached: at most 5 local paper order notes.", true);
      return;
    }
    const data = new FormData(form);
    const symbol = String(data.get("symbol"));
    const side = String(data.get("side"));
    const quantity = Number(data.get("quantity"));
    const price = Number(data.get("price"));
    if (!getMarketAssets().some((asset) => asset.symbol === symbol) || !["BUY", "SELL"].includes(side) ||
      !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000 ||
      !Number.isFinite(price) || price <= 0 || price > 100_000_000) {
      showToast("Enter a valid listed asset, quantity, and reference price.", true);
      return;
    }
    state.orders.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      symbol, side, quantity, price, total: quantity * price, createdAt: new Date().toISOString(),
    });
    const persisted = saveState();
    addActivity("◈", `Paper ${side.toLowerCase()} note saved · ${symbol}`, `${quantity} units · ${liveModeRequested ? "Coinbase last-trade reference" : "fictional reference"} · not executed`);
    renderPositions();
    closeModal();
    showToast(persisted
      ? `Paper ${side.toLowerCase()} order note saved locally. No order was executed.`
      : `Paper ${side.toLowerCase()} note was added for this session only; it could not be saved to browser storage.`, !persisted);
  }

  function submitStrategy(form) {
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const market = String(data.get("market") || "").trim();
    const timeframe = String(data.get("timeframe") || "").trim();
    const hypothesis = String(data.get("hypothesis") || "").trim();
    if (!name || !market || !timeframe || !hypothesis) {
      showToast("Fill in all strategy hypothesis fields.", true);
      return;
    }
    state.strategies.unshift({ id: `${Date.now()}`, name, market, timeframe, hypothesis, createdAt: new Date().toISOString() });
    const persisted = saveState();
    addActivity("✳", `Hypothesis saved · ${name}`, `${market} · ${timeframe} · untested`);
    renderStrategies();
    closeModal();
    showView("strategies");
    showToast(persisted
      ? "Hypothesis saved as untested. No backtest or performance claim was created."
      : "Hypothesis added for this session only; it could not be saved to browser storage.", !persisted);
  }

  function handleClick(event) {
    if (event.target.closest("#themeToggle")) {
      setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light", true);
      return;
    }
    const viewLink = event.target.closest("[data-view], [data-view-link]");
    if (viewLink) {
      event.preventDefault();
      const view = viewLink.dataset.view || viewLink.dataset.viewLink;
      closeModal();
      showView(view);
      return;
    }
    if (event.target.closest("[data-connect-coinbase]")) {
      closeModal();
      void connectCoinbaseFeed();
      return;
    }
    if (event.target.closest("[data-disconnect-coinbase]")) {
      disconnectCoinbaseFeed();
      return;
    }
    if (event.target.closest("#paperEngineStart")) {
      startPaperEngine();
      return;
    }
    if (event.target.closest("#paperEnginePause")) {
      pausePaperEngine();
      return;
    }
    if (event.target.closest("#paperEngineKill")) {
      emergencyStopPaperEngine();
      return;
    }
    const tradeStrategy = event.target.closest("[data-trade-strategy]");
    if (tradeStrategy && lastBacktestResult) {
      renderBacktestTrades(lastBacktestResult, tradeStrategy.dataset.tradeStrategy);
      return;
    }
    if (event.target.closest("[data-trade-csv]") && lastBacktestResult) {
      downloadTradesCsv(lastBacktestResult, $("#backtestTrades").dataset.strategy);
      return;
    }
    const explainButton = event.target.closest("[data-explain-backtest]");
    if (explainButton) {
      void explainBacktest(explainButton);
      return;
    }
    if (event.target.closest("[data-run-sweep]")) {
      runParameterSweep();
      return;
    }
    const sweepWindow = event.target.closest("[data-sweep-window]");
    if (sweepWindow) {
      renderSweep(sweepWindow.dataset.sweepWindow);
      return;
    }
    const tradeToggle = event.target.closest("[data-trade-toggle]");
    if (tradeToggle && lastBacktestResult) {
      renderBacktestTrades(lastBacktestResult, $("#backtestTrades").dataset.strategy, tradeToggle.dataset.tradeToggle === "all");
      return;
    }
    const exportReport = event.target.closest("[data-export-backtest]");
    if (exportReport) {
      exportBacktestReport(exportReport.dataset.exportBacktest);
      return;
    }
    const open = event.target.closest("[data-open-modal]");
    if (open) { openModal(open.dataset.openModal); return; }
    const close = event.target.closest("[data-close-modal]");
    if (close) { closeModal(); return; }
    const modalAction = event.target.closest("[data-modal-action]");
    if (modalAction) {
      const action = modalAction.dataset.modalAction;
      if (action === "settings") openModal("settings");
      else { closeModal(); showView(action); }
      return;
    }
    const range = event.target.closest("[data-range]");
    if (range) {
      currentRange = range.dataset.range;
      $$(".timeframe-select button").forEach((button) => button.classList.toggle("selected", button === range));
      if (liveModeRequested && feedState !== "connecting") void loadCoinbaseCandles();
      else renderChart();
      return;
    }
    const assetButton = event.target.closest("[data-asset]");
    if (assetButton) {
      const asset = getMarketAssets().find((item) => item.symbol === assetButton.dataset.asset);
      if (asset) { updateChartAsset(asset); showView("overview"); }
      return;
    }
    const removeOrder = event.target.closest("[data-remove-order]");
    if (removeOrder) {
      const order = state.orders.find((item) => item.id === removeOrder.dataset.removeOrder);
      state.orders = state.orders.filter((item) => item.id !== removeOrder.dataset.removeOrder);
      const persisted = saveState();
      renderPositions();
      if (order) addActivity("×", `Paper order note removed · ${order.symbol}`, "Removed from this browser · no real trade was affected");
      showToast(persisted ? "Paper order note removed from this browser." : "Paper order note removed for this session only; it could not be saved to browser storage.", !persisted);
    }
  }

  document.addEventListener("click", handleClick);
  $("#backtestForm").addEventListener("submit", (event) => {
    event.preventDefault();
    void runHistoricalBacktest(event.currentTarget);
  });
  $("#alertsForm").addEventListener("submit", (event) => {
    event.preventDefault();
    addPriceAlert(event.currentTarget);
  });
  $("#alertsList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete-alert]");
    if (!button) return;
    priceAlerts = priceAlerts.filter((alert) => alert.id !== button.dataset.deleteAlert);
    saveAlerts();
    renderAlerts();
  });
  $("#alertsNotifyButton").addEventListener("click", async () => {
    const permission = await Notification.requestPermission();
    showToast(permission === "granted" ? "Notifications on. Alerts will also appear as system notifications." : "Notifications stay off; alerts will still show in the app.", permission !== "granted");
    renderAlerts();
  });
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalBackdrop").addEventListener("click", (event) => {
    if (event.target === $("#modalBackdrop")) closeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("#modalBackdrop").hidden) closeModal();
    if (event.key === "Tab" && !$("#modalBackdrop").hidden) {
      const focusable = $$("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href]", $("#modalContent"))
        .filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  $("#modalContent").addEventListener("input", (event) => {
    if (event.target.id === "orderQuantity" || event.target.id === "orderPrice") updateOrderEstimate();
  });
  $("#modalContent").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.target.id === "orderForm") submitOrder(event.target);
    if (event.target.id === "strategyForm") submitStrategy(event.target);
    if (event.target.id === "settingsForm") {
      const formData = new FormData(event.target);
      const values = Object.fromEntries([...formData].map(([key, value]) => [key, String(value).trim()]));
      const saved = setStored("mikuro-research-assumptions", JSON.stringify(values));
      if (!saved) return;
      addActivity("⌁", "Research assumptions saved", `${values.assetClass || "Asset class undecided"} · research notes only`);
      closeModal();
      showToast("Research assumptions saved locally. This did not change the feed connection.");
    }
  });
  $("#modalContent").addEventListener("change", (event) => {
    if (event.target.id === "orderSymbol") {
      const asset = getMarketAssets().find((item) => item.symbol === event.target.value);
      if (asset) { $("#orderPrice").value = Number.isFinite(asset.price) ? asset.price.toFixed(2) : ""; updateOrderEstimate(); }
    }
  });
  $("#modalContent").addEventListener("click", (event) => {
    if (event.target.closest("#saveRiskControls")) {
      const paused = $("#paperPauseToggle").value === "paused";
      const saved = setStored("mikuro-paper-paused", String(paused));
      if (!saved) return;
      $("#riskStatusValue").textContent = paused ? "Paused" : "Protected";
      $("#sidebarGuardLabel").textContent = paused ? "ENTRY PAUSED" : "PAPER ONLY";
      addActivity("⛨", paused ? "Paper order entry paused" : "Paper order entry available", "Local demo control only · live execution remains disabled");
      closeModal();
      showToast(paused ? "Paper order entry paused." : "Paper order entry available. Demo only.");
    }
  });

  renderMarketViews();
  renderActivity();
  renderPositions();
  renderPaperEngine();
  renderBacktestArchive();
  renderStrategies();
  setTheme(getStored("mikuro-theme") || "dark");
  $("#todayLabel").textContent = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(new Date()).toUpperCase();
  const wasPaused = getStored("mikuro-paper-paused") === "true";
  if (wasPaused) {
    $("#riskStatusValue").textContent = "Paused";
    $("#sidebarGuardLabel").textContent = "ENTRY PAUSED";
  }
  if (paperEngineNeedsRearm) {
    saveState();
    addActivity("Ⅱ", "Paper engine restored paused", "Local paper account and audit state were recovered; explicit re-arming is required after reload");
    renderPaperEngine();
  }
  renderChart();
  priceAlerts = readAlerts();
  renderAlerts();

  // Installable app + offline shell. Registration failure is harmless; the page works without it.
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("Offline support is unavailable.", error));
    });
  }
})();
