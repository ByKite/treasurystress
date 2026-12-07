export type CoinId = 'solana' | 'bitcoin' | 'ethereum';
export type RpcStatus = 'ok' | 'stale' | 'warming' | 'degraded' | 'not_applicable';

export interface CoinMeta {
  id: CoinId;
  symbol: string;
  name: string;
}

export interface SolanaOnchainMetrics {
  slot: number;
  epoch: number;
  totalSol: number;
  circulatingSol: number;
  stakedSol: number;
  stakedRatioPct: number | null;
  activeValidatorCount: number;
  validatorInflationPct: number;
  grossStakingAprPct: number | null;
  corporateCirculatingSharePct: number | null;
  corporateTotalSharePct: number | null;
  corporateGrossStakingYieldSol: number | null;
  corporateGrossStakingYieldUsd: number | null;
}

export interface TreasuryCompany {
  rank: number;
  name: string;
  symbol: string;
  country: string;
  entityId: string | null;
  figi: string | null;
  holdings: number;
  supplyPct: number;
  onchainCirculatingPct: number | null;
  estAnnualStakingYieldSol: number | null;
  estAnnualStakingYieldUsd: number | null;
  disclosureStatus: 'ACTIVE_DISCLOSED' | 'ACTIVE_UNDISCLOSED' | 'EXITED';
  entryValueUsd: number | null;
  avgEntryUsd: number | null;
  reportedCurrentValueUsd: number;
  spotValueUsd: number;
  stressedValueUsd: number;
  spotPnlUsd: number | null;
  spotPnlPct: number | null;
  stressedPnlUsd: number | null;
  stressedPnlPct: number | null;
  isUnderwater: boolean | null;
  pctToBreakeven: number | null;
}

export interface ApiProof {
  provider: string;
  endpoint: string;
  status: number;
  latencyMs: number;
  cached: boolean;
  revalidating?: boolean;
  staleFallback?: boolean;
  staleReason?: string;
  degraded?: boolean;
  rpcStatus?: string;
  fetchedAt: string;
}

export interface TreasuryReportResponse {
  coin: CoinMeta;
  shockPct: number;
  spotPriceUsd: number;
  stressedPriceUsd: number;
  change24hPct: number | null;
  thesisSentence: string;
  solanaOnchain: SolanaOnchainMetrics | null;
  summary: {
    totalHoldings: number;
    totalSpotValueUsd: number;
    totalStressedValueUsd: number;
    marketCapDominancePct: number;
    disclosedHoldingsSharePct: number;
    totalCompanies: number;
    activeCompanyCount: number;
    disclosedCompanyCount: number;
    undisclosedCompanyCount: number;
    exitedCompanyCount: number;
    disclosedHoldings: number;
    disclosedEntryTotalUsd: number;
    disclosedSpotValueUsd: number;
    disclosedStressedValueUsd: number;
    disclosedWeightedAvgCostUsd: number | null;
    disclosedNetPnlUsd: number;
    disclosedNetPnlPct: number | null;
    underwaterCount: number;
    aboveWaterCount: number;
    underwaterHoldings: number;
    underwaterDeficitUsd: number;
  };
  companies: TreasuryCompany[];
  embed: {
    svgUrl: string;
    iframeUrl: string;
    csvUrl: string;
    shareUrl?: string;
  };
  attribution: string;
  attributionUrl: string;
  meta: {
    generatedAt: string;
    dataFetchedAt: string;
    anyStale: boolean;
    rpcStatus?: RpcStatus;
    disclosureNote?: string;
    stakingAssumption?: string | null;
    proofs: ApiProof[];
  };
}

export interface EntityFilingTx {
  dateMs: number;
  dateIso: string | null;
  coinId: string;
  type: string;
  holdingNetChange: number;
  transactionValueUsd: number | null;
  holdingBalance: number;
  averageEntryValueUsd: number | null;
  sourceUrl: string | null;
}

export interface HoldingChartPoint {
  ts: number;
  date: string;
  holdings: number;
  valueUsd: number | null;
}

export interface EntityDossierResponse {
  entityId: string;
  coinId: CoinId;
  transactions: EntityFilingTx[];
  holdingChart: HoldingChartPoint[];
  proofs: ApiProof[];
  attribution: string;
}
