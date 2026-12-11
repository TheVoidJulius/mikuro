# Mikuro Bot

Trades Mikuro's strategies automatically on **your own** exchange account, from **your own** computer. Free: no Mikuro account or server, only your exchange's normal fees.

> Real money can be lost. Go in this order: `dry-run` → `testnet` → `live` with a small amount. Not financial advice.

## Quick start (dry run, no keys)

Needs Node.js 20 or newer. In this folder:

```powershell
npm install
```

```powershell
Copy-Item config.example.json config.json
```

```powershell
npm start
```

Open http://127.0.0.1:8787 for the dashboard (money, position, reasoning, orders, limits; Pause, Resume, Kill).

## Files

| File | What it is |
| --- | --- |
| `config.json` | Your settings: `mode`, `exchange`, `symbol`, `timeframe` (15m, 1h, 4h, 1d), `strategy`, `limits`. Copied from `config.example.json`; not committed. |
| `.env` | Your exchange API key and secret (from `.env.example`). Only for `testnet` and `live`. Not committed. Never share it. |
| `data/` | Saved state per exchange, mode and pair; `orders.jsonl` (every order, keep it for taxes); `control-token.txt` (the dashboard's password). Not committed. |
| `core.mjs` | Every trading decision and safety limit, as pure functions. Tested in `core.test.mjs`. |
| `mikuro-bot.mjs` | Talks to the exchange through CCXT, runs the checks, serves the dashboard. |
| `dashboard.html` | The local dashboard page. |

## Modes

| Mode | Money | Key | Notes |
| --- | --- | --- | --- |
| `dry-run` | Simulated | None | Real prices, nothing sent to the exchange. The default. |
| `testnet` | Exchange play money | Testnet key | Binance, Bybit and OKX. Real order system, fake coins. |
| `live` | Real | Real key, trading only, **no withdrawals** | Needs `"liveConfirmation": "I UNDERSTAND THIS TRADES REAL MONEY"` in `config.json`. |

## Your own rule

On the website's **Test** page, pick **Build my own**, make a rule, press **Copy for Mikuro Bot**, and paste it over the `"strategy"` line in `config.json`.

## More

- Which exchanges work in which countries, the safety limits, and a step-by-step first testnet run: [docs/LIVE-TRADING.md](../docs/LIVE-TRADING.md)
- Tests: `npm test` here runs the bot's 19 tests; `npm test` in the main folder runs them along with the website's.
