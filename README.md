# Mikuro — trading research workspace

**Live:** https://mikuro.vercel.app (paper trading only, no real orders)

![Mikuro home in the Night theme: the giant MIKURO wordmark, black Mikuro with a speech bubble about today's market, and three action tiles](docs/overview.webp)

![Prices page in the Day theme with the white Mikuro and a live Ethereum chart](docs/day-theme.webp)

<img src="docs/phone.webp" alt="Mikuro home on a phone, with the bottom tab bar" width="280">

Mikuro is a cat who helps you learn trading: check live crypto prices, test trading ideas on real history, and practice with a pretend-money bot. Simple on the surface (a kid can use it), with the full research tools one tap away. There is no brokerage integration and no real order execution.

## The app

- **Home**: Mikuro reacts to the market (happy on green days, shocked on red ones, asleep when prices are off) and keeps a diary of what it did.
- **Prices**: every coin's live price and chart, plus "Tell me when…" alerts.
- **Test**: a three-step wizard (coin → idea → how far back) that ends in a plain-words verdict. Stats, every trade, robustness checks, a settings sweep and the AI explainer sit under "Show the details".
- **Practice**: a pretend-money bot that trades live prices and explains each move.
- **Build your own rule** (on Test): snap together blocks like "RSI below 30", "price above its 50-candle average", "take profit +5%" or "stop loss −3%". Buy when all buy blocks are true; sell when any sell block is. Save rules, test them, or copy them into Mikuro Bot.
- **Badges and streaks**: 16 badges for learning moments (beating buy-and-hold, catching an overfit setting, building a rule…) and a day streak, shown on Home.
- **Sign in to sync** (optional): an emailed one-time link, no password. Alerts, the practice account, saved rules, badges and Mikuro's diary follow you across devices. Without signing in, everything stays on the device.
- A first-visit walkthrough (replay it with the **?** button), and two themes from the character sheets: Night (black Mikuro) and Day (white Mikuro).

Mascot art lives in `design/` (the two character sheets); `python design/cut_mascot.py` cuts the poses into `public/mikuro/`.

## Auto-trading bot (optional)

**Mikuro Bot** (`bot/`) trades automatically on your own exchange account (Binance, Bybit, KuCoin, OKX, Coinbase or Kraken via [CCXT](https://github.com/ccxt/ccxt)), from your own computer, with your own API key. It starts in dry run, can use exchange testnets, and only trades real money after an explicit confirmation, always inside hard limits (max order, daily loss, drawdown, trades per day, kill switch). The **Bot** page shows its status and controls it. Setup, safety and which exchanges work in which countries: **[docs/LIVE-TRADING.md](docs/LIVE-TRADING.md)**.

## Run locally

Built with React and Vite. From the project folder:

```powershell
npm install
```

```powershell
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Run the unit tests (trading logic in `src/lib/`, explainer checks in `api/`):

```powershell
npm test
```

## Market data and privacy

- The app starts with clearly labeled fictional sample figures. No market request is made until you explicitly connect the read-only Coinbase public feed or run a backtest.
- Coinbase requests originate from your browser; Coinbase can see your IP address. Product availability and regional/account eligibility have not been verified.
- Once connected, prices stream in real time over the Coinbase public WebSocket ticker (reconnecting with backoff if it drops), with 24h change. A 30-second REST snapshot runs alongside as a backup and as the paper engine's sampling clock. Last trades are not executable quotes.
- The app requests no API keys, cookies, account endpoints, or order endpoints. Do not enter credentials or secrets into the app.

## Backtest research

- Manually fetches Coinbase candles for a selected USD spot market, range, and interval.
- Compares a chosen rule strategy (EMA 12/26 crossover, RSI 14 mean reversion, Bollinger 20/2 reversion, or Donchian 20/10 breakout) against an experimental logistic-regression challenger and a buy-and-hold reference. Rules only read data up to the candle they decide on. The ML model uses lagged price/volatility features and refits using only earlier observations.
- Reports per-strategy stats after costs: total return, max drawdown, Sharpe and Sortino, trade count, win rate, average win/loss, best/worst trade, profit factor, average holding time and time in market.
- Charts equity and drawdown from peak for all three strategies, with hover/tap readouts, and lists every simulated trade (entry, exit, holding time, price move, P&L).
- Shows a chronological 70/30 holdout, plus four expanding walk-forward folds and per-fold stability summaries. Each fold starts from its own balance.
- Includes user-editable fee and slippage assumptions. Defaults are illustrative placeholders, not current Coinbase quotes.
- Downloads the simulated trade list for any strategy as CSV.
- Runs a parameter sweep heatmap for the chosen rule (e.g. every EMA fast/slow pair). The best setting is picked on the training window only, then shown on the unseen test window with its rank, so overfitting is visible.
- Saves the most recent 10 report summaries, assumptions, and fold metrics in this browser; reports can be downloaded as JSON. Historical reports are not sent to a server.
- These are exploratory checks, not a production research pipeline or proof of a persistent edge. The simplified model omits market impact, queue position, partial fills, taxes, funding, data revisions, and other real-world effects. Missing candle intervals are reported but returns span those gaps.

![A test result: Mikuro's verdict, what $10,000 would have become for each strategy, and the money-over-time chart](docs/backtest-chart.webp)

![Every setting side by side: the sweep heatmap, with Mikuro calling out an overfit winner](docs/parameter-sweep.webp)


## Price alerts

- On the Prices page, fill in "Tell me when Bitcoin goes above $70,000" for any of the five Coinbase USD markets.
- Alerts are checked against the public feed every 30 seconds while the page is open, fire once, and show as an in-app toast, an Activity entry and, if you allow it, a system notification.
- Alerts are saved in this browser only and never place orders.

![The "Tell me when..." alert sentence and two active alerts](docs/price-alerts.webp)


## Automated paper engine

- Explicitly opt in by connecting the public feed, choosing a market/risk limits, and starting the engine from Portfolio.
- Choose either a long-only 12/26 EMA rule or an experimental logistic-regression challenger against distinct Coinbase ticker timestamps. EMA waits for 26 snapshots; ML waits for 62 and retrains every 24 snapshots using only prior observations. Because snapshots are polled every 30 seconds and ticker timestamps can repeat, warm-up can take longer than 13 or 31 minutes, respectively.
- Simulates fills locally with configured fee and slippage. Exposure is capped at 25%; maximum spread, stale quote, daily loss, and peak drawdown guards block or stop simulated trading.
- Reports the EMA separation or raw, uncalibrated ML score and a rolling volatility-ratio drift warning. Neither score is a reliable probability/confidence estimate; drift is a descriptive heuristic, not a validated regime detector.
- Pause retains any simulated position. Emergency stop halts the account and flattens only when a sufficiently fresh public quote is available; otherwise the position is retained and visibly flagged.
- The account and recent simulated fills are persisted in local browser storage. Reloading always disarms the engine; it must be explicitly re-armed. It only runs while the page is open, can be interrupted by browser/device failure, and is not an authoritative audit ledger.
- This simulator is not connected to a broker. It does not create real orders, fills, holdings, or investment recommendations.

## AI explainer (optional)

After a backtest, **Explain with AI** sends the summary numbers (no account data) to a Vercel serverless function, `api/explain.js`, which asks Claude (`claude-opus-5-5`) for a short plain-English explanation of what drove each result and the main reasons to distrust it. It explains; it never recommends trades or predicts prices.

To turn it on, add an `ANTHROPIC_API_KEY` environment variable in the Vercel project settings and redeploy. Until then the button says it is not set up. The key stays on the server. The endpoint only accepts same-site POSTs with a small, validated body and is rate-limited per visitor (best effort), but each explanation is a paid API call on your key. Refused requests are retried server-side on a fallback model (`fallbacks: "default"`).

## Install as an app

Mikuro is installable (PWA). In Chrome or Edge, use **Install app** in the address bar; on a phone, use **Add to Home screen**. A service worker keeps a copy of the app's own files so it opens offline; it always tries the network first, so new deploys load right away. Market data is never cached, and the live feed and backtests still need a connection.

## Vercel deployment

Vercel builds the app with `npm run build` (Vite, output in `dist/`) and serves the optional `api/explain.js` function. Every push to `main` redeploys. The site is public; do not treat browser local storage as private or secure. No trading secrets are used or should be configured for this project.

`vercel.json` sets security headers and a restrictive Content Security Policy for the static app and its read-only Coinbase requests.

## Live-trading design boundary

Live trading is **not implemented or enabled**. A future live system would require a separately agreed broker and jurisdiction, verified account/terms, a server-side service rather than browser-held credentials, and a documented operational safety review. At minimum, its design must cover secret isolation/rotation, least-privilege keys with withdrawals disabled, testnet validation, order idempotency, quote-age and price-band limits, rate limits, pre-trade exposure/loss caps, explicit approval/kill-switch semantics, broker position/order reconciliation, immutable audit logs, monitoring, recovery, and a tested incident runbook. Vercel hosting alone does not provide a continuously running trading worker or guarantee execution/reconciliation. No real orders should be enabled by this project.
