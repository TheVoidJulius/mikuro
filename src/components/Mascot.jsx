import { useStore } from "../store.js";

// Poses cut from each character sheet; the light (white) Mikuro has a slightly different set.
const POSES = {
  dark: ["smug", "angry", "shocked", "proud", "sleep", "laugh", "dizzy", "confused", "cool", "arms", "sit", "lie", "laptop"],
  light: ["smug", "angry", "shocked", "proud", "laugh", "confused", "arms", "laptop", "lie", "dizzy", "sleep", "coins"],
};
const FALLBACK = { coins: "laugh", cool: "proud", sit: "lie" };

export function posePath(theme, pose) {
  const name = POSES[theme].includes(pose) ? pose : (FALLBACK[pose] && POSES[theme].includes(FALLBACK[pose]) ? FALLBACK[pose] : "smug");
  return `/mikuro/${theme}/${name}.webp`;
}

const ALT = {
  smug: "Mikuro looking pleased with itself",
  angry: "Mikuro looking annoyed",
  shocked: "Mikuro looking shocked",
  proud: "Mikuro looking proud",
  sleep: "Mikuro asleep",
  laugh: "Mikuro laughing",
  dizzy: "Mikuro looking dizzy",
  confused: "Mikuro looking puzzled",
  cool: "Mikuro in sunglasses",
  arms: "Mikuro standing with arms crossed",
  sit: "Mikuro sitting and relaxing",
  lie: "Mikuro lying down",
  laptop: "Mikuro working on a laptop",
  coins: "Mikuro with coins floating around",
};

/** Mikuro in a pose, with an optional speech bubble. `size` is the image height in px. */
export default function Mascot({ pose = "smug", size = 160, say, side = "left", className = "", decorative = false }) {
  const theme = useStore((state) => state.theme);
  return (
    <figure className={`mascot mascot-bubble-${side} ${className}`} style={{ "--mascot-size": `${size}px` }}>
      {/* Keyed by pose so a change of mood replays the pop-in. */}
      <img key={`${theme}-${pose}`} className="mascot-img" src={posePath(theme, pose)} alt={decorative ? "" : ALT[pose] || "Mikuro"} draggable="false" />
      {/* The bubble animates with the pose, not on every text change (live prices update it each second). */}
      {say ? <figcaption className="bubble" key={`bubble-${pose}`}>{say}</figcaption> : null}
    </figure>
  );
}
