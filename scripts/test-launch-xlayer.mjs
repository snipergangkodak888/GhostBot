import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepareCalculatorFixture } from './launch-calculator-fixtures.mjs'
import { loadSource } from './launch-report-runtime.mjs'

const src = name => loadSource('./lib/launch-reports/' + name + '.ts')
const { createDefaultRequest } = src('catalog')
const { calculateLaunchReport } = src('engine')
const { launchReportCsv, renderLaunchReportSvg } = src('render')
const { xlayerPrice } = src('refresh-xlayer')
const { calculateLaunchQuote } = loadSource('./lib/launch-calculator.ts')
const saved = JSON.parse(readFileSync(new URL('./fixtures/launch-reports/xlayer-terms.json', import.meta.url)))
const expectedBuys = {
  'xlayer-vect': '120816783044187423817',
  'xlayer-flap': '147714197402387204958',
  'xlayer-uniswap-v2': '90658781596407057607',
  'xlayer-uniswap-v3': '90270812437311935842',
  'xlayer-uniswap-v4': '90909090909090909108',
}
for (const [id, buys] of Object.entries(expectedBuys)) {
  const req = await prepareCalculatorFixture(createDefaultRequest(id))
  const report = calculateLaunchReport(req)
  assert(report.rows.every(r => r.status === 'ok' && r.raw.agedWallets === '0'))
  assert(!JSON.stringify(report).includes('test-terms-only'))
  const buyers = id === 'xlayer-flap' ? 40 : id === 'xlayer-uniswap-v4' ? 16 : 32
  assert.equal(req.operations.buyerCount, buyers)
  assert.equal(req.operations.operationalBufferAmount, '2.5')
  const frozen = structuredClone(req)
  delete frozen.operations.operationalBufferAmount
  const before = calculateLaunchReport(frozen)
  const refreshed = calculateLaunchReport(await prepareCalculatorFixture(frozen))
  const repeated = calculateLaunchReport(await prepareCalculatorFixture(req))
  for (const [i, r] of report.rows.entries()) {
    const previous = before.rows[i]
    assert.equal(BigInt(r.raw.funding) - BigInt(previous.raw.funding), 2500000000000000000n)
    assert.equal(r.raw.buys, previous.raw.buys)
    assert.equal(r.fdvQuote, previous.fdvQuote)
    assert.deepEqual(refreshed.rows[i].raw, r.raw)
    assert.deepEqual(repeated.rows[i].raw, r.raw)
    assert.equal(r.amounts.injectionLiquidity, '22')
    assert.equal(BigInt(r.raw.total), BigInt(r.raw.funding) + 22n * 10n ** 18n)
  }
  const svg = renderLaunchReportSvg(report)
  assert.doesNotMatch(svg, /WALLETS|No charge|1\.3 ETH|Sumo|tickets|charges|Confirm launch terms|for setup/)
  assert(svg.includes('X Layer is new, so we use fresh wallets at no charge.'))
  assert(svg.includes(id === 'xlayer-flap' ? '40 wallets through 80%, 41 above 80%' : `Gas funding for ${buyers} buyer wallets is 0.01 OKB each`))
  assert.match(svg, /Flat 22 OKB/)
  assert.match(svg, /1 OKB = \$87\.29/)
  assert.match(svg, /0% token tax/)
  assert.doesNotMatch(svg, /Terms:|Saved X Layer profile|CLIENT SCENARIO REPORT|T\d{2}:\d{2}:|TOKEN total supply/)
  assert(svg.includes(req.liquidityAmounts
    ? (id === 'xlayer-uniswap-v4' ? '1% swap fee' : '0.30% swap fee')
    : '1% curve fee  ·  0.30% pool fee after graduation'))
  assert.equal(svg.includes('INITIAL LP (OKB)'), !!req.liquidityAmounts)
  if (req.liquidityAmounts) {
    assert(svg.includes('LAUNCH INCL. LP (OKB)'))
    const excluded = structuredClone(req)
    excluded.operations.includeInitialLiquidity = false
    assert(renderLaunchReportSvg(calculateLaunchReport(excluded)).includes('LAUNCH EXCL. LP (OKB)'))
  }
  assert(svg.includes('MM RESERVE (OKB)'))
  assert(svg.includes('TOTAL (OKB)'))
  const dated = structuredClone(req)
  dated.quote.priceAsOf = '2026-12-30T00:05:00Z'
  assert.match(renderLaunchReportSvg(calculateLaunchReport(dated)), /Dec 30, 2026/)
  const csv = launchReportCsv(report).trim().split('\r\n')
  assert.doesNotMatch(csv[0], /aged_wallets/)
  assert(csv.slice(1).every(line => line.includes('fresh wallets') && !line.includes('Sumo')))
  const mmIndex = csv[0].split('","').indexOf('injection_mm_liquidity')
  assert(csv.slice(1).every(line => line.split('","')[mmIndex] === '22'))
  const higher = structuredClone(req)
  higher.quote.usdPrice = '50000'
  assert(calculateLaunchReport(higher).rows.every(r => r.amounts.injectionLiquidity === '22'))
  const invalid = structuredClone(req)
  invalid.injectionLiquidity.amount = '21'
  assert.throws(() => calculateLaunchReport(invalid), /MM reserve/)
  const old = structuredClone(req)
  old.injectionLiquidity = { policyVersion: 'ghost-injection-v1', referenceSymbol: 'ETH', referenceUsdPrice: '2000',
    quoteUsdPrice: old.quote.usdPrice, asOf: old.quote.priceAsOf, source: 'Saved ETH price' }
  const legacy = calculateLaunchReport(old)
  assert.match(renderLaunchReportSvg(legacy), /1\.3 ETH/)
  assert.notEqual(legacy.rows[0].amounts.injectionLiquidity, '22')
  assert.equal(legacy.rows[0].raw.funding, report.rows[0].raw.funding)
  assert.equal(legacy.rows[0].fdvQuote, report.rows[0].fdvQuote)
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
    assert.equal(row(80).amounts.operations, '3')
    assert.equal(row(90).amounts.operations, '3.01')
    assert.equal(row(90).details.curveBuyers, 40)
    assert.equal(row(90).details.poolBuyers, 1)
    assert.equal(req.operations.holderCount, 100)
    // Screenshot targets include the 1% dev buy. Compare the bundle before Ghost reserves.
    for (const [target, bundle, mc, total] of [[90.03, '148.79', '128.8', '173.29'], [91.03, '165.25', '159.1', '189.75']]) {
      const sample = structuredClone(req)
      sample.quote.usdPrice = '87.08'
      const quote = calculateLaunchQuote({ venueId: id, metric: 'supply', target }, sample)
      assert.equal((Number(quote.capitalTotal) - 22 - 2.5).toFixed(2), bundle)
      assert.equal((quote.launchMarketCapUsd / 1000).toFixed(1), mc)
      assert.equal(Number(quote.capitalTotal).toFixed(2), total)
    }
    const legacyFlap = structuredClone(frozen)
    delete legacyFlap.operations.poolBuyersAdditional
    Object.assign(legacyFlap.operations, { buyerCount: 32, poolBuyerCount: 2 })
    assert.equal(calculateLaunchReport(legacyFlap).rows.at(-1).raw.buys, '147751106583738092893')
    const capped = structuredClone(req)
    capped.operations.buyerCount = 51
    assert.equal(calculateLaunchReport(capped).rows.at(-1).status, 'unavailable')
    for (const key of ['h', 'k', 'r']) assert.equal(req.terms[key + 'Raw'], saved.flap.curve[key])
    assert.equal(req.terms.curveFeeBps, Number(saved.flap.curve.effectiveBuyFeeBps))
    assert.equal(row(80).raw.buys, '74117289788716680082')
    assert.equal(row(80).raw.modelReserves, '125185338980479918')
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
