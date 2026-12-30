/** Public, versioned request format. Decimal amount strings are whole currency units. */
export interface LaunchReportRequest {
  schemaVersion: 1
  title: string
  client?: string
  modelId: string
  /** Opaque ID from the server's verified stock-pair catalogue. */
  stockQuoteId?: string
  chain?: string
  targetsPct: number[]
  liquidityAmounts?: string[]
  base: { symbol: string; decimals: number; supply: string }
  quote: { symbol: string; decimals: number; address?: string; usdPrice?: string; priceAsOf?: string; priceSource?: string }
  stockFundingQuotes?: StockFundingQuote[]
  /** Adapter-specific configuration. Raw integer fields are explicitly named *Raw / *Wei. */
  terms: Record<string, unknown>
  operations: LaunchOperations
  /** Native costs and the dated FX rates used to express them in the quote currency. */
  fundingConversion?: { nativeOperations: LaunchOperations; nativeUsdPrice: string; quoteUsdPrice: string; asOf: string; source: string }
  /** Ghost MM reserve policy and frozen reference FX; absent on legacy snapshots. */
  injectionLiquidity?:
    | { policyVersion: 'ghost-xlayer-flat-v1'; referenceSymbol: 'OKB'; amount: string }
    | { policyVersion: 'ghost-injection-v1'; referenceSymbol: 'SOL' | 'ETH'; referenceUsdPrice: string; quoteUsdPrice: string; asOf: string; source: string }
  termsSource?: { label: string; url?: string; asOf?: string; kind: 'snapshot' | 'user' | 'code-default' }
}

export interface StockFundingQuote {
  quoteId: string
  quoteRaw: string
  nativeRaw: string
  minimumOutputRaw: string
  provider: string
  asOf: string
  slippageBps: number
  treasuryFeeBps: number
  gasRaw: string
}

export interface LaunchOperations {
  /** Every amount in this object is denominated in this quote currency. */
  currencySymbol: string
  buyerCount: number
  /** Meteora-only separate MM wallets; total aged wallets = buyers + injection. */
  injectionWalletCount?: number
  curveBuyerCount?: number
  poolBuyerCount?: number
  /** Flap X Layer counts post-graduation buyers separately from the curve bundle. */
  poolBuyersAdditional?: boolean
  /** Fixed launch funding reserve. Absent in earlier snapshots. */
  operationalBufferAmount?: string
  retainedPct: number
  includeInitialLiquidity: boolean
  setupAmount: string
  buyerGasAmount: string
  /** Total cleanup allowance, independent of holder funding. */
  cleanupAmount: string
  holderCount: number
  holderAmount: string
  tipAmount: string
  launchFeeAmount: string
  /** Funding provider fee deducted from the sent amount; grossed up. */
  providerFeeBps: number
  recipientCount: number
  recipientBufferAmount: string
  sourceGasAmount: string
  agedWalletCount: number
  agedWalletUnitAmount: string
}

export interface ModelCatalogEntry {
  id: string
  label: string
  description: string
  group: string
  requiresLiquidity: boolean
}

export interface ModelPreset {
  label: string
  description: string
  group?: string
  requiresLiquidity?: boolean
  request: LaunchReportRequest
}

export interface AdapterContext {
  request: LaunchReportRequest
  targetPct: number
  targetRaw: bigint
  supplyRaw: bigint
  liquidityRaw: bigint
  buyerCount: number
  retainedRaw: bigint
}

export interface AdapterResult {
  buyRaw: bigint
  /** Only buyers participating in this scenario need their gas allowance. */
  fundedBuyerCount?: number
  /** Purchased plus explicitly retained supply, in base atomic units. */
  actualBaseRaw: bigint
  fdvQuote: number | null
  phase: string
  initialLiquidityRaw?: bigint
  refundableReserveRaw?: bigint
  details: Record<string, unknown>
  warnings?: string[]
}

export interface LaunchReportAmounts {
  buys: string
  initialLiquidity: string
  operations: string
  modelReserves: string
  providerFee: string
  recipientBuffers: string
  sourceGas: string
  funding: string
  agedWallets: string
  injectionLiquidity?: string
  total: string
}

export interface LaunchReportRow {
  id: string
  targetPct: number
  liquidity: string
  status: 'ok' | 'unavailable'
  error?: string
  actualPct?: number
  phase?: string
  amounts?: LaunchReportAmounts
  raw?: LaunchReportAmounts
  fdvQuote?: number | null
  fdvUsd?: number | null
  totalUsd?: number | null
  details?: Record<string, unknown>
  warnings: string[]
}

export interface LaunchReport {
  schemaVersion: 1
  modelVersion: string
  sourceVersion: string
  sourceHashes: Record<string, string>
  pricingVersion: string
  generatedAt: string
  title: string
  client?: string
  modelId: string
  request: LaunchReportRequest
  /** Stock-pair capital rows are funded in the native currency, not stock units. */
  fundingCurrency?: { symbol: string; decimals: number }
  rows: LaunchReportRow[]
  warnings: string[]
  assumptions: string[]
}
