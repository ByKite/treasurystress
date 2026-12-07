import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Code2,
  Database,
  Download,
  ExternalLink,
  Link2,
  RotateCcw,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { DossierDrawer } from './components/DossierDrawer';
import { EmbedDrawer } from './components/EmbedDrawer';
import { EmbedWidget } from './components/EmbedWidget';
import { ProofDrawer } from './components/ProofDrawer';
import type { CoinId, TreasuryCompany, TreasuryReportResponse } from './types';

const ASSETS: { id: CoinId; label: string; symbol: string }[] = [
  { id: 'solana', label: 'Solana', symbol: 'SOL' },
  { id: 'bitcoin', label: 'Bitcoin', symbol: 'BTC' },
  { id: 'ethereum', label: 'Ethereum', symbol: 'ETH' },
];

const SHOCK_PRESETS = [-50, -25, 0, 50, 100];
const PAGE_SIZE = 40;

function fmtCompactUsd(val: number | null) {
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
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function App() {
  const embedMatch = useMemo(() => {
    const m = window.location.pathname.match(/^\/embed\/(solana|bitcoin|ethereum)\/?$/i);
    if (!m) return null;
    const qs = new URLSearchParams(window.location.search);
    const rawShock = Number(qs.get('shock') ?? 0);
    const shock = Number.isFinite(rawShock) ? Math.max(-90, Math.min(300, Math.round(rawShock))) : 0;
    return { coinId: m[1].toLowerCase() as CoinId, shock };
  }, []);

  if (embedMatch) {
    return <EmbedWidget coinId={embedMatch.coinId} initialShock={embedMatch.shock} />;
  }

  return <ResearchDesk />;
}

function clampShock(raw: string | number | null | undefined) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-90, Math.min(300, Math.round(n)));
}

function normalizeCoinParam(raw: string | null): CoinId {
  const low = String(raw || '').trim().toLowerCase();
  if (low === 'bitcoin' || low === 'ethereum' || low === 'solana') return low;
  return 'solana';
}

function slugifyCompany(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function getCompanyKey(c: TreasuryCompany) {
  return (c.entityId || slugifyCompany(c.name)).toLowerCase();
}

function buildScenarioQuery(coin: CoinId, shock: number, companyKey?: string | null) {
  const params = new URLSearchParams();
  params.set('coin', coin);
  params.set('shock', String(shock));
  if (companyKey) params.set('company', companyKey);
  return `?${params.toString()}`;
}

function ResearchDesk() {
  const initialParams = useMemo(() => {
    const qs = new URLSearchParams(window.location.search);
    const coin = normalizeCoinParam(qs.get('coin'));
    const shock = clampShock(qs.get('shock') ?? 0);
    const rawCompany = (qs.get('company') || '').trim().toLowerCase();
    return {
      coin,
      shock,
      company: rawCompany || null,
    };
  }, []);

  const [coinId, setCoinId] = useState<CoinId>(initialParams.coin);
  const [shockPct, setShockPct] = useState<number>(initialParams.shock);
  const [filterMode, setFilterMode] = useState<'all' | 'disclosed' | 'underwater'>('all');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);
  const [report, setReport] = useState<TreasuryReportResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedCompany, setSelectedCompany] = useState<TreasuryCompany | null>(null);
  const [embedOpen, setEmbedOpen] = useState<boolean>(false);
  const [proofOpen, setProofOpen] = useState<boolean>(false);

  const reqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const pendingCompanyRef = useRef<string | null>(initialParams.company);
  const warmingRetriedRef = useRef<boolean>(false);

  const loadReport = useCallback(async (targetCoin: CoinId, targetShock: number, { silent = false } = {}) => {
    const reqId = ++reqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    if (!silent) {
      setLoading(true);
      setErrorMsg(null);
      if (!pendingCompanyRef.current) {
        setSelectedCompany(null);
      }
    }
    try {
      const res = await fetch(`/api/treasuries/${targetCoin}?shock=${targetShock}`, {
        signal: ctrl.signal,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      if (reqId !== reqRef.current) return;
      setReport(json);
      setErrorMsg(null);
    } catch (err) {
      if (ctrl.signal.aborted || reqId !== reqRef.current) return;
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch public treasury data');
      }
    } finally {
      if (reqId === reqRef.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    warmingRetriedRef.current = false;
    const timer = window.setTimeout(() => {
      loadReport(coinId, shockPct);
    }, 60);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [coinId, shockPct, loadReport]);

  // If Solana RPC was warming on first boot, silently refresh once after 2.5s to backfill Epoch & APR
  useEffect(() => {
    if (
      report?.coin.id === 'solana' &&
      report.meta.rpcStatus === 'warming' &&
      !warmingRetriedRef.current &&
      !loading
    ) {
      warmingRetriedRef.current = true;
      const t = window.setTimeout(() => {
        loadReport(coinId, shockPct, { silent: true });
      }, 2500);
      return () => window.clearTimeout(t);
    }
  }, [report, coinId, shockPct, loading, loadReport]);

  // Resolve ?company=<entityId|slug> deep link once the target asset report loads
  useEffect(() => {
    const target = pendingCompanyRef.current;
    if (!target || !report || report.coin.id !== coinId) return;
    const match = report.companies.find((c) => {
      const id = (c.entityId || '').toLowerCase();
      const slug = slugifyCompany(c.name);
      const sym = c.symbol.toLowerCase();
      return id === target || slug === target || sym === target;
    });
    pendingCompanyRef.current = null;
    if (match) {
      setSelectedCompany(match);
    }
  }, [report, coinId]);

  // Keep browser address bar synced for frictionless sharing without cluttering default Spot URL
  useEffect(() => {
    const companyKey = selectedCompany ? getCompanyKey(selectedCompany) : pendingCompanyRef.current;
    const nextUrl =
      coinId === 'solana' && shockPct === 0 && !companyKey
        ? window.location.pathname
        : `${window.location.pathname}${buildScenarioQuery(coinId, shockPct, companyKey)}`;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [coinId, shockPct, selectedCompany]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [coinId, filterMode]);

  const isReportSynced = Boolean(report && report.coin.id === coinId && report.shockPct === shockPct && !loading);
  const activeShock = report ? report.shockPct : shockPct;
  const activeCoin = report?.coin || { id: coinId, symbol: coinId === 'bitcoin' ? 'BTC' : coinId === 'ethereum' ? 'ETH' : 'SOL', name: coinId === 'bitcoin' ? 'Bitcoin' : coinId === 'ethereum' ? 'Ethereum' : 'Solana' };

  const shareUrl = useMemo(() => {
    const origin = window.location.origin;
    const targetCoin = report ? report.coin.id : coinId;
    const targetShock = report ? report.shockPct : shockPct;
    const companyKey = selectedCompany ? getCompanyKey(selectedCompany) : null;
    return `${origin}/${buildScenarioQuery(targetCoin, targetShock, companyKey)}`;
  }, [report, coinId, shockPct, selectedCompany]);

  const visibleCompanies = useMemo(() => {
    const rows = report?.companies || [];
    if (filterMode === 'disclosed') {
      return rows.filter((c) => c.disclosureStatus === 'ACTIVE_DISCLOSED');
    }
    if (filterMode === 'underwater') {
      return rows.filter((c) => c.isUnderwater === true);
    }
    return rows;
  }, [report, filterMode]);

  const displayedCompanies = visibleCompanies.slice(0, visibleLimit);

  function handleExportCsv() {
    if (!report || !isReportSynced) return;
    window.location.href = `/api/treasuries/${report.coin.id}/export.csv?shock=${report.shockPct}`;
    toast.success(
      `Downloading ${report.coin.symbol} treasury dataset (${report.shockPct >= 0 ? `+${report.shockPct}` : report.shockPct}%)`,
    );
  }

  async function handleCopyShareLink(overrideCompany?: TreasuryCompany | null) {
    const targetCoin = report ? report.coin.id : coinId;
    const targetShock = report ? report.shockPct : shockPct;
    const cKey = overrideCompany !== undefined
      ? (overrideCompany ? getCompanyKey(overrideCompany) : null)
      : (selectedCompany ? getCompanyKey(selectedCompany) : null);
    const url = `${window.location.origin}/${buildScenarioQuery(targetCoin, targetShock, cKey)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(cKey ? 'Copied company scenario link' : 'Copied shareable scenario link');
    } catch {
      toast.error('Clipboard permission unavailable');
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#fbf8f3] text-[#1c1917]">
      <Toaster position="bottom-right" />
      <div className="h-[3px] w-full bg-[#990f3d]" />

      {/* Crisp Editorial Single-Row Header */}
      <header className="sticky top-0 z-30 border-b border-[#e5dfd6] bg-[#fbf8f3]/95 backdrop-blur-sm">
        <div className="mx-auto flex min-h-[54px] max-w-[1180px] flex-wrap items-center justify-between gap-3 px-5 py-2">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <img src="/favicon.svg" alt="" width={20} height={20} className="block h-5 w-5" />
              <span className="font-editorial text-[18px] font-semibold tracking-[-0.02em] text-[#1c1917]">
                TreasuryStress
              </span>
            </div>

            <nav aria-label="Treasury asset" className="inline-flex rounded-md border border-[#e5dfd6] bg-[#ffffff] p-0.5 text-[12px]">
              {ASSETS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    setCoinId(a.id);
                    setSelectedCompany(null);
                  }}
                  className={`pressable rounded px-2.5 py-1 font-medium ${
                    coinId === a.id
                      ? 'bg-[#1c1917] text-[#ffffff]'
                      : 'text-[#57534e] hover:text-[#1c1917]'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopyShareLink()}
              disabled={!isReportSynced}
              title="Copy shareable scenario link"
              className="pressable hidden items-center gap-1.5 rounded-md border border-[#d4cbc0] bg-[#ffffff] px-2.5 py-1.5 text-[12px] font-medium text-[#1c1917] hover:bg-[#f5efe6] disabled:opacity-50 sm:inline-flex"
            >
              <Link2 className="h-3.5 w-3.5 text-[#57534e]" />
              <span>Copy Link</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!isReportSynced}
              className="pressable hidden items-center gap-1.5 rounded-md border border-[#d4cbc0] bg-[#ffffff] px-3 py-1.5 text-[12px] font-medium text-[#1c1917] hover:bg-[#f5efe6] disabled:opacity-50 sm:inline-flex"
            >
              <Download className="h-3.5 w-3.5 text-[#57534e]" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={() => setEmbedOpen(true)}
              disabled={!isReportSynced}
              className="pressable inline-flex items-center gap-1.5 rounded-md bg-[#990f3d] px-3 py-1.5 text-[12px] font-medium text-[#ffffff] hover:bg-[#7c0c31] disabled:opacity-50"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Embed Chart</span>
            </button>

            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1 text-[12px] text-[#78716c] hover:text-[#1c1917] lg:inline-flex"
            >
              <span>Data by CoinGecko API</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1180px] flex-1 px-5 py-4">
        {/* Compact Editorial Headline & Inline Price-Shock Simulator */}
        <section className="mb-3.5 flex flex-col justify-between gap-3 lg:flex-row lg:items-end">
          <div className="min-w-0 max-w-[66ch]">
            <h1 className="font-editorial m-0 text-[24px] font-semibold leading-[1.18] tracking-[-0.02em] text-[#1c1917]">
              Public {activeCoin.name} Treasury Stress Monitor
            </h1>
            <p className="mt-1 mb-0 text-[13px] text-[#57534e]">
              {report
                ? report.thesisSentence
                : 'Loading live corporate treasury holdings, Solana on-chain supply, and filing history…'}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-[#e5dfd6] bg-[#ffffff] px-3 py-2 text-[12px]">
            <span className="font-medium text-[#57534e]">
              Price Shock
              {!SHOCK_PRESETS.includes(shockPct) && (
                <span className="ml-1 font-mono-num text-[#1c1917]">
                  ({shockPct > 0 ? `+${shockPct}%` : `${shockPct}%`})
                </span>
              )}
            </span>
            <input
              type="range"
              min={-70}
              max={150}
              step={5}
              value={Math.max(-70, Math.min(150, shockPct))}
              aria-label="Simulated price shock percentage"
              onChange={(e) => setShockPct(Number(e.target.value))}
              className="shock-slider w-[96px]"
            />
            <div className="flex items-center gap-1">
              {SHOCK_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setShockPct(p)}
                  className={`pressable rounded px-1.5 py-0.5 font-mono-num text-[11px] ${
                    shockPct === p
                      ? 'bg-[#1c1917] font-medium text-[#ffffff]'
                      : 'text-[#57534e] hover:bg-[#f5efe6]'
                  }`}
                >
                  {p === 0 ? 'Spot' : `${p > 0 ? '+' : ''}${p}%`}
                </button>
              ))}
              {shockPct !== 0 && (
                <button
                  type="button"
                  onClick={() => setShockPct(0)}
                  aria-label="Reset shock to spot"
                  className="pressable ml-0.5 rounded p-1 text-[#78716c] hover:bg-[#f5efe6] hover:text-[#1c1917]"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        </section>

        {errorMsg && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-[#d4cbc0] bg-[#ffffff] px-4 py-3 text-[13px] text-[#1c1917]">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => loadReport(coinId, shockPct)}
              className="pressable shrink-0 rounded border border-[#d4cbc0] bg-[#fbf8f3] px-2.5 py-1 text-[12px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
            >
              Retry
            </button>
          </div>
        )}

        {/* Primary Unified Editorial Research Sheet */}
        <section
          data-primary-surface="true"
          className="overflow-hidden rounded-lg border border-[#e5dfd6] bg-[#ffffff]"
        >
          {report && (
            <div className="grid grid-cols-1 gap-4 border-b border-[#e5dfd6] bg-[#faf6f0] px-5 py-3.5 sm:grid-cols-3 sm:divide-x sm:divide-[#e5dfd6]">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.03em] text-[#78716c] uppercase">
                  {report.solanaOnchain?.corporateCirculatingSharePct
                    ? `Corporate SOL (${report.solanaOnchain.corporateCirculatingSharePct.toFixed(2)}% Live Circ.)`
                    : `Corporate ${report.coin.symbol} (${report.summary.marketCapDominancePct.toFixed(2)}% CG Share)`}
                </div>
                <div className="mt-0.5 font-mono-num text-[21px] font-semibold tracking-[-0.02em] text-[#1c1917]">
                  {report.summary.totalHoldings.toLocaleString('en-US', { maximumFractionDigits: 0 })}{' '}
                  <span className="text-[14px] font-medium text-[#57534e]">{report.coin.symbol}</span>
                </div>
                <div className="mt-0.5 font-mono-num text-[12px] text-[#78716c]">
                  {report.solanaOnchain?.grossStakingAprPct
                    ? `${report.summary.activeCompanyCount} active · Epoch ${report.solanaOnchain.epoch} (${report.solanaOnchain.grossStakingAprPct}% gross APR)`
                    : report.coin.id === 'solana' && report.meta.rpcStatus === 'warming'
                      ? `${report.summary.activeCompanyCount} active · Solana RPC syncing (CG share)`
                      : report.coin.id === 'solana' && report.meta.rpcStatus === 'degraded'
                        ? `${report.summary.activeCompanyCount} active · Solana RPC degraded (CG share)`
                        : `${report.summary.activeCompanyCount} active firms · ${fmtCompactUsd(report.summary.totalStressedValueUsd)} simulated`}
                </div>
              </div>

              <div className="sm:pl-5">
                <div className="text-[11px] font-semibold tracking-[0.03em] text-[#78716c] uppercase">
                  Disclosed Avg Entry vs. {report.shockPct === 0 ? 'Spot' : 'Shocked'}
                </div>
                <div className="mt-0.5 font-mono-num text-[21px] font-semibold tracking-[-0.02em] text-[#1c1917]">
                  {fmtUnit(report.summary.disclosedWeightedAvgCostUsd)}{' '}
                  <span className="text-[13px] font-normal text-[#78716c]">
                    vs {fmtUnit(report.stressedPriceUsd)}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-[#78716c]">
                  {report.summary.disclosedCompanyCount} cost-disclosed ({report.summary.disclosedHoldingsSharePct}% vol) · {report.summary.undisclosedCompanyCount} undisclosed
                </div>
              </div>

              <div className="sm:pl-5">
                <div className="text-[11px] font-semibold tracking-[0.03em] text-[#78716c] uppercase">
                  Cost-Disclosed Net P&amp;L
                </div>
                <div
                  className={`mt-0.5 font-mono-num text-[21px] font-semibold tracking-[-0.02em] ${
                    report.summary.disclosedNetPnlUsd < 0 ? 'text-[#990f3d]' : 'text-[#1e6b52]'
                  }`}
                >
                  {report.summary.disclosedNetPnlUsd >= 0 ? '+' : ''}
                  {fmtCompactUsd(report.summary.disclosedNetPnlUsd)}
                  {report.summary.disclosedNetPnlPct !== null && (
                    <span className="ml-1.5 text-[13px] font-medium">
                      ({report.summary.disclosedNetPnlPct >= 0 ? '+' : ''}
                      {report.summary.disclosedNetPnlPct.toFixed(1)}%)
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px] text-[#78716c]">
                  <span>
                    {report.summary.underwaterCount} of {report.summary.disclosedCompanyCount} underwater
                  </span>
                  <button
                    type="button"
                    onClick={() => setProofOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-[#1c1917] underline-offset-4 hover:underline"
                  >
                    <Database className="h-3 w-3" />
                    <span>Provenance</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Compact Filter Bar Inside Sheet */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5dfd6] px-4 py-2 text-[12px]">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['all', `All (${report?.companies.length ?? 0})`],
                  ['disclosed', `Cost-Disclosed (${report?.summary.disclosedCompanyCount ?? 0})`],
                  ['underwater', `Underwater (${report?.summary.underwaterCount ?? 0})`],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`pressable rounded px-2 py-0.5 ${
                    filterMode === mode
                      ? 'bg-[#1c1917] font-medium text-[#ffffff]'
                      : 'text-[#57534e] hover:bg-[#f5efe6]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[#78716c]">
              {loading && report
                ? 'Updating scenario…'
                : errorMsg && report && !isReportSynced
                  ? `Showing last loaded snapshot (${report.coin.symbol} ${report.shockPct === 0 ? 'Spot' : `${report.shockPct > 0 ? '+' : ''}${report.shockPct}%`})`
                  : 'CoinGecko snapshot (filing dates vary) · Click any row for filings & 365d curve'}
            </span>
          </div>

          <div className="table-scroll">
            <table className="research-table">
              <thead>
                <tr>
                  <th scope="col" className="text-left">Company</th>
                  <th scope="col" className="text-right">Holdings ({activeCoin.symbol})</th>
                  <th scope="col" className="text-right">Avg Entry</th>
                  <th scope="col" className="text-right">
                    {activeShock === 0 ? 'Live Value' : `Value (${activeShock > 0 ? '+' : ''}${activeShock}%)`}
                  </th>
                  <th scope="col" className="text-right">Unrealized P&amp;L</th>
                  <th scope="col" className="text-right">Breakeven</th>
                  <th scope="col" className="w-8" aria-label="Dossier" />
                </tr>
              </thead>
              <tbody className={loading && report ? 'opacity-60 transition-opacity' : ''}>
                {loading && !report ? (
                  <tr>
                    <td colSpan={7} className="py-16 text-center text-[#78716c]">
                      Fetching live public treasury filings from CoinGecko &amp; Solana RPC…
                    </td>
                  </tr>
                ) : displayedCompanies.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-[#78716c]">
                      No companies match this filter under the current {activeShock >= 0 ? `+${activeShock}%` : `${activeShock}%`} price shock.
                    </td>
                  </tr>
                ) : (
                  displayedCompanies.map((c) => (
                    <tr
                      key={`${c.rank}-${c.name}`}
                      data-selected={selectedCompany?.name === c.name ? 'true' : 'false'}
                      onClick={() => {
                        if (isReportSynced) setSelectedCompany(c);
                      }}
                      className="research-row cursor-pointer"
                    >
                      <th scope="row" className="text-left font-normal">
                        <div className="text-[14px] font-medium text-[#1c1917]">{c.name}</div>
                        <div className="mt-0.5 font-mono-num text-[11px] text-[#78716c]">
                          {c.symbol || '—'} · {c.country} ·{' '}
                          {c.onchainCirculatingPct !== null
                            ? `${c.onchainCirculatingPct.toFixed(3)}% SOL circ`
                            : `${c.supplyPct.toFixed(3)}% CG share`}
                        </div>
                      </th>
                      <td className="whitespace-nowrap text-right font-mono-num text-[13px] font-medium text-[#1c1917]">
                        {c.holdings.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono-num text-[13px] text-[#57534e]">
                        {c.disclosureStatus === 'ACTIVE_DISCLOSED'
                          ? fmtUnit(c.avgEntryUsd)
                          : c.disclosureStatus === 'EXITED'
                            ? 'Exited'
                            : 'Undisclosed'}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono-num text-[13px] font-medium text-[#1c1917]">
                        {fmtCompactUsd(c.stressedValueUsd)}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono-num text-[13px]">
                        {c.disclosureStatus === 'ACTIVE_DISCLOSED' ? (
                          <div className={c.isUnderwater ? 'font-medium text-[#990f3d]' : 'font-medium text-[#1e6b52]'}>
                            {(c.stressedPnlUsd || 0) >= 0 ? '+' : ''}
                            {fmtCompactUsd(c.stressedPnlUsd)}
                            <div className="text-[11px] font-normal">
                              {(c.stressedPnlPct || 0) >= 0 ? '+' : ''}
                              {c.stressedPnlPct?.toFixed(1)}%
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#78716c]">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono-num text-[12px] text-[#57534e]">
                        {c.pctToBreakeven === null
                          ? '—'
                          : c.pctToBreakeven > 0
                            ? `+${c.pctToBreakeven.toFixed(0)}% needed`
                            : `${Math.abs(c.pctToBreakeven).toFixed(0)}% buffer`}
                      </td>
                      <td className="text-right text-[#a8a29e]">
                        <ChevronRight className="inline h-4 w-4" />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {visibleCompanies.length > visibleLimit && (
            <div className="flex items-center justify-between border-t border-[#e5dfd6] bg-[#faf6f0] px-4 py-2.5 text-[12px] text-[#57534e]">
              <span>
                Showing {displayedCompanies.length} of {visibleCompanies.length} companies
              </span>
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                className="pressable rounded border border-[#d4cbc0] bg-[#ffffff] px-3 py-1 font-medium text-[#1c1917] hover:bg-[#f5efe6]"
              >
                Load {Math.min(PAGE_SIZE, visibleCompanies.length - visibleLimit)} more
              </button>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-[#e5dfd6] bg-[#fbf8f3]">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-5 py-4 text-[12px] text-[#78716c]">
          <div>
            TreasuryStress · Public crypto treasury stress-testing &amp; live Solana on-chain supply benchmarks.
          </div>
          <div className="flex items-center gap-4">
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[#1c1917] hover:underline"
            >
              Data by CoinGecko API
            </a>
            <a href="/api/health" className="hover:text-[#1c1917]">
              /api/health
            </a>
          </div>
        </div>
      </footer>

      <DossierDrawer
        company={selectedCompany}
        coin={activeCoin}
        shockPct={activeShock}
        stressedPriceUsd={report?.stressedPriceUsd || 0}
        solanaOnchain={report?.solanaOnchain || null}
        onCopyLink={selectedCompany ? () => handleCopyShareLink(selectedCompany) : undefined}
        onClose={() => setSelectedCompany(null)}
      />

      <EmbedDrawer
        open={embedOpen}
        onOpenChange={setEmbedOpen}
        report={report}
        shareUrl={shareUrl}
      />

      <ProofDrawer
        open={proofOpen}
        onOpenChange={setProofOpen}
        proofs={report?.meta.proofs || []}
        generatedAt={report?.meta.generatedAt || null}
        dataFetchedAt={report?.meta.dataFetchedAt || null}
        anyStale={Boolean(report?.meta.anyStale)}
        rpcStatus={report?.meta.rpcStatus}
        solanaOnchain={report?.solanaOnchain || null}
      />
    </div>
  );
}

export default App;
