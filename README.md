# TraderTexts

Text a command by iMessage or SMS and get a crypto price, a market cap, or an alert back. Nothing to install: the whole product is a phone number.

Live: [https://tradertexts.com/](https://tradertexts.com/)

**Hackathon track:** Markets and Trading Tools

**Demo video:** _paste URL here_

Market data comes from the [CoinMarketCap API](https://coinmarketcap.com/api/). Coin prices use [`GET /v2/cryptocurrency/quotes/latest`](https://coinmarketcap.com/api/documentation/v1/#operation/getV2CryptocurrencyQuotesLatest). Tokenized-stock tickers and contract addresses use [`GET /v1/dex/token`](https://coinmarketcap.com/api/documentation/pro-api-reference/token) for tokens that live on Robinhood Chain. Robinhood Chain is only the chain those contracts are on. The price and the market cap in the reply are CoinMarketCap's.

Not financial advice.

## What you can text

A command is the whole text. Case, a leading `$`, extra spaces, and end punctuation don't matter (`BTC`, `$btc`, `eth?`). `btc price` is not a command. The parsers are in `lib/text-commands.ts`. `help` lists coins, a contract address, price alerts, watchlists, and stop. Tickers and percent alerts work too; that reply just doesn't spell them out.

| You text | Reply |
| --- | --- |
| `btc` | `Bitcoin (BTC): $91,234.50` |
| `help` | The command list (also `commands`, `menu`, `info`) |
| `nvda` | `NVIDIA (NVDA) on Robinhood Chain: market cap $4.20T, price $180.00.` |
| `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` | The same kind of line, for that contract |
| `alert btc 50000` | `Alert set: I'll text you when BTC is below $50,000. It's $91,234.50 now.` |
| `alert btc 5%` | `Alert set: I'll text you when BTC moves 5% from $100,000.00, its price now (above $105,000.00 or below $95,000.00).` |
| `alerts` | `You have 1 alert waiting:` then `- BTC below $50,000` |
| `watchlist crypto btc eth` | `Saved your "crypto" watchlist: BTC, ETH. Text "crypto" to see prices.` |
| `crypto` | `crypto:` then one price line per item |
| `watchlists` | `You have 1 watchlist:` then `- crypto (2 items)` |
| `rename watchlist tech to stocks` | `Renamed "tech" to "stocks". Text "stocks" to see prices.` |
| `delete watchlist tech` | `Deleted your "tech" watchlist.` |
| `stop` | `You're unsubscribed from TraderTexts and won't get more texts. Text START to resubscribe.` |
| `start` | `You're resubscribed to TraderTexts. Text "help" for commands.` |

Prices in the table are sample numbers in the wording the code actually sends. A live reply uses the quote CoinMarketCap returned. The `btc` line is the format in [`priceText`](lib/price-commands.ts). The `nvda` line is [`tokenText`](lib/token-commands.ts) for a token CoinMarketCap names `NVIDIA` / `NVDA`. The landing page's stand-in, used only when the API can't be reached, is `NVIDIA • Robinhood Token (NVDA) on Robinhood Chain: market cap $20M, price $180.00.`

### Coins

[`lib/coinmarketcap.ts`](lib/coinmarketcap.ts) knows five coins, by CoinMarketCap id:

| Text | Coin | Id |
| --- | --- | --- |
| `btc`, `bitcoin` | Bitcoin | 1 |
| `eth`, `ethereum` | Ethereum | 1027 |
| `paxg` | PAX Gold | 4705 |
| `xaut` | Tether Gold | 5176 |
| `usdy` | Ondo US Dollar Yield | 29256 |

PAX Gold and Tether Gold are gold-backed tokens. USDY is a treasury yield token. Ids are what the quote call sends, because a symbol can belong to more than one asset.

### Robinhood Chain tokens

These replies are CoinMarketCap DEX data for a contract on Robinhood Chain. [`getDexToken("robinhood", address)`](lib/coinmarketcap.ts) calls `GET /v1/dex/token?platform=robinhood&address=…`. The `platform` value picks the chain. `n`, `sym`, `p`, and `mcap` in the body are CoinMarketCap's name, symbol, USD price, and market cap.

- **Tickers:** `aapl`, `amd`, `amzn`, `coin`, `crcl`, `googl`, `meta`, `msft`, `mstr`, `nvda`, `pltr`, `tsla`. Each is a fixed contract address in [`lib/token-commands.ts`](lib/token-commands.ts).
- **Addresses:** a text that is only `0x` plus 40 hex digits. The NVIDIA contract above is the one the landing page looks up.

A ticker or address CoinMarketCap has no data for gets `No market data for 0xd060…9EEC on Robinhood Chain. It may not be a token, or it isn't trading yet.`

### Alerts

Alerts are for the five coins above. A ticker or a contract address can't have one.

- **Price:** `alert btc 50000`, `alert me when eth hits 4k`, `alert if eth is at $2,000.50`. `k` is thousand and `m` is million. It fires once, when the price crosses to the other side of the target from where it was at setup.
- **Percent:** `alert btc 5%`, `alert me when eth moves 10%`. It fires once when the price moves that far either way from the price at setup. The move has to be at least 0.1% and under 100%.
- When it fires: `BTC alert: Bitcoin is $49,800.00, below your $50,000 target.` A percent alert reads `BTC alert: Bitcoin is $105,000.00, up 5% from $100,000.00.`
- Each number can have 10 pending alerts. `alerts` lists them. An alert stays until it fires. `cancel` is an unsubscribe word, the same as `stop`, not a way to drop one alert.
- A cron job checks pending alerts every minute (`/api/alerts/check`, [`vercel.json`](vercel.json)). One quote call covers every coin that has a pending alert. The call is skipped when nothing is pending.

### Watchlists

- `watchlist crypto btc eth` saves a list. `create`, `new`, or `save` in front work too. Items are separated by spaces or commas. Saving the same name again replaces that list.
- An item is anything you could text on its own for a price: a coin, a ticker, or a `0x` address.
- A name is one word of letters, numbers, `-` or `_`, up to 20 characters, and can't be a coin, a ticker, or another command.
- Up to 10 watchlists per number, and 10 items per list. Text the name to get every price in one reply. Coins in the list share one quote call. Each token is its own DEX lookup.
- `rename watchlist tech to stocks` and `rename tech to stocks` both rename.
- **Moves since you last checked** are off until you turn them on at `/settings`. On, a later check looks like `crypto, since you last checked 2 hours ago:` and `Bitcoin (BTC): $91,234.50, +2.3%`.

### Texts on and off, and the website

`stop` (also `stopall`, `unsubscribe`, `cancel`, `end`, `quit`, `revoke`, `opt out`) stops texts after one confirmation. `start` (also `unstop`, `yes`) turns them back on. The same switch is at `/settings`.

While texts are off, TraderTexts still answers `help` and confirms a web login. Alerts aren't texted. They stay pending and can still go off after `start`.

- **`/`** is the landing page: a demo thread with live prices, cached for an hour, and a button that opens a text. On a phone it links to the contact card at `/contact.vcf`. If CoinMarketCap can't be reached, the thread shows sample prices marked "Sample price, not live".
- **`/login`** shows a 6-digit code. Text that code from the same phone (`482913` or `login 482913`) and the browser logs in. The app doesn't text first.
- **`/settings`** turns texts off and on, turns watchlist moves on and off, and logs out.

The footer credits [CoinMarketCap.com](https://coinmarketcap.com), which the API terms require.

## CoinMarketCap endpoints

Both calls live in [`lib/coinmarketcap.ts`](lib/coinmarketcap.ts). The key is `COINMARKETCAP_API_KEY`, sent as `X-CMC_PRO_API_KEY`. It is never written into the repo.

| Endpoint | What it powers | Where it's called |
| --- | --- | --- |
| `GET /v2/cryptocurrency/quotes/latest` | USD price for the five coins: a price text, setting an alert, the minute alert check, the coin lines of a watchlist, and the Bitcoin and Ethereum bubbles on the homepage | [`getUsdPrices`](lib/coinmarketcap.ts) |
| `GET /v1/dex/token` | Name, symbol, USD price, and market cap for a Robinhood Chain contract: ticker texts, `0x` texts, token lines on a watchlist, and the homepage's token bubble | [`getDexToken`](lib/coinmarketcap.ts), called with `platform=robinhood` from [`lib/token-commands.ts`](lib/token-commands.ts), [`lib/watchlists.ts`](lib/watchlists.ts), and [`app/demo-thread.ts`](app/demo-thread.ts) |

### A real quote request

This is the call in `getUsdPrices`. `ids` is the CoinMarketCap ids, for example `1,1027`.

```ts
const response = await fetch(
  `https://pro-api.coinmarketcap.com/v2/cryptocurrency/quotes/latest?id=${ids.join(",")}&convert=USD`,
  {
    headers: {
      "X-CMC_PRO_API_KEY": process.env.COINMARKETCAP_API_KEY,
      Accept: "application/json",
    },
  },
);
```

CoinMarketCap's documented response is keyed by id. The snippet below keeps the fields TraderTexts reads (`data[id].quote.USD.price`, plus `status.error_code` and `status.credit_count`). A full payload also includes volume, market cap, and percent changes on that same `USD` object. The price figure is the one in CoinMarketCap's own example.

```json
{
  "status": {
    "timestamp": "2018-08-09T21:56:28.000Z",
    "error_code": 0,
    "error_message": null,
    "elapsed": 10,
    "credit_count": 1
  },
  "data": {
    "1": {
      "id": 1,
      "name": "Bitcoin",
      "symbol": "BTC",
      "quote": {
        "USD": {
          "price": 6602.60701122,
          "volume_24h": 4314444687.5194,
          "market_cap": 852164659250.2758,
          "percent_change_24h": 4.37185,
          "last_updated": "2018-08-09T21:56:28.000Z"
        }
      }
    }
  }
}
```

The DEX call is the same header against `GET /v1/dex/token`:

```ts
const params = new URLSearchParams({ platform: "robinhood", address });
const response = await fetch(
  `https://pro-api.coinmarketcap.com/v1/dex/token?${params}`,
  {
    headers: {
      "X-CMC_PRO_API_KEY": process.env.COINMARKETCAP_API_KEY,
      Accept: "application/json",
    },
  },
);
```

`platform=robinhood` is Robinhood Chain. The body is CoinMarketCap's. `p` and `mcap` come back as strings. The JSON below is that shape with example values, not a captured call. An address CoinMarketCap doesn't know returns an empty `data` object.

```json
{
  "status": { "error_code": "0", "credit_count": 1 },
  "data": {
    "n": "NVIDIA",
    "sym": "NVDA",
    "p": "180.25",
    "mcap": "4200000000000"
  }
}
```

## What the CMC API made possible / where it got in the way

**What it made possible.** One number can answer Bitcoin, Ethereum, two gold tokens, and a treasury yield token, because those CoinMarketCap ids have a USD quote. Asking by id keeps a shared symbol from picking the wrong asset. A watchlist's coins, and every pending alert, go out as one `quotes/latest` call: CoinMarketCap charges [one credit per 100 coins](https://coinmarketcap.com/api/documentation/v1/#operation/getV2CryptocurrencyQuotesLatest) (and one more credit per extra `convert`), so the five coins this app knows are a single credit, and `status.credit_count` says so on the response.

`/v1/dex/token` is the part that makes the product more than a price bot. A ticker or a pasted contract comes back with a name, a price, and a market cap for a token on Robinhood Chain, with no wallet and no app. An address CoinMarketCap doesn't know costs no credit. The site footer links CoinMarketCap.com, which the API terms ask for.

**Where it got in the way.** Quotes on this endpoint refresh about every 60 seconds, and the alert check runs once a minute. While anyone has a pending alert, that is one credit a minute, on the order of 43,000 credits a month, for a quote that wouldn't be newer if it were polled faster. The homepage already holds its demo thread for an hour ([`app/demo-thread.ts`](app/demo-thread.ts)). [Pull request #53](https://github.com/jarrensj/tradertexts/pull/53) adds a shared cache of about 55 seconds so texts, the alert check, and the homepage reuse one response. That change is in review and is not on this branch yet, so a price text still calls the API.

A watchlist's coins share that one credit. Each token is its own `/v1/dex/token` call, one credit when CoinMarketCap knows the address, so a full list of ten tokens is ten credits. The same cache covers those lookups per address.

CoinMarketCap lists other treasury tokens (OUSG, BUIDL, USTB, USYC) without a price, so they aren't commands. USDY is the one in that set the quote endpoint prices. The app only texts coins that come back with a price.

A failed call (a non-200, a non-zero `error_code`, a missing price, or a 429) becomes "Try again in a minute." The handler doesn't retry, so a limit doesn't get spent twice for the same text.

## How it works

```
iMessage / SMS
    → msgbubbles webhook
    → POST /api/msgbubbles/events   (signature check, save by message id)
    → lib/text-commands.ts
          coins    → GET /v2/cryptocurrency/quotes/latest
          tokens   → GET /v1/dex/token?platform=robinhood&address=…
    → reply on the same thread

Vercel Cron, every minute
    → GET /api/alerts/check         (Bearer CRON_SECRET)
    → the same quotes call, once, for every coin with a pending alert
```

- **Inbound texts.** msgbubbles posts each event to [`/api/msgbubbles/events`](app/api/msgbubbles/events/route.ts). The route checks the signature, saves the text to `inbound_texts`, and answers a command only the first time that message id is seen. Replies that need a lookup show the typing bubble while CoinMarketCap is called.
- **Commands.** [`lib/text-commands.ts`](lib/text-commands.ts) sends each text to one command. Price, token, alert, watchlist, help, login, and opt-out each have their own file under `lib/`.
- **Opt-outs.** [`lib/opt-outs.ts`](lib/opt-outs.ts) records who texted STOP or turned texts off. Every send goes through [`lib/msgbubbles.ts`](lib/msgbubbles.ts), which won't text someone who opted out, except the few replies above.
- **Logins.** [`lib/login-challenges.ts`](lib/login-challenges.ts) checks the code. The browser keeps a random token in a cookie. The database keeps only its hash. The cookie is signed with `SESSION_SECRET` ([`lib/session.ts`](lib/session.ts)) and lasts 30 days.
- **Database.** Supabase Postgres, from the server only, with the secret key. Row level security is on for every table, and access is granted only to `service_role`.

## Development

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Other scripts: `npm run build`, `npm run start`, `npm run lint`.

This project uses Next.js 16, whose APIs differ from older versions. Read `AGENTS.md` and the docs in `node_modules/next/dist/docs/` before changing it.

### Environment variables

Names only. Real values stay in `.env.local` or the host's environment, never in the repo.

| Variable | What it's for |
| --- | --- |
| `MSGBUBBLES_API_KEY` | Sending texts through msgbubbles |
| `MSGBUBBLES_PHONE_NUMBER` | The app's number, shown on the landing page |
| `MSGBUBBLES_WEBHOOK_SECRET` | Checking the webhook signature |
| `SUPABASE_URL` | The Supabase project URL |
| `SUPABASE_SECRET_KEY` | The Supabase secret (service role) key, server-side only |
| `COINMARKETCAP_API_KEY` | CoinMarketCap market data |
| `CRON_SECRET` | Authorizes the alert check. Vercel Cron sends it |
| `SESSION_SECRET` | Signs login cookies. At least 32 characters. Without it nobody can log in, and changing it logs everyone out |

### Database migrations

Migrations are in `supabase/migrations`, numbered in the order they merge. They're append-only: never edit a merged migration; add a new one. The `Supabase migrations` GitHub workflow runs `supabase db push` when migrations change on `main`.

## Deployment

The app runs on Vercel, which also runs the alert cron. Set the environment variables above for each environment, and point the msgbubbles webhook at `/api/msgbubbles/events`.
