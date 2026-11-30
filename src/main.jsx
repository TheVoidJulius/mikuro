import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Latin subsets only. The ミクロ wordmark uses a 3-glyph subset of Dela Gothic (see styles.css).
import "@fontsource/dela-gothic-one/latin-400.css";
import "@fontsource/zen-kaku-gothic-new/latin-400.css";
import "@fontsource/zen-kaku-gothic-new/latin-500.css";
import "@fontsource/zen-kaku-gothic-new/latin-700.css";
import "@fontsource/zen-kaku-gothic-new/latin-900.css";
import "./styles.css";
import App from "./App.jsx";
import { initSync } from "./sync.js";

initSync();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Installable app with an offline shell. Failure is harmless: the site works without it.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
