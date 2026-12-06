import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ApiProof } from '../types';

interface ProofDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  proofs: ApiProof[];
  generatedAt: string | null;
}

export function ProofDrawer({ open, onOpenChange, proofs, generatedAt }: ProofDrawerProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="drawer-overlay" />
        <Dialog.Content className="drawer-panel">
          <div className="flex items-start justify-between gap-4 border-b border-[#e5dfd6] px-6 py-5">
            <div>
              <Dialog.Title className="font-editorial m-0 text-[20px] font-semibold text-[#1c1917]">
                Live CoinGecko Data Provenance
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-[#78716c]">
                Server-side CoinGecko Analyst API calls backing this report (keys never touch the browser).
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
            <div className="rounded-md border border-[#e5dfd6] bg-[#fbf8f3] px-4 py-3 text-[12px] text-[#57534e]">
              Snapshot timestamp:{' '}
              <span className="font-mono-num text-[#1c1917]">{generatedAt || '—'}</span>
            </div>

            <div className="divide-y divide-[#f0ebe3] rounded-md border border-[#e5dfd6]">
              {proofs.map((p, idx) => (
                <div key={`${p.endpoint}-${idx}`} className="flex items-center justify-between gap-3 px-4 py-3 text-[12px]">
                  <div className="min-w-0">
                    <div className="font-medium text-[#1c1917]">{p.provider}</div>
                    <div className="truncate font-mono-num text-[11px] text-[#78716c]">{p.endpoint}</div>
                  </div>
                  <div className="shrink-0 text-right font-mono-num text-[11px] text-[#57534e]">
                    <div>HTTP {p.status}</div>
                    <div className="text-[#78716c]">{p.cached ? 'cached' : `${p.latencyMs}ms`}</div>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-[12px] text-[#78716c]">
              Methodology note: Companies with <span className="font-mono-num">total_entry_value_usd = 0</span> are marked{' '}
              <em>Undisclosed</em> and never assigned a fake $0 cost basis. Companies with{' '}
              <span className="font-mono-num">total_holdings = 0</span> are separated as <em>Exited</em>.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
