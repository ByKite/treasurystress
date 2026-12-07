// Generates Financial Times / Our World in Data style standalone live SVG research cards for writers & newsletters.

import { fmtCompactUsd, fmtUnitPrice } from './stress.mjs';

function escXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(str, maxLen = 24) {
  const s = String(str || '');
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export function renderEmbedSvgCard(
  report,
  dataFetchedIso = new Date().toISOString(),
  { anyStale = false } = {},
) {
  const { coin, shockPct, spotPriceUsd, stressedPriceUsd, summary, companies, solanaOnchain } = report;
  const disclosedTop = companies
    .filter((c) => c.disclosureStatus === 'ACTIVE_DISCLOSED' && c.entryValueUsd && c.entryValueUsd > 0)
    .slice(0, 5);

  const maxBarUsd = Math.max(
    1,
    ...disclosedTop.map((c) => Math.max(c.entryValueUsd || 0, c.stressedValueUsd || 0)),
  );

  const shockTag =
    shockPct === 0
      ? `Spot ${fmtUnitPrice(spotPriceUsd)}`
      : `${shockPct > 0 ? '+' : ''}${shockPct}% Stress (${fmtUnitPrice(stressedPriceUsd)})`;

  const netPnlColor = summary.disclosedNetPnlUsd < 0 ? '#990F3D' : '#1E6B52';
  const netPnlStr = `${summary.disclosedNetPnlUsd >= 0 ? '+' : ''}${fmtCompactUsd(summary.disclosedNetPnlUsd)}`;
  const fetched = `Fetched ${String(dataFetchedIso).slice(0, 16).replace('T', ' ')} UTC`;
  const freshnessStamp = anyStale ? `STALE · ${fetched}` : `${fetched} · treasurystress.thecode.blog`;

  const modeText =
    shockPct === 0
      ? `At ${fmtUnitPrice(spotPriceUsd)} spot`
      : `At ${shockPct > 0 ? '+' : ''}${shockPct}% (${fmtUnitPrice(stressedPriceUsd)})`;
  const svgSubtitle =
    summary.disclosedCompanyCount > 0
      ? summary.underwaterCount > 0
        ? `${modeText}, ${summary.underwaterCount} of ${summary.disclosedCompanyCount} cost-disclosed ${coin.symbol} treasuries sit underwater (weighted avg ${fmtUnitPrice(summary.disclosedWeightedAvgCostUsd)}).`
        : `${modeText}, all ${summary.disclosedCompanyCount} cost-disclosed ${coin.symbol} treasuries sit above cost basis (weighted avg ${fmtUnitPrice(summary.disclosedWeightedAvgCostUsd)}).`
      : `${modeText}, ${summary.activeCompanyCount} public companies hold ${summary.totalHoldings.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${coin.symbol}.`;

  const supplySubline =
    coin.id === 'solana' && solanaOnchain?.corporateCirculatingSharePct
      ? `${summary.activeCompanyCount} active firms · ${solanaOnchain.corporateCirculatingSharePct.toFixed(2)}% SOL circ (Epoch ${solanaOnchain.epoch})`
      : `${summary.activeCompanyCount} active firms · ${summary.marketCapDominancePct.toFixed(2)}% CoinGecko share`;

  const barRows = disclosedTop
    .map((c, idx) => {
      const y = 204 + idx * 36;
      const barAreaWidth = 310;
      const entryW = Math.max(4, Math.round(((c.entryValueUsd || 0) / maxBarUsd) * barAreaWidth));
      const valW = Math.max(4, Math.round(((c.stressedValueUsd || 0) / maxBarUsd) * barAreaWidth));
      const pnlPct = c.stressedPnlPct ?? 0;
      const fill = c.isUnderwater ? '#990F3D' : '#1E6B52';
      const pnlLabel = `${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%`;

      return `
      <g transform="translate(0, ${y})">
        <text x="32" y="12" fill="#1C1917" font-family="Inter, -apple-system, sans-serif" font-size="13" font-weight="600">${escXml(truncateText(c.name, 22))}</text>
        <text x="32" y="26" fill="#78716C" font-family="ui-monospace, Menlo, monospace" font-size="10.5">${escXml(c.symbol || c.country)} · Avg ${escXml(fmtUnitPrice(c.avgEntryUsd))}</text>

        <rect x="242" y="2" width="${entryW}" height="10" rx="2" fill="#E5DFD6" />
        <rect x="242" y="14" width="${valW}" height="10" rx="2" fill="${fill}" />

        <text x="768" y="12" text-anchor="end" fill="#1C1917" font-family="ui-monospace, Menlo, monospace" font-size="12" font-weight="600">${escXml(fmtCompactUsd(c.stressedValueUsd))}</text>
        <text x="768" y="26" text-anchor="end" fill="${fill}" font-family="ui-monospace, Menlo, monospace" font-size="10.5">${escXml(pnlLabel)} vs ${escXml(fmtCompactUsd(c.entryValueUsd))}</text>
      </g>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="430" viewBox="0 0 800 430" role="img" aria-label="${escXml(`${coin.name} Public Treasury Stress Card`)}">
  <rect width="800" height="430" fill="#FBF8F3" />
  <rect x="0" y="0" width="800" height="4" fill="#990F3D" />
  <rect x="0.5" y="0.5" width="799" height="429" fill="none" stroke="#E5DFD6" />

  <!-- Header -->
  <text x="32" y="38" fill="#1C1917" font-family="Georgia, 'Times New Roman', serif" font-size="22" font-weight="700">${escXml(coin.name)} Public Treasury Stress Test</text>
  <text x="768" y="36" text-anchor="end" fill="#990F3D" font-family="ui-monospace, Menlo, monospace" font-size="12" font-weight="600">${escXml(shockTag)}</text>
  <text x="32" y="58" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="12">${escXml(svgSubtitle)}</text>

  <line x1="32" y1="74" x2="768" y2="74" stroke="#E5DFD6" />

  <!-- 3-Metric Editorial Strip -->
  <g transform="translate(32, 92)">
    <text x="0" y="0" fill="#78716C" font-family="Inter, -apple-system, sans-serif" font-size="10.5" font-weight="600" letter-spacing="0.5">PUBLIC HOLDINGS (${escXml(coin.symbol)})</text>
    <text x="0" y="25" fill="#1C1917" font-family="ui-monospace, Menlo, monospace" font-size="21" font-weight="700">${escXml(summary.totalHoldings.toLocaleString('en-US', { maximumFractionDigits: 0 }))} ${escXml(coin.symbol)}</text>
    <text x="0" y="43" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="11">${escXml(supplySubline)}</text>
  </g>

  <line x1="286" y1="86" x2="286" y2="140" stroke="#E5DFD6" />

  <g transform="translate(304, 92)">
    <text x="0" y="0" fill="#78716C" font-family="Inter, -apple-system, sans-serif" font-size="10.5" font-weight="600" letter-spacing="0.5">DISCLOSED AVG ENTRY</text>
    <text x="0" y="25" fill="#1C1917" font-family="ui-monospace, Menlo, monospace" font-size="21" font-weight="700">${escXml(fmtUnitPrice(summary.disclosedWeightedAvgCostUsd))}</text>
    <text x="0" y="43" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="11">Across ${escXml(summary.disclosedCompanyCount)} cost-disclosed firms</text>
  </g>

  <line x1="538" y1="86" x2="538" y2="140" stroke="#E5DFD6" />

  <g transform="translate(556, 92)">
    <text x="0" y="0" fill="#78716C" font-family="Inter, -apple-system, sans-serif" font-size="10.5" font-weight="600" letter-spacing="0.5">DISCLOSED NET P&amp;L</text>
    <text x="0" y="25" fill="${netPnlColor}" font-family="ui-monospace, Menlo, monospace" font-size="21" font-weight="700">${escXml(netPnlStr)}</text>
    <text x="0" y="43" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="11">${escXml(summary.underwaterCount)} / ${escXml(summary.disclosedCompanyCount)} underwater</text>
  </g>

  <line x1="32" y1="154" x2="768" y2="154" stroke="#E5DFD6" />

  <!-- Bar Legend -->
  <text x="32" y="178" fill="#1C1917" font-family="Inter, -apple-system, sans-serif" font-size="11.5" font-weight="600">Top Cost-Disclosed Corporate Treasuries (Entry Cost vs. Simulated Value)</text>
  <rect x="572" y="169" width="10" height="8" rx="1.5" fill="#E5DFD6" />
  <text x="587" y="177" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="10.5">Entry Cost</text>
  <rect x="656" y="169" width="10" height="8" rx="1.5" fill="#990F3D" />
  <text x="671" y="177" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="10.5">Underwater</text>
  <rect x="740" y="169" width="10" height="8" rx="1.5" fill="#1E6B52" />
  <text x="754" y="177" fill="#57534E" font-family="Inter, -apple-system, sans-serif" font-size="10.5">+</text>

  ${barRows}

  <!-- Footer Attribution with Clickable CoinGecko Link -->
  <line x1="32" y1="394" x2="768" y2="394" stroke="#E5DFD6" />
  <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">
    <text x="32" y="414" fill="#1C1917" font-family="Inter, -apple-system, sans-serif" font-size="11" font-weight="500">TreasuryStress · Data by CoinGecko API (Snapshot)${coin.id === 'solana' ? ' + Solana RPC' : ''}</text>
  </a>
  <text x="768" y="414" text-anchor="end" fill="${anyStale ? '#990F3D' : '#78716C'}" font-family="ui-monospace, Menlo, monospace" font-size="${anyStale ? '13' : '10.5'}" font-weight="${anyStale ? '700' : '400'}">${escXml(freshnessStamp)}</text>
</svg>`;
}
