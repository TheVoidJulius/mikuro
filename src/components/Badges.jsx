import { BADGES, currentStreak } from "../lib/badges.mjs";
import { posePath } from "./Mascot.jsx";
import { useStore } from "../store.js";

/** Streak counter plus the badge collection: earned badges in colour, the rest as silhouettes. */
export default function Badges() {
  const progress = useStore((state) => state.progress);
  const theme = useStore((state) => state.theme);
  const streak = currentStreak(progress.days);
  const earnedCount = BADGES.filter((badge) => progress.earned[badge.id]).length;
  return (
    <section className="panel panel-wide badges" aria-labelledby="badges-title">
      <div className="panel-head">
        <h2 id="badges-title">Badges <span className="chip">{earnedCount} of {BADGES.length}</span></h2>
        <p className={`streak ${streak >= 2 ? "is-hot" : ""}`}>
          <b>{streak}</b> day{streak === 1 ? "" : "s"} in a row
        </p>
      </div>
      <ul className="badge-grid">
        {BADGES.map((badge) => {
          const earned = progress.earned[badge.id];
          return (
            <li key={badge.id} className={`badge ${earned ? "is-earned" : "is-locked"}`} title={earned ? `Earned ${new Date(earned).toLocaleDateString()}` : "Not earned yet"}>
              <span className="badge-art"><img src={posePath(theme, badge.pose)} alt="" loading="lazy" /></span>
              <strong>{badge.name}</strong>
              <small>{badge.text}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
