import assert from "node:assert/strict";
import test from "node:test";
import { BADGES, bestStreak, currentStreak, emptyProgress, mergeProgress, record } from "./badges.mjs";

const day = (iso) => Date.parse(`${iso}T12:00:00Z`);

test("an event unlocks its badge exactly once", () => {
  let { progress, unlocked } = record(emptyProgress(), "testRun", { idea: "ema" });
  assert.deepEqual(unlocked.map((badge) => badge.id), ["time-traveler"]);
  ({ progress, unlocked } = record(progress, "testRun", { idea: "ema" }));
  assert.deepEqual(unlocked, []);
  assert.equal(progress.counts.testRun, 2);
});

test("Scientist needs three different ideas, not three tests", () => {
  let progress = emptyProgress();
  for (const idea of ["ema", "ema", "rsi"]) ({ progress } = record(progress, "testRun", { idea }));
  assert.equal(progress.earned.scientist, undefined);
  const { unlocked } = record(progress, "testRun", { idea: "custom" });
  assert(unlocked.some((badge) => badge.id === "scientist"));
});

test("Night and day needs both themes", () => {
  let { progress } = record(emptyProgress(), "themeUsed", { theme: "dark" });
  assert.equal(progress.earned["night-and-day"], undefined);
  ({ progress } = record(progress, "themeUsed", { theme: "light" }));
  assert(progress.earned["night-and-day"]);
});

test("streaks count consecutive days and survive until the end of the next day", () => {
  assert.equal(bestStreak(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-02"]), 3);
  assert.equal(currentStreak(["2026-11-28", "2026-11-29"], "2026-11-30"), 2);
  assert.equal(currentStreak(["2026-11-28", "2026-11-29", "2026-11-30"], "2026-11-30"), 3);
  assert.equal(currentStreak(["2026-11-27"], "2026-11-30"), 0);
});

test("using the app on three days in a row unlocks the 3-day streak", () => {
  let progress = emptyProgress();
  let unlocked = [];
  for (const date of ["2026-11-28", "2026-11-29", "2026-11-30"]) ({ progress, unlocked } = record(progress, "opened", {}, day(date)));
  assert(unlocked.some((badge) => badge.id === "streak-3"));
});

test("progress from two devices merges: higher counts, union of lists, earliest badge time", () => {
  const a = { ...emptyProgress(), counts: { testRun: 5 }, ideas: ["ema"], days: ["2026-11-29"], earned: { "time-traveler": "2026-11-29T10:00:00Z" } };
  const b = { ...emptyProgress(), counts: { testRun: 2, alertSet: 1 }, ideas: ["rsi"], days: ["2026-11-30"], earned: { "time-traveler": "2026-11-28T10:00:00Z", lookout: "2026-11-30T09:00:00Z" } };
  const merged = mergeProgress(a, b);
  assert.deepEqual(merged.counts, { testRun: 5, alertSet: 1 });
  assert.deepEqual(merged.ideas.sort(), ["ema", "rsi"]);
  assert.deepEqual(merged.days, ["2026-11-29", "2026-11-30"]);
  assert.equal(merged.earned["time-traveler"], "2026-11-28T10:00:00Z");
  assert(merged.earned.lookout);
});

test("every badge has a name, a pose and a description", () => {
  assert.equal(new Set(BADGES.map((badge) => badge.id)).size, BADGES.length);
  for (const badge of BADGES) assert(badge.name && badge.pose && badge.text && typeof badge.check === "function", badge.id);
});
