import type { AdapterContext } from './types'

// Verified with Sumo full_range terms at 10 and 20 OKB. Native OKB sorts
// first. The full supply is paired, so opening MC equals the chosen LP.
// This hookless profile shares V3's integer swap math and tick rounding.
export const V4_NATIVE_TERMS = {
  liquidityMode: 'full_range', lockLiquidity: true, feePips: 10000, tickSpacing: 200, tokenIsToken0: false,
  supplyWei: '1000000000000000000000000000', launchFeeWei: '0', maxBundleWallets: 80, maxSupplyControlPct: 99.9999,
} as const

export function validateXLayerV4(ctx: AdapterContext) {
  const { request, liquidityRaw, supplyRaw, retainedRaw, buyerCount, targetPct } = ctx
  if (liquidityRaw <= 0n || supplyRaw !== BigInt(V4_NATIVE_TERMS.supplyWei) || retainedRaw !== 0n ||
      Object.entries(V4_NATIVE_TERMS).some(([key, value]) => request.terms[key] !== value)) {
    throw new Error('X Layer V4 requires the native OKB full-range profile and positive liquidity.')
  }
  if (buyerCount > V4_NATIVE_TERMS.maxBundleWallets || targetPct > V4_NATIVE_TERMS.maxSupplyControlPct) {
    throw new Error('X Layer V4 allows up to 80 buyers and 99.9999% supply control.')
  }
}
