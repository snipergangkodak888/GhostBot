import { uniswapV2GetAmountIn, uniswapV2GetAmountOut } from './amm-math/uniswap-v2'
import type { AdapterContext, AdapterResult } from './types'
import { ceilDiv, splitRaw } from './utils'

// Standard, uncapped OKB bonding curve. Fair launches and taxed pools have
// different rules. See https://vect.fun/app/guide/developers and
// https://docs.sumo.trade/launch-tokens/xlayer-vect-launch.
const WAD = 10n ** 18n
const SUPPLY = 1_000_000_000n * WAD
const CURVE = 800_000_000n * WAD
const BPS = 10_000n
export const VECT_NATIVE_TERMS = {
  reserveRaw: '20000000000000000000', feeBps: 100, creatorFeeBps: 30, poolFeeBps: 30,
  bundleMaxPct: 79, graduationMaxPct: 99, bundleWalletLimit: 96, graduationWalletLimit: 63,
} as const

function checkTerms(terms: Record<string, unknown>) {
  for (const [key, expected] of Object.entries(VECT_NATIVE_TERMS)) {
    if (terms[key] !== expected) throw new Error(`VECT ${key} differs from the verified native OKB profile.`)
  }
}

export function calculateVect(ctx: AdapterContext): AdapterResult {
  const { request, targetRaw, buyerCount } = ctx
  checkTerms(request.terms)
  if (request.quote.symbol !== 'OKB' || request.quote.decimals !== 18 || request.quote.address || request.base.decimals !== 18 ||
      ctx.supplyRaw !== SUPPLY || ctx.liquidityRaw !== 0n || ctx.retainedRaw !== 0n) {
    throw new Error('VECT requires native OKB, 1 billion 18-decimal tokens, zero retained supply and no initial LP.')
  }
  const t = VECT_NATIVE_TERMS
  const graduation = targetRaw >= CURVE
  const maxPct = graduation ? t.graduationMaxPct : t.bundleMaxPct
  if (ctx.targetPct > maxPct) throw new Error('VECT supports up to 79% on the curve or 80–99% with graduation.')
  const limit = graduation ? t.graduationWalletLimit : t.bundleWalletLimit
  if (buyerCount > limit) throw new Error(`VECT allows at most ${limit} bundle wallets in this mode.`)
  const poolCount = targetRaw > CURVE ? request.operations.poolBuyerCount ?? 2 : 0
  const curveCount = poolCount ? request.operations.curveBuyerCount ?? buyerCount - poolCount : buyerCount
  if (curveCount < 1 || curveCount + poolCount !== buyerCount) throw new Error('VECT curve and pool buyer counts must add up to the total buyer count.')

  // LaunchCurve.curves, quoteBuy and graduationTarget verified on X Layer,
  // block 0x4c2f76f, contract 0x57350aAC04DcbfDa0aDCCE69808232D138f57Bd4.
  // Raising 3× the opening OKB reserve sells 3/4 of the virtual token reserve.
  const initialQuote = BigInt(t.reserveRaw)
  let quote = initialQuote, token = CURVE * 4n / 3n, actual = 0n, buyRaw = 0n
  const curveBuys = [], poolBuys = []
  const feeRate = BigInt(t.feeBps)
  const curveTarget = graduation ? CURVE : targetRaw
  let cumulative = 0n
  for (const allocation of splitRaw(curveTarget, curveCount)) {
    cumulative += allocation
    const wanted = cumulative - actual
    const required = ceilDiv(quote * wanted, token - wanted)
    // Curve fees round down on the gross input. The creator gets part of
    // this fee, so charging a second creator fee would overstate funding.
    const gross = (required - 1n) * BPS / (BPS - feeRate) + 1n
    const fee = gross * feeRate / BPS
    const net = gross - fee
    const output = token * net / (quote + net)
    const delivered = output > CURVE - actual ? CURVE - actual : output
    if (delivered < wanted) throw new Error('VECT curve buy failed its forward quote check.')
    quote += net
    token -= delivered
    actual += delivered
    buyRaw += gross
    curveBuys.push({ gross, fee, net, delivered })
  }
  const raisedRaw = quote - initialQuote
  if (graduation) {
    // Only the principal and unsold inventory transfer to the pool. Virtual
    // reserves vanish, and the principal is already funded by the curve buys.
    quote = raisedRaw
    token = SUPPLY - CURVE
    const allocations = poolCount ? splitRaw(targetRaw - CURVE, poolCount) : []
    for (const allocation of allocations) {
      cumulative += allocation
      const params = { reserveIn: quote, reserveOut: token, feeBps: t.poolFeeBps }
      const input = uniswapV2GetAmountIn({ ...params, amountOut: cumulative - actual })
      const delivered = uniswapV2GetAmountOut({ ...params, amountIn: input })
      if (delivered < cumulative - actual) throw new Error('VECT pool buy failed its forward quote check.')
      quote += input
      token -= delivered
      actual += delivered
      buyRaw += input
      poolBuys.push({ input, delivered })
    }
  }
  return {
    buyRaw, actualBaseRaw: actual, fdvQuote: Number(quote * SUPPLY / token) / 1e18,
    phase: poolCount ? 'Curve + Uniswap V2' : graduation ? 'Curve → migration' : 'Bonding curve',
    details: { curveBuys, poolBuys, raisedRaw, finalQuoteRaw: quote, finalTokenRaw: token },
    warnings: ['VECT assumes an uncapped, tax-free OKB launch. Creator fees remain unclaimed.',
      ...(graduation ? ['Any Sumo Graduation Bundle charge requires a separate launch fee allowance.'] : [])],
  }
}
