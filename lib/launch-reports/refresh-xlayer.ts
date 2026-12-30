import { fetchLaunchData } from './data-fetch'
import type { LaunchReportRequest } from './types'
import { isXLayer, validateXLayerProfile, XLAYER_OPERATIONAL_BUFFER, XLAYER_PRESETS } from './xlayer'
import { VECT_NATIVE_TERMS } from './xlayer-vect'
import { FLAP_NATIVE_TERMS } from './xlayer-flap'
import { V4_NATIVE_TERMS } from './xlayer-v4'
import { parseAmount } from './utils'

// Sumo's legacy field name covers every native currency. An unknown chain
// silently resolves to Solana, so verify the returned CAIP-2 ID before use.
const PRICE_URL = 'https://api.sumo.trade/market/sol-price-usd?chainId=eip155:196'
export async function xlayerPrice() {
  const key = process.env.SUMO_API_KEY_READ_ONLY?.trim()
  if (!key) throw new Error('Configure SUMO_API_KEY_READ_ONLY on the server for X Layer pricing.')
  const response = await fetchLaunchData(PRICE_URL, { method: 'GET', headers: { Authorization: 'Bearer ' + key } }, 'Sumo OKB price')
  if (!response.ok) throw new Error('Sumo OKB price unavailable (HTTP ' + response.status + ').')
  const data = await response.json().catch(() => null)
  if (data?.chain !== 'eip155:196' || !Number.isFinite(data.solPriceUsd) || data.solPriceUsd <= 0 ||
      !Number.isSafeInteger(data.asOfMs) || Date.now() - data.asOfMs > 5 * 60_000 || data.asOfMs > Date.now() + 60_000) {
    throw new Error('Sumo did not return a current X Layer OKB price.')
  }
  return { price: String(data.solPriceUsd), asOf: new Date(data.asOfMs).toISOString(), source: 'Sumo OKB/USD', url: PRICE_URL }
}

// Sumo requires Trader for /launch/*/terms, even for GET. Use the verified
// native profiles captured below. Never use a higher privilege key at runtime.
const profiles = {
  'xlayer-vect': { terms: VECT_NATIVE_TERMS, asOf: '2026-12-30T18:29:56.281Z' },
  'xlayer-flap': { terms: FLAP_NATIVE_TERMS, asOf: '2026-12-30T18:29:56.277Z' },
  'xlayer-uniswap-v2': { terms: { feeBps: 30 }, asOf: '2026-12-30T18:29:56.633Z' },
  'xlayer-uniswap-v3': { terms: { feePips: 3000 }, asOf: '2026-12-30T18:29:56.791Z' },
  'xlayer-uniswap-v4': { terms: V4_NATIVE_TERMS, asOf: '2026-12-30T18:29:56.961Z' },
}

export async function prepareXLayer(request: LaunchReportRequest): Promise<LaunchReportRequest> {
  const id = request.modelId
  if (!isXLayer(id)) throw new Error('Unsupported X Layer venue.')
  validateXLayerProfile(request)
  const amounts = request.liquidityAmounts ?? []
  if (XLAYER_PRESETS[id].requiresLiquidity && (!amounts.length || amounts.some(amount => parseAmount(amount, 18) <= 0n))) {
    throw new Error('Choose positive initial liquidity in OKB.')
  }
  const { terms, asOf } = profiles[id]
  const url = 'https://docs.sumo.trade/launch-tokens/' + id + '-launch'
  const price = await xlayerPrice()
  const next = structuredClone(request)
  // Replace the allowance on refresh, including when loading a pre-buffer draft.
  next.operations.operationalBufferAmount = XLAYER_OPERATIONAL_BUFFER
  next.quote = { symbol: 'OKB', decimals: 18, usdPrice: price.price, priceAsOf: price.asOf, priceSource: price.source }
  next.terms = { ...terms, _snapshot: { modelId: id, chainId: 196, priceUrl: price.url, observedAt: asOf } }
  next.termsSource = { kind: 'snapshot', label: 'Saved X Layer profile · ' + XLAYER_PRESETS[id].description, asOf, url }
  return next
}
