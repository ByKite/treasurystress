# TreasuryStress

TreasuryStress is an editorial research desk and embeddable live chart server for public company crypto treasuries. It pairs CoinGecko's public treasury snapshot, entity directory, and filing timelines with live Solana Mainnet RPC supply and validator staking data.

- Live app: https://treasurystress.thecode.blog
- Live external embed sample (public GitHub Gist): https://gist.github.com/ByKite/b47293001efd3fdc727ab0de2a520855
- Scenario deep link (+100% SOL shock): https://treasurystress.thecode.blog/?coin=solana&shock=100
- Company dossier deep link (Forward Industries): https://treasurystress.thecode.blog/?coin=solana&shock=0&company=forward-industries
- Live Solana SVG stress card (+100%): https://treasurystress.thecode.blog/api/embed/solana/card.svg?shock=100
- Interactive iframe widget: https://treasurystress.thecode.blog/embed/solana?shock=100
- Health check: https://treasurystress.thecode.blog/api/health

![Solana Public Treasury Stress Test (+100% Shock)](https://treasurystress.thecode.blog/api/embed/solana/card.svg?shock=100)

*The chart above is served live from `/api/embed/solana/card.svg?shock=100` and updates automatically on load. See a full signed-out external publication using two live cards in the [public GitHub Gist research note](https://gist.github.com/ByKite/b47293001efd3fdc727ab0de2a520855).*

## What it does

Public equity trackers usually list how many coins a listed company holds and stop there. They rarely show how many cost-disclosed firms sit below entry cost, what share of Solana's live circulating supply corporate treasuries hold, or what happens if spot prices move sharply.

TreasuryStress pulls CoinGecko's corporate treasury snapshot, Bloomberg FIGI entity identifiers, 365-day accumulation curves, and primary filing links, combines them with live Solana Mainnet RPC circulating supply and validator staking metrics, and models price shocks across `-70%` to `+150%` on the workbench slider (and `-90%` to `+300%` via the API, SVG card, and iframe routes).

1. Stress-test all 24 public Solana treasuries (plus 181 Bitcoin and 35 Ethereum treasuries with incremental pagination) using live spot prices, quick presets (`-50%`, `-25%`, `Spot`, `+50%`, `+100%`), a continuous slider (`-70%` to `+150%`), or shareable scenario deep links (`/?coin=solana&shock=100&company=forward-industries`).
2. Isolate companies into three explicit disclosure states (`ACTIVE_DISCLOSED`, `ACTIVE_UNDISCLOSED`, and `EXITED` with zero remaining holdings) so undisclosed entry prices are never treated as `$0` and exited companies never distort underwater counts.
3. Click any company row, such as Forward Industries (`FWDI.US`, `8,727,694 SOL`), to open its filing dossier with a time-scaled 365-day accumulation step chart, primary press release and SEC filing links, and a hypothetical Solana staking yield benchmark.
4. Embed live server-rendered SVG cards or interactive HTML `<iframe>` widgets using verified formats (GitHub Markdown / Gist, HTML `<img>`, and HTML `<iframe>`), copy a direct scenario link, or export a numeric-preserving, formula-safe CSV dataset.

![TreasuryStress +100% SOL Shock View](docs/desktop-stress-100.png)

![Forward Industries Filing Dossier](docs/desktop-dossier.png)

![Embed & Share Live Chart Drawer](docs/desktop-embed.png)

![Signed-Out External GitHub Gist Live SVG Embed](docs/desktop-gist-embed.png)

## Data provenance and modeling boundaries

Spot prices and Solana Mainnet supply and staking state are fetched live. Corporate holdings and entry cost basis come from CoinGecko's corporate treasury snapshot, where each company's latest SEC filing or press release has its own reporting date. A fresh fetch timestamp on a chart reflects when TreasuryStress queried upstream APIs, not when a company last filed a disclosure.

In the CoinGecko Solana snapshot, 8 of 22 active firms disclose entry cost basis (representing 29.1% of tracked corporate SOL), while 14 active firms do not disclose entry cost and 2 firms have exited. Underwater counts and weighted average cost figures apply strictly to the cost-disclosed subset.

Dossier and CSV staking yield estimates represent a hypothetical annual gross protocol yield assuming 100% of tracked SOL holdings are staked at Solana's live protocol APR (derived from validator inflation, total supply, and active stake, before validator commission and excluding MEV). They serve as a benchmark, not a measure of actual company staking ratios or expected revenue.

## How CoinGecko API is used

All CoinGecko requests execute on the Node.js and Hono backend (`lib/coingecko.mjs`). The browser never receives `COINGECKO_API_KEY`. On boot, `server.mjs` warms Solana, Bitcoin, and Ethereum spot and treasury snapshots plus Solana Mainnet RPC metrics, then maintains them with 90-second stale-while-revalidate (SWR) background refreshes and in-flight request deduplication.

| CoinGecko Endpoint | Purpose in TreasuryStress |
| --- | --- |
| `/companies/public_treasury/{solana\|bitcoin\|ethereum}` | Loads the corporate treasury snapshot (holdings, reported entry cost basis, and reported share figures). |
| `/entities/list?entity_type=company&per_page=250&page=1` | Maps ticker symbols and company names to CoinGecko entity IDs and Bloomberg FIGI identifiers. |
| `/simple/price` | Fetches live USD spot prices and 24-hour moves for SOL, BTC, and ETH to drive the shock simulator. |
| `/public_treasury/{entityId}/transaction_history` | Populates each company dossier with dated buy and sell filings and primary source URLs. |
| `/public_treasury/{entityId}/{coinId}/holding_chart?days=365` | Powers the true time-scaled 365-day accumulation step chart in the dossier drawer. |

Continuity for published embeds: snapshots persist atomically to disk (`SNAPSHOT_CACHE_PATH`) with a configurable stale ceiling (`COINGECKO_MAX_STALE_MS`, default 7 days). If an upstream API fails, times out, or hits a quota limit, embedded SVG cards keep rendering the last persisted snapshot with a claret `STALE` timestamp instead of returning a broken 502 image. Core spot, treasury, and SVG card routes also support `COINGECKO_TIER=demo` as a fallback when an Analyst key is not configured (while Analyst tier unlocks filing histories and 365-day holding charts).

Every screen, API response, embedded iframe, CSV export, and standalone SVG card carries `Data by CoinGecko API` attribution with clickable links to CoinGecko API.

## How Solana is used

TreasuryStress queries Solana Mainnet RPC directly (`lib/solana.mjs`, using `api.mainnet-beta.solana.com` with staggered failover to `solana-rpc.publicnode.com`) and feeds live chain state into the corporate treasury model:

- Live circulating supply denominator (`getSupply`): measures each corporate SOL treasury's exact share of live circulating SOL (`18,822,495 SOL` against live circulating supply, stamped with Slot and Epoch) rather than relying only on static supply figures.
- Live protocol gross staking APR (`getEpochInfo`, `getInflationRate`, `getVoteAccounts`): computes Solana's current gross protocol APR from live validator inflation, total SOL supply, and active validator stake (with `keepUnstakedDelinquents: false`), then applies it to compute the hypothetical 100%-staked annual yield cushion (pre-commission, excluding MEV) in the dossier drawer and CSV export.
- Non-blocking cold resilience: if Solana RPC is still warming up on a cold boot or temporarily degraded, `/api/treasuries/solana` returns the CoinGecko stress report immediately with an explicit `rpcStatus` (`warming` or `degraded`) while completing RPC warmup in the background so slow RPC calls never block first paint.

## Verified embed formats

Only formats tested end-to-end in signed-out browsers are exposed in the `Embed & Share Live Chart` drawer:

- Shareable scenario deep links (`https://treasurystress.thecode.blog/?coin=solana&shock=100` and optional `&company=<entityId>`).
- GitHub Markdown and Gist live SVG embeds (`![Solana Public Treasury Stress Test](https://treasurystress.thecode.blog/api/embed/solana/card.svg?shock=100)`), verified signed-out in the [public GitHub Gist note](https://gist.github.com/ByKite/b47293001efd3fdc727ab0de2a520855).
- HTML `<img>` embeds pointing directly to `/api/embed/:coin/card.svg?shock=<pct>`.
- Interactive HTML `<iframe>` widgets pointing to `/embed/:coin?shock=<pct>`.

## Local setup

Requirements: Node.js 22+ and a CoinGecko API key (`pro` / Analyst tier recommended for company filing histories and 365-day holding charts; `demo` tier supported via `COINGECKO_TIER=demo`).

```bash
git clone https://github.com/ByKite/treasurystress.git
cd treasurystress
npm install
cp .env.example .env
# Set COINGECKO_API_KEY in .env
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

Run type checks, production build, syntax checks, and all 9 automated tests:

```bash
npm run check
npm test
```

## API routes

- `GET /api/health`: Service version (`1.2.0`), startup warmup status, snapshot continuity policy, CoinGecko cache stats, and attribution metadata.
- `GET /api/overview`: Cross-asset summary across Solana, Bitcoin, and Ethereum public treasuries plus live Solana RPC metrics.
- `GET /api/treasuries/:coin?shock=100`: Full stress-test JSON report (`solana`, `bitcoin`, or `ethereum`; shock clamped to `[-90, 300]`) with `rpcStatus`, `disclosureNote`, `stakingAssumption`, and `embed.shareUrl`.
- `GET /api/treasuries/:coin/export.csv?shock=100`: Numeric-preserving, formula-safe CSV dataset with explicit staking assumption headers and CoinGecko + Solana RPC attribution.
- `GET /api/entity/:entityId?coin=solana`: Time-series 365-day holding chart and primary disclosure filings for a single company.
- `GET /api/embed/:coin/card.svg?shock=100`: Standalone 800x430 SVG research card served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *`, `Cache-Control: public, max-age=120, stale-while-revalidate=300`, fetch timestamp (or claret `STALE` stamp on fallback), and clickable CoinGecko attribution.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api) (corporate treasury snapshot; filing dates vary) and Solana Mainnet RPC. Licensed under the MIT License.
