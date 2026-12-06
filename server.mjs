import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ATTRIBUTION,
  ATTRIBUTION_URL,
  ENTITY_ID_RE,
  SUPPORTED_COINS,
  fetchEntityDirectory,
  fetchEntityDossier,
  fetchPublicTreasury,
  fetchSpotPrices,
  getCoinGeckoHealth,
} from './lib/coingecko.mjs';
import { renderEmbedSvgCard } from './lib/embedSvg.mjs';
import { fetchSolanaNetworkSnapshot } from './lib/solana.mjs';
import { buildTreasuryCsv, buildTreasuryStressReport, clampShockPct } from './lib/stress.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
const startedAt = Date.now();

function normalizeCoin(raw) {
  const low = String(raw || 'solana').toLowerCase();
  return SUPPORTED_COINS[low] ? low : null;
}

async function computeReport(coinId, shockPct, { forceRefresh = false } = {}) {
  const [treasuryRes, spotRes, dirRes, solRpcRes] = await Promise.all([
    fetchPublicTreasury(coinId, { forceRefresh }),
    fetchSpotPrices({ forceRefresh }),
    fetchEntityDirectory({ forceRefresh: false }),
    coinId === 'solana' ? fetchSolanaNetworkSnapshot({ forceRefresh }) : Promise.resolve(null),
  ]);

  const spot = spotRes.prices[coinId] || { usd: null, change24hPct: null };
  const report = buildTreasuryStressReport({
    coinId,
    treasuryData: treasuryRes.data,
    spotPriceUsd: spot.usd,
    change24hPct: spot.change24hPct,
    entitiesBySymbol: dirRes.bySymbol,
    entitiesByName: dirRes.byName,
    solanaOnchain: solRpcRes?.data || null,
    shockPct,
  });

  const baseUrl = (process.env.PUBLIC_BASE_URL || 'https://treasurystress.thecode.blog').replace(/\/$/, '');
  const shockQuery = report.shockPct !== 0 ? `?shock=${report.shockPct}` : '';

  const proofs = [treasuryRes.proof, spotRes.proof, dirRes.proof];
  if (solRpcRes?.proof) proofs.push(solRpcRes.proof);

  // Use actual upstream fetch time of primary market/treasury data (not response generation time)
  const freshProofTimes = [treasuryRes.proof?.fetchedAt, spotRes.proof?.fetchedAt]
    .filter(Boolean)
    .sort();
  const dataFetchedAt = freshProofTimes[0] || new Date().toISOString();
  const anyStale = proofs.some((p) => Boolean(p?.staleFallback));

  return {
    ...report,
    embed: {
      svgUrl: `${baseUrl}/api/embed/${coinId}/card.svg${shockQuery}`,
      iframeUrl: `${baseUrl}/embed/${coinId}${shockQuery}`,
      csvUrl: `${baseUrl}/api/treasuries/${coinId}/export.csv${shockQuery}`,
    },
    meta: {
      generatedAt: new Date().toISOString(),
      dataFetchedAt,
      anyStale,
      proofs,
    },
  };
}

export function createApp() {
  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    const reqPath = c.req.path;
    if (reqPath.startsWith('/embed/')) {
      c.header('Content-Security-Policy', 'frame-ancestors *');
    } else if (!reqPath.startsWith('/api/')) {
      c.header('X-Frame-Options', 'SAMEORIGIN');
    }
  });

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'treasurystress-analytics',
      version: '1.1.0',
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      supportedAssets: Object.keys(SUPPORTED_COINS),
      solanaRpcEnabled: true,
      coingecko: getCoinGeckoHealth(),
      attribution: ATTRIBUTION,
      attributionUrl: ATTRIBUTION_URL,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/overview', async (c) => {
    try {
      const [sol, btc, eth, spot, solRpc] = await Promise.all([
        fetchPublicTreasury('solana'),
        fetchPublicTreasury('bitcoin'),
        fetchPublicTreasury('ethereum'),
        fetchSpotPrices(),
        fetchSolanaNetworkSnapshot(),
      ]);
      return c.json({
        assets: [
          {
            id: 'solana',
            symbol: 'SOL',
            name: 'Solana',
            spotUsd: spot.prices.solana?.usd ?? null,
            change24hPct: spot.prices.solana?.change24hPct ?? null,
            companyCount: sol.data?.companies?.length || 0,
            totalHoldings: Number(sol.data?.total_holdings || 0),
            totalValueUsd: Number(sol.data?.total_value_usd || 0),
            supplyDominancePct: Number(sol.data?.market_cap_dominance || 0),
            solanaOnchain: solRpc?.data || null,
          },
          {
            id: 'bitcoin',
            symbol: 'BTC',
            name: 'Bitcoin',
            spotUsd: spot.prices.bitcoin?.usd ?? null,
            change24hPct: spot.prices.bitcoin?.change24hPct ?? null,
            companyCount: btc.data?.companies?.length || 0,
            totalHoldings: Number(btc.data?.total_holdings || 0),
            totalValueUsd: Number(btc.data?.total_value_usd || 0),
            supplyDominancePct: Number(btc.data?.market_cap_dominance || 0),
          },
          {
            id: 'ethereum',
            symbol: 'ETH',
            name: 'Ethereum',
            spotUsd: spot.prices.ethereum?.usd ?? null,
            change24hPct: spot.prices.ethereum?.change24hPct ?? null,
            companyCount: eth.data?.companies?.length || 0,
            totalHoldings: Number(eth.data?.total_holdings || 0),
            totalValueUsd: Number(eth.data?.total_value_usd || 0),
            supplyDominancePct: Number(eth.data?.market_cap_dominance || 0),
          },
        ],
        attribution: ATTRIBUTION,
        attributionUrl: ATTRIBUTION_URL,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Unable to load overview' }, 502);
    }
  });

  app.get('/api/treasuries/:coin', async (c) => {
    const coinId = normalizeCoin(c.req.param('coin'));
    if (!coinId) {
      return c.json({ error: 'Unsupported asset. Use solana, bitcoin, or ethereum.' }, 400);
    }
    const shockPct = clampShockPct(c.req.query('shock') ?? 0);
    const forceRefresh = c.req.query('refresh') === '1';

    try {
      const report = await computeReport(coinId, shockPct, { forceRefresh });
      return c.json(report);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Treasury data unavailable' }, 502);
    }
  });

  app.get('/api/treasuries/:coin/export.csv', async (c) => {
    const coinId = normalizeCoin(c.req.param('coin'));
    if (!coinId) {
      return c.json({ error: 'Unsupported asset. Use solana, bitcoin, or ethereum.' }, 400);
    }
    const shockPct = clampShockPct(c.req.query('shock') ?? 0);

    try {
      const report = await computeReport(coinId, shockPct);
      const csv = buildTreasuryCsv(report);
      const filename = `treasurystress-${coinId}-shock${shockPct >= 0 ? `plus${shockPct}` : shockPct}.csv`;
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'CSV export failed' }, 502);
    }
  });

  app.get('/api/entity/:entityId', async (c) => {
    const entityId = c.req.param('entityId').trim().toLowerCase();
    const coinId = normalizeCoin(c.req.query('coin') || 'solana');
    if (!ENTITY_ID_RE.test(entityId)) {
      return c.json({ error: 'Invalid entity identifier.' }, 400);
    }
    if (!coinId) {
      return c.json({ error: 'Unsupported coin query parameter.' }, 400);
    }
    try {
      const dossier = await fetchEntityDossier(entityId, coinId);
      return c.json({
        ...dossier,
        attribution: ATTRIBUTION,
        attributionUrl: ATTRIBUTION_URL,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Entity dossier unavailable' }, 502);
    }
  });

  app.get('/api/embed/:coin/card.svg', async (c) => {
    const coinId = normalizeCoin(c.req.param('coin'));
    if (!coinId) {
      return c.text('Unsupported asset', 400);
    }
    const shockPct = clampShockPct(c.req.query('shock') ?? 0);
    try {
      const report = await computeReport(coinId, shockPct);
      const svg = renderEmbedSvgCard(report, report.meta.dataFetchedAt, {
        anyStale: report.meta.anyStale,
      });
      return new Response(svg, {
        status: 200,
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=120',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *",
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return c.text(err instanceof Error ? err.message : 'SVG render failed', 502);
    }
  });

  if (existsSync(distDir)) {
    app.use('/assets/*', serveStatic({ root: './dist' }));
    app.use('/favicon.svg', serveStatic({ root: './dist' }));
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'Not found' }, 404);
      }
      const html = readFileSync(indexHtmlPath, 'utf8');
      return c.html(html);
    });
  }

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8444);
  const app = createApp();
  serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
    console.log(`[treasurystress] listening on http://0.0.0.0:${info.port}`);
  });
}
