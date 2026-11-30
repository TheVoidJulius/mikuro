import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { closeTour, useStore } from "../store.js";
import Mascot from "./Mascot.jsx";

const STEPS = [
  { pose: "laugh", title: "Hi, I'm Mikuro!", text: "I help you learn trading with real crypto prices and pretend money. Nothing here can spend or lose real money." },
  { target: "live", pose: "confused", title: "Wake up the prices", text: "This button turns live Coinbase prices on and off. I only fetch prices after you press it." },
  { target: "nav-prices", pose: "smug", title: "Watch coins", text: "Prices shows each coin's chart. You can also ask me to shout when a coin hits a price you pick." },
  { target: "nav-test", pose: "laptop", title: "Test an idea", text: "Pick a coin and a trading idea, and I'll replay months of real history to show how it would have done." },
  { target: "nav-practice", pose: "cool", title: "Practice live", text: "Give me pretend money and I'll trade it on live prices, explaining every move as I go." },
  { pose: "proud", title: "That's the tour!", text: "Tap the ? button at the top any time to see this again. Ready?" },
];

// Finds the first visible element for a tour target (desktop top nav or phone bottom nav).
function findTarget(name) {
  return [...document.querySelectorAll(`[data-tour="${name}"]`)].find((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  });
}

export default function Tour({ go }) {
  const open = useStore((state) => state.tourOpen);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState(null);
  const card = useRef(null);
  const step = STEPS[index];

  useEffect(() => { if (open) setIndex(0); }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const measure = () => {
      const element = step.target ? findTarget(step.target) : null;
      setBox(element ? element.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, step]);

  useEffect(() => {
    if (!open) return undefined;
    card.current?.querySelector("button.btn-primary")?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") closeTour();
      if (event.key === "ArrowRight") setIndex((value) => Math.min(value + 1, STEPS.length - 1));
      if (event.key === "ArrowLeft") setIndex((value) => Math.max(value - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, index]);

  if (!open) return null;
  const last = index === STEPS.length - 1;
  const finish = () => {
    closeTour();
    go("home");
  };

  // Place the card below the target, or above it when the target sits low (the phone tab bar).
  const below = box && box.top < window.innerHeight / 2;
  const half = Math.min(440, window.innerWidth - 24) / 2;
  const style = box ? {
    left: Math.min(Math.max(box.left + box.width / 2, half + 12), window.innerWidth - half - 12),
    ...(below ? { top: box.bottom + 18 } : { bottom: window.innerHeight - box.top + 18 }),
  } : {};

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {box ? (
        <div className="tour-spot" style={{ left: box.left - 8, top: box.top - 8, width: box.width + 16, height: box.height + 16 }} />
      ) : <div className="tour-dim" />}
      <div ref={card} className={`tour-card ${box ? (below ? "is-below" : "is-above") : "is-center"}`} style={style} key={index}>
        <Mascot pose={step.pose} size={box ? 96 : 150} decorative />
        <div className="tour-copy">
          <p className="tour-count">{index + 1} of {STEPS.length}</p>
          <h2 id="tour-title">{step.title}</h2>
          <p>{step.text}</p>
          <div className="tour-actions">
            {!last && <button className="btn btn-ghost" onClick={closeTour}>Skip</button>}
            {index > 0 && <button className="btn" onClick={() => setIndex(index - 1)}>Back</button>}
            <button className="btn btn-primary" onClick={() => (last ? finish() : setIndex(index + 1))}>{last ? "Let's go" : "Next"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
