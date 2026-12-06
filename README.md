# TreasuryStress

TreasuryStress is an editorial research desk and embeddable chart server for public company crypto treasuries, pairing live CoinGecko corporate treasury filings with live Solana Mainnet RPC supply and staking benchmarks.

- Live app: https://treasurystress.thecode.blog
- Live Solana SVG stress card: https://treasurystress.thecode.blog/api/embed/solana/card.svg
- Interactive iframe widget: https://treasurystress.thecode.blog/embed/solana
- Health check: https://treasurystress.thecode.blog/api/health

![TreasuryStress Solana Stress Monitor](docs/desktop-stress.png)

## What it does

Public equity trackers usually list how many coins a public company holds, without showing how many of those firms sit below their disclosed entry cost, how much of live Solana circulating supply they control, or what happens when spot prices move sharply.

TreasuryStress pulls live public treasury tables, Bloomberg FIGI entity identifiers, 365-day accumulation charts, and itemized filing URLs from CoinGecko, combines them with live Solana Mainnet RPC supply and validator staking data, and runs an interactive price shock model across `-90%` to `+300%`.

1. Stress-test all 24 public Solana treasuries (plus 181 Bitcoin and 35 Ethereum treasuries with incremental loading) using live spot prices, shock presets (`-50%`, `-25%`, `Spot`, `+50%`, `+100%`), or a continuous slider.
2. Separate companies with disclosed cost basis (`ACTIVE_DISCLOSED`), companies with undisclosed entry costs (`ACTIVE_UNDISCLOSED`), and exited companies with zero remaining holdings (`EXITED`) so weighted average entry prices and underwater counts stay accurate.
3. Click any company row to open its filing dossier, with a true time-scaled 365-day accumulation chart, estimated annual Solana gross protocol staking yield cushion, and direct links to SEC 8-K filings and press releases.
4. Copy a live server-rendered SVG card (Markdown for Substack, Notion, or GitHub), an interactive HTML `<iframe>` widget, a citation line, or a numeric-preserving formula-safe CSV dataset.

![Company Filing Dossier Drawer](docs/desktop-dossier.png)

![Embeddable Live SVG Card and Iframe Drawer](docs/desktop-embed.png)

## How CoinGecko API is used

All CoinGecko requests run on the Node/Hono backend (`lib/coingecko.mjs`). The browser never receives `COINGECKO_API_KEY`. The server enforces bounded in-memory caching, a 15-second cooldown on manual refresh requests, stale-cache fallback with explicit fetch timestamps, and `Data by CoinGecko API` attribution.

| CoinGecko Endpoint | Purpose in TreasuryStress |
| --- | --- |
| `/companies/public_treasury/{solana\|bitcoin\|ethereum}` | Loads live public company holdings, reported entry cost basis, and CoinGecko share figures. |
| `/entities/list?entity_type=company&per_page=250&page=1` | Matches ticker symbols and company names to CoinGecko entity IDs and Bloomberg FIGI identifiers. |
| `/simple/price` | Fetches live USD spot prices and 24-hour percentage moves for SOL, BTC, and ETH to power the shock simulator. |
| `/public_treasury/{entityId}/transaction_history` | Populates the filing dossier timeline with dated buy/sell amounts, post-transaction balances, and primary source filing URLs. |
| `/public_treasury/{entityId}/{coinId}/holding_chart?days=365` | Renders the time-scaled 365-day treasury accumulation step chart inside each company's dossier drawer. |

Every screen, API response, embedded iframe, CSV export, and standalone SVG card carries `Data by CoinGecko API` attribution, with clickable links back to CoinGecko API.

## How Solana is used

TreasuryStress connects directly to Solana Mainnet RPC (`lib/solana.mjs`, defaulting to `api.mainnet-beta.solana.com` with `solana-rpc.publicnode.com` failover) and integrates live Solana on-chain state directly into the corporate treasury stress model:

- Live on-chain circulating supply denominator (`getSupply`): computes each Solana treasury company's exact share of live on-chain circulating SOL (`18,822,495 SOL` against live Solana Mainnet circulating supply, stamped with slot and epoch) rather than relying solely on static supply ratios.
- Live protocol staking yield cushion (`getEpochInfo`, `getInflationRate`, `getVoteAccounts`): derives Solana's live gross protocol staking APR directly from current validator inflation, total SOL supply, and active validator stake across mainnet, then computes each corporate treasury's estimated annual native SOL staking yield cushion (explicitly noting pre-commission and excluding MEV) inside the dossier drawer and CSV export.
- Solana corporate treasury coverage: tracks all 24 Solana public treasury companies (`22` active, `2` exited; `8` cost-disclosed accounting for `29.1%` of tracked SOL holdings, `14` undisclosed) alongside Bitcoin and Ethereum benchmarks, and exposes live `/api/embed/solana/card.svg?shock=<pct>` graphics stamped with the current Solana Epoch.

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

Run syntax checks, TypeScript checks, bundle verification, and automated tests:

```bash
npm run check
npm test
```

## API routes

- `GET /api/health`: Service status, Solana RPC flag, cache counters, and attribution metadata.
- `GET /api/overview`: Cross-asset summary across Solana, Bitcoin, and Ethereum public treasuries plus Solana on-chain snapshot.
- `GET /api/treasuries/:coin?shock=-30`: Full stress-test JSON report (`solana`, `bitcoin`, or `ethereum`; shock clamped to `[-90, 300]`).
- `GET /api/treasuries/:coin/export.csv?shock=-30`: Numeric-preserving, formula-safe CSV dataset with attribution column.
- `GET /api/entity/:entityId?coin=solana`: Time-series 365-day holding chart and primary disclosure filings for a single company.
- `GET /api/embed/:coin/card.svg?shock=-30`: Standalone 800x430 SVG research card served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *`, stamped with upstream data fetch time and clickable CoinGecko attribution.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api) and Solana Mainnet RPC. Licensed under the MIT License.
