import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ApiProof, SolanaOnchainMetrics } from '../types';

interface ProofDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  proofs: ApiProof[];
  generatedAt: string | null;
  dataFetchedAt: string | null;
  anyStale: boolean;
  solanaOnchain: SolanaOnchainMetrics | null;
}

export function ProofDrawer({
  open,
  onOpenChange,
  proofs,
  generatedAt,
  dataFetchedAt,
  anyStale,
  solanaOnchain,
}: ProofDrawerProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="drawer-overlay" />
        <Dialog.Content className="drawer-panel">
          <div className="flex items-start justify-between gap-4 border-b border-[#e5dfd6] px-6 py-5">
            <div>
              <Dialog.Title className="font-editorial m-0 text-[20px] font-semibold text-[#1c1917]">
                Data Provenance &amp; Freshness
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-[#78716c]">
                Server-side CoinGecko API and live Solana Mainnet RPC calls backing this stress report.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close provenance drawer"
                className="pressable rounded-md border border-[#e5dfd6] p-1.5 text-[#57534e] hover:bg-[#f5efe6]"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1 rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-3 text-[12px] text-[#57534e]">
              <div className="flex items-center justify-between gap-2">
                <span>Upstream data fetched:</span>
                <span className="font-mono-num text-[#1c1917]">{dataFetchedAt || '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Report rendered at:</span>
                <span className="font-mono-num text-[#78716c]">{generatedAt || '—'}</span>
              </div>
              {anyStale && (
                <div className="pt-1 font-medium text-[#990f3d]">
                  Stale fallback active on one or more upstreams; timestamps below reflect actual fetch time.
                </div>
              )}
            </div>

            {solanaOnchain && (
              <div className="rounded-md border border-[#e5dfd6] bg-[#ffffff] px-4 py-3 text-[12px]">
                <div className="font-medium text-[#1c1917]">
                  Solana Mainnet On-Chain Benchmark (Epoch {solanaOnchain.epoch} · Slot {solanaOnchain.slot.toLocaleString('en-US')})
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono-num text-[11px] text-[#57534e]">
                  <div>Circulating: {solanaOnchain.circulatingSol.toLocaleString('en-US')} SOL</div>
                  <div>Total Supply: {solanaOnchain.totalSol.toLocaleString('en-US')} SOL</div>
                  <div>Active Stake: {solanaOnchain.stakedSol.toLocaleString('en-US')} SOL ({solanaOnchain.stakedRatioPct}%)</div>
                  <div>Protocol Staking APR: {solanaOnchain.grossStakingAprPct}% ({solanaOnchain.activeValidatorCount} validators)</div>
                </div>
              </div>
            )}

            <div className="divide-y divide-[#f0ebe3] rounded-md border border-[#e5dfd6]">
              {proofs.map((p, idx) => (
                <div key={`${p.endpoint}-${idx}`} className="flex items-start justify-between gap-3 px-4 py-3 text-[12px]">
                  <div className="min-w-0">
                    <div className="font-medium text-[#1c1917]">{p.provider}</div>
                    <div className="truncate font-mono-num text-[11px] text-[#78716c]">{p.endpoint}</div>
                    <div className="mt-0.5 font-mono-num text-[10.5px] text-[#78716c]">
                      Fetched {p.fetchedAt}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono-num text-[11px] text-[#57534e]">
                    <div>HTTP {p.status}</div>
                    <div className={p.staleFallback ? 'font-medium text-[#990f3d]' : 'text-[#78716c]'}>
                      {p.staleFallback ? 'stale fallback' : p.cached ? 'cached' : `${p.latencyMs}ms`}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-[12px] text-[#78716c]">
              Methodology: Companies with <span className="font-mono-num">total_entry_value_usd = 0</span> are marked{' '}
              <em>Undisclosed</em> and excluded from weighted average entry cost and underwater counts. Companies with{' '}
              <span className="font-mono-num">total_holdings = 0</span> are listed separately as <em>Exited</em>.
              Company-level 365-day charts and filing timelines query CoinGecko entity endpoints on demand when opening a dossier row.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
