import assert from "node:assert/strict";
import test from "node:test";
import { SYNC_VERSION, changed, merge, snapshot } from "./syncMerge.mjs";

const alert = (id, createdAt, triggeredAt = null) => ({ id, productId: "BTC-USD", direction: "above", price: 1, createdAt, triggeredAt, triggeredPrice: null });
const base = (extra) => ({ version: SYNC_VERSION, alerts: [], engine: null, activity: [], theme: "dark", tourDone: false, savedAt: "2026-11-30T10:00:00Z", ...extra });

test("first sign-in keeps everything on this device", () => {
  const local = base({ alerts: [alert("a", "2026-11-30T09:00:00Z")] });
  assert.deepEqual(merge(local, null).alerts, local.alerts);
});

test("alerts from both devices are combined, and a fired alert wins", () => {
  const local = base({ alerts: [alert("a", "2026-11-30T09:00:00Z"), alert("b", "2026-11-30T09:30:00Z")] });
  const remote = base({ alerts: [alert("a", "2026-11-30T09:00:00Z", "2026-11-30T09:45:00Z"), alert("c", "2026-11-30T08:00:00Z")] });
  const merged = merge(local, remote);
  assert.deepEqual(merged.alerts.map((item) => item.id), ["b", "a", "c"]);
  assert.equal(merged.alerts.find((item) => item.id === "a").triggeredAt, "2026-11-30T09:45:00Z");
});

test("diary entries are combined without duplicates, newest first", () => {
  const shared = { kind: "test", title: "Tested", at: "2026-11-30T09:00:00Z" };
  const merged = merge(
    base({ activity: [shared, { kind: "buy", title: "Bought", at: "2026-11-30T09:10:00Z" }] }),
    base({ activity: [shared, { kind: "alert", title: "Alert", at: "2026-11-30T09:20:00Z" }] }),
  );
  assert.deepEqual(merged.activity.map((item) => item.title), ["Alert", "Bought", "Tested"]);
});

test("the practice account that moved last wins; a running one beats a stopped one", () => {
  const older = { enabled: false, updatedAt: "2026-11-30T09:00:00Z", trades: [] };
  const newer = { enabled: false, updatedAt: "2026-11-30T10:00:00Z", trades: [1] };
  assert.equal(merge(base({ engine: older }), base({ engine: newer })).engine, newer);
  const running = { enabled: true, updatedAt: "2026-11-30T08:00:00Z", trades: [] };
  assert.equal(merge(base({ engine: running }), base({ engine: newer })).engine, running);
  assert.equal(merge(base({ engine: null }), base({ engine: older })).engine, older);
});

test("theme follows the copy saved last; the tour stays done once done", () => {
  const merged = merge(base({ theme: "dark", savedAt: "2026-11-30T09:00:00Z" }), base({ theme: "light", tourDone: true, savedAt: "2026-11-30T10:00:00Z" }));
  assert.equal(merged.theme, "light");
  assert.equal(merged.tourDone, true);
});

test("snapshots never include anything beyond the synced fields", () => {
  const snap = snapshot({ alerts: [], engine: null, activity: [], theme: "dark", tourDone: true, botToken: "secret", apiKey: "nope" });
  assert.deepEqual(Object.keys(snap).sort(), ["activity", "alerts", "engine", "progress", "rules", "savedAt", "theme", "tourDone", "version"]);
  assert.equal(changed(snap, { ...snap, savedAt: "later" }), false);
  assert.equal(changed(snap, { ...snap, theme: "light" }), true);
});

test("an unknown cloud format is ignored rather than mixed in", () => {
  const local = base({ theme: "dark" });
  assert.equal(merge(local, { version: 99, theme: "light" }).theme, "dark");
});

test("saved rules merge by id, the latest edit wins, and deletions stick", () => {
  const rule = (id, name, updatedAt, deleted = false) => ({ id, name, updatedAt, deleted, params: {} });
  const merged = merge(
    base({ rules: [rule("a", "Dip v2", "2026-11-30T10:00:00Z"), rule("b", "Trend", "2026-11-30T09:00:00Z", true)] }),
    base({ rules: [rule("a", "Dip", "2026-11-30T08:00:00Z"), rule("b", "Trend", "2026-11-30T08:30:00Z"), rule("c", "Breakout", "2026-11-30T07:00:00Z")] }),
  );
  assert.equal(merged.rules.find((item) => item.id === "a").name, "Dip v2");
  assert.equal(merged.rules.find((item) => item.id === "b").deleted, true);
  assert.equal(merged.rules.length, 3);
});
