// Sign-in and sync. Email magic links (no passwords) through Supabase Auth; one row per user in
// public.mikuro_user_data, readable and writable only by that user (row level security).
import { createClient } from "@supabase/supabase-js";
import { changed, merge, snapshot } from "./lib/syncMerge.mjs";
import { applySynced, getState, log, setAccount, subscribe, syncableState, toast, track } from "./store.js";

// The publishable key is meant to be public; row level security protects the data.
const URL = import.meta.env.VITE_SUPABASE_URL || "https://ypsxynwmxoecpvjnttyl.supabase.co";
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_-bEi9vI0y96XPu9OsiW5Qg_0HQaxtaM";
const TABLE = "mikuro_user_data";

export const supabase = createClient(URL, KEY, {
  auth: { flowType: "pkce", persistSession: true, detectSessionInUrl: true, storageKey: "mikuro-auth" },
});

let user = null;
let lastSynced = null;
let pushTimer = 0;
let pulling = false;
let lastPull = 0;

function localSnapshot() {
  return snapshot(syncableState());
}

async function pull() {
  if (!user || pulling) return;
  pulling = true;
  setAccount({ sync: "syncing", error: "" });
  try {
    const { data, error } = await supabase.from(TABLE).select("data").eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    const merged = merge(localSnapshot(), data?.data || null);
    applySynced(merged);
    await push(merged);
    lastPull = Date.now();
  } catch (error) {
    setAccount({ sync: "error", error: error.message || "Sync failed." });
  } finally {
    pulling = false;
  }
}

async function push(data = localSnapshot()) {
  if (!user) return;
  setAccount({ sync: "syncing" });
  const { error } = await supabase.from(TABLE).upsert({ user_id: user.id, data }, { onConflict: "user_id" });
  if (error) {
    setAccount({ sync: "error", error: error.message });
    return;
  }
  lastSynced = data;
  setAccount({ sync: "synced", syncedAt: Date.now(), error: "" });
}

function schedulePush() {
  if (!user || pulling) return;
  const next = localSnapshot();
  if (lastSynced && !changed(next, lastSynced)) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => push(), 2500);
}

function setUser(nextUser) {
  const wasSignedIn = Boolean(user);
  user = nextUser;
  if (user) {
    setAccount({ status: "signed-in", email: user.email || "" });
    if (!wasSignedIn) pull().then(() => track("signedIn"));
  } else {
    lastSynced = null;
    setAccount({ status: "signed-out", email: "", sync: "idle", syncedAt: 0, error: "" });
  }
}

export function initSync() {
  supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null));
  supabase.auth.onAuthStateChange((event, session) => {
    setUser(session?.user || null);
    if (event === "SIGNED_IN") {
      // Remove the one-time ?code=… from the address bar after the magic link signs you in.
      if (window.location.search.includes("code=")) window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    }
  });
  subscribe(schedulePush);
  // Another device may have changed things; check again when you come back to this tab.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && user && Date.now() - lastPull > 30_000) pull();
  });
}

export async function sendMagicLink(email) {
  setAccount({ status: "sending", email, error: "" });
  const redirectTo = `${window.location.origin}/${window.location.hash || "#/home"}`;
  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: true } });
  if (error) {
    setAccount({ status: "signed-out", error: error.message });
    throw error;
  }
  setAccount({ status: "sent" });
}

export async function signOut() {
  clearTimeout(pushTimer);
  if (user) await push();
  await supabase.auth.signOut();
  log("feed", "Signed out", "This device keeps its own copy.");
  toast("Signed out. This device keeps its own copy of your data.", { mood: "sleep" });
}

export const isSignedIn = () => getState().account.status === "signed-in";
