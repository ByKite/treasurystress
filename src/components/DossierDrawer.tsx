import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ExternalLink, FileText, Link2, X } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CoinMeta, EntityDossierResponse, SolanaOnchainMetrics, TreasuryCompany } from '../types';

interface DossierDrawerProps {
  company: TreasuryCompany | null;
  coin: CoinMeta;
  shockPct: number;
  stressedPriceUsd: number;
  solanaOnchain: SolanaOnchainMetrics | null;
  onCopyLink?: () => void;
  onClose: () => void;
}

function fmtUsd(val: number | null) {
  if (val === null || !Number.isFinite(val)) return '—';
  const sign = val < 0 ? '−' : '';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtUnit(val: number | null) {
  if (val === null || !Number.isFinite(val)) return '—';
  const digits = val >= 1000 ? 0 : 2;
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function DossierDrawer({
  company,
  coin,
  shockPct,
  stressedPriceUsd,
  solanaOnchain,
  onCopyLink,
  onClose,
}: DossierDrawerProps) {
  const [dossier, setDossier] = useState<EntityDossierResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!company?.entityId) {
      setDossier(null);
      setErr(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setErr(null);
    fetch(`/api/entity/${encodeURIComponent(company.entityId)}?coin=${coin.id}`, {
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
        setDossier(j);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) {
          setErr(e instanceof Error ? e.message : 'Unable to load filings');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [company?.entityId, coin.id]);

  // Sort strictly by numeric timestamp so time intervals scale proportionally on the X axis
  const sortedChart = useMemo(() => {
    if (!dossier?.holdingChart?.length) return [];
    return [...dossier.holdingChart]
      .filter((pt) => Number.isFinite(pt.ts) && pt.ts > 0)
      .sort((a, b) => a.ts - b.ts);
  }, [dossier]);

  return (
    <Dialog.Root open={Boolean(company)} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="drawer-overlay" />
        <Dialog.Content className="drawer-panel">
          {company && (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-[#e5dfd6] px-6 py-5">
                <div>
                  <Dialog.Title className="font-editorial m-0 text-[20px] font-semibold leading-snug text-[#1c1917]">
                    {company.name}
                  </Dialog.Title>
                  <Dialog.Description className="mt-1 font-mono-num text-[12px] text-[#78716c]">
                    {company.symbol || 'Unlisted Ticker'} · {company.country}
                    {company.figi ? ` · FIGI ${company.figi}` : ''}
                  </Dialog.Description>
                </div>
                <div className="flex items-center gap-1.5">
                  {onCopyLink && (
                    <button
                      type="button"
                      onClick={onCopyLink}
                      aria-label="Copy deep link to company dossier"
                      title="Copy deep link to this company & scenario"
                      className="pressable rounded-md border border-[#e5dfd6] p-1.5 text-[#57534e] hover:bg-[#f5efe6] hover:text-[#1c1917]"
                    >
                      <Link2 className="h-4 w-4" />
                    </button>
                  )}
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close company dossier"
                      className="pressable rounded-md border border-[#e5dfd6] p-1.5 text-[#57534e] hover:bg-[#f5efe6] hover:text-[#1c1917]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </Dialog.Close>
                </div>
              </div>

              <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
                {/* Position & Stress Summary */}
                <div className="border-b border-[#e5dfd6] pb-5">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-[11px] font-medium tracking-[0.03em] text-[#78716c] uppercase">
                        Treasury Holdings
                      </div>
                      <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#1c1917]">
                        {company.holdings.toLocaleString('en-US', { maximumFractionDigits: 0 })} {coin.symbol}
                      </div>
                      <div className="mt-0.5 font-mono-num text-[12px] text-[#78716c]">
                        {company.onchainCirculatingPct !== null
                          ? `${company.onchainCirculatingPct.toFixed(3)}% of live SOL circ.`
                          : `${company.supplyPct.toFixed(3)}% CoinGecko share`}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium tracking-[0.03em] text-[#78716c] uppercase">
                        {shockPct === 0 ? 'Live Value' : `Value at ${shockPct > 0 ? '+' : ''}${shockPct}% (${fmtUnit(stressedPriceUsd)})`}
                      </div>
                      <div className="mt-1 font-mono-num text-[19px] font-semibold text-[#1c1917]">
                        {fmtUsd(company.stressedValueUsd)}
                      </div>
                      <div className="mt-0.5 font-mono-num text-[12px]">
                        {company.disclosureStatus === 'ACTIVE_DISCLOSED' ? (
                          <span className={company.isUnderwater ? 'text-[#990f3d]' : 'text-[#1e6b52]'}>
                            {(company.stressedPnlUsd || 0) >= 0 ? '+' : ''}
                            {fmtUsd(company.stressedPnlUsd)} ({(company.stressedPnlPct || 0) >= 0 ? '+' : ''}
                            {company.stressedPnlPct?.toFixed(1)}%)
                          </span>
                        ) : company.disclosureStatus === 'EXITED' ? (
                          <span className="text-[#78716c]">Exited / 0 current holdings</span>
                        ) : (
                          <span className="text-[#78716c]">Cost basis undisclosed in filing</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <p className="mt-3 mb-0 text-[11px] text-[#78716c]">
                    Holdings and cost basis come from the CoinGecko corporate treasury snapshot; underlying SEC/IR disclosure dates vary by company (check primary source links below).
                  </p>
                </div>

                {company.disclosureStatus === 'ACTIVE_DISCLOSED' && (
                  <div className="grid grid-cols-3 gap-3 rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-3 text-[12px]">
                    <div>
                      <div className="text-[#78716c]">Reported Cost</div>
                      <div className="mt-0.5 font-mono-num font-semibold text-[#1c1917]">
                        {fmtUsd(company.entryValueUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#78716c]">Avg Entry / {coin.symbol}</div>
                      <div className="mt-0.5 font-mono-num font-semibold text-[#1c1917]">
                        {fmtUnit(company.avgEntryUsd)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#78716c]">To Breakeven</div>
                      <div className="mt-0.5 font-mono-num font-semibold text-[#1c1917]">
                        {company.pctToBreakeven === null
                          ? '—'
                          : company.pctToBreakeven > 0
                            ? `+${company.pctToBreakeven.toFixed(1)}% rally`
                            : `${Math.abs(company.pctToBreakeven).toFixed(1)}% cushion`}
                      </div>
                    </div>
                  </div>
                )}

                {coin.id === 'solana' &&
                  solanaOnchain?.grossStakingAprPct &&
                  company.estAnnualStakingYieldSol !== null &&
                  company.holdings > 0 && (
                    <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-3 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#1c1917]">
                          Hypothetical Solana Staking Yield Cushion (Epoch {solanaOnchain.epoch})
                        </span>
                        <span className="font-mono-num text-[11px] text-[#57534e]">
                          {solanaOnchain.grossStakingAprPct}% gross APR
                        </span>
                      </div>
                      <div className="mt-1 font-mono-num text-[13px] font-semibold text-[#1c1917]">
                        +{company.estAnnualStakingYieldSol.toLocaleString('en-US')} SOL / yr (
                        {fmtUsd(company.estAnnualStakingYieldUsd)} at scenario price)
                      </div>
                      <div className="mt-1 text-[11px] leading-relaxed text-[#78716c]">
                        Assumes <strong>100% of tracked SOL holdings are staked</strong> at live Solana Mainnet RPC validator inflation ({solanaOnchain.validatorInflationPct}%) and {solanaOnchain.stakedRatioPct}% active network stake (protocol gross APR, pre-commission, excluding MEV). Illustrative benchmark only — does not reflect actual company staking ratios or committed revenue.
                      </div>
                    </div>
                  )}

                {/* 365-Day Accumulation Chart (True Time Scale) */}
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="m-0 text-[12px] font-semibold tracking-[0.03em] text-[#57534e] uppercase">
                      365-Day Treasury Accumulation ({coin.symbol})
                    </h3>
                    <span className="font-mono-num text-[11px] text-[#78716c]">
                      /public_treasury/holding_chart
                    </span>
                  </div>

                  {loading ? (
                    <div className="flex h-[180px] items-center justify-center rounded-md border border-[#e5dfd6] bg-[#fbf8f3] text-[12px] text-[#78716c]">
                      Fetching CoinGecko entity history…
                    </div>
                  ) : !company.entityId ? (
                    <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-4 text-[12px] text-[#78716c]">
                      No matching CoinGecko entity ID is indexed for filing history yet.
                    </div>
                  ) : err ? (
                    <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-4 text-[12px] text-[#57534e]">
                      {err}
                    </div>
                  ) : sortedChart.length > 0 ? (
                    <div className="h-[190px] w-full rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={sortedChart}>
                          <CartesianGrid strokeDasharray="2 2" stroke="#e5dfd6" vertical={false} />
                          <XAxis
                            dataKey="ts"
                            type="number"
                            scale="time"
                            domain={['dataMin', 'dataMax']}
                            tick={{ fontSize: 10, fill: '#78716c' }}
                            tickLine={false}
                            axisLine={{ stroke: '#e5dfd6' }}
                            minTickGap={34}
                            tickFormatter={(ts) => new Date(Number(ts)).toISOString().slice(0, 10)}
                          />
                          <YAxis
                            tick={{ fontSize: 10, fill: '#78716c' }}
                            tickLine={false}
                            axisLine={false}
                            width={52}
                            tickFormatter={(v) =>
                              v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(v)
                            }
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#ffffff',
                              border: '1px solid #e5dfd6',
                              borderRadius: '6px',
                              fontSize: '12px',
                            }}
                            labelFormatter={(ts) => new Date(Number(ts)).toISOString().slice(0, 10)}
                            formatter={(val: number) => [
                              `${val.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${coin.symbol}`,
                              'Holdings',
                            ]}
                          />
                          <Area
                            type="stepAfter"
                            dataKey="holdings"
                            stroke="#990f3d"
                            strokeWidth={2}
                            fill="#990f3d"
                            fillOpacity={0.09}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-4 text-[12px] text-[#78716c]">
                      No 365-day holding chart points returned for this entity.
                    </div>
                  )}
                </section>

                {/* Primary Source SEC / Press Release Filing Timeline */}
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="m-0 text-[12px] font-semibold tracking-[0.03em] text-[#57534e] uppercase">
                      Verified Disclosure Filings
                    </h3>
                    <span className="font-mono-num text-[11px] text-[#78716c]">
                      {dossier?.transactions.length ?? 0} records
                    </span>
                  </div>

                  {!loading && dossier && dossier.transactions.length > 0 ? (
                    <div className="divide-y divide-[#f0ebe3] rounded-md border border-[#e5dfd6]">
                      {dossier.transactions.slice(0, 12).map((tx, i) => (
                        <div key={`${tx.dateMs}-${i}`} className="flex items-start justify-between gap-3 px-4 py-3 text-[12px]">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num text-[#78716c]">{tx.dateIso || '—'}</span>
                              <span className="font-medium text-[#1c1917] uppercase">{tx.type}</span>
                              <span className="font-mono-num font-medium text-[#1c1917]">
                                {tx.holdingNetChange >= 0 ? '+' : ''}
                                {tx.holdingNetChange.toLocaleString('en-US', { maximumFractionDigits: 0 })} {coin.symbol}
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono-num text-[11px] text-[#78716c]">
                              Balance after: {tx.holdingBalance.toLocaleString('en-US', { maximumFractionDigits: 0 })} {coin.symbol}
                              {tx.transactionValueUsd ? ` · Filing value ${fmtUsd(tx.transactionValueUsd)}` : ''}
                            </div>
                          </div>
                          {tx.sourceUrl && (
                            <a
                              href={tx.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 font-medium text-[#990f3d] hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>Source</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : !loading ? (
                    <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-4 text-[12px] text-[#78716c]">
                      CoinGecko has not published itemized filing history for this company yet.
                    </div>
                  ) : null}
                </section>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
