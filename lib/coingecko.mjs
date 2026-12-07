// Server-side CoinGecko Analyst API client for public company crypto treasuries, SEC filings, and holding history.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const ATTRIBUTION = 'Data by CoinGecko API';
export const ATTRIBUTION_URL = 'https://www.coingecko.com/en/api';

export const SUPPORTED_COINS = {
  solana: { id: 'solana', symbol: 'SOL', name: 'Solana' },
  bitcoin: { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  ethereum: { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
};

export const ENTITY_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

const MAX_CACHE_ENTRIES = 220;
const MIN_REFRESH_COOLDOWN_MS = 15_000;
export const DEFAULT_MAX_STALE_MS = 604_800_000;
const SOFT_TTL_MS = { spot: 90_000, treasury: 240_000, directory: 3_600_000, dossier: 300_000 };
const SPOT_PATH = '/simple/price?ids=solana,bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true';
const DIRECTORY_PATH = '/entities/list?entity_type=company&per_page=250&page=1';
const CORE_PATHS = new Set([
  SPOT_PATH,
  DIRECTORY_PATH,
  ...Object.keys(SUPPORTED_COINS).map((id) => `/companies/public_treasury/${id}`),
]);
export const SOLANA_SNAPSHOT_KEY = 'solana-rpc';
const cache = new Map();
const inFlight = new Map();
let fetchImpl = fetch;
const stats = {
  liveCalls: 0,
  cacheHits: 0,
  errors: 0,
  lastCallAt: null,
  staleFallbackCount: 0,
};

function getApiConfig() {
  const apiKey = (process.env.COINGECKO_API_KEY || '').trim();
  const tier = (process.env.COINGECKO_TIER || 'pro').toLowerCase() === 'demo' ? 'demo' : 'pro';
  const baseUrl =
    tier === 'demo' ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3';
  const headerName = tier === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';
  return { apiKey, tier, baseUrl, headerName };
}

function snapshotPath() {
  const path = process.env.SNAPSHOT_CACHE_PATH?.trim() || '/tmp/treasurystress-snapshots.json';
  return path === 'none' ? null : path;
}

function maxStaleMs() {
  const configured = process.env.COINGECKO_MAX_STALE_MS?.trim();
  const value = Number(configured);
  return configured && Number.isSafeInteger(value) && value >= 0 ? value : DEFAULT_MAX_STALE_MS;
}

function readDiskSnapshots(path) {
  if (!path) return {};
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const entries = {};
    for (const key of [...CORE_PATHS, SOLANA_SNAPSHOT_KEY]) {
      const entry = raw?.[key];
      if (
        Number.isSafeInteger(entry?.fetchedAtMs) && entry.fetchedAtMs > 0 &&
        entry.fetchedAtMs <= Date.now() && entry.data && typeof entry.data === 'object'
      ) {
        entries[key] = { data: entry.data, fetchedAtMs: entry.fetchedAtMs };
      }
    }
    return entries;
  } catch {
    return {};
  }
}

export function readSolanaDiskSnapshot() {
  const entry = readDiskSnapshots(snapshotPath())[SOLANA_SNAPSHOT_KEY];
  return entry ? { ...entry, expiresAt: 0 } : null;
}

export function persistSnapshot(key, { data, fetchedAtMs }) {
  const path = snapshotPath();
  if (!path || (!CORE_PATHS.has(key) && key !== SOLANA_SNAPSHOT_KEY)) return;

  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    // Replacing one shared file preserves both providers' latest snapshots in this process.
    const entries = readDiskSnapshots(path);
    entries[key] = { data, fetchedAtMs };
    const serialized = JSON.stringify(entries);
    const { apiKey } = getApiConfig();
    if (apiKey && serialized.includes(JSON.stringify(apiKey).slice(1, -1))) return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temporary, serialized, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } catch {
    // Disk persistence is best effort; the in-memory snapshot remains usable.
    try { rmSync(temporary, { force: true }); } catch {}
  }
}

function hydrateCache() {
  const snapshots = readDiskSnapshots(snapshotPath());
  const now = Date.now();
  const ceiling = maxStaleMs();
  for (const path of CORE_PATHS) {
    const entry = snapshots[path];
    if (entry && now - entry.fetchedAtMs <= ceiling) cache.set(path, { ...entry, expiresAt: 0 });
  }
}

hydrateCache();

export function resetCoinGeckoCacheForTests({ fetchImpl: replacement = fetch, hydrate = false } = {}) {
  fetchImpl = replacement;
  cache.clear();
  inFlight.clear();
  Object.assign(stats, { liveCalls: 0, cacheHits: 0, errors: 0, lastCallAt: null, staleFallbackCount: 0 });
  if (hydrate) hydrateCache();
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
    inFlightCount: inFlight.size,
    staleFallbackCount: stats.staleFallbackCount,
    snapshotPolicy: {
      diskEnabled: Boolean(snapshotPath()),
      hydrateExpired: true,
      maxStaleMs: maxStaleMs(),
      softTtlMs: { ...SOFT_TTL_MS },
    },
  };
}

function setCacheBounded(key, entry) {
  cache.delete(key);
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, entry);
}

function refreshPath(path, hit, ttlMs) {
  const pending = inFlight.get(path);
  if (pending) return pending;
  const cfg = getApiConfig();
  const requestFetch = fetchImpl;
  const endpoint = path.split('?')[0];
  const headers = { Accept: 'application/json' };
  if (cfg.apiKey) headers[cfg.headerName] = cfg.apiKey;

  const started = Date.now();
  stats.liveCalls += 1;
  stats.lastCallAt = new Date(started).toISOString();
  const request = Promise.resolve().then(async () => {
    const res = await requestFetch(`${cfg.baseUrl}${path}`, {
      headers,
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status} for ${endpoint}`);
    const data = await res.json();
    const fetchedAtMs = Date.now();
    if (inFlight.get(path) === request) {
      const entry = { data, fetchedAtMs, expiresAt: fetchedAtMs + ttlMs };
      setCacheBounded(path, entry);
      persistSnapshot(path, entry);
    }
    return {
      data,
      proof: {
        provider: 'CoinGecko Analyst API',
        endpoint,
        status: res.status,
        latencyMs: fetchedAtMs - started,
        cached: false,
        fetchedAt: new Date(fetchedAtMs).toISOString(),
      },
    };
  }).catch((err) => {
    if (inFlight.get(path) === request) {
      stats.errors += 1;
      if (hit) hit.refreshFailedAtMs = Date.now();
    }
    throw err;
  }).finally(() => {
    if (inFlight.get(path) === request) inFlight.delete(path);
  });
  inFlight.set(path, request);
  if (hit) void request.catch(() => {});
  return request;
}

function cachedResult(path, hit, ttlMs, failedRequestLatencyMs = 0) {
  const age = Date.now() - hit.fetchedAtMs;
  const refreshFailed = hit.refreshFailedAtMs >= hit.fetchedAtMs;
  const staleReason = refreshFailed
    ? 'refresh_failed'
    : age > Math.max(ttlMs * 4, 900_000) ? 'age_threshold_exceeded' : null;
  const proof = {
    provider: staleReason ? 'CoinGecko Analyst API' : 'CoinGecko API',
    endpoint: path.split('?')[0],
    status: 200,
    latencyMs: failedRequestLatencyMs,
    cached: true,
    fetchedAt: new Date(hit.fetchedAtMs).toISOString(),
  };
  if (staleReason) {
    proof.staleFallback = true;
    proof.staleReason = staleReason;
    stats.staleFallbackCount += 1;
  }
  if (inFlight.has(path)) proof.revalidating = true;
  stats.cacheHits += 1;
  return { data: hit.data, proof };
}

async function cgFetchJson(path, { ttlMs, forceRefresh = false }) {
  const hit = cache.get(path);
  const now = Date.now();
  const age = hit ? now - hit.fetchedAtMs : Infinity;
  const ceiling = maxStaleMs();
  const usable = age <= ceiling;
  if (usable && hit.expiresAt > now && (!forceRefresh || age < MIN_REFRESH_COOLDOWN_MS)) {
    return cachedResult(path, hit, ttlMs);
  }
  const pending = refreshPath(path, hit, ttlMs);
  if (usable && !forceRefresh) return cachedResult(path, hit, ttlMs);
  try {
    return await pending;
  } catch (err) {
    if (hit && Date.now() - hit.fetchedAtMs <= ceiling) {
      return cachedResult(path, hit, ttlMs, Date.now() - now);
    }
    throw err;
  }
}

export async function fetchSpotPrices({ forceRefresh = false } = {}) {
  const res = await cgFetchJson(
    SPOT_PATH,
    { ttlMs: SOFT_TTL_MS.spot, forceRefresh },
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
  if (!Object.hasOwn(SUPPORTED_COINS, coinId)) {
    throw new Error(`Unsupported treasury asset: ${coinId}`);
  }
  return cgFetchJson(`/companies/public_treasury/${coinId}`, {
    ttlMs: SOFT_TTL_MS.treasury,
    forceRefresh,
  });
}

export async function fetchEntityDirectory({ forceRefresh = false } = {}) {
  const res = await cgFetchJson(DIRECTORY_PATH, {
    ttlMs: SOFT_TTL_MS.directory,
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
  if (!Object.hasOwn(SUPPORTED_COINS, coinId)) {
    throw new Error(`Unsupported asset: ${coinId}`);
  }

  const [txRes, chartRes] = await Promise.allSettled([
    cgFetchJson(`/public_treasury/${entityId}/transaction_history`, { ttlMs: SOFT_TTL_MS.dossier }),
    cgFetchJson(`/public_treasury/${entityId}/${coinId}/holding_chart?days=365`, { ttlMs: SOFT_TTL_MS.dossier }),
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
