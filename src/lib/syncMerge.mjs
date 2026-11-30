// How two copies of a user's Mikuro data (this device and the cloud) combine.
// Pure functions so the rules are unit-tested (syncMerge.test.mjs).

import { emptyProgress, mergeProgress } from "./badges.mjs";

export const SYNC_VERSION = 1;
const MAX_ALERTS = 20;
const MAX_ACTIVITY = 40;
const MAX_RULES = 30;

/** What gets synced. Never exchange keys or bot tokens. */
export function snapshot({ alerts, engine, activity, theme, tourDone, rules, progress }) {
  return { version: SYNC_VERSION, alerts: alerts || [], engine: engine || null, activity: activity || [], rules: rules || [], progress: progress || emptyProgress(), theme, tourDone: Boolean(tourDone), savedAt: new Date().toISOString() };
}

function mergeAlerts(local = [], remote = []) {
  const byId = new Map();
  for (const alert of [...remote, ...local]) {
    const existing = byId.get(alert.id);
    // A fired alert wins over the same alert still waiting on another device.
    if (!existing || (!existing.triggeredAt && alert.triggeredAt)) byId.set(alert.id, alert);
  }
  return [...byId.values()].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)).slice(0, MAX_ALERTS);
}

function mergeActivity(local = [], remote = []) {
  const seen = new Set();
  return [...local, ...remote]
    .filter((item) => {
      const key = `${item.at}|${item.title}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => Date.parse(right.at || 0) - Date.parse(left.at || 0))
    .slice(0, MAX_ACTIVITY);
}

/** Saved custom rules: combined by id; the most recently edited copy of a rule wins; deletions are kept as tombstones. */
function mergeRules(local = [], remote = []) {
  const byId = new Map();
  for (const rule of [...remote, ...local]) {
    const existing = byId.get(rule.id);
    if (!existing || Date.parse(rule.updatedAt || 0) > Date.parse(existing.updatedAt || 0)) byId.set(rule.id, rule);
  }
  return [...byId.values()].sort((left, right) => Date.parse(right.updatedAt || 0) - Date.parse(left.updatedAt || 0)).slice(0, MAX_RULES);
}

const engineTime = (engine) => Date.parse(engine?.updatedAt || 0) || 0;

/** The practice account that moved most recently wins; one that is trading beats a stopped one. */
function mergeEngine(local, remote) {
  if (!local) return remote || null;
  if (!remote) return local;
  if (local.enabled !== remote.enabled) return local.enabled ? local : remote;
  return engineTime(remote) > engineTime(local) ? remote : local;
}

/**
 * Combines this device's data with the cloud copy. `remote` may be null (first sign-in).
 * Settings (theme, tour) follow whichever copy was saved last.
 */
export function merge(local, remote) {
  if (!remote || remote.version !== SYNC_VERSION) return { ...local, version: SYNC_VERSION };
  const remoteNewer = Date.parse(remote.savedAt || 0) > Date.parse(local.savedAt || 0);
  return {
    version: SYNC_VERSION,
    alerts: mergeAlerts(local.alerts, remote.alerts),
    engine: mergeEngine(local.engine, remote.engine),
    activity: mergeActivity(local.activity, remote.activity),
    rules: mergeRules(local.rules, remote.rules),
    progress: mergeProgress(local.progress || emptyProgress(), remote.progress || emptyProgress()),
    theme: (remoteNewer ? remote.theme : local.theme) || local.theme || remote.theme,
    tourDone: Boolean(local.tourDone || remote.tourDone),
    savedAt: new Date().toISOString(),
  };
}

/** True when two snapshots differ in anything worth uploading (ignores savedAt). */
export function changed(a, b) {
  const strip = (value) => JSON.stringify({ ...value, savedAt: undefined });
  return strip(a) !== strip(b);
}
