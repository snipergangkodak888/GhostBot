import { FLAP_TOTAL_SUPPLY } from './amm-math/flap-curve'
import type { AdapterContext } from './types'

const PORTAL = '0xb30d8c4216e1f21f27444d2ffaee3ad577808678'
const THRESHOLD = (FLAP_TOTAL_SUPPLY * 80n / 100n).toString()
// Standard token terms from the X Layer Portal. Use effectiveBuyFeeBps
// (100), not the generic bondingCurveFeeBps (125).
export const FLAP_NATIVE_TERMS = {
  hRaw: '108002126000000000000000000', kRaw: '31301060059500000000000000000', rRaw: '28250000000000000000',
  chain: 'xlayer', quoteClass: 'native', customTerms: true, portalAddress: PORTAL, tokenKind: 'standard',
  thresholdRaw: THRESHOLD, curveFeeBps: 100, perWalletCapPct: 0, crossingMinSupplyPct: 0.41,
  bundleWallets: 54, graduationWallets: 51, migrationDex: 'uniswap-v2', poolFeeBps: 30,
  poolBuyTaxBps: 0, migrationRetentionBps: 0,
} as const

export function validateXLayerFlap(ctx: AdapterContext) {
  const { request, targetPct } = ctx
  const t = request.terms
  if (request.quote.symbol !== 'OKB' || request.quote.decimals !== 18 || request.quote.address ||
      Object.entries(FLAP_NATIVE_TERMS).some(([key, value]) => t[key] !== value)) {
    throw new Error('Refresh the standard native OKB Flap terms for X Layer before calculating.')
  }
  if (targetPct > 79 && targetPct < 80) throw new Error('Flap bundles stop at 79%. Graduation bundles start at 80%.')
  return targetPct >= 80 ? FLAP_NATIVE_TERMS.graduationWallets : FLAP_NATIVE_TERMS.bundleWallets
}
