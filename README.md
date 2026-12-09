# TraderTexts

Prices, market caps and price alerts by text. Text a coin, a stock ticker or
a Robinhood Chain token address to the TraderTexts number and get a reply
with the latest price. Set alerts and watchlists the same way. Texts go
through msgbubbles, market data comes from
[CoinMarketCap](https://coinmarketcap.com), and everything is stored in
Supabase.

Not financial advice.

## What you can text

Commands are a whole text on their own. Case, extra spaces and end
punctuation don't matter. Group chats are ignored.

| Text | Reply |
| --- | --- |
| `help` (or `commands`, `menu`, `info`) | The list of commands |
| `btc`, `eth`, `paxg`, `xaut`, `usdy` | The coin's USD price |
| `nvda`, `tsla`, `aapl`, … | The Robinhood Chain stock token's market cap and price |
| A Robinhood Chain token address (`0x…`) | The token's market cap and price |
| `alert btc 50000` | A text when BTC goes above or below that price |
| `alert btc 5%` | A text when BTC moves 5% up or down from its price now |
| `alerts` | Your pending alerts |
| `watchlist tech nvda tsla btc` | Saves a watchlist called "tech" |
| `tech` | Prices for everything in your "tech" watchlist |
| `watchlists` | Your watchlists |
| `delete watchlist tech` | Deletes it |

### Prices

- **Coins:** Bitcoin (`btc`, `bitcoin`), Ethereum (`eth`, `ethereum`) and
  the gold and treasury tokens PAX Gold (`paxg`), Tether Gold (`xaut`) and
  Ondo US Dollar Yield (`usdy`). The list is in `lib/coinmarketcap.ts`.
- **Stock tickers:** `aapl`, `amd`, `amzn`, `coin`, `crcl`, `googl`,
  `meta`, `msft`, `mstr`, `nvda`, `pltr` and `tsla`. Each maps to its
  Robinhood Chain stock token, so the reply is that token's market cap and
  price. The list is in `lib/token-commands.ts`.
- **Token addresses:** any Robinhood Chain token CoinMarketCap's DEX data
  knows.

### Alerts

- **Price alerts:** `alert btc 50000`, `alert me when eth hits 4k` and
  similar phrasings work. The alert fires once, when the price is above or
  below the target, depending on which side it started on.
- **Percent alerts:** `alert btc 5%` or `alert me when eth moves 10%` fires
  once, when the price moves that much either way from the price when it
  was set. The move has to be at least 0.1% and under 100%.
- Alerts work for the coins above, not for stock tickers or token
  addresses.
- Each number can have up to 10 pending alerts at once. `alerts` lists them.
- A cron job checks pending alerts every minute (`/api/alerts/check`, see
  `vercel.json`).

### Watchlists

- `watchlist <name> <items>` saves a list; items are separated by spaces or
  commas. Saving under a name you already have replaces that list.
- An item can be anything you could text on its own for a price: a coin, a
  stock ticker or a token address.
- A name is one word of letters, numbers, `-` or `_`, up to 20 characters,
  and can't be a coin, a ticker or another command.
- Up to 10 watchlists per number and 10 items per watchlist.
- Text a watchlist's name to get all its prices in one reply.

## The website

- **`/`**: the landing page. It shows a demo text thread with live prices,
  cached for an hour, and a button to text the number. If CoinMarketCap
  isn't reachable or the key isn't set, the thread shows sample prices
  marked "Sample price, not live".
- **`/send`** and **`/inbox`**: send a text, and read the texts people have
  sent. Both are behind a shared password (`SITE_PASSWORD`); `proxy.ts`
  sends visitors to `/gate` to enter it.
- The footer has the not-financial-advice disclaimer and the CoinMarketCap
  credit.

## How it works

- **Inbound texts:** msgbubbles calls `/api/msgbubbles/events` for each
  event. The route checks the webhook signature, saves each received text
  to `inbound_texts` and answers any command in it. msgbubbles may deliver
  an event more than once, so texts are saved by message ID and answered
  only the first time. Replies that need market data show the typing
  bubble while they're looked up.
- **Commands:** `lib/text-commands.ts` routes each text to the command it
  matches. Each command lives in its own `lib/*-command(s).ts`,
  `lib/price-alerts.ts` or `lib/watchlists.ts` file.
- **Market data:** `lib/coinmarketcap.ts` gets coin quotes (several coins in
  one request) and DEX token data.
- **Database:** Supabase Postgres, used only from the server with the
  secret key. Row level security is on for every table, with access granted
  only to `service_role`.

## Development

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Other scripts: `npm run build`, `npm run start`, `npm run lint`.

This project uses Next.js 16, whose APIs differ from older versions. Read
`AGENTS.md` and the docs in `node_modules/next/dist/docs/` before changing
it.

### Environment variables

| Variable | What it's for |
| --- | --- |
| `SITE_PASSWORD` | The password for `/send` and `/inbox`. Without it, they stay locked. |
| `MSGBUBBLES_API_KEY` | Sending texts through msgbubbles |
| `MSGBUBBLES_PHONE_NUMBER` | The app's number, shown on the landing page |
| `MSGBUBBLES_WEBHOOK_SECRET` | Checking the webhook's signature |
| `SUPABASE_URL` | The Supabase project's URL |
| `SUPABASE_SECRET_KEY` | The Supabase secret (service role) key, used server-side only |
| `COINMARKETCAP_API_KEY` | Market data |
| `CRON_SECRET` | Authorizes the alert check; Vercel Cron sends it |

Keep real values in `.env.local` or the deployment's settings, never in the
repo.

### Database migrations

Migrations are in `supabase/migrations`, numbered in the order they
merge. They're append-only: never edit a merged migration; add a new one.
The `Supabase migrations` GitHub workflow runs `supabase db push` when
migrations change on `main`.

## Deployment

The app runs on Vercel, which also runs the alert cron job. Set the
environment variables above for each environment, and point the
msgbubbles webhook at `/api/msgbubbles/events`.
