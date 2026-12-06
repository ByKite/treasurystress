// Server-side CoinGecko Analyst API client for public company crypto treasuries, SEC filings, and holding history.

export const ATTRIBUTION = 'Data by CoinGecko API';
export const ATTRIBUTION_URL = 'https://www.coingecko.com/en/api';

export const SUPPORTED_COINS = {
  solana: { id: 'solana', symbol: 'SOL', name: 'Solana' },
  bitcoin: { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  ethereum: { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
};

export const ENTITY_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

const MAX_CACHE_ENTRIES = 220;
const cache = new Map();

const stats = {
  liveCalls: 0,
  cacheHits: 0,
  errors: 0,
  lastCallAt: null,
};

function getApiConfig() {
  const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
  const tier = (process.env.COINGECKO_TIER || 'pro').toLowerCase() === 'demo' ? 'demo' : 'pro';
  const baseUrl =
    tier === 'demo' ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3';
  const headerName = tier === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';
  return { apiKey, tier, baseUrl, headerName };
}

export function getCoinGeckoHealth() {
  const cfg = getApiConfig();
  return {
    configured: Boolean(cfg.apiKey),
    tier: cfg.tier,
    cacheEntries: cache.size,
    liveCalls: stats.liveCalls,
    cacheHits: stats.cacheHits,
    errors: stats.errors,
    lastCallAt: stats.lastCallAt,
  };
}

function setCacheBounded(key, data, ttlMs) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  const now = Date.now();
  cache.set(key, {
    data,
    expiresAt: now + ttlMs,
    fetchedAtMs: now,
    fetchedAt: new Date(now).toISOString(),
  });
}

const MIN_REFRESH_COOLDOWN_MS = 15_000;

async function cgFetchJson(path, { ttlMs = 120_000, timeoutMs = 12_000, forceRefresh = false } = {}) {
  const cfg = getApiConfig();
  const hit = cache.get(path) || null;
  const now = Date.now();
  const refreshBlockedByCooldown = Boolean(forceRefresh && hit && now - hit.fetchedAtMs < MIN_REFRESH_COOLDOWN_MS);
  if (hit && hit.expiresAt > now && (!forceRefresh || refreshBlockedByCooldown)) {
    stats.cacheHits += 1;
    return {
      data: hit.data,
      proof: {
        provider: 'CoinGecko API',
        endpoint: path.split('?')[0],
        status: 200,
        latencyMs: 0,
        cached: true,
        fetchedAt: hit.fetchedAt,
      },
    };
  }

  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) {
    headers[cfg.headerName] = cfg.apiKey;
  }

  const started = Date.now();
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;
    stats.liveCalls += 1;
    stats.lastCallAt = new Date().toISOString();

    if (!res.ok) {
      stats.errors += 1;
      throw new Error(`CoinGecko HTTP ${res.status} for ${path.split('?')[0]}`);
    }
    const data = await res.json();
    setCacheBounded(path, data, ttlMs);
    return {
      data,
      proof: {
        provider: 'CoinGecko Analyst API',
        endpoint: path.split('?')[0],
        status: res.status,
        latencyMs,
        cached: false,
        fetchedAt: stats.lastCallAt,
      },
    };
  } catch (err) {
    stats.errors += 1;
    if (hit) {
      return {
        data: hit.data,
        proof: {
          provider: 'CoinGecko Analyst API',
          endpoint: path.split('?')[0],
          status: 200,
          latencyMs: Date.now() - started,
          cached: true,
          staleFallback: true,
          fetchedAt: hit.fetchedAt,
        },
      };
    }
    throw err;
  }
}

export async function fetchSpotPrices({ forceRefresh = false } = {}) {
  const res = await cgFetchJson(
    '/simple/price?ids=solana,bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true',
    { ttlMs: 60_000, forceRefresh },
  );
  const prices = {};
  for (const id of Object.keys(SUPPORTED_COINS)) {
    const row = res.data?.[id];
    prices[id] = {
      usd: Number(row?.usd || 0) || null,
      change24hPct:
        row?.usd_24h_change !== undefined && Number.isFinite(Number(row.usd_24h_change))
          ? Number(Number(row.usd_24h_change).toFixed(2))
          : null,
    };
  }
  return { prices, proof: res.proof };
}

export async function fetchPublicTreasury(coinId, { forceRefresh = false } = {}) {
  if (!SUPPORTED_COINS[coinId]) {
    throw new Error(`Unsupported treasury asset: ${coinId}`);
  }
  return cgFetchJson(`/companies/public_treasury/${coinId}`, {
    ttlMs: 120_000,
    forceRefresh,
  });
}

export async function fetchEntityDirectory({ forceRefresh = false } = {}) {
  const res = await cgFetchJson('/entities/list?entity_type=company&per_page=250&page=1', {
    ttlMs: 3_600_000,
    forceRefresh,
  });
  const list = Array.isArray(res.data) ? res.data : [];
  const bySymbol = new Map();
  const byName = new Map();
  for (const e of list) {
    if (!e?.id) continue;
    if (e.symbol) bySymbol.set(String(e.symbol).trim().toUpperCase(), e);
    if (e.name) byName.set(normalizeName(e.name), e);
  }
  return { list, bySymbol, byName, proof: res.proof };
}

export function normalizeName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function fetchEntityDossier(entityId, coinId) {
  if (!ENTITY_ID_RE.test(entityId)) {
    throw new Error('Invalid entity identifier');
  }
  if (!SUPPORTED_COINS[coinId]) {
    throw new Error(`Unsupported asset: ${coinId}`);
  }

  const [txRes, chartRes] = await Promise.allSettled([
    cgFetchJson(`/public_treasury/${entityId}/transaction_history`, { ttlMs: 300_000 }),
    cgFetchJson(`/public_treasury/${entityId}/${coinId}/holding_chart?days=365`, { ttlMs: 300_000 }),
  ]);

  if (txRes.status === 'rejected' && chartRes.status === 'rejected') {
    throw new Error('CoinGecko entity filing history is temporarily unavailable.');
  }

  const proofs = [];
  const transactions = [];
  if (txRes.status === 'fulfilled') {
    proofs.push(txRes.value.proof);
    const rawTxs = Array.isArray(txRes.value.data?.transactions) ? txRes.value.data.transactions : [];
    for (const t of rawTxs) {
      if (t.coin_id && t.coin_id !== coinId) continue;
      transactions.push({
        dateMs: Number(t.date || 0),
        dateIso: t.date ? new Date(Number(t.date)).toISOString().slice(0, 10) : null,
        coinId: t.coin_id || coinId,
        type: String(t.type || 'update').toLowerCase(),
        holdingNetChange: Number(t.holding_net_change || 0),
        transactionValueUsd: Number(t.transaction_value_usd || 0) || null,
        holdingBalance: Number(t.holding_balance || 0),
        averageEntryValueUsd: Number(t.average_entry_value_usd || 0) || null,
        sourceUrl: typeof t.source_url === 'string' && /^https?:\/\//i.test(t.source_url) ? t.source_url : null,
      });
    }
  }

  const holdingChart = [];
  if (chartRes.status === 'fulfilled') {
    proofs.push(chartRes.value.proof);
    const hSeries = Array.isArray(chartRes.value.data?.holdings) ? chartRes.value.data.holdings : [];
    const vSeries = Array.isArray(chartRes.value.data?.holding_value_in_usd)
      ? chartRes.value.data.holding_value_in_usd
      : [];
    const valByTs = new Map(vSeries.map(([ts, v]) => [Number(ts), Number(v)]));
    for (const [ts, qty] of hSeries) {
      const tsNum = Number(ts);
      holdingChart.push({
        ts: tsNum,
        date: new Date(tsNum).toISOString().slice(0, 10),
        holdings: Number(qty || 0),
        valueUsd: valByTs.has(tsNum) ? Number(valByTs.get(tsNum)) : null,
      });
    }
  }

  return {
    entityId,
    coinId,
    transactions,
    holdingChart,
    proofs,
  };
}
