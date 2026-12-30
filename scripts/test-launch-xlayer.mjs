import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepareCalculatorFixture } from './launch-calculator-fixtures.mjs'
import { loadSource } from './launch-report-runtime.mjs'

const src = name => loadSource('./lib/launch-reports/' + name + '.ts')
const { createDefaultRequest } = src('catalog')
const { calculateLaunchReport } = src('engine')
const { xlayerPrice } = src('refresh-xlayer')
const { calculateLaunchQuote } = loadSource('./lib/launch-calculator.ts')
const saved = JSON.parse(readFileSync(new URL('./fixtures/launch-reports/xlayer-terms.json', import.meta.url)))
const expectedBuys = {
  'xlayer-vect': '120816783044187423817',
  'xlayer-flap': '147751106583738092893',
  'xlayer-uniswap-v2': '90658781596407057607',
  'xlayer-uniswap-v3': '90270812437311935842',
  'xlayer-uniswap-v4': '90909090909090909126',
}
for (const [id, buys] of Object.entries(expectedBuys)) {
  const req = await prepareCalculatorFixture(createDefaultRequest(id))
  const report = calculateLaunchReport(req)
  assert(report.rows.every(r => r.status === 'ok' && r.raw.agedWallets === '0'))
  assert(!JSON.stringify(report).includes('test-terms-only'))
  const row = pct => report.rows.find(r => r.targetPct === pct)
  assert.equal(row(90).raw.buys, buys)
  assert.throws(() => calculateLaunchReport({ ...req, operations: { ...req.operations, agedWalletCount: 1 } }), /fresh wallets/)
  const input = { venueId: id, metric: 'budget', target: 1, ...(req.liquidityAmounts ? { initialLp: 10 } : {}) }
  assert.throws(() => calculateLaunchQuote(input, req), err => /budget is too low/.test(err.message) && !/aged|wallet count/.test(err.message))
  if (!req.liquidityAmounts) {
    assert.equal(calculateLaunchReport({ ...req, targetsPct: [79.5] }).rows[0].status, 'unavailable')
    assert.equal(row(80).raw.initialLiquidity, '0')
  }
  if (id === 'xlayer-vect') {
    assert.equal(req.terms.reserveRaw, saved.vect.quotes[0].reserve)
    assert.equal(req.terms.feeBps, saved.vect.feeBps)
    assert.equal(row(40).raw.buys, '12121212121212121198')
    assert.equal(row(80).raw.buys, '60606060606060606044')
  } else if (id === 'xlayer-flap') {
    for (const key of ['h', 'k', 'r']) assert.equal(req.terms[key + 'Raw'], saved.flap.curve[key])
    assert.equal(req.terms.curveFeeBps, Number(saved.flap.curve.effectiveBuyFeeBps))
    assert.equal(row(80).raw.buys, '74117289788716680088')
    assert.equal(row(80).raw.modelReserves, '154132114045527467')
  } else if (id === 'xlayer-uniswap-v4') {
    for (const lp of req.liquidityAmounts) {
      const pool = saved['uniswap-v4-' + lp]
      for (const key of ['feePips', 'tickSpacing', 'maxSupplyControlPct', 'maxBundleWallets', 'lockLiquidity', 'liquidityMode']) assert.equal(req.terms[key], pool[key])
      assert.equal(pool.effectiveStartMarketCapByOrdering.token1, pool.liquidityQuoteWei)
    }
    assert.equal(row(90).fdvQuote, 1000)
    assert.equal(calculateLaunchReport({ ...req, operations: { ...req.operations, buyerCount: 80 } }).rows[0].status, 'ok')
    assert.throws(() => calculateLaunchReport({ ...req, operations: { ...req.operations, buyerCount: 81 } }), /Buyer count/)
    assert.equal(calculateLaunchReport({ ...req, terms: { ...req.terms, feePips: 3000 } }).rows[0].status, 'unavailable')
  }
}
const oldFetch = globalThis.fetch, oldKey = process.env.SUMO_API_KEY_READ_ONLY
try {
  delete process.env.SUMO_API_KEY_READ_ONLY
  await assert.rejects(xlayerPrice(), /SUMO_API_KEY_READ_ONLY/)
  process.env.SUMO_API_KEY_READ_ONLY = 'test-terms-only'
  for (const patch of [{ chain: 'solana:mainnet' }, { asOfMs: Date.now() - 301000 }, { solPriceUsd: 0 }]) {
    globalThis.fetch = async () => Response.json({ chain: 'eip155:196', asOfMs: Date.now(), solPriceUsd: 87, ...patch })
    await assert.rejects(xlayerPrice(), /current X Layer OKB price/)
  }
} finally {
  globalThis.fetch = oldFetch
  if (oldKey === undefined) delete process.env.SUMO_API_KEY_READ_ONLY
  else process.env.SUMO_API_KEY_READ_ONLY = oldKey
}
console.log('PASS: X Layer saved venue settings, graduation, full-range liquidity, fresh wallets and read-only OKB pricing.')
