import { useSyncExternalStore } from "react";
import { Alerts, PaperEngine, Stream } from "./lib/engines.js";
import { POLL_INTERVAL, loadAssets, loadTicker } from "./lib/coinbase.js";
import { money, price as fmtPrice } from "./lib/format.js";
import { emptyProgress, record } from "./lib/badges.mjs";

const KEYS = {
  theme: "mikuro-theme",
  alerts: "mikuro-price-alerts-v1",
  app: "mikuro-app-v2",
  legacy: "mikuro-paper-workspace-v1",
  tour: "mikuro-tour-done",
  autoFeed: "mikuro-feed-auto",
  rules: "mikuro-my-rules",
  progress: "mikuro-progress",
};

const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

function loadSaved() {
  const saved = read(KEYS.app, null);
  if (saved) return saved;
  // Carry over the practice account and diary from the previous version of the app.
  const legacy = read(KEYS.legacy, null);
  return {
    engine: legacy?.paperEngine?.version === 1 ? legacy.paperEngine : null,
    activity: Array.isArray(legacy?.activity) ? legacy.activity.slice(0, 20).map((item) => ({ ...item, at: new Date().toISOString() })) : [],
  };
}

const saved = loadSaved();
const savedTheme = read(KEYS.theme, null);
let engine = saved.engine || null;
if (engine) {
  // A page reload never resumes trading by itself; the player re-arms it.
  if (engine.enabled) engine.status = "paused-reload";
  engine.enabled = false;
}

let state = {
  theme: savedTheme === "light" || savedTheme === "dark" ? savedTheme
    : (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"),
  feed: { status: "off", streaming: false, error: "", updatedAt: 0 },
  assets: [],
  alerts: (read(KEYS.alerts, []) || []).filter(Alerts.isValid),
  rules: Array.isArray(read(KEYS.rules, [])) ? read(KEYS.rules, []) : [],
  progress: { ...emptyProgress(), ...(read(KEYS.progress, null) || {}) },
  engine,
  engineTick: 0,
  activity: Array.isArray(saved.activity) ? saved.activity : [],
  toasts: [],
  tourOpen: !read(KEYS.tour, false),
  lastEvent: null,
  account: { status: "signed-out", email: "", sync: "idle", syncedAt: 0, error: "" },
};

const listeners = new Set();
function set(patch) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  listeners.forEach((listener) => listener());
}
export const getState = () => state;
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function setAccount(patch) {
  set((current) => ({ account: { ...current.account, ...patch } }));
}

// ---------- sync hooks (see sync.js) ----------
/** The parts of the app that follow a signed-in user between devices. */
export function syncableState() {
  return { alerts: state.alerts, engine: state.engine, activity: state.activity, rules: state.rules, progress: state.progress, theme: state.theme, tourDone: read(KEYS.tour, false) === true };
}

/** Applies merged data from the cloud. A practice account never resumes trading on its own here. */
export function applySynced(data) {
  let engineNext = data.engine || null;
  if (engineNext && engineNext !== state.engine) {
    engineNext = { ...engineNext };
    if (engineNext.enabled) engineNext.status = "paused-reload";
    engineNext.enabled = false;
  }
  write(KEYS.alerts, data.alerts);
  write(KEYS.rules, data.rules || []);
  if (data.progress) write(KEYS.progress, data.progress);
  if (data.theme === "light" || data.theme === "dark") write(KEYS.theme, data.theme);
  if (data.tourDone) write(KEYS.tour, true);
  set((current) => ({
    alerts: data.alerts.filter(Alerts.isValid),
    engine: engineNext,
    activity: data.activity,
    rules: data.rules || [],
    progress: data.progress ? { ...emptyProgress(), ...data.progress } : current.progress,
    theme: data.theme === "light" || data.theme === "dark" ? data.theme : current.theme,
    tourOpen: data.tourDone ? false : current.tourOpen,
    engineTick: current.engineTick + 1,
  }));
  persistApp();
}
export function useStore(selector) {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => selector(state));
}

function persistApp() {
  write(KEYS.app, { engine: state.engine, activity: state.activity.slice(0, 40) });
}

// ---------- theme, tour, toasts, diary ----------
export function setTheme(theme) {
  write(KEYS.theme, theme);
  set({ theme });
  track("themeUsed", { theme });
}
export function openTour() { set({ tourOpen: true }); }
export function closeTour() {
  write(KEYS.tour, true);
  set({ tourOpen: false });
  track("tourDone");
}

let toastId = 0;
export function toast(message, { mood = "smug", error = false } = {}) {
  const id = ++toastId;
  set((current) => ({ toasts: [...current.toasts.slice(-2), { id, message, mood: error ? "dizzy" : mood, error }] }));
  setTimeout(() => set((current) => ({ toasts: current.toasts.filter((item) => item.id !== id) })), error ? 7000 : 4500);
}

export function log(kind, title, detail = "") {
  const entry = { kind, title, detail, at: new Date().toISOString() };
  set((current) => ({ activity: [entry, ...current.activity].slice(0, 40), lastEvent: entry }));
  persistApp();
}

// ---------- badges and streaks ----------
/** Records something the player did; unlocks badges with a toast and a diary entry. */
export function track(event, extra = {}) {
  const { progress, unlocked } = record(state.progress, event, extra);
  write(KEYS.progress, progress);
  set({ progress });
  for (const badge of unlocked) {
    toast(`Badge unlocked: ${badge.name}! ${badge.text}`, { mood: badge.pose });
    log("badge", `Badge: ${badge.name}`, badge.text);
  }
}

// ---------- live prices ----------
let pollTimer = 0;
let socket = null;
let retryTimer = 0;
let retryAttempt = 0;
let renderPending = false;
let session = 0;

function patchAsset(productId, patch) {
  set((current) => ({ assets: current.assets.map((asset) => (asset.productId === productId ? { ...asset, ...patch } : asset)) }));
}

async function poll(id) {
  const results = await Promise.allSettled(state.assets.map((asset) => loadTicker(asset.productId)));
  if (id !== session) return;
  let ok = 0;
  results.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    ok += 1;
    const { price, bid, ask, volume, time } = result.value;
    patchAsset(state.assets[index].productId, { price, bid, ask, volume, time: new Date(time).toISOString() });
  });
  if (!ok) throw new Error("Coinbase didn't send any prices.");
  set((current) => ({ feed: { ...current.feed, status: ok === results.length ? "live" : "stale", error: "", updatedAt: Date.now() } }));
  stepEngine();
  checkAlerts();
}

function startStream(id) {
  stopStream();
  if (!("WebSocket" in window) || id !== session) return;
  let ws;
  try {
    ws = new WebSocket(Stream.url);
  } catch {
    return;
  }
  socket = ws;
  ws.onopen = () => {
    ws.send(Stream.subscribeMessage(state.assets.map((asset) => asset.productId)));
    retryAttempt = 0;
    set((current) => ({ feed: { ...current.feed, streaming: true } }));
  };
  ws.onmessage = (event) => {
    const tick = Stream.parseTicker(event.data);
    if (!tick) return;
    const patch = { price: tick.price, time: new Date(tick.time).toISOString() };
    if (tick.bid) patch.bid = tick.bid;
    if (tick.ask) patch.ask = tick.ask;
    if (Number.isFinite(tick.change24hPct)) patch.change24h = tick.change24hPct;
    pendingTicks.set(tick.productId, { ...(pendingTicks.get(tick.productId) || {}), ...patch });
    if (!renderPending) {
      renderPending = true;
      // Ticks can arrive many times a second; apply them at most once a second.
      setTimeout(() => {
        renderPending = false;
        if (id !== session) return;
        const ticks = new Map(pendingTicks);
        pendingTicks.clear();
        set((current) => ({ assets: current.assets.map((asset) => (ticks.has(asset.productId) ? { ...asset, ...ticks.get(asset.productId) } : asset)) }));
        checkAlerts();
      }, 1000);
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    set((current) => ({ feed: { ...current.feed, streaming: false } }));
    if (id !== session) return;
    retryTimer = setTimeout(() => startStream(id), Stream.reconnectDelay(retryAttempt));
    retryAttempt += 1;
  };
}
const pendingTicks = new Map();

function stopStream() {
  clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  if (ws) {
    ws.onclose = null;
    ws.onmessage = null;
    ws.close();
  }
}

export async function connectFeed({ quiet = false } = {}) {
  if (state.feed.status === "connecting") return;
  const id = ++session;
  clearInterval(pollTimer);
  stopStream();
  set({ feed: { status: "connecting", streaming: false, error: "", updatedAt: 0 } });
  try {
    const assets = await loadAssets();
    if (id !== session) return;
    set({ assets });
    await poll(id);
    if (id !== session) return;
    pollTimer = setInterval(() => poll(id).catch((error) => {
      if (id !== session) return;
      set((current) => ({ feed: { ...current.feed, status: "stale", error: error.message } }));
    }), POLL_INTERVAL);
    startStream(id);
    write(KEYS.autoFeed, true);
    track("feedOn");
    if (!quiet) {
      toast("Prices are awake! They now update live.", { mood: "laugh" });
      log("feed", "Live prices on", "Read-only Coinbase prices. No account, no real orders.");
    }
  } catch (error) {
    if (id !== session) return;
    set({ feed: { status: "error", streaming: false, error: error.message, updatedAt: 0 }, assets: [] });
    toast(`I couldn't wake the prices: ${error.message}`, { error: true });
  }
}

export function disconnectFeed() {
  session += 1;
  clearInterval(pollTimer);
  stopStream();
  write(KEYS.autoFeed, false);
  if (state.engine?.enabled) {
    PaperEngine.pause(state.engine);
    state.engine.status = "paused-feed";
    bumpEngine();
    log("practice", "Practice paused", "Live prices were turned off.");
  }
  set({ feed: { status: "off", streaming: false, error: "", updatedAt: 0 }, assets: [] });
}

export const feedWasOn = () => read(KEYS.autoFeed, false) === true;

// ---------- alerts ----------
function saveAlerts(alerts) {
  write(KEYS.alerts, alerts);
  set({ alerts });
}

export function addAlert(productId, direction, target) {
  if (state.alerts.length >= Alerts.maxAlerts) throw new Error(`You can keep up to ${Alerts.maxAlerts} alerts. Remove one first.`);
  const alert = Alerts.create(productId, direction, target);
  const live = state.assets.find((asset) => asset.productId === productId);
  if (Number.isFinite(live?.price) && Alerts.crossed(alert, live.price)) {
    throw new Error(`${live.short} is already ${direction === "above" ? "above" : "below"} that (${fmtPrice(live.price)}).`);
  }
  saveAlerts([alert, ...state.alerts]);
  track("alertSet");
  return alert;
}
export function removeAlert(id) { saveAlerts(state.alerts.filter((alert) => alert.id !== id)); }

function checkAlerts() {
  const quotes = Object.fromEntries(state.assets.filter((asset) => Number.isFinite(asset.price)).map((asset) => [asset.productId, asset.price]));
  const { alerts, fired } = Alerts.evaluate(state.alerts, quotes);
  if (!fired.length) return;
  saveAlerts(alerts);
  for (const alert of fired) {
    const short = alert.productId.split("-")[0];
    const message = `${short} is ${alert.direction === "above" ? "up at" : "down at"} ${fmtPrice(alert.triggeredPrice)}. You asked me to watch for ${fmtPrice(alert.price)}.`;
    toast(message, { mood: "shocked" });
    log("alert", `${short} alert`, message);
    track("alertFired");
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification("Mikuro spotted something!", { body: message, icon: "/icons/icon-192.png", tag: alert.id });
      } catch { /* system notifications are optional */ }
    }
  }
}

// ---------- saved custom rules ----------
/** Saves a rule (new or updated). Deleted rules stay as tombstones so other devices learn about it. */
export function saveRule({ id, name, params }) {
  const clean = name.trim().slice(0, 40);
  if (!clean) throw new Error("Give your rule a short name.");
  const now = new Date().toISOString();
  const rule = { id: id || `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: clean, params, updatedAt: now, deleted: false };
  const rules = [rule, ...state.rules.filter((item) => item.id !== rule.id)].slice(0, 30);
  write(KEYS.rules, rules);
  set({ rules });
  track("ruleSaved");
  return rule;
}

export function deleteRule(id) {
  const rules = state.rules.map((item) => (item.id === id ? { ...item, deleted: true, updatedAt: new Date().toISOString() } : item));
  write(KEYS.rules, rules);
  set({ rules });
}

// ---------- practice engine ----------
function bumpEngine() {
  set((current) => ({ engineTick: current.engineTick + 1 }));
  persistApp();
}

export function quoteFor(productId) {
  const asset = state.assets.find((item) => item.productId === productId);
  if (!asset || ![asset.price, asset.bid, asset.ask].every(Number.isFinite) || !asset.time) return null;
  return { productId, price: asset.price, bid: asset.bid, ask: asset.ask, timestamp: Date.parse(asset.time) };
}

function stepEngine() {
  const current = state.engine;
  if (!current?.enabled) return;
  const result = PaperEngine.step(current, quoteFor(current.productId), Date.now());
  if (result.fill) {
    const short = current.productId.split("-")[0];
    const verb = result.fill.side === "BUY" ? "bought" : "sold";
    log(result.fill.side === "BUY" ? "buy" : "sell", `Pretend ${verb} ${short}`, `${result.fill.quantity.toFixed(6)} ${short} at ${money(result.fill.price)}`);
    if (!current.halted) toast(`I ${verb} some pretend ${short} at ${money(result.fill.price)}.`, { mood: result.fill.side === "BUY" ? "cool" : "proud" });
    track("practiceTrade");
    const account = PaperEngine.summary(current, result.fill.price);
    if (current.trades.length >= 2 && account.totalPnl > 0 && !state.progress.earned["in-the-green"]) track("practiceGreen");
  }
  // A safety limit that also sold the coins returns a fill; still say why practice stopped.
  if (current.halted) {
    log("stop", "Practice stopped by a safety limit", current.haltReason);
    toast(`Safety stop: ${current.haltReason}`, { mood: "angry" });
  }
  bumpEngine();
}

export function startPractice(config, productId) {
  if (state.feed.status !== "live" && state.feed.status !== "stale") throw new Error("Wake up live prices first, so I can watch the market.");
  if (!quoteFor(productId)) throw new Error("I'm still waiting for a fresh price for that coin. Try again in a few seconds.");
  let current = state.engine;
  if (!current || current.halted) {
    current = PaperEngine.createState(config, productId);
    log("practice", `Practice started with ${money(config.startingCapital)}`, `Watching ${productId.split("-")[0]} · pretend money only`);
    track("practiceStarted");
  } else {
    log("practice", "Practice resumed", `Watching ${current.productId.split("-")[0]}`);
  }
  current.enabled = true;
  current.status = current.samples.length >= 26 ? "running" : "warming";
  set({ engine: current });
  bumpEngine();
}

export function pausePractice() {
  if (!state.engine?.enabled) return;
  PaperEngine.pause(state.engine);
  log("practice", "Practice paused", "Your pretend coins and cash are kept.");
  bumpEngine();
}

export function stopPractice() {
  if (!state.engine || state.engine.halted) return;
  const result = PaperEngine.halt(state.engine, quoteFor(state.engine.productId), Date.now());
  log("stop", "Practice stopped", result.reason);
  bumpEngine();
}

export function resetPractice() {
  if (state.engine?.enabled) return;
  set({ engine: null });
  log("practice", "Practice account cleared", "Ready for a fresh start.");
  persistApp();
}
