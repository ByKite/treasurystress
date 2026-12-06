import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTreasuryCsv, buildTreasuryStressReport, clampShockPct } from '../lib/stress.mjs';
import { renderEmbedSvgCard } from '../lib/embedSvg.mjs';
import { createApp } from '../server.mjs';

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
  assert.ok(svg.includes('Data by CoinGecko API'));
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
  assert.ok(csv.includes('Data by CoinGecko API + Solana Mainnet RPC'));
});

test('Live integration: /api/health, /api/treasuries/solana (with Solana RPC), dossier, SVG CSP, and CSV export', async () => {
  const app = createApp();

  const healthRes = await app.request('/api/health');
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.solanaRpcEnabled, true);
  assert.equal(health.attribution, 'Data by CoinGecko API');

  const solRes = await app.request('/api/treasuries/solana?shock=-30');
  assert.equal(solRes.status, 200);
  const sol = await solRes.json();
  assert.equal(sol.coin.id, 'solana');
  assert.equal(sol.shockPct, -30);
  assert.ok(sol.summary.totalHoldings > 1_000_000);
  assert.ok(sol.solanaOnchain && sol.solanaOnchain.epoch > 500, 'Expected live Solana RPC epoch');
  assert.ok(sol.solanaOnchain.circulatingSol > 400_000_000, 'Expected live Solana RPC circulating supply');
  assert.ok(sol.solanaOnchain.grossStakingAprPct > 1 && sol.solanaOnchain.grossStakingAprPct < 20);
  assert.ok(sol.meta.dataFetchedAt);

  const dossierRes = await app.request('/api/entity/forward-industries?coin=solana');
  assert.equal(dossierRes.status, 200);
  const dossier = await dossierRes.json();
  assert.ok(dossier.holdingChart.length > 0);
  assert.ok(dossier.transactions.length > 0);

  const svgRes = await app.request('/api/embed/solana/card.svg?shock=-30');
  assert.equal(svgRes.status, 200);
  assert.ok(svgRes.headers.get('content-type')?.includes('image/svg+xml'));
  assert.ok(svgRes.headers.get('content-security-policy')?.includes("default-src 'none'"));
  const svgText = await svgRes.text();
  assert.ok(svgText.includes('Solana Public Treasury Stress Test'));
  assert.ok(svgText.includes('Epoch '));

  const csvRes = await app.request('/api/treasuries/solana/export.csv?shock=-30');
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('Solana RPC Circulating Share %'));
  assert.ok(csvText.includes(',-30,'));
});
