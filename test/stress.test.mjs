import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTreasuryCsv, buildTreasuryStressReport, clampShockPct } from '../lib/stress.mjs';
import { renderEmbedSvgCard } from '../lib/embedSvg.mjs';
import { createApp } from '../server.mjs';

test('clampShockPct safely bounds stress inputs', () => {
  assert.equal(clampShockPct(-120), -90);
  assert.equal(clampShockPct(500), 300);
  assert.equal(clampShockPct('bad'), 0);
  assert.equal(clampShockPct(-30), -30);
});

test('buildTreasuryStressReport separates disclosed, undisclosed, and exited positions without Infinity/NaN', () => {
  const report = buildTreasuryStressReport({
    coinId: 'solana',
    spotPriceUsd: 60,
    change24hPct: -2.5,
    shockPct: -50, // simulated price = $30
    treasuryData: {
      total_holdings: 3_000_000,
      total_value_usd: 180_000_000,
      market_cap_dominance: 0.5,
      companies: [
        {
          name: 'Disclosed Corp',
          symbol: 'DISC.US',
          country: 'US',
          total_holdings: 1_000_000,
          total_entry_value_usd: 100_000_000, // avg entry $100
          total_current_value_usd: 60_000_000,
          percentage_of_total_supply: 0.2,
        },
        {
          name: 'Undisclosed Corp',
          symbol: 'UNDC.US',
          country: 'US',
          total_holdings: 2_000_000,
          total_entry_value_usd: 0,
          total_current_value_usd: 120_000_000,
          percentage_of_total_supply: 0.3,
        },
        {
          name: 'Exited Corp',
          symbol: 'EXIT.US',
          country: 'JP',
          total_holdings: 0,
          total_entry_value_usd: 50_000_000,
          total_current_value_usd: 0,
          percentage_of_total_supply: 0,
        },
      ],
    },
    entitiesBySymbol: new Map([['DISC.US', { id: 'disclosed-corp', figi: 'BBG000TEST01' }]]),
  });

  assert.equal(report.stressedPriceUsd, 30);
  assert.equal(report.summary.activeCompanyCount, 2);
  assert.equal(report.summary.disclosedCompanyCount, 1);
  assert.equal(report.summary.undisclosedCompanyCount, 1);
  assert.equal(report.summary.exitedCompanyCount, 1);
  assert.equal(report.summary.underwaterCount, 1);
  assert.equal(report.summary.disclosedWeightedAvgCostUsd, 100);
  assert.equal(report.summary.disclosedNetPnlUsd, -70_000_000);

  const disc = report.companies.find((c) => c.symbol === 'DISC.US');
  assert.equal(disc.entityId, 'disclosed-corp');
  assert.equal(disc.figi, 'BBG000TEST01');
  assert.equal(disc.avgEntryUsd, 100);
  assert.equal(disc.stressedValueUsd, 30_000_000);
  assert.equal(disc.stressedPnlUsd, -70_000_000);
  assert.equal(disc.isUnderwater, true);

  const undc = report.companies.find((c) => c.symbol === 'UNDC.US');
  assert.equal(undc.disclosureStatus, 'ACTIVE_UNDISCLOSED');
  assert.equal(undc.avgEntryUsd, null);
  assert.equal(undc.stressedPnlUsd, null);

  const exited = report.companies.find((c) => c.symbol === 'EXIT.US');
  assert.equal(exited.disclosureStatus, 'EXITED');
  assert.equal(exited.avgEntryUsd, null);
  assert.equal(exited.stressedValueUsd, 0);
});

test('renderEmbedSvgCard escapes XML payloads and includes attribution', () => {
  const report = buildTreasuryStressReport({
    coinId: 'solana',
    spotPriceUsd: 60,
    shockPct: 0,
    treasuryData: {
      total_holdings: 100,
      total_value_usd: 6000,
      market_cap_dominance: 0.01,
      companies: [
        {
          name: '<script>alert(1)</script> Corp',
          symbol: 'XSS.US',
          country: 'US',
          total_holdings: 100,
          total_entry_value_usd: 8000,
          total_current_value_usd: 6000,
          percentage_of_total_supply: 0.01,
        },
      ],
    },
  });
  const svg = renderEmbedSvgCard(report, '2026-12-06T00:00:00.000Z');
  assert.ok(svg.startsWith('<?xml'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(svg.includes('Data by CoinGecko API'));
});

test('buildTreasuryCsv neutralizes spreadsheet formula injection', () => {
  const report = buildTreasuryStressReport({
    coinId: 'solana',
    spotPriceUsd: 60,
    shockPct: 0,
    treasuryData: {
      total_holdings: 10,
      total_value_usd: 600,
      market_cap_dominance: 0,
      companies: [
        {
          name: '=HYPERLINK("http://evil")',
          symbol: '+BAD',
          country: 'US',
          total_holdings: 10,
          total_entry_value_usd: 1000,
          total_current_value_usd: 600,
          percentage_of_total_supply: 0,
        },
      ],
    },
  });
  const csv = buildTreasuryCsv(report);
  assert.ok(csv.includes(`'=HYPERLINK(""http://evil"")`));
  assert.ok(csv.includes(`'+BAD`));
});

test('Live integration: /api/health, /api/treasuries/solana, /api/entity/forward-industries, SVG embed, and CSV export return live CoinGecko data', async () => {
  const app = createApp();
  const hRes = await app.request('/api/health');
  assert.equal(hRes.status, 200);
  const h = await hRes.json();
  assert.equal(h.ok, true);
  assert.equal(h.coingecko.configured, true);
  assert.equal(h.attribution, 'Data by CoinGecko API');
  assert.ok(!JSON.stringify(h).includes('CG-'));

  const badRes = await app.request('/api/treasuries/dogecoin');
  assert.equal(badRes.status, 400);

  const solRes = await app.request('/api/treasuries/solana?shock=-30');
  assert.equal(solRes.status, 200);
  const sol = await solRes.json();
  assert.equal(sol.coin.id, 'solana');
  assert.equal(sol.shockPct, -30);
  assert.ok(sol.companies.length >= 10, 'Expected live public SOL treasury companies');
  assert.ok(sol.summary.disclosedCompanyCount >= 5, 'Expected cost-disclosed companies');
  assert.ok(sol.meta.proofs.length >= 3);

  const entRes = await app.request('/api/entity/forward-industries?coin=solana');
  assert.equal(entRes.status, 200);
  const ent = await entRes.json();
  assert.ok(ent.transactions.length >= 1, 'Expected live SEC / GlobeNewswire filings');
  assert.ok(ent.holdingChart.length >= 1, 'Expected live holding chart points');

  const svgRes = await app.request('/api/embed/solana/card.svg?shock=-30');
  assert.equal(svgRes.status, 200);
  assert.ok(svgRes.headers.get('content-type')?.includes('image/svg+xml'));
  const svgText = await svgRes.text();
  assert.ok(svgText.includes('Solana Public Treasury Stress Test'));
  assert.ok(svgText.includes('Data by CoinGecko API'));

  const csvRes = await app.request('/api/treasuries/solana/export.csv?shock=-30');
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.startsWith('Rank,Company,Ticker'));
});
