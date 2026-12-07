import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchSpotPrices, getCoinGeckoHealth, resetCoinGeckoCacheForTests } from '../lib/coingecko.mjs';
import { fetchSolanaNetworkSnapshot, resetSolanaCacheForTests } from '../lib/solana.mjs';
import { buildTreasuryCsv, buildTreasuryStressReport, clampShockPct } from '../lib/stress.mjs';
import { renderEmbedSvgCard } from '../lib/embedSvg.mjs';
import { createApp } from '../server.mjs';

const STAKING_CSV_HEADER = 'Hypothetical Annual Gross Staking Yield (SOL, 100% Staked Assumed, Pre-Comm/Excl. MEV)';
const RPC_PRIMARY = 'https://primary.example';
const RPC_FALLBACK = 'https://fallback.example';
const rpcResults = {
  getSupply: { context: { slot: 123 }, value: { total: 1e12, circulating: 9e11, nonCirculating: 1e11 } },
  getEpochInfo: { epoch: 456 },
  getInflationRate: { validator: 0.03, total: 0.04 },
  getVoteAccounts: { current: [{ activatedStake: 6e11 }], delinquent: [] },
};

function setTestEnv(t, name, value) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

function mockRpc(t, fetchImpl) {
  setTestEnv(t, 'SOLANA_RPC_PRIMARY', RPC_PRIMARY);
  setTestEnv(t, 'SOLANA_RPC_FALLBACK', RPC_FALLBACK);
  resetSolanaCacheForTests({ fetchImpl });
  t.after(() => resetSolanaCacheForTests());
}

function rpcResponse(method) {
  return Response.json({ result: rpcResults[method] });
}

test('clampShockPct safely bounds stress inputs', () => {
  assert.equal(clampShockPct(-150), -90);
  assert.equal(clampShockPct(500), 300);
  assert.equal(clampShockPct('bad'), 0);
  assert.equal(clampShockPct(-30.4), -30);
});

test('buildTreasuryStressReport separates disclosed, undisclosed, and exited positions and computes Solana on-chain metrics', () => {
  const sampleData = {
    total_holdings: 1500,
    total_value_usd: 90_000,
    market_cap_dominance: 0.25,
    companies: [
      {
        name: 'Alpha Treasury',
        symbol: 'ALPH.US',
        country: 'US',
        total_holdings: 1000,
        total_entry_value_usd: 150_000,
        total_current_value_usd: 60_000,
        percentage_of_total_supply: 0.16,
      },
      {
        name: 'Beta Undisclosed',
        symbol: 'BETA.US',
        country: 'CA',
        total_holdings: 500,
        total_entry_value_usd: 0,
        total_current_value_usd: 30_000,
        percentage_of_total_supply: 0.09,
      },
      {
        name: 'Gamma Exited',
        symbol: 'GAMM.JP',
        country: 'JP',
        total_holdings: 0,
        total_entry_value_usd: 50_000,
        total_current_value_usd: 0,
        percentage_of_total_supply: 0,
      },
    ],
  };

  const solanaOnchain = {
    slot: 478053352,
    epoch: 1106,
    totalSol: 638_770_926,
    circulatingSol: 593_057_005,
    stakedSol: 416_118_878,
    stakedRatioPct: 65.14,
    activeValidatorCount: 638,
    validatorInflationPct: 3.53,
    grossStakingAprPct: 5.42,
  };

  const report = buildTreasuryStressReport({
    coinId: 'solana',
    treasuryData: sampleData,
    spotPriceUsd: 60,
    solanaOnchain,
    shockPct: -50,
  });

  assert.equal(report.stressedPriceUsd, 30);
  assert.equal(report.summary.activeCompanyCount, 2);
  assert.equal(report.summary.disclosedCompanyCount, 1);
  assert.equal(report.summary.undisclosedCompanyCount, 1);
  assert.equal(report.summary.exitedCompanyCount, 1);
  assert.equal(report.summary.disclosedWeightedAvgCostUsd, 150);
  assert.equal(report.summary.disclosedNetPnlUsd, -120_000);
  assert.equal(report.summary.underwaterCount, 1);
  assert.match(report.thesisSentence, /in the CoinGecko snapshot/);
  assert.equal(report.solanaOnchain.epoch, 1106);
  assert.equal(report.solanaOnchain.grossStakingAprPct, 5.42);

  const alpha = report.companies.find((c) => c.name === 'Alpha Treasury');
  assert.equal(alpha.estAnnualStakingYieldSol, 54);
  const beta = report.companies.find((c) => c.name === 'Beta Undisclosed');
  assert.equal(beta.disclosureStatus, 'ACTIVE_UNDISCLOSED');
  assert.equal(beta.avgEntryUsd, null);
  const gamma = report.companies.find((c) => c.name === 'Gamma Exited');
  assert.equal(gamma.disclosureStatus, 'EXITED');
  assert.equal(gamma.rank, 3);
});

test('renderEmbedSvgCard escapes XML payloads and includes clickable attribution link', () => {
  const report = buildTreasuryStressReport({
    coinId: 'solana',
    treasuryData: {
      total_holdings: 1000,
      total_value_usd: 60_000,
      market_cap_dominance: 0.1,
      companies: [
        {
          name: 'Evil <script>Corp</script> & Co',
          symbol: 'EVIL',
          country: 'US',
          total_holdings: 1000,
          total_entry_value_usd: 100_000,
          total_current_value_usd: 60_000,
          percentage_of_total_supply: 0.1,
        },
      ],
    },
    spotPriceUsd: 60,
    shockPct: -20,
  });

  const svg = renderEmbedSvgCard(report, '2026-12-06T00:00:00.000Z');
  assert.ok(svg.startsWith('<?xml'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(svg.includes('href="https://www.coingecko.com/en/api"'));
  assert.match(svg, /TreasuryStress · Data by CoinGecko API \(Snapshot\) \+ Solana RPC/);
  assert.match(svg, /Fetched 2026-12-06 00:00 UTC · treasurystress\.thecode\.blog/);
  const staleSvg = renderEmbedSvgCard(report, '2026-12-06T01:23:45.000Z', { anyStale: true });
  assert.match(staleSvg, /<text[^>]*fill="#990F3D"[^>]*font-weight="700">STALE · Fetched 2026-12-06 01:23 UTC<\/text>/);
});

test('buildTreasuryCsv preserves negative numbers as numeric literals while neutralizing text formula injection', () => {
  const report = buildTreasuryStressReport({
    coinId: 'solana',
    treasuryData: {
      total_holdings: 100,
      total_value_usd: 5_000,
      market_cap_dominance: 0.01,
      companies: [
        {
          name: '=HYPERLINK("http://evil.test","Click")',
          symbol: '+BAD',
          country: 'US',
          total_holdings: 100,
          total_entry_value_usd: 10_000,
          total_current_value_usd: 5_000,
          percentage_of_total_supply: 0.01,
        },
      ],
    },
    spotPriceUsd: 50,
    shockPct: -50,
  });

  const csv = buildTreasuryCsv(report);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.test"",""Click"")"`));
  assert.ok(csv.includes(`'+BAD`));
  // Negative shock (-50) and negative P&L (-7500) stay clean numeric literals, not '-50
  assert.ok(csv.includes(',-50,'));
  assert.ok(csv.includes(',-7500,'));
  assert.ok(!csv.includes(`'-50`));
  assert.ok(csv.split('\r\n')[0].includes(`"${STAKING_CSV_HEADER}"`));
  assert.ok(csv.includes('Data by CoinGecko API (Treasury Snapshot; filing dates vary) + Solana Mainnet RPC'));
});

test('CoinGecko coalesces cold and expired requests, then enforces the hard stale ceiling', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 6) });
  setTestEnv(t, 'SNAPSHOT_CACHE_PATH', 'none');
  setTestEnv(t, 'COINGECKO_MAX_STALE_MS', '1000000');
  let calls = 0;
  let upstream = Promise.withResolvers();
  resetCoinGeckoCacheForTests({ fetchImpl: () => {
    calls += 1;
    return upstream.promise;
  } });
  t.after(() => resetCoinGeckoCacheForTests());

  const cold = [fetchSpotPrices(), fetchSpotPrices()];
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(getCoinGeckoHealth().inFlightCount, 1);
  upstream.resolve(Response.json({ solana: { usd: 60 } }));
  for (const result of await Promise.all(cold)) assert.equal(result.prices.solana.usd, 60);

  t.mock.timers.tick(89_999);
  assert.equal((await fetchSpotPrices()).proof.revalidating, undefined);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  upstream = Promise.withResolvers();
  for (const result of await Promise.all([fetchSpotPrices(), fetchSpotPrices()])) {
    assert.equal(result.prices.solana.usd, 60);
    assert.equal(result.proof.cached, true);
    assert.equal(result.proof.revalidating, true);
    assert.equal(result.proof.staleFallback, undefined);
  }
  assert.equal(calls, 2);

  t.mock.timers.tick(810_001);
  const aged = await fetchSpotPrices();
  assert.equal(aged.proof.staleReason, 'age_threshold_exceeded');
  assert.equal(aged.proof.staleFallback, true);
  const waiting = fetchSpotPrices({ forceRefresh: true });
  upstream.resolve(new Response(null, { status: 429 }));
  assert.equal((await waiting).proof.staleReason, 'refresh_failed');
  assert.equal(getCoinGeckoHealth().inFlightCount, 0);
  assert.equal(getCoinGeckoHealth().errors, 1);
  assert.equal(getCoinGeckoHealth().staleFallbackCount, 2);

  t.mock.timers.tick(100_000);
  upstream = Promise.withResolvers();
  const beyondCeiling = assert.rejects(fetchSpotPrices(), /HTTP 429/);
  upstream.resolve(new Response(null, { status: 429 }));
  await beyondCeiling;
  assert.equal(calls, 3);
});

test('Solana staggers failover, returns warming at the caller deadline, and finishes in the background', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 6) });
  const fallbackGate = Promise.withResolvers();
  const calls = [];
  mockRpc(t, async (url, { body, signal }) => {
    const { method, params } = JSON.parse(body);
    calls.push({ url, method, signal });
    if (method === 'getVoteAccounts') assert.deepEqual(params, [{ keepUnstakedDelinquents: false }]);
    if (url === RPC_PRIMARY) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }
    await fallbackGate.promise;
    return rpcResponse(method);
  });
  setTestEnv(t, 'SNAPSHOT_CACHE_PATH', 'none');

  const request = fetchSolanaNetworkSnapshot({ maxWaitMs: 1_800 });
  assert.equal(calls.length, 4);
  t.mock.timers.tick(1_499);
  await Promise.resolve();
  assert.ok(calls.every(({ url }) => url === RPC_PRIMARY));
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls.filter(({ url }) => url === RPC_FALLBACK).length, 4);
  t.mock.timers.tick(300);
  const warming = await request;
  assert.equal(warming.rpcStatus, 'warming');
  assert.equal(warming.data, null);
  assert.equal(warming.proof.status, 202);
  assert.equal(warming.proof.degraded, true);
  assert.equal(warming.proof.rpcStatus, 'warming');
  assert.equal(warming.proof.revalidating, true);
  assert.ok(calls.every(({ signal }) => !signal.aborted));

  const rejoined = fetchSolanaNetworkSnapshot({ forceRefresh: true });
  fallbackGate.resolve();
  const result = await rejoined;
  assert.equal(result.rpcStatus, 'ok');
  assert.equal(result.data.circulatingSol, 900);
  assert.equal(result.data.grossStakingAprPct, 5);
  assert.equal(calls.length, 8);
  assert.ok(calls.filter(({ url }) => url === RPC_PRIMARY).every(({ signal }) => signal.aborted));
  assert.equal((await fetchSolanaNetworkSnapshot()).proof.cached, true);

  t.mock.timers.tick(300_000);
  const swrHit = await fetchSolanaNetworkSnapshot();
  assert.equal(swrHit.rpcStatus, 'ok');
  assert.equal(swrHit.proof.staleFallback, undefined);
  assert.equal(swrHit.proof.revalidating, true);
  assert.equal(swrHit.data.fetchedAt, result.data.fetchedAt);

  t.mock.timers.tick(900_001);
  const aged = await fetchSolanaNetworkSnapshot();
  assert.equal(aged.rpcStatus, 'stale');
  assert.equal(aged.proof.staleFallback, true);
  assert.equal(aged.proof.staleReason, 'age_threshold_exceeded');
  const refresh = fetchSolanaNetworkSnapshot({ forceRefresh: true });
  t.mock.timers.tick(1_500);
  assert.equal((await refresh).rpcStatus, 'ok');
});

test('Solana starts fallback on immediate failure and reports degraded without another warmup', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 6) });
  setTestEnv(t, 'SNAPSHOT_CACHE_PATH', 'none');
  const calls = [];
  mockRpc(t, async (url) => {
    calls.push(url);
    return new Response(null, { status: 503 });
  });

  const result = await fetchSolanaNetworkSnapshot({ maxWaitMs: 1_800 });
  assert.equal(result.rpcStatus, 'degraded');
  assert.equal(result.data, null);
  assert.equal(result.proof.status, 503);
  assert.equal(result.proof.degraded, true);
  assert.equal(result.proof.latencyMs, 0);
  assert.deepEqual(calls, [...Array(4).fill(RPC_PRIMARY), ...Array(4).fill(RPC_FALLBACK)]);
  assert.equal((await fetchSolanaNetworkSnapshot({ maxWaitMs: 1_800 })).rpcStatus, 'degraded');
  assert.equal(calls.length, 8);
});

test('CoinGecko and Solana preserve each other’s snapshots and hydrate them for revalidation', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'treasurystress-test-'));
  const nestedDir = join(directory, 'nested');
  const file = join(nestedDir, 'snapshots.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  setTestEnv(t, 'SNAPSHOT_CACHE_PATH', file);
  setTestEnv(t, 'COINGECKO_MAX_STALE_MS', '604800000');
  const testKey = randomUUID();
  setTestEnv(t, 'COINGECKO_API_KEY', testKey);
  resetCoinGeckoCacheForTests({ fetchImpl: async () => Response.json({ solana: { usd: 70 } }) });
  t.after(() => resetCoinGeckoCacheForTests());
  mockRpc(t, async (_url, { body }) => rpcResponse(JSON.parse(body).method));

  await Promise.all([fetchSolanaNetworkSnapshot(), fetchSpotPrices()]);
  const serialized = readFileSync(file, 'utf8');
  assert.equal(Object.keys(JSON.parse(serialized)).length, 2);
  assert.ok(!serialized.includes(testKey));
  assert.deepEqual(readdirSync(nestedDir), ['snapshots.json']);

  const failFetch = async () => new Response(null, { status: 503 });
  resetCoinGeckoCacheForTests({ fetchImpl: failFetch, hydrate: true });
  resetSolanaCacheForTests({ fetchImpl: failFetch, hydrate: true });
  const hydratedSpot = await fetchSpotPrices();
  const hydratedSol = await fetchSolanaNetworkSnapshot();
  assert.equal(hydratedSpot.prices.solana.usd, 70);
  assert.equal(hydratedSpot.proof.revalidating, true);
  assert.equal(hydratedSol.data.circulatingSol, 900);
  assert.equal(hydratedSol.rpcStatus, 'ok');
  assert.equal(hydratedSol.proof.revalidating, true);
  assert.equal((await fetchSpotPrices({ forceRefresh: true })).proof.staleReason, 'refresh_failed');
  assert.equal((await fetchSolanaNetworkSnapshot({ forceRefresh: true })).proof.staleReason, 'refresh_failed');

  process.env.SNAPSHOT_CACHE_PATH = 'none';
  resetCoinGeckoCacheForTests({ fetchImpl: failFetch, hydrate: true });
  resetSolanaCacheForTests({ fetchImpl: failFetch, hydrate: true });
  assert.equal(getCoinGeckoHealth().snapshotPolicy.diskEnabled, false);
  await assert.rejects(fetchSpotPrices(), /HTTP 503/);
  assert.equal((await fetchSolanaNetworkSnapshot()).rpcStatus, 'degraded');
  assert.equal(readFileSync(file, 'utf8'), serialized);
});

test('Live integration: health, Solana report, dossier, SVG CSP and CSV export', { timeout: 30_000 }, async (t) => {
  setTestEnv(t, 'SNAPSHOT_CACHE_PATH', 'none');
  resetCoinGeckoCacheForTests();
  resetSolanaCacheForTests();
  t.after(() => resetCoinGeckoCacheForTests());
  t.after(() => resetSolanaCacheForTests());
  const app = createApp();

  const healthRes = await app.request('/api/health');
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.version, '1.2.0');
  assert.equal(health.warmup.status, 'idle');
  assert.equal(health.warmup.refreshIntervalMs, 90_000);
  assert.deepEqual(health.snapshotPolicy.softTtlMs, {
    spot: 90_000, treasury: 240_000, directory: 3_600_000, dossier: 300_000,
  });
  assert.equal(health.solanaRpcEnabled, true);
  assert.equal(health.attribution, 'Data by CoinGecko API');

  const solRes = await app.request('/api/treasuries/solana?shock=-30');
  const sol = await solRes.json();
  assert.equal(solRes.status, 200, sol.error);
  assert.equal(sol.coin.id, 'solana');
  assert.equal(sol.shockPct, -30);
  assert.ok(sol.summary.totalHoldings > 1_000_000);
  assert.ok(['ok', 'stale', 'warming', 'degraded'].includes(sol.meta.rpcStatus));
  const rpcProof = sol.meta.proofs.find(({ provider }) => provider === 'Solana Mainnet RPC');
  assert.equal(rpcProof.rpcStatus, sol.meta.rpcStatus);
  if (sol.meta.rpcStatus === 'ok' || sol.meta.rpcStatus === 'stale') {
    assert.ok(sol.solanaOnchain.epoch > 500);
    assert.ok(sol.solanaOnchain.circulatingSol > 400_000_000);
    assert.ok(sol.solanaOnchain.grossStakingAprPct > 1 && sol.solanaOnchain.grossStakingAprPct < 20);
  } else {
    assert.equal(sol.solanaOnchain, null);
    assert.equal(rpcProof.status, sol.meta.rpcStatus === 'warming' ? 202 : 503);
  }
  assert.ok(sol.meta.dataFetchedAt);
  assert.match(sol.meta.disclosureNote, /filing dates vary/);
  assert.match(sol.meta.stakingAssumption, /100%/);
  const baseUrl = (process.env.PUBLIC_BASE_URL || 'https://treasurystress.thecode.blog').replace(/\/$/, '');
  assert.equal(sol.embed.shareUrl, `${baseUrl}/?coin=solana&shock=-30`);

  const bitcoinRes = await app.request('/api/treasuries/bitcoin');
  const bitcoin = await bitcoinRes.json();
  assert.equal(bitcoinRes.status, 200, bitcoin.error);
  assert.equal(bitcoin.meta.rpcStatus, 'not_applicable');
  assert.equal(bitcoin.meta.stakingAssumption, null);
  assert.equal(bitcoin.embed.shareUrl, `${baseUrl}/?coin=bitcoin&shock=0`);

  const dossierRes = await app.request('/api/entity/forward-industries?coin=solana');
  assert.equal(dossierRes.status, 200);
  const dossier = await dossierRes.json();
  assert.ok(dossier.holdingChart.length > 0);
  assert.ok(dossier.transactions.length > 0);

  const svgRes = await app.request('/api/embed/solana/card.svg?shock=-30');
  assert.equal(svgRes.status, 200);
  assert.ok(svgRes.headers.get('content-type')?.includes('image/svg+xml'));
  assert.equal(svgRes.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *");
  const svgText = await svgRes.text();
  assert.ok(svgText.includes('Solana Public Treasury Stress Test'));
  assert.match(svgText, /Fetched \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  assert.equal(svgRes.headers.get('cache-control'), svgText.includes('STALE · Fetched')
    ? 'public, max-age=60'
    : 'public, max-age=120, stale-while-revalidate=300');

  const csvRes = await app.request('/api/treasuries/solana/export.csv?shock=-30');
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('Solana RPC Circulating Share %'));
  assert.ok(csvText.includes(`"${STAKING_CSV_HEADER}"`));
  assert.ok(csvText.includes(',-30,'));
});
