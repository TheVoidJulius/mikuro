// Badges and streaks: pure rules over a small "progress" record, unit-tested in badges.test.mjs.

export const emptyProgress = () => ({
  counts: {},          // event name -> how many times it happened
  ideas: [],           // distinct test ideas tried
  themes: [],          // themes used
  days: [],            // YYYY-MM-DD days the app was used
  earned: {},          // badge id -> ISO time first earned
});

export const BADGES = [
  { id: "first-steps", name: "First steps", pose: "laugh", text: "Finish Mikuro's tour.", check: (p) => count(p, "tourDone") > 0 },
  { id: "wake-up", name: "Wake-up call", pose: "shocked", text: "Turn on live prices.", check: (p) => count(p, "feedOn") > 0 },
  { id: "lookout", name: "Lookout", pose: "smug", text: "Ask Mikuro to watch a price.", check: (p) => count(p, "alertSet") > 0 },
  { id: "spotted", name: "Spotted it!", pose: "shocked", text: "Have a price alert go off.", check: (p) => count(p, "alertFired") > 0 },
  { id: "time-traveler", name: "Time traveler", pose: "laptop", text: "Test an idea on real history.", check: (p) => count(p, "testRun") > 0 },
  { id: "scientist", name: "Scientist", pose: "confused", text: "Test 3 different ideas.", check: (p) => p.ideas.length >= 3 },
  { id: "beat-the-market", name: "Beat the market", pose: "cool", text: "Find a rule that beat just holding the coin.", check: (p) => count(p, "testBeatHold") > 0 },
  { id: "fluke-hunter", name: "Fluke hunter", pose: "angry", text: "Catch an overfit setting with the settings sweep.", check: (p) => count(p, "overfitSpotted") > 0 },
  { id: "inventor", name: "Inventor", pose: "arms", text: "Save a rule you built yourself.", check: (p) => count(p, "ruleSaved") > 0 },
  { id: "pretend-pro", name: "Pretend pro", pose: "laptop", text: "Start a practice account.", check: (p) => count(p, "practiceStarted") > 0 },
  { id: "first-move", name: "First move", pose: "cool", text: "Watch your practice bot make a trade.", check: (p) => count(p, "practiceTrade") > 0 },
  { id: "in-the-green", name: "In the green", pose: "proud", text: "Be up after at least 2 practice trades.", check: (p) => count(p, "practiceGreen") > 0 },
  { id: "night-and-day", name: "Night and day", pose: "sleep", text: "Try both the Night and Day themes.", check: (p) => p.themes.includes("dark") && p.themes.includes("light") },
  { id: "everywhere", name: "Everywhere", pose: "proud", text: "Sign in so your progress follows you.", check: (p) => count(p, "signedIn") > 0 },
  { id: "streak-3", name: "3-day streak", pose: "laugh", text: "Use Mikuro 3 days in a row.", check: (p) => bestStreak(p.days) >= 3 },
  { id: "streak-7", name: "Week-long streak", pose: "cool", text: "Use Mikuro 7 days in a row.", check: (p) => bestStreak(p.days) >= 7 },
];

const count = (progress, event) => progress.counts[event] || 0;
export const dayKey = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);
const DAY = 86_400_000;

/** Longest run of consecutive days anywhere in the history. */
export function bestStreak(days) {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let previous = null;
  for (const day of sorted) {
    run = previous !== null && Date.parse(day) - Date.parse(previous) === DAY ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

/** Current run ending today (or yesterday, so the streak doesn't vanish before you open the app today). */
export function currentStreak(days, today = dayKey()) {
  const set = new Set(days);
  let cursor = set.has(today) ? Date.parse(today) : Date.parse(today) - DAY;
  let streak = 0;
  while (set.has(dayKey(cursor))) {
    streak += 1;
    cursor -= DAY;
  }
  return streak;
}

/**
 * Records one event and returns { progress, unlocked } where unlocked lists badges earned just now.
 * Extra: { idea } for testRun, { theme } for themeUsed. Every event also marks today as an active day.
 */
export function record(progress, event, extra = {}, now = Date.now()) {
  const next = {
    ...progress,
    counts: { ...progress.counts, [event]: count(progress, event) + 1 },
    ideas: extra.idea && !progress.ideas.includes(extra.idea) ? [...progress.ideas, extra.idea] : progress.ideas,
    themes: extra.theme && !progress.themes.includes(extra.theme) ? [...progress.themes, extra.theme] : progress.themes,
    days: progress.days.includes(dayKey(now)) ? progress.days : [...progress.days, dayKey(now)].slice(-400),
    earned: { ...progress.earned },
  };
  const unlocked = [];
  for (const badge of BADGES) {
    if (!next.earned[badge.id] && badge.check(next)) {
      next.earned[badge.id] = new Date(now).toISOString();
      unlocked.push(badge);
    }
  }
  return { progress: next, unlocked };
}

/** Combines progress from two devices: counts take the higher value, lists and badges are unioned. */
export function mergeProgress(local = emptyProgress(), remote = emptyProgress()) {
  const counts = { ...remote.counts };
  for (const [key, value] of Object.entries(local.counts || {})) counts[key] = Math.max(value, counts[key] || 0);
  const earned = { ...remote.earned };
  for (const [id, at] of Object.entries(local.earned || {})) earned[id] = !earned[id] || Date.parse(at) < Date.parse(earned[id]) ? at : earned[id];
  const union = (a = [], b = []) => [...new Set([...a, ...b])];
  return { counts, ideas: union(local.ideas, remote.ideas), themes: union(local.themes, remote.themes), days: union(local.days, remote.days).sort().slice(-400), earned };
}
