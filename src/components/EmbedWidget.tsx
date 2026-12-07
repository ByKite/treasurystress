import { useCallback, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { CoinId, TreasuryReportResponse } from '../types';

function fmtUsd(val: number | null) {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtUnit(val: number | null) {
  if (val === null || !Number.isFinite(val)) return '—';
  const digits = val >= 1000 ? 0 : 2;
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function EmbedWidget({ coinId, initialShock }: { coinId: CoinId; initialShock: number }) {
  const [shock, setShock] = useState(initialShock);
  const [report, setReport] = useState<TreasuryReportResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(`/api/treasuries/${coinId}?shock=${shock}`, { signal });
        const data = await res.json();
        if (!res.ok || !data?.coin) {
          throw new Error(data?.error || `Upstream HTTP ${res.status}`);
        }
        setReport(data);
      } catch (err) {
        if (signal?.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load live treasury stress data');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [coinId, shock],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const topDisclosed = (report?.companies || [])
    .filter((c) => c.disclosureStatus === 'ACTIVE_DISCLOSED')
    .slice(0, 6);

  return (
    <div className="min-h-screen bg-[#fbf8f3] p-4 text-[#1c1917]">
      <div className="mx-auto max-w-[760px] overflow-hidden rounded-lg border border-[#e5dfd6] bg-[#ffffff]">
        <div className="h-[3px] bg-[#990f3d]" />
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5dfd6] bg-[#fbf8f3] px-4 py-3">
          <div>
            <h1 className="font-editorial m-0 text-[18px] font-semibold text-[#1c1917]">
              {report ? `${report.coin.name} Public Treasury Stress Test` : 'Public Treasury Stress Test'}
            </h1>
            {report && (
              <p className="mt-0.5 mb-0 text-[12px] text-[#57534e]">{report.thesisSentence}</p>
            )}
          </div>
          <div className="flex items-center gap-1 text-[11px]">
            {[-50, -25, 0, 50, 100].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setShock(s)}
                className={`pressable rounded border px-2 py-0.5 font-mono-num ${
                  shock === s
                    ? 'border-[#990f3d] bg-[#990f3d] text-[#ffffff]'
                    : 'border-[#e5dfd6] bg-[#ffffff] text-[#57534e]'
                }`}
              >
                {s === 0 ? 'Spot' : `${s > 0 ? '+' : ''}${s}%`}
              </button>
            ))}
          </div>
        </div>

        {errorMsg ? (
          <div className="flex items-center justify-between gap-3 px-4 py-8 text-[13px] text-[#57534e]">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => load()}
              className="pressable rounded border border-[#d4cbc0] bg-[#fbf8f3] px-3 py-1 text-[12px] font-medium text-[#1c1917]"
            >
              Retry
            </button>
          </div>
        ) : loading && !report ? (
          <div className="px-4 py-10 text-center text-[12px] text-[#78716c]">
            Loading live treasury stress data…
          </div>
        ) : (
          <table className="research-table">
            <thead>
              <tr>
                <th scope="col" className="text-left">Company</th>
                <th scope="col" className="text-right">Holdings</th>
                <th scope="col" className="text-right">Avg Entry</th>
                <th scope="col" className="text-right">Stressed Value</th>
                <th scope="col" className="text-right">Unrealized P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {topDisclosed.map((c) => (
                <tr key={`${c.rank}-${c.name}`}>
                  <th scope="row" className="text-left font-normal">
                    <div className="text-[13px] font-medium text-[#1c1917]">{c.name}</div>
                    <div className="font-mono-num text-[11px] text-[#78716c]">{c.symbol}</div>
                  </th>
                  <td className="text-right font-mono-num text-[12px]">
                    {c.holdings.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </td>
                  <td className="text-right font-mono-num text-[12px] text-[#57534e]">
                    {fmtUnit(c.avgEntryUsd)}
                  </td>
                  <td className="text-right font-mono-num text-[12px] font-medium">
                    {fmtUsd(c.stressedValueUsd)}
                  </td>
                  <td
                    className={`text-right font-mono-num text-[12px] font-medium ${
                      c.isUnderwater ? 'text-[#990f3d]' : 'text-[#1e6b52]'
                    }`}
                  >
                    {(c.stressedPnlUsd || 0) >= 0 ? '+' : ''}
                    {fmtUsd(c.stressedPnlUsd)} ({(c.stressedPnlPct || 0) >= 0 ? '+' : ''}
                    {c.stressedPnlPct?.toFixed(1)}%)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5dfd6] bg-[#fbf8f3] px-4 py-2.5 text-[11px] text-[#78716c]">
          <div className="flex items-center gap-2">
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[#1c1917] hover:underline"
            >
              Data by CoinGecko API
            </a>
            <span>· Snapshot filing dates vary</span>
          </div>
          <a
            href={`/?coin=${coinId}&shock=${shock}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-[#1c1917] hover:underline"
          >
            <span>Explore scenario on TreasuryStress</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
