import * as Dialog from '@radix-ui/react-dialog';
import { Code2, Copy, ExternalLink, Link2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { TreasuryReportResponse } from '../types';

interface EmbedDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: TreasuryReportResponse | null;
  shareUrl?: string;
}

export function EmbedDrawer({ open, onOpenChange, report, shareUrl }: EmbedDrawerProps) {
  if (!report) return null;

  const baseOrigin = report.embed.iframeUrl.replace(/\/embed\/.*/, '');
  const canonicalShareUrl =
    report.embed.shareUrl ||
    shareUrl ||
    `${baseOrigin}/?coin=${report.coin.id}&shock=${report.shockPct}`;

  const markdownSnippet = `![${report.coin.name} Public Treasury Stress Test](${report.embed.svgUrl})\n\n*Live chart by [TreasuryStress](${canonicalShareUrl}) · Data by [CoinGecko API](https://www.coingecko.com/en/api)${report.coin.id === 'solana' ? ' + Solana Mainnet RPC' : ''}*`;
  const htmlImgSnippet = `<a href="${canonicalShareUrl}" target="_blank" rel="noopener noreferrer"><img src="${report.embed.svgUrl}" alt="${report.coin.name} Public Treasury Stress Test" width="800" height="430" loading="lazy" /></a>`;
  const iframeSnippet = `<iframe src="${report.embed.iframeUrl}" width="100%" height="440" style="border:1px solid #e5dfd6;border-radius:8px;" loading="lazy" title="${report.coin.name} Public Treasury Stress Test"></iframe>`;
  const citationDate = (report.meta.dataFetchedAt || report.meta.generatedAt).slice(0, 10);
  const citationText = `TreasuryStress (fetched ${citationDate}). "${report.coin.name} Public Company Treasury Stress Analysis (${report.shockPct === 0 ? 'Live Spot' : `${report.shockPct > 0 ? '+' : ''}${report.shockPct}% Shock`})." Live spot pricing & CoinGecko corporate treasury snapshot (individual SEC/IR filing dates vary). ${canonicalShareUrl}`;

  async function copyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error('Clipboard permission unavailable');
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="drawer-overlay" />
        <Dialog.Content className="drawer-panel">
          <div className="flex items-start justify-between gap-4 border-b border-[#e5dfd6] px-6 py-5">
            <div>
              <Dialog.Title className="font-editorial m-0 text-[20px] font-semibold text-[#1c1917]">
                Embed &amp; Share Live Chart
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-[#78716c]">
                Verified formats for GitHub Markdown / Gist, HTML &lt;img&gt;, and interactive &lt;iframe&gt;, plus a direct link to this scenario.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close embed drawer"
                className="pressable rounded-md border border-[#e5dfd6] p-1.5 text-[#57534e] hover:bg-[#f5efe6]"
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* Live Rendered SVG Preview */}
            <div>
              <div className="mb-2 flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#1c1917]">Live Server-Rendered SVG Card</span>
                <a
                  href={`/api/embed/${report.coin.id}/card.svg${report.shockPct !== 0 ? `?shock=${report.shockPct}` : ''}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#990f3d] hover:underline"
                >
                  <span>Open SVG</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="overflow-hidden rounded-md border border-[#e5dfd6] bg-[#fbf8f3]">
                <img
                  src={`/api/embed/${report.coin.id}/card.svg${report.shockPct !== 0 ? `?shock=${report.shockPct}` : ''}`}
                  alt={`${report.coin.name} live treasury stress card`}
                  className="block h-auto w-full"
                />
              </div>
            </div>

            {/* Shareable Scenario Deep Link */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#1c1917]">
                  <Link2 className="h-3.5 w-3.5 text-[#78716c]" />
                  Shareable Scenario Deep Link
                </span>
                <button
                  type="button"
                  onClick={() => copyText('scenario link', canonicalShareUrl)}
                  className="pressable inline-flex items-center gap-1 rounded border border-[#e5dfd6] bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="m-0 overflow-x-auto rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3 font-mono-num text-[11px] text-[#1c1917]">
                {canonicalShareUrl}
              </pre>
            </div>

            {/* Markdown (GitHub / Gist / README) */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#1c1917]">
                  <Code2 className="h-3.5 w-3.5 text-[#78716c]" />
                  GitHub Markdown / Gist (Live SVG)
                </span>
                <button
                  type="button"
                  onClick={() => copyText('Markdown embed', markdownSnippet)}
                  className="pressable inline-flex items-center gap-1 rounded border border-[#e5dfd6] bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="m-0 overflow-x-auto rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3 font-mono-num text-[11px] text-[#1c1917]">
                {markdownSnippet}
              </pre>
            </div>

            {/* HTML <img> Tag */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#1c1917]">HTML &lt;img&gt; Tag (Live SVG)</span>
                <button
                  type="button"
                  onClick={() => copyText('HTML img tag', htmlImgSnippet)}
                  className="pressable inline-flex items-center gap-1 rounded border border-[#e5dfd6] bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </button>
              </div>
              <pre className="m-0 overflow-x-auto rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3 font-mono-num text-[11px] text-[#1c1917]">
                {htmlImgSnippet}
              </pre>
            </div>

            {/* Interactive HTML Iframe Snippet */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#1c1917]">Interactive HTML &lt;iframe&gt; Widget</span>
                <div className="flex items-center gap-2">
                  <a
                    href={`/embed/${report.coin.id}${report.shockPct !== 0 ? `?shock=${report.shockPct}` : ''}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-[#78716c] hover:text-[#1c1917] hover:underline"
                  >
                    Preview
                  </a>
                  <button
                    type="button"
                    onClick={() => copyText('iframe code', iframeSnippet)}
                    className="pressable inline-flex items-center gap-1 rounded border border-[#e5dfd6] bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
                  >
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </button>
                </div>
              </div>
              <pre className="m-0 overflow-x-auto rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3 font-mono-num text-[11px] text-[#1c1917]">
                {iframeSnippet}
              </pre>
            </div>

            {/* Research Citation */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#1c1917]">Editorial Citation</span>
                <button
                  type="button"
                  onClick={() => copyText('citation', citationText)}
                  className="pressable inline-flex items-center gap-1 rounded border border-[#e5dfd6] bg-[#ffffff] px-2 py-0.5 text-[11px] font-medium text-[#1c1917] hover:bg-[#f5efe6]"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy</span>
                </button>
              </div>
              <p className="m-0 rounded-md border border-[#e5dfd6] bg-[#fbf8f3] p-3 text-[12px] text-[#57534e]">
                {citationText}
              </p>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
