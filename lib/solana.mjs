// Live Solana Mainnet RPC client for on-chain circulating supply, epoch, validator inflation, and activated stake.

import {
  DEFAULT_MAX_STALE_MS,
  SOLANA_SNAPSHOT_KEY,
  persistSnapshot,
  readSolanaDiskSnapshot,
} from './coingecko.mjs';

function getRpcEndpoints() {
  const primary = (process.env.SOLANA_RPC_PRIMARY || 'https://api.mainnet-beta.solana.com').trim();
  const fallback = (process.env.SOLANA_RPC_FALLBACK || 'https://solana-rpc.publicnode.com').trim();
  return [...new Set([primary, fallback].filter(Boolean))];
}

const CACHE_TTL_MS = 300_000;
const STALE_WARN_MS = Math.max(CACHE_TTL_MS * 4, 900_000);
const FALLBACK_DELAY_MS = 1_500;
const RETRY_COOLDOWN_MS = 15_000;
const RPC_METHODS = 'getSupply + getEpochInfo + getInflationRate + getVoteAccounts';
let cachedSnapshot = readSolanaDiskSnapshot();
let inFlight = null;
let lastFailure = null;
let fetchImpl = fetch;

export function resetSolanaCacheForTests({ fetchImpl: replacement = fetch, hydrate = false } = {}) {
  fetchImpl = replacement;
  cachedSnapshot = hydrate ? readSolanaDiskSnapshot() : null;
  inFlight = null;
  lastFailure = null;
}

async function rpcCall(requestFetch, url, signal, method, params = [], timeoutMs = 5_000) {
  const res = await requestFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status} on ${method}`);
  const json = await res.json();
  if (json.error || json.result == null) throw new Error(`Solana RPC invalid result on ${method}`);
  return json.result;
}

async function fetchRpcData(requestFetch, url, controller) {
  const { signal } = controller;
  try {
    const [supply, epochInfo, inflation, voteAccounts] = await Promise.all([
      rpcCall(requestFetch, url, signal, 'getSupply', [{ excludeNonCirculatingAccountsList: true }], 12_000),
      rpcCall(requestFetch, url, signal, 'getEpochInfo', [], 5_000),
      rpcCall(requestFetch, url, signal, 'getInflationRate', [], 5_000),
      rpcCall(requestFetch, url, signal, 'getVoteAccounts', [{ keepUnstakedDelinquents: false }], 7_000),
    ]);

    const totalSol = Number(supply?.value?.total || 0) / 1e9;
    const circulatingSol = Number(supply?.value?.circulating || 0) / 1e9;
    const nonCirculatingSol = Number(supply?.value?.nonCirculating || 0) / 1e9;
    const slot = Number(supply?.context?.slot || epochInfo?.absoluteSlot || 0);
    const epoch = Number(epochInfo?.epoch || 0);
    const validatorInflationRate = Number(inflation?.validator || 0);
    const totalInflationRate = Number(inflation?.total || 0);
    const activeValidators = voteAccounts.current;
    const delinquentValidators = voteAccounts.delinquent;
    if (!(circulatingSol > 0 && totalSol >= circulatingSol) ||
        !Array.isArray(activeValidators) || !Array.isArray(delinquentValidators)) {
      throw new Error('Solana RPC incomplete snapshot');
    }
    const stakedLamports = [...activeValidators, ...delinquentValidators].reduce(
      (sum, v) => sum + Number(v.activatedStake || 0),
      0,
    );
    const stakedSol = stakedLamports / 1e9;
    const stakedRatioPct = Number(((stakedSol / totalSol) * 100).toFixed(2));
    const grossStakingAprPct =
      stakedSol > 0 && validatorInflationRate > 0
        ? Number((((validatorInflationRate * totalSol) / stakedSol) * 100).toFixed(2))
        : null;

    return {
      slot,
      epoch,
      totalSol: Math.round(totalSol),
      circulatingSol: Math.round(circulatingSol),
      nonCirculatingSol: Math.round(nonCirculatingSol),
      stakedSol: Math.round(stakedSol),
      stakedRatioPct,
      activeValidatorCount: activeValidators.length,
      validatorInflationPct: Number((validatorInflationRate * 100).toFixed(2)),
      totalInflationPct: Number((totalInflationRate * 100).toFixed(2)),
      grossStakingAprPct,
    };
  } catch (err) {
    controller.abort();
    throw err;
  }
}

async function fetchFirstRpcSnapshot(requestFetch) {
  const [primary, fallback] = getRpcEndpoints();
  if (!primary) throw new Error('No Solana RPC endpoint configured');
  const primaryController = new AbortController();
  const primaryRequest = fetchRpcData(requestFetch, primary, primaryController);
  if (!fallback) return primaryRequest;

  const fallbackController = new AbortController();
  let timer;
  const startFallback = new Promise((resolve) => {
    timer = setTimeout(resolve, FALLBACK_DELAY_MS);
    void primaryRequest.catch(() => resolve());
  });
  const fallbackRequest = startFallback.then(() => fetchRpcData(requestFetch, fallback, fallbackController));
  try {
    const { data, loser } = await Promise.any([
      primaryRequest.then((data) => ({ data, loser: fallbackController })),
      fallbackRequest.then((data) => ({ data, loser: primaryController })),
    ]);
    loser.abort();
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function snapshotResult(entry, rpcStatus, { cached = false, latencyMs = 0, revalidating = false, staleReason } = {}) {
  const status = rpcStatus === 'warming' ? 202 : rpcStatus === 'degraded' ? 503 : 200;
  return {
    data: entry?.data ?? null,
    rpcStatus,
    ...(rpcStatus === 'degraded' ? { error: 'Solana RPC unavailable' } : {}),
    proof: {
      provider: 'Solana Mainnet RPC',
      endpoint: RPC_METHODS,
      status,
      latencyMs,
      cached,
      fetchedAt: new Date(entry?.fetchedAtMs ?? Date.now()).toISOString(),
      rpcStatus,
      ...(status !== 200 ? { degraded: true } : {}),
      ...(staleReason ? { staleFallback: true, staleReason } : {}),
      ...(revalidating ? { revalidating: true } : {}),
    },
  };
}

function usableSnapshot(now = Date.now()) {
  return cachedSnapshot && now - cachedSnapshot.fetchedAtMs <= DEFAULT_MAX_STALE_MS ? cachedSnapshot : null;
}

function refreshSnapshot() {
  if (inFlight) return inFlight;
  const started = Date.now();
  const request = fetchFirstRpcSnapshot(fetchImpl).then((data) => {
    const fetchedAtMs = Date.now();
    const entry = {
      data: { ...data, fetchedAt: new Date(fetchedAtMs).toISOString() },
      fetchedAtMs,
      expiresAt: fetchedAtMs + CACHE_TTL_MS,
    };
    if (inFlight === request) {
      cachedSnapshot = entry;
      lastFailure = null;
      persistSnapshot(SOLANA_SNAPSHOT_KEY, entry);
    }
    return snapshotResult(entry, 'ok', { latencyMs: fetchedAtMs - started });
  }).catch(() => {
    const failedAt = Date.now();
    const latencyMs = failedAt - started;
    if (inFlight !== request) return snapshotResult(null, 'degraded', { latencyMs });
    lastFailure = { failedAt, latencyMs };
    const hit = usableSnapshot(failedAt);
    return hit
      ? snapshotResult(hit, 'stale', { cached: true, latencyMs, staleReason: 'refresh_failed' })
      : snapshotResult(null, 'degraded', { latencyMs });
  }).finally(() => {
    if (inFlight === request) inFlight = null;
  });
  inFlight = request;
  return request;
}

export async function fetchSolanaNetworkSnapshot({ forceRefresh = false, maxWaitMs = null } = {}) {
  const started = Date.now();
  const hit = usableSnapshot(started);
  const recentFailure = lastFailure && started - lastFailure.failedAt < RETRY_COOLDOWN_MS;
  if (!forceRefresh && hit) {
    const age = started - hit.fetchedAtMs;
    const expired = hit.expiresAt <= started;
    const staleReason = lastFailure
      ? 'refresh_failed'
      : age > STALE_WARN_MS
        ? 'age_threshold_exceeded'
        : null;
    if ((expired || staleReason) && !recentFailure) void refreshSnapshot();
    return snapshotResult(hit, staleReason ? 'stale' : 'ok', {
      cached: true, staleReason, revalidating: Boolean(inFlight),
    });
  }
  if (!forceRefresh && recentFailure && !inFlight) {
    return snapshotResult(null, 'degraded', { latencyMs: lastFailure.latencyMs });
  }

  const pending = refreshSnapshot();
  if (hit || !Number.isFinite(maxWaitMs)) return pending;
  if (maxWaitMs <= 0) return snapshotResult(null, 'warming', { revalidating: true });

  let timer;
  try {
    return await Promise.race([
      pending,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(snapshotResult(null, 'warming', {
          latencyMs: Date.now() - started,
          revalidating: true,
        })), maxWaitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
