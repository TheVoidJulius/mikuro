import { useEffect, useRef, useState } from "react";
import Mascot from "./Mascot.jsx";
import { sendMagicLink, signOut } from "../sync.js";
import { setAccount, toast, useStore } from "../store.js";
import { timeAgo } from "../lib/format.js";

/** Top-bar account button: "Sign in" when signed out, your initial and sync status when signed in. */
export default function Account() {
  const account = useStore((state) => state.account);
  const [open, setOpen] = useState(false);
  const signedIn = account.status === "signed-in";
  const dot = { synced: "is-ok", syncing: "is-busy", error: "is-error" }[account.sync] || "";

  return (
    <>
      <button className={`account-btn ${signedIn ? "is-in" : ""}`} onClick={() => setOpen(true)} data-tour="account"
        aria-label={signedIn ? `Account: ${account.email}` : "Sign in to save your progress"} title={signedIn ? account.email : "Sign in"}>
        {signedIn ? <><span className="account-initial">{account.email.slice(0, 1).toUpperCase()}</span><i className={`sync-dot ${dot}`} aria-hidden="true" /></> : <span>Sign in</span>}
      </button>
      {open && <AccountDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function AccountDialog({ onClose }) {
  const account = useStore((state) => state.account);
  const dialog = useRef(null);
  const [email, setEmail] = useState(account.email || "");

  useEffect(() => {
    dialog.current?.querySelector("input, button.btn-primary")?.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event) => {
    event.preventDefault();
    try {
      await sendMagicLink(email.trim());
    } catch (error) {
      toast(error.message?.includes("rate limit") ? "Too many sign-in emails right now. Try again in a little while." : error.message, { error: true });
    }
  };

  let body;
  if (account.status === "signed-in") {
    const syncText = account.sync === "syncing" ? "Saving…" : account.sync === "error" ? `Couldn't save: ${account.error}` : account.syncedAt ? `Saved to your account ${timeAgo(new Date(account.syncedAt).toISOString())}` : "Ready";
    body = (
      <>
        <Mascot pose="proud" size={110} decorative />
        <h2 id="account-title">You're signed in</h2>
        <p className="account-email">{account.email}</p>
        <p className={account.sync === "error" ? "warn" : "hint"}>{syncText}</p>
        <p className="hint">Your alerts, practice account, Mikuro's diary and theme follow you to any device where you sign in. Exchange keys never leave your bot's computer.</p>
        <div className="tour-actions">
          <button className="btn" onClick={onClose}>Done</button>
          <button className="btn btn-ghost" onClick={async () => { await signOut(); onClose(); }}>Sign out</button>
        </div>
      </>
    );
  } else if (account.status === "sent") {
    body = (
      <>
        <Mascot pose="laugh" size={120} decorative />
        <h2 id="account-title">Check your email</h2>
        <p>I sent a sign-in link to <b>{account.email}</b>. Open it <b>in this same browser</b> and you'll come right back, signed in.</p>
        <p className="hint">No email after a minute? Check spam, or try again.</p>
        <div className="tour-actions">
          <button className="btn" onClick={() => setAccount({ status: "signed-out" })}>Use a different email</button>
          <button className="btn btn-primary" onClick={onClose}>OK</button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <Mascot pose="arms" size={130} decorative />
        <h2 id="account-title">Save your progress</h2>
        <p>Sign in to keep your alerts, practice account and diary on every device. No password: I'll email you a one-time link.</p>
        <form className="signin-form" onSubmit={submit}>
          <label htmlFor="signin-email">Email</label>
          <input id="signin-email" type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          <button className="btn btn-primary" type="submit" disabled={account.status === "sending"}>{account.status === "sending" ? "Sending…" : "Email me a sign-in link"}</button>
        </form>
        {account.error && <p className="warn">{account.error}</p>}
        <p className="hint">Without signing in, everything still works and stays on this device.</p>
      </>
    );
  }

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="account-title" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal-card" ref={dialog}>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        {body}
      </div>
    </div>
  );
}
