// Pure public company crypto treasury stress-testing & cost-basis analytics engine.

import { ATTRIBUTION, ATTRIBUTION_URL, SUPPORTED_COINS, normalizeName } from './coingecko.mjs';

export function clampShockPct(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-90, Math.min(300, Math.round(n)));
}

export function fmtCompactUsd(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function fmtUnitPrice(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const digits = val >= 1000 ? 0 : 2;
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function buildTreasuryStressReport({
  coinId,
  treasuryData,
  spotPriceUsd,
  change24hPct = null,
  entitiesBySymbol = new Map(),
  entitiesByName = new Map(),
  shockPct = 0,
}) {
  const coin = SUPPORTED_COINS[coinId] || SUPPORTED_COINS.solana;
  const clampedShock = clampShockPct(shockPct);

  const rawCompanies = Array.isArray(treasuryData?.companies) ? treasuryData.companies : [];
  const totalHoldingsRaw = Number(treasuryData?.total_holdings || 0);
  const totalValueRaw = Number(treasuryData?.total_value_usd || 0);

  // Derive spot price from CoinGecko /simple/price, or fall back to implied treasury spot if missing
  const effectiveSpotUsd =
    Number.isFinite(spotPriceUsd) && spotPriceUsd > 0
      ? spotPriceUsd
      : totalHoldingsRaw > 0 && totalValueRaw > 0
        ? totalValueRaw / totalHoldingsRaw
        : 0;

  const stressedPriceUsd = effectiveSpotUsd * (1 + clampedShock / 100);

  let activeCompanyCount = 0;
  let disclosedCompanyCount = 0;
  let undisclosedCompanyCount = 0;
  let exitedCompanyCount = 0;

  let disclosedHoldings = 0;
  let disclosedEntryTotalUsd = 0;
  let disclosedSpotValueUsd = 0;
  let disclosedStressedValueUsd = 0;

  let underwaterCount = 0;
  let underwaterHoldings = 0;
  let underwaterDeficitUsd = 0;
  let aboveWaterCount = 0;

  const companies = rawCompanies.map((c, idx) => {
    const holdings = Number(c.total_holdings || 0);
    const entryUsd = Number(c.total_entry_value_usd || 0);
    const currentReportedUsd = Number(c.total_current_value_usd || 0);
    const supplyPct = Number(c.percentage_of_total_supply || 0);

    const symKey = String(c.symbol || '').trim().toUpperCase();
    const matchedEntity =
      entitiesBySymbol.get(symKey) || entitiesByName.get(normalizeName(c.name)) || null;

    let disclosureStatus = 'ACTIVE_UNDISCLOSED';
    if (holdings <= 0) {
      disclosureStatus = 'EXITED';
      exitedCompanyCount += 1;
    } else if (entryUsd > 0) {
      disclosureStatus = 'ACTIVE_DISCLOSED';
      activeCompanyCount += 1;
      disclosedCompanyCount += 1;
    } else {
      disclosureStatus = 'ACTIVE_UNDISCLOSED';
      activeCompanyCount += 1;
      undisclosedCompanyCount += 1;
    }

    const spotValUsd = holdings > 0 ? holdings * effectiveSpotUsd : 0;
    const stressedValUsd = holdings > 0 ? holdings * stressedPriceUsd : 0;

    let avgEntryUsd = null;
    let spotPnlUsd = null;
    let spotPnlPct = null;
    let stressedPnlUsd = null;
    let stressedPnlPct = null;
    let isUnderwater = null;
    let pctToBreakeven = null;

    if (disclosureStatus === 'ACTIVE_DISCLOSED') {
      avgEntryUsd = entryUsd / holdings;
      spotPnlUsd = spotValUsd - entryUsd;
      spotPnlPct = Number(((spotPnlUsd / entryUsd) * 100).toFixed(2));
      stressedPnlUsd = stressedValUsd - entryUsd;
      stressedPnlPct = Number(((stressedPnlUsd / entryUsd) * 100).toFixed(2));
      isUnderwater = stressedValUsd < entryUsd;
      pctToBreakeven =
        stressedPriceUsd > 0
          ? Number((((avgEntryUsd - stressedPriceUsd) / stressedPriceUsd) * 100).toFixed(1))
          : null;

      disclosedHoldings += holdings;
      disclosedEntryTotalUsd += entryUsd;
      disclosedSpotValueUsd += spotValUsd;
      disclosedStressedValueUsd += stressedValUsd;

      if (isUnderwater) {
        underwaterCount += 1;
        underwaterHoldings += holdings;
        underwaterDeficitUsd += stressedPnlUsd; // negative number
      } else {
        aboveWaterCount += 1;
      }
    }

    return {
      rank: idx + 1,
      name: String(c.name || 'Unknown Entity'),
      symbol: String(c.symbol || ''),
      country: String(c.country || '—'),
      entityId: matchedEntity?.id || null,
      figi: matchedEntity?.figi || null,
      holdings,
      supplyPct,
      disclosureStatus,
      entryValueUsd: entryUsd > 0 ? entryUsd : null,
      avgEntryUsd: avgEntryUsd !== null ? Number(avgEntryUsd.toFixed(2)) : null,
      reportedCurrentValueUsd: currentReportedUsd,
      spotValueUsd: Number(spotValUsd.toFixed(2)),
      stressedValueUsd: Number(stressedValUsd.toFixed(2)),
      spotPnlUsd: spotPnlUsd !== null ? Number(spotPnlUsd.toFixed(2)) : null,
      spotPnlPct,
      stressedPnlUsd: stressedPnlUsd !== null ? Number(stressedPnlUsd.toFixed(2)) : null,
      stressedPnlPct,
      isUnderwater,
      pctToBreakeven,
    };
  });

  // Sort active holdings descending, exited rows at the bottom
  companies.sort((a, b) => {
    if (a.disclosureStatus === 'EXITED' && b.disclosureStatus !== 'EXITED') return 1;
    if (b.disclosureStatus === 'EXITED' && a.disclosureStatus !== 'EXITED') return -1;
    return b.holdings - a.holdings;
  });
  companies.forEach((c, i) => {
    c.rank = i + 1;
  });

  const totalStressedValueUsd = totalHoldingsRaw * stressedPriceUsd;
  const disclosedWeightedAvgCostUsd =
    disclosedHoldings > 0 ? Number((disclosedEntryTotalUsd / disclosedHoldings).toFixed(2)) : null;
  const disclosedNetPnlUsd = Number((disclosedStressedValueUsd - disclosedEntryTotalUsd).toFixed(2));
  const disclosedNetPnlPct =
    disclosedEntryTotalUsd > 0
      ? Number(((disclosedNetPnlUsd / disclosedEntryTotalUsd) * 100).toFixed(2))
      : null;

  const scenarioLabel =
    clampedShock === 0
      ? `At live ${coin.symbol} spot (${fmtUnitPrice(effectiveSpotUsd)})`
      : `Under a ${clampedShock > 0 ? '+' : ''}${clampedShock}% ${coin.symbol} shock (${fmtUnitPrice(stressedPriceUsd)})`;

  const thesisSentence =
    disclosedCompanyCount > 0
      ? `${scenarioLabel}, ${underwaterCount} of ${disclosedCompanyCount} cost-disclosed public ${coin.symbol} treasuries sit below cost basis (weighted avg ${fmtUnitPrice(disclosedWeightedAvgCostUsd)}, net P&L ${fmtCompactUsd(disclosedNetPnlUsd)}).`
      : `${scenarioLabel}, ${activeCompanyCount} public companies hold ${totalHoldingsRaw.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${coin.symbol} (${Number(treasuryData?.market_cap_dominance || 0).toFixed(2)}% of supply).`;

  return {
    coin,
    shockPct: clampedShock,
    spotPriceUsd: Number(effectiveSpotUsd.toFixed(4)),
    stressedPriceUsd: Number(stressedPriceUsd.toFixed(4)),
    change24hPct,
    thesisSentence,
    summary: {
      totalHoldings: totalHoldingsRaw,
      totalSpotValueUsd: Number((totalHoldingsRaw * effectiveSpotUsd).toFixed(2)),
      totalStressedValueUsd: Number(totalStressedValueUsd.toFixed(2)),
      marketCapDominancePct: Number(treasuryData?.market_cap_dominance || 0),
      totalCompanies: companies.length,
      activeCompanyCount,
      disclosedCompanyCount,
      undisclosedCompanyCount,
      exitedCompanyCount,
      disclosedHoldings,
      disclosedEntryTotalUsd: Number(disclosedEntryTotalUsd.toFixed(2)),
      disclosedSpotValueUsd: Number(disclosedSpotValueUsd.toFixed(2)),
      disclosedStressedValueUsd: Number(disclosedStressedValueUsd.toFixed(2)),
      disclosedWeightedAvgCostUsd,
      disclosedNetPnlUsd,
      disclosedNetPnlPct,
      underwaterCount,
      aboveWaterCount,
      underwaterHoldings,
      underwaterDeficitUsd: Number(underwaterDeficitUsd.toFixed(2)),
    },
    companies,
    attribution: ATTRIBUTION,
    attributionUrl: ATTRIBUTION_URL,
  };
}

function csvSafeCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildTreasuryCsv(report) {
  const sym = report.coin.symbol;
  const headers = [
    'Rank',
    'Company',
    'Ticker',
    'Country',
    'Bloomberg FIGI',
    'Disclosure Status',
    `${sym} Holdings`,
    'Supply %',
    'Reported Entry Cost (USD)',
    `Avg Entry Price (USD/${sym})`,
    `Simulated ${sym} Price (USD)`,
    'Shock %',
    'Stressed Value (USD)',
    'Unrealized P&L (USD)',
    'Unrealized P&L %',
    '% To Breakeven',
  ];

  const lines = [headers.map(csvSafeCell).join(',')];
  for (const c of report.companies) {
    lines.push(
      [
        c.rank,
        c.name,
        c.symbol,
        c.country,
        c.figi || '',
        c.disclosureStatus,
        c.holdings,
        c.supplyPct,
        c.entryValueUsd ?? '',
        c.avgEntryUsd ?? '',
        report.stressedPriceUsd,
        report.shockPct,
        c.stressedValueUsd,
        c.stressedPnlUsd ?? '',
        c.stressedPnlPct ?? '',
        c.pctToBreakeven ?? '',
      ]
        .map(csvSafeCell)
        .join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
