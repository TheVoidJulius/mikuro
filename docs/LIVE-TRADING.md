# Mikuro Bot: live and automatic trading

Mikuro Bot is a small program you run **on your own computer**. It connects to **your own exchange account** with **your own API key**, follows one of Mikuro's tested strategies, and places spot orders automatically within hard safety limits. You watch and control it from its own dashboard at http://127.0.0.1:8787 (or the Bot page on the website). Your keys never leave your computer, and the website never places orders itself.

It is free: there is no Mikuro account, subscription or server involved. You pay only your exchange's normal trading fees.

> **Real money can be lost, including everything you give the bot.** A strategy that did well in a backtest can lose money live. Start in dry run, then testnet, and only then put in an amount you can afford to lose. Mikuro is a tool, not financial advice.

## Which exchange can I use?

Each user must use an exchange that is legal and available where they live. Availability changes often, so **always check the exchange's own terms for your country before signing up, and never use a VPN to get around a restriction** (exchanges close accounts for this and can freeze funds).

Checked in November 2026 from public sources (listed at the end). Spot trading only.

| Exchange | India | Not available in (main examples) | Testnet in Mikuro | Key needs |
|---|---|---|---|---|
| **Binance** (`binance`) | Yes, registered with FIU-IND (2024) | United States (use Binance.US, not supported here), Canada, Netherlands, sanctioned regions | Yes | Key + secret |
| **Bybit** (`bybit`) | Yes, reported FIU-IND registered (2025) | United States, Canada, Singapore, mainland China, Hong Kong and others; UK access limited | Yes | Key + secret |
| **KuCoin** (`kucoin`) | Yes, reported FIU-IND registered | United States and some other countries | No (use dry run) | Key + secret + passphrase |
| **Coinbase** (`coinbase`) | Reported FIU-IND registered (2025) | Product availability varies by country | No (use dry run) | Key + secret |
| **OKX** (`okx`) | Check first | United States (except OKX's US app) and others | Yes (demo trading) | Key + secret + passphrase |
| **Kraken** (`kraken`) | Check first | Varies; check Kraken's supported-countries page | No (use dry run) | Key + secret |

**In India**, FIU-IND registration means the exchange is registered with India's Financial Intelligence Unit for anti-money-laundering rules. Indian exchanges such as CoinDCX, WazirX and ZebPay are also registered, but they are not supported by Mikuro Bot yet. Crypto profits in India are taxed at 30%, with 1% TDS on sales; keep the bot's order log (`bot/data/orders.jsonl`) for your records.

**In the United States**, none of the exchanges above serves US residents through these accounts except Coinbase and Kraken. Check state restrictions too.

## How it works

- **Three modes**, set in `bot/config.json`:
  - `dry-run` (default): real prices, simulated money. Nothing reaches the exchange. No keys needed.
  - `testnet`: the exchange's play-money environment with a separate testnet key (Binance, Bybit, OKX).
  - `live`: real orders with real money. Requires the confirmation phrase below.
- **Strategy:** the same rules as Mikuro's Test page (EMA crossover, RSI, Bollinger, Donchian, or **your own rule** from the rule builder: press **Copy for Mikuro Bot** and paste it over the `"strategy"` line in `config.json`), decided on **closed candles only**. It holds either cash or one position in one coin; no leverage, no futures, no short selling.
- **It only sells coins it bought.** Coins you already had in the account are never touched.
- **One decision per candle**, with a client order id per candle, so a crash or retry cannot double-send an order.

### Hard safety limits (always on)

| Setting | What it does |
|---|---|
| `capitalQuote` | Total money (in the quote coin, e.g. USDT) the bot may use |
| `maxOrderQuote` | Largest single buy |
| `maxDailyLossPct` | Stops trading for the rest of the day (UTC) after this loss |
| `maxDrawdownPct` | Stops for good after falling this far from the best point; sells the bot's coins |
| `maxTradesPerDay` | Caps the number of orders per day |
| `maxSpreadPct` | Skips trading when buyers and sellers are far apart |
| `maxPriceJumpPct` | Skips trading when the live price jumped away from the last candle |
| `maxTickerAgeSeconds` | Skips trading on stale prices |

The limits have minimums and maximums in code, so a typo cannot switch them off. The **Kill switch** (Bot page, or Ctrl+C to just stop) halts trading; Kill also sells the coins the bot bought.

## Set it up

1. **Install Node.js 20 or newer** from [nodejs.org](https://nodejs.org).
2. **Get Mikuro:** download the repository from GitHub (Code → Download ZIP) or `git clone https://github.com/TheVoidJulius/mikuro`.
3. **Open the `bot` folder** in a terminal and install it:

   ```powershell
   npm install
   ```

4. **Create your config:** copy `config.example.json` to `config.json`. It starts in `dry-run` on Binance BTC/USDT with 100 USDT of pretend capital. Change `exchange`, `symbol` (for example `ETH/USDT`, or `BTC/USD` on Coinbase/Kraken), `strategy.rule` and the limits as you like.
5. **Start it:**

   ```powershell
   npm start
   ```

6. **Open your bot's dashboard** at [http://127.0.0.1:8787](http://127.0.0.1:8787). It is served by the bot on your own computer and shows its money, position, reasoning, orders and limits, with Pause, Resume and Kill buttons.
   You can also connect the **Bot** page on [mikuro.vercel.app](https://mikuro.vercel.app/#/bot) using the address and token the bot prints, but newer browsers may block websites from reaching your own computer; the dashboard always works.

## Your first testnet run (Binance, free, about 10 minutes)

A testnet is a practice copy of the exchange: real order system, fake free money. It proves your key works, orders are accepted and the bot reads the fills correctly, before any real money is involved. Do this once before `live`.

1. **Get a testnet key.** Go to [testnet.binance.vision](https://testnet.binance.vision), log in with GitHub, and click **Generate HMAC_SHA256 Key**. Copy the API key and secret. They only work on the testnet, and the account comes with fake balances.
2. **Put the key in `.env`.** In the `bot` folder, copy `.env.example` to `.env` and fill in:

   ```
   EXCHANGE_API_KEY=your testnet key
   EXCHANGE_API_SECRET=your testnet secret
   ```

   Never paste keys into chats, screenshots, issues or the website.
3. **Switch the mode.** In `bot/config.json`, set `"mode": "testnet"` (keep `"exchange": "binance"`).
4. **Optional: trade sooner.** The default (1-hour candles, EMA 12/26) can take a day or more to make its first trade. For a quick check, use 15-minute candles and faster averages, which usually trade within a few hours:

   ```json
   "timeframe": "15m",
   "strategy": { "rule": "ema", "params": { "fast": 5, "slow": 20 } },
   ```

   Put the defaults back before going live; this setting is for testing only.
5. **Start it** from the `bot` folder with `npm start`, and open [http://127.0.0.1:8787](http://127.0.0.1:8787).
6. **Check the result.** It worked when:
   - the dashboard says **testnet** and shows a balance without errors,
   - after a buy and a sell, both appear in the dashboard's order list and in `bot/data/orders.jsonl`,
   - the money and position on the dashboard match what the testnet account shows,
   - **Kill** sells the bot's coins and stops it.

   If it fails, copy the error message from the terminal (never the key) and open an issue or ask for help.

The testnet key cannot be used for `live`. For real money, make a new key on the real exchange.

Each mode and coin pair keeps its own saved state in `bot/data/` (`state-<exchange>-<mode>-<pair>.json`), so testnet results never mix with live ones. Delete that file to start a mode fresh.

## Going to testnet, then live

1. **Create an API key** on your exchange (or its testnet site for `testnet` mode) with **only "read" and "spot trading" permissions**. **Never enable withdrawals.** If the exchange offers it, restrict the key to your computer's IP address.
2. Copy `.env.example` to `.env` in the `bot` folder and paste the key and secret (and passphrase for KuCoin/OKX). The `.env` file is ignored by git and stays on your computer.
3. Set `"mode": "testnet"` and run it for a few days. Watch its orders on the exchange's testnet site.
4. For real money: set `"mode": "live"` and add this exact line to `config.json`:

   ```json
   "liveConfirmation": "I UNDERSTAND THIS TRADES REAL MONEY"
   ```

   Start with a small `capitalQuote` and keep the default limits until you have watched it for a while.

The bot checks the market every `checkEverySeconds` (default 60) but only acts when a candle closes and its strategy changes its mind. It runs only while your computer is on and the terminal is open; if it stops, any coins it bought stay in your exchange account.

## Troubleshooting

- **"Your keys were rejected"**: the key, secret or passphrase is wrong, belongs to the other environment (testnet vs live), or lacks spot-trading permission.
- **"has no testnet in CCXT"**: that exchange has no play-money environment here; use `dry-run`.
- **The Bot page says it can't reach the bot**: use the dashboard at http://127.0.0.1:8787 instead (browsers increasingly block public websites from reaching your own computer). Make sure `npm start` is still running.
- **"Not enough USDT for a buy"**: the account's free balance is below the exchange's minimum order, or below `maxOrderQuote`.

## Sources (availability)

Secondary sources, November 2026; confirm with each exchange:

- [Binance restricted countries (Datawallet)](https://www.datawallet.com/crypto/binance-restricted-countries) and [Where is Binance available? (Investing in the Web)](https://investingintheweb.com/blog/binance-countries/)
- [Bybit supported and restricted countries (Datawallet)](https://www.datawallet.com/crypto/bybit-restricted-countries)
- [FIU-registered crypto exchanges in India: 2026 list (CryptoWire)](https://www.cryptowire.in/crypto/fiu-registered-crypto-exchanges-india/) and [FIU-IND registered exchanges (BuyUcoin)](https://www.buyucoin.com/blog/list-of-fiu-registered-crypto-exchanges-india)
- [Crypto exchange restricted countries (Kevin Wu)](https://kevin-wu.org/en/exchange-restricted-countries-en/)
- [CCXT sandbox mode and order examples](https://docs.ccxt.com/blog/build-your-first-crypto-trading-bot)
