# Running and deploying Mikuro

This guide is for whoever runs the website: the official copy at [mikuro.vercel.app](https://mikuro.vercel.app), or your own copy. Using the site needs none of this. For the trading bot, see [LIVE-TRADING.md](LIVE-TRADING.md).

## What runs where

| Piece | Service | Cost | Needed for |
| --- | --- | --- | --- |
| Website and `api/explain.js` | Vercel (Hobby plan) | Free | Everything |
| Sign-in and sync | Supabase (free plan) | Free | Optional sign-in |
| AI explainer | Anthropic API | Pay per use | Optional "Explain with AI" button |
| Prices and candles | Coinbase public API | Free, no key | Prices, tests, practice |
| Mikuro Bot | The user's own computer | Free (exchange fees only) | Optional auto-trading |

Without an Anthropic key the site still works; the explainer button just says it isn't set up. Sign-in is optional for visitors: everything works without it and stays on their device.

## Local development

```powershell
npm install
```

```powershell
npm run dev
```

The app opens at http://localhost:5173. `npm test` runs all unit tests (website and bot), and `npm run build` makes the production build in `dist/`. GitHub Actions runs both on every push and pull request.

## Environment variables

| Variable | Where | Required | What it is |
| --- | --- | --- | --- |
| `ANTHROPIC_API_KEY` | Vercel → Project → Settings → Environment Variables | No | Turns on the AI explainer. Secret: server-side only. Redeploy after adding it. |
| `VITE_SUPABASE_URL` | Vercel, or `.env.local` for local dev | No | Your Supabase project URL. Defaults to the official project. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Vercel, or `.env.local` | No | The project's publishable key. Public by design; row level security protects the data. |

Never put exchange API keys anywhere on Vercel or Supabase. They belong only in `bot/.env` on the user's computer.

## Supabase (sign-in and sync)

The official site uses Supabase project `ypsxynwmxoecpvjnttyl`, shared with another free project. Mikuro only uses the `public.mikuro_user_data` table.

### One-time setup

1. **Database.** Apply the SQL files in `supabase/migrations/` in order (SQL editor, or `supabase db push`). They create the table, turn on row level security (each signed-in user can only read and write their own row), and remove default permissions that would bypass it. Both are already applied on the official project.
2. **Redirect URLs (required for sign-in).** Go to Authentication → URL Configuration → Redirect URLs and add:
   - `https://mikuro.vercel.app/**`
   - `http://localhost:5173/**`

   Without these, the email link sends people to the project's Site URL instead of back to Mikuro, and sign-in seems to fail.
3. **Email sign-in** must be enabled (Authentication → Providers → Email). Mikuro sends a magic link; there are no passwords.

### Email limits

Supabase's built-in email sender only sends a few emails per hour, which is fine for testing but not for real users. Before inviting people, connect a custom SMTP server (Authentication → Emails → SMTP settings). Free options include Resend, Brevo and Amazon SES's free tier. You can also customize the magic-link email template there.

### Using your own Supabase project

1. Create a project, then do the one-time setup above.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in Vercel.
3. In `vercel.json`, replace both `ypsxynwmxoecpvjnttyl.supabase.co` entries in `connect-src` (https and wss) with your project's host. Otherwise the Content Security Policy blocks sign-in.

### Checking it works

Sign in on one device, earn a badge or save a rule, then sign in with the same email on a second device: it should appear within a few seconds. The dot on the account button is green when synced, gold while saving and red when the last save failed; open the account box to see the reason.

## Vercel

- Framework preset: **Vite**. Build command `npm run build`, output `dist/`.
- Every push to `main` deploys to production; pull requests get preview URLs.
- `vercel.json` sets the security headers and Content Security Policy. If you add a new outside service, add its host to `connect-src` or the browser will block it.
- `api/explain.js` runs as a serverless function. It only accepts same-site POSTs, validates the body, rate-limits per visitor and falls back to another model if a request is refused. Each call is billed to your Anthropic key.

### Deploying your own copy

1. Fork the repository on GitHub.
2. In Vercel, **Add New → Project**, import the fork, keep the Vite defaults, and deploy.
3. Optional: add the environment variables above, and your Supabase host in `vercel.json`.
4. Add your Vercel URL to Supabase's redirect URLs, and to `allowedOrigins` in `bot/config.json` if you want the website's Bot page to talk to a local bot.

## Releases

Versions are git tags (`v1.0.0`, …) with notes on the [Releases page](https://github.com/TheVoidJulius/mikuro/releases). To make one: make sure `main` is green, then `git tag -a vX.Y.Z -m "Mikuro vX.Y.Z"`, `git push origin vX.Y.Z`, and `gh release create vX.Y.Z --notes-file notes.md`.

## Open items

- [ ] Add the two Supabase redirect URLs, then test sign-in and sync on two devices.
- [ ] Run the bot once on Binance testnet ([steps](LIVE-TRADING.md#your-first-testnet-run-binance-free-about-10-minutes)).
- [ ] Add `ANTHROPIC_API_KEY` in Vercel, or leave the explainer off.
- [ ] Connect custom SMTP before inviting real users.
