import type { LaunchReportRequest, ModelPreset } from './types'
import { createGhostOperations } from './pricing'

export const XLAYER_MM = { policyVersion: 'ghost-xlayer-flat-v1', referenceSymbol: 'OKB', amount: '22' } as const
export const XLAYER_MODELS = ['xlayer-vect', 'xlayer-flap', 'xlayer-uniswap-v2', 'xlayer-uniswap-v3', 'xlayer-uniswap-v4'] as const
export type XLayerModel = typeof XLAYER_MODELS[number]
export function isXLayer(id: string): id is XLayerModel {
  return (XLAYER_MODELS as readonly string[]).includes(id)
}

function preset(modelId: XLayerModel, label: string, description: string): ModelPreset {
  const pool = modelId.startsWith('xlayer-uniswap')
  const operations = createGhostOperations('OKB')
  if (!pool) operations.poolBuyerCount = 2
  // Native funding buffers from Sumo's X Layer draft schemas. These balances
  // stay with the launch wallets and are separate from wallet acquisition.
  operations.buyerGasAmount = '0.01'
  if (!pool || modelId === 'xlayer-uniswap-v4') operations.setupAmount = '0.1'
  return {
    label, description, group: 'X Layer', requiresLiquidity: pool,
    request: {
      schemaVersion: 1, modelId, chain: 'X Layer', title: label + ' · launch funding',
      targetsPct: pool ? [40, 50, 60, 70, 75, 80, 85, 90] : [40, 50, 60, 70, 75, 79, 80, 85, 90],
      ...(pool ? { liquidityAmounts: ['10', '20'] } : {}),
      base: { symbol: 'TOKEN', decimals: 18, supply: '1000000000' },
      quote: { symbol: 'OKB', decimals: 18 }, operations, terms: {},
      termsSource: { kind: 'code-default', label: 'Saved X Layer profile with live USD prices.' },
    },
  }
}

export const XLAYER_PRESETS = {
  'xlayer-vect': preset('xlayer-vect', 'VECT', 'Tax-free native OKB curve with Uniswap V2 graduation.'),
  'xlayer-flap': preset('xlayer-flap', 'Flap', 'Standard untaxed OKB curve with Uniswap V2 graduation.'),
  'xlayer-uniswap-v2': preset('xlayer-uniswap-v2', 'Uniswap V2', 'New OKB pool with a 0.30% fee and no transfer tax.'),
  'xlayer-uniswap-v3': preset('xlayer-uniswap-v3', 'Uniswap V3 · full range', 'Full-range WOKB pool at the 0.30% fee tier.'),
  'xlayer-uniswap-v4': preset('xlayer-uniswap-v4', 'Uniswap V4 · full range', 'Locked, hookless full-range OKB position with a 1% LP fee.'),
}

export function validateXLayerProfile(request: LaunchReportRequest) {
  if (request.chain !== 'X Layer' || request.quote.symbol !== 'OKB' || request.quote.address || request.quote.decimals !== 18 ||
      request.base.decimals !== 18 || request.base.supply !== '1000000000' || request.operations.retainedPct !== 0) {
    throw new Error('X Layer requires native OKB, one billion tokens and zero retained supply.')
  }
  if (request.operations.agedWalletCount !== 0 || Number(request.operations.agedWalletUnitAmount) !== 0) {
    throw new Error('X Layer uses fresh wallets only, with no wallet purchase charge.')
  }
}
