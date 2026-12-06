# TreasuryStress

TreasuryStress is an editorial research desk and embeddable chart server for public company crypto treasuries, focused on Solana corporate treasuries alongside Bitcoin and Ethereum benchmarks.

- Live app: https://treasurystress.thecode.blog
- Live Solana SVG stress card: https://treasurystress.thecode.blog/api/embed/solana/card.svg
- Interactive iframe widget: https://treasurystress.thecode.blog/embed/solana
- Health check: https://treasurystress.thecode.blog/api/health

![TreasuryStress Solana Stress Monitor](docs/desktop-stress.png)

## What it does

Public equity trackers usually list how many coins a public company holds, without showing how many of those firms sit below their disclosed entry cost or what happens when spot prices drop another 30% to 50%.

TreasuryStress pulls live public treasury tables, Bloomberg FIGI entity identifiers, 365-day accumulation charts, and itemized filing URLs from CoinGecko, then runs an interactive price shock model across `-90%` to `+300%`.

1. Stress-test all 24 public Solana treasuries (plus 181 Bitcoin and 35 Ethereum treasuries) with live spot prices and shock presets (`-50%`, `-30%`, `Live`, `+50%`, `+100%`) or a continuous slider.
2. Separate companies with disclosed cost basis (`ACTIVE_DISCLOSED`), companies with undisclosed entry costs (`ACTIVE_UNDISCLOSED`), and exited companies with zero remaining holdings (`EXITED`) so aggregate weighted average entry prices and underwater counts stay accurate.
3. Click any company row to open its filing dossier, with a 365-day step-curve accumulation chart and direct links to SEC 8-K filings and press releases.
4. Copy a live server-rendered SVG card (Markdown for Substack, Notion, or GitHub), an interactive HTML `<iframe>` widget, a citation line, or a formula-safe CSV dataset.

![Company Filing Dossier Drawer](docs/desktop-dossier.png)

![Embeddable Live SVG Card and Iframe Drawer](docs/desktop-embed.png)

## How CoinGecko API is used

All CoinGecko requests run on the Node/Hono backend (`lib/coingecko.mjs`). The browser never receives `COINGECKO_API_KEY`. The server uses bounded in-memory caching, a 15-second cooldown on manual refresh requests, and stale-cache fallback on transient upstream errors.

| CoinGecko Endpoint | Purpose in TreasuryStress |
| --- | --- |
| `/companies/public_treasury/{solana\|bitcoin\|ethereum}` | Loads live public company holdings, reported entry cost basis, and share of total token supply. |
| `/entities/list?entity_type=company&per_page=250&page=1` | Matches ticker symbols and company names to CoinGecko entity IDs and Bloomberg FIGI identifiers. |
| `/simple/price` | Fetches live USD spot prices and 24-hour percentage moves for SOL, BTC, and ETH to power the shock simulator. |
| `/public_treasury/{entityId}/transaction_history` | Populates the filing dossier timeline with dated buy/sell amounts, post-transaction balances, and primary source filing URLs. |
| `/public_treasury/{entityId}/{coinId}/holding_chart?days=365` | Renders the 365-day treasury accumulation step chart inside each company's dossier drawer. |

Every screen, API response, embedded iframe, and standalone SVG card carries `Data by CoinGecko API` attribution with a link to CoinGecko API.

## How Solana is used

Solana corporate treasuries are the default landing view and primary analytical subject of TreasuryStress.

- Tracks all 24 Solana public treasury companies (`18,822,495 SOL`, representing `3.17%` of total SOL supply as of December 6, 2026), including Solana-native balance-sheet companies such as Forward Industries (`FWDI.US`), DeFi Development Corp. (`DFDV.US`), Upexi (`UPXI.US`), Solana Company (`HSDT.US`), Galaxy Digital (`GLXY.US`), and SOL Strategies (`HODL.CN`).
- Computes real-time SOL weighted average entry basis across cost-disclosed Solana treasuries, underwater firm counts, required rally to breakeven, and simulated USD balance-sheet deficits under SOL price shocks.
- Links directly to each Solana treasury company's 365-day SOL accumulation curve and SEC or press-release disclosure filings, while letting analysts compare Solana's corporate treasury concentration against Bitcoin and Ethereum in one click.
- Generates live, auto-updating `/api/embed/solana/card.svg?shock=<pct>` graphics and `/embed/solana` iframes so Solana researchers, writers, and media outlets can cite live Solana treasury stress data in articles and newsletters.

## Local setup

Requirements: Node.js 22+ and a CoinGecko API key (`pro` / Analyst tier recommended for the public treasury filing history and holding chart endpoints; `demo` tier also supported via `COINGECKO_TIER=demo`).

```bash
git clone https://github.com/ByKite/treasurystress.git
cd treasurystress
npm install
cp .env.example .env
# Add your COINGECKO_API_KEY in .env
```

Run the backend and Vite frontend in development:

```bash
# Terminal 1: API server on http://127.0.0.1:8444
npm run dev:server

# Terminal 2: Vite dev server on http://127.0.0.1:5174 (proxies /api to 8444)
npm run dev:web
```

Build and run the production server on port `8444`:

```bash
npm run build
npm start
```

Run type checking, bundle verification, and automated tests:

```bash
npm run check
npm test
```

## API routes

- `GET /api/health`: Service status, cache counters, and attribution metadata.
- `GET /api/overview`: Cross-asset summary across Solana, Bitcoin, and Ethereum public treasuries.
- `GET /api/treasuries/:coin?shock=-30`: Full stress-test JSON report (`solana`, `bitcoin`, or `ethereum`; shock clamped to `[-90, 300]`).
- `GET /api/treasuries/:coin/export.csv?shock=-30`: Formula-safe CSV dataset for the current asset and shock scenario.
- `GET /api/entity/:entityId?coin=solana`: 365-day holding chart series and primary disclosure filings for a single company.
- `GET /api/embed/:coin/card.svg?shock=-30`: Standalone 800x430 SVG research card served with `Content-Security-Policy: default-src 'none'`.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api). Licensed under the MIT License.
