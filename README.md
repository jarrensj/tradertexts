# TraderTexts

Prices, market caps and price alerts by text. Text a coin, a stock ticker or
a Robinhood Chain token address to the TraderTexts number and get a reply
with the latest price. Set alerts and watchlists the same way, and log in
on the website to change your settings. Texts go through msgbubbles, market
data comes from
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
| `rename watchlist tech to stocks` | Renames it |
| `delete watchlist tech` | Deletes it |
| `stop` | No more texts from TraderTexts |
| `start` | Texts again after a `stop` |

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
- `rename watchlist tech to stocks` (or `rename tech to stocks`) renames
  one; the new name follows the same rules.
- **Moves since you last checked:** off by default. Turned on at
  `/settings`, each line of a watchlist's reply also says how much it moved
  since you last texted that watchlist's name, like
  "Bitcoin (BTC): $60,000.00, +2.3%".

### Stopping texts

- `stop` (or `stopall`, `unsubscribe`, `cancel`, `end`, `quit`, `revoke`,
  `opt out`) stops all texts from TraderTexts after one confirmation.
  `start` (or `unstop`, `yes`) turns them back on. Texts can also be turned
  off and on at `/settings`.
- While texts are off, TraderTexts still answers `help` and confirms web
  logins, and nothing else. Alerts aren't texted; they stay pending and can
  still go off once texts are back on.

## The website

- **`/`**: the landing page. It shows a demo text thread with live prices,
  cached for an hour, and a button to text the number. If CoinMarketCap
  isn't reachable or the key isn't set, the thread shows sample prices
  marked "Sample price, not live".
  On phones it also has a "save the contact" link to the TraderTexts
  contact card (`/contact.vcf`), so the thread shows up by name.
- **`/login`**: log in by number. Type your phone number and the page shows
  a 6-digit code; text that code to the TraderTexts number from that phone
  and the page logs you in. The app never texts first, and only a text from
  that number can use the code. The landing page links here ("log in", or
  "log out" once logged in).
- **`/settings`**: turn texts off and on, turn watchlist moves on and off,
  and log out. Logged-out visitors are sent to `/login` first.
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
- **Opt-outs:** `lib/opt-outs.ts` keeps who has texted STOP or turned texts
  off. Every send goes through `lib/msgbubbles.ts`, which refuses to text
  someone who opted out, apart from the few replies above.
- **Logins:** `lib/login-challenges.ts` handles the codes; the browser
  keeps a random token in a cookie and the database keeps only its hash. A
  login is a cookie signed with `SESSION_SECRET` (`lib/session.ts`) that
  lasts 30 days.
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
| `MSGBUBBLES_API_KEY` | Sending texts through msgbubbles |
| `MSGBUBBLES_PHONE_NUMBER` | The app's number, shown on the landing page |
| `MSGBUBBLES_WEBHOOK_SECRET` | Checking the webhook's signature |
| `SUPABASE_URL` | The Supabase project's URL |
| `SUPABASE_SECRET_KEY` | The Supabase secret (service role) key, used server-side only |
| `COINMARKETCAP_API_KEY` | Market data |
| `CRON_SECRET` | Authorizes the alert check; Vercel Cron sends it |
| `SESSION_SECRET` | Signs login cookies. At least 32 characters; without it nobody can log in, and changing it logs everyone out. |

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
