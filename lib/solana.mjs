// Live Solana Mainnet RPC client for on-chain circulating supply, epoch, validator inflation, and activated stake.

function getRpcEndpoints() {
  const primary = (process.env.SOLANA_RPC_PRIMARY || 'https://api.mainnet-beta.solana.com').trim();
  const fallback = (process.env.SOLANA_RPC_FALLBACK || 'https://solana-rpc.publicnode.com').trim();
  return [...new Set([primary, fallback].filter(Boolean))];
}

let cachedSnapshot = null;
const CACHE_TTL_MS = 300_000;

async function rpcCall(url, method, params = [], timeoutMs = 8_000) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status} on ${method}`);
  const json = await res.json();
  if (json.error) throw new Error(`Solana RPC ${json.error.code}: ${json.error.message}`);
  return json.result;
}

export async function fetchSolanaNetworkSnapshot({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return {
      data: cachedSnapshot.data,
      proof: {
        ...cachedSnapshot.proof,
        cached: true,
        latencyMs: 0,
      },
    };
  }

  const endpoints = getRpcEndpoints();
  let lastErr = null;
  const started = Date.now();

  for (const url of endpoints) {
    try {
      const [supply, epochInfo, inflation, voteAccounts] = await Promise.all([
        rpcCall(url, 'getSupply', [{ excludeNonCirculatingAccountsList: true }]),
        rpcCall(url, 'getEpochInfo', []),
        rpcCall(url, 'getInflationRate', []),
        rpcCall(url, 'getVoteAccounts', [{ keepUnstakedDelinquents: false }], 10_000),
      ]);

      const totalSol = Number(supply?.value?.total || 0) / 1e9;
      const circulatingSol = Number(supply?.value?.circulating || 0) / 1e9;
      const nonCirculatingSol = Number(supply?.value?.nonCirculating || 0) / 1e9;
      const slot = Number(supply?.context?.slot || epochInfo?.absoluteSlot || 0);
      const epoch = Number(epochInfo?.epoch || 0);
      const validatorInflationRate = Number(inflation?.validator || 0);
      const totalInflationRate = Number(inflation?.total || 0);

      const activeValidators = Array.isArray(voteAccounts?.current) ? voteAccounts.current : [];
      const delinquentValidators = Array.isArray(voteAccounts?.delinquent) ? voteAccounts.delinquent : [];
      const stakedLamports = [...activeValidators, ...delinquentValidators].reduce(
        (sum, v) => sum + Number(v.activatedStake || 0),
        0,
      );
      const stakedSol = stakedLamports / 1e9;
      const stakedRatioPct = totalSol > 0 ? Number(((stakedSol / totalSol) * 100).toFixed(2)) : null;
      const grossStakingAprPct =
        stakedSol > 0 && validatorInflationRate > 0 && totalSol > 0
          ? Number((((validatorInflationRate * totalSol) / stakedSol) * 100).toFixed(2))
          : null;

      const fetchedAt = new Date().toISOString();
      const data = {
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
        fetchedAt,
      };
      const proof = {
        provider: 'Solana Mainnet RPC',
        endpoint: 'getSupply + getEpochInfo + getInflationRate + getVoteAccounts',
        status: 200,
        latencyMs: Date.now() - started,
        cached: false,
        fetchedAt,
      };

      cachedSnapshot = {
        data,
        proof,
        expiresAt: Date.now() + CACHE_TTL_MS,
      };
      return { data, proof };
    } catch (err) {
      lastErr = err;
    }
  }

  if (cachedSnapshot) {
    return {
      data: cachedSnapshot.data,
      proof: {
        ...cachedSnapshot.proof,
        cached: true,
        staleFallback: true,
        latencyMs: Date.now() - started,
      },
    };
  }

  return {
    data: null,
    error: lastErr instanceof Error ? lastErr.message : 'Solana RPC unavailable',
    proof: {
      provider: 'Solana Mainnet RPC',
      endpoint: 'getSupply + getEpochInfo + getInflationRate + getVoteAccounts',
      status: 503,
      latencyMs: Date.now() - started,
      cached: false,
      fetchedAt: new Date().toISOString(),
    },
  };
}
