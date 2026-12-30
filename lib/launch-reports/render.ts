import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import type { LaunchReport } from './types'
import { isXLayer, XLAYER_PRESETS } from './xlayer'
import { launchReportCautions, launchReportFootnotes } from './client-summary'

const xml = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!))
const short = (v: unknown, n = 100) => { const s = String(v ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s }
const cash = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 0 })
const cents = (raw: string, decimals: number) => (BigInt(raw) * 100n + 10n ** BigInt(decimals) / 2n) / (10n ** BigInt(decimals))
const fixed = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
const wrap = (value: string, width = 142) => {
  const lines: string[] = []; let line = ''
  for (const word of value.split(/\s+/)) { if ((line + ' ' + word).length > width && line) { lines.push(line); line = word } else line += `${line ? ' ' : ''}${word}` }
  if (line) lines.push(line)
  return lines
}

// These standard X Layer profiles model no token transfer tax. Display
// trading fees separately so a zero tax never implies a free swap.
function xlayerFees({ modelId, terms }: LaunchReport['request']) {
  const pct = (bps: number) => (bps / 100).toFixed(bps % 100 === 0 ? 0 : 2) + '%'
  if (modelId === 'xlayer-vect' || modelId === 'xlayer-flap') {
    const curve = modelId === 'xlayer-vect' ? terms.feeBps : terms.curveFeeBps
    return `0% token tax  ·  ${pct(Number(curve))} curve fee  ·  ${pct(Number(terms.poolFeeBps))} pool fee after graduation`
  }
  const bps = modelId === 'xlayer-uniswap-v2' ? Number(terms.feeBps) : Number(terms.feePips) / 100
  return `0% token tax  ·  ${pct(bps)} swap fee`
}

/** All exports consume the same frozen result, never recalculate with newer inputs. */
export function renderLaunchReportSvg(report: LaunchReport): string {
  if (!report.rows.some(r => r.status === 'ok')) throw new Error('Calculate at least one valid scenario before exporting an image.')
  if (report.rows.length > 64) throw new Error('An image can contain at most 64 scenarios.')
  if (report.request.stockQuoteId && !report.fundingCurrency) throw new Error('Generate live stock funding before exporting this report.')
  const q = report.request.quote, fundingAsset = report.fundingCurrency || q
  const xlayer = isXLayer(report.modelId)
  const showUsdTotal = !!q.usdPrice && !report.request.stockQuoteId
  const notes = launchReportFootnotes(report).flatMap(s => wrap(s, xlayer ? 134 : 142))
  const rowStart = xlayer ? 268 : 312, rowHeight = xlayer ? 68 : 61, noteHeight = xlayer ? 28 : 24
  const foot = rowStart + 14 + report.rows.length * rowHeight
  const height = foot + notes.length * noteHeight + (xlayer ? 80 : 70)
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="3200" height="${height * 2}" viewBox="0 0 1600 ${height}" role="img" aria-label="${xml(report.title)}">`]
  const fontPath = join(process.cwd(), 'node_modules/geist/dist/fonts/geist-sans/Geist-Regular.woff2')
  const font = readFileSync(fontPath).toString('base64')
  parts.push(`<style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font})}text{font-family:Geist,Arial,sans-serif;font-variant-numeric:tabular-nums}</style><rect width="1600" height="${height}" fill="#07101f"/>`)
  const t = (s: unknown, x: number, y: number, size = 16, color = '#ecf3ff', weight = 400, anchor = 'start') => parts.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${xml(s)}</text>`)
  const line = (y: number) => parts.push(`<path d="M44 ${y}H1556" stroke="#23334a"/>`)
  const logo = readFileSync(join(process.cwd(), 'public/logos/ghost-launch-math.jpg')).toString('base64')
  parts.push(`<image x="44" y="30" width="58" height="58" href="data:image/jpeg;base64,${logo}"/>`)
  t('GHOST', 118, 56, 25, '#fff', 700); t('LAUNCH MATH', 119, 80, xlayer ? 14 : 11, '#91a6c1', 600)
  line(112)
  if (isXLayer(report.modelId)) {
    const priceDate = new Date(q.priceAsOf || report.generatedAt).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    })
    const venue = XLAYER_PRESETS[report.modelId]
    const title = report.title === venue.request.title ? venue.label : report.title
    t(q.usdPrice ? `1 OKB = $${Number(q.usdPrice).toFixed(2)}` : 'OKB', 1556, 56, 23, '#ecf3ff', 600, 'end')
    t(priceDate, 1556, 82, 17, '#a6bbd6', 400, 'end')
    t(short(`${title}  ·  X Layer`, 54), 44, 163, 38, '#f1f5ff', 700)
    t(short(`${report.client ? short(report.client, 50) + '  ·  ' : ''}${xlayerFees(report.request)}`, 128), 44, 198, 19, '#b7c9e0')
  } else {
    const stamp = new Date(report.generatedAt).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
    t('CLIENT SCENARIO REPORT', 1556, 51, 12, '#84b9ff', 600, 'end'); t(stamp, 1556, 77, 11, '#91a6c1', 400, 'end')
    t(short(report.title, 68), 44, 160, 32, '#f1f5ff', 700)
    t(short(`${report.client ? `${report.client} · ` : ''}${report.modelId} · ${report.request.chain || q.symbol} · ${report.request.base.supply} ${report.request.base.symbol} total supply`, 150), 44, 193, 15, '#9dafc7')
    t(short(`Terms: ${report.request.termsSource?.label || 'User-supplied inputs'}${report.request.termsSource?.asOf ? ` · ${report.request.termsSource.asOf}` : ''}`, 158), 44, 223, 12, '#9dafc7')
    t(report.request.stockQuoteId ? `Pair: ${q.symbol} · Funding: ${fundingAsset.symbol}` : q.usdPrice ? `FX: 1 ${q.symbol} = $${q.usdPrice} · ${q.priceSource || 'User supplied'} · ${q.priceAsOf || 'No date supplied'}` : `Native ${q.symbol} estimates · USD conversion not supplied`, 44, 246, 12, '#9dafc7')
  }
  const hasLp = report.rows.some(row => row.liquidity !== '0')
  const cols = xlayer
    ? (hasLp ? [58, 260, 515, 795, 1100, 1450] : [58, 375, 720, 1080, 1450])
    : (hasLp ? [44, 205, 405, 655, 890, 1115, 1450] : [44, 310, 580, 845, 1115, 1450])
  const mc = hasLp ? 2 : 1, funding = mc + 1, wallets = mc + 2
  const injection = cols.length - 2, total = cols.length - 1
  const launchLabel = xlayer && hasLp
    ? (report.request.operations.includeInitialLiquidity ? 'LAUNCH INCL. LP' : 'LAUNCH EXCL. LP')
    : 'LAUNCH'
  const headers = [
    xlayer ? 'SUPPLY' : 'CONTROL',
    ...(hasLp ? [`INITIAL LP (${q.symbol})`] : []),
    `${xlayer ? 'MARKET CAP' : 'MC'} (${q.usdPrice ? 'USD' : q.symbol})`,
    `${launchLabel} (${fundingAsset.symbol})`,
    ...(xlayer ? [] : [`WALLETS (${fundingAsset.symbol})`]),
    `${xlayer ? 'MM RESERVE' : 'INJECTION / MM'} (${fundingAsset.symbol})`,
    `TOTAL (${fundingAsset.symbol})`,
  ]
  headers.forEach((s, i) => t(s, cols[i], rowStart - 26, xlayer ? 16 : 11, i === total ? '#84b9ff' : xlayer ? '#b7c9e0' : '#9dafc7', 600, i === 0 ? 'start' : 'middle'))
  line(rowStart - 9)
  const bodySize = xlayer ? 22 : 20
  report.rows.forEach((row, i) => {
    const y = rowStart + i * rowHeight, center = y + (xlayer ? 38 : 31)
    if (i % 2) parts.push(`<rect x="44" y="${y - 2}" width="1512" height="${rowHeight - 3}" rx="3" fill="#0e1c30"/>`)
    const showPhase = !xlayer || !hasLp
    t(`${row.targetPct}%`, cols[0], showPhase ? y + (xlayer ? 26 : 23) : center, xlayer ? 24 : 21, '#f1f5ff', 600)
    if (row.status !== 'ok' || !row.raw) { t(short(row.error || 'Required launch inputs are missing.', 130), cols[1], center, 14, '#e6ba88'); return }
    if (showPhase) t(short(row.phase, hasLp ? 22 : 32), cols[0], y + (xlayer ? 49 : 44), xlayer ? 16 : 10, '#a6bbd6')
    if (hasLp) t(short(row.liquidity, 14), cols[1], center, xlayer ? 21 : 18, '#ecf3ff', 400, 'middle')
    t(`${q.usdPrice ? '$' : ''}${cash(q.usdPrice ? row.fdvUsd : row.fdvQuote)}`, cols[mc], center, bodySize, '#f1f5ff', 400, 'middle')
    // Displayed components must sum to the displayed total after rounding.
    const walletCents = cents(row.raw.agedWallets, fundingAsset.decimals), injectionCents = cents(row.raw.injectionLiquidity || '0', fundingAsset.decimals), totalCents = cents(row.raw.total, fundingAsset.decimals)
    t(fixed(totalCents - walletCents - injectionCents), cols[funding], center, bodySize, '#f1f5ff', 400, 'middle')
    if (!xlayer) t(fixed(walletCents), cols[wallets], y + 31, 20, '#9dafc7', 400, 'middle')
    t(fixed(injectionCents), cols[injection], center, xlayer ? 21 : 20, xlayer ? '#afc1da' : '#b8d4fb', 400, 'middle')
    parts.push(`<rect x="1340" y="${y - 2}" width="216" height="${rowHeight - 3}" rx="4" fill="#152b49"/>`)
    t(fixed(totalCents), cols[total], showUsdTotal ? y + (xlayer ? 27 : 24) : center, xlayer ? 27 : 24, '#84b9ff', 700, 'middle')
    if (showUsdTotal) t(`≈ $${cash(Number(fixed(totalCents)) * Number(q.usdPrice))}`, cols[total], y + (xlayer ? 51 : 45), xlayer ? 16 : 11, xlayer ? '#bed2ed' : '#a6bbd6', 400, 'middle')
  })
  line(foot)
  notes.forEach((note, i) => t(note, 44, foot + (xlayer ? 33 : 28) + i * noteHeight, xlayer ? 17 : 14, xlayer ? '#b4c6df' : i === 0 ? '#84b9ff' : '#9dafc7'))
  t('Estimates • Rounded values', 44, height - 24, 11, '#728aa9')
  t('GHOST / LAUNCH MATH', 1556, height - 28, 10, '#728aa9', 600, 'end')
  parts.push('</svg>'); return parts.join('\n')
}

export function renderLaunchReportPng(report: LaunchReport): Buffer {
  const svg = renderLaunchReportSvg(report)
  const fonts = ['Geist-Regular.ttf', 'Geist-SemiBold.ttf', 'Geist-Bold.ttf'].map(n => join(process.cwd(), 'node_modules/geist/dist/fonts/geist-sans', n))
  return Buffer.from(new Resvg(svg, { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: 'Geist' } }).render().asPng())
}

export function launchReportCsv(report: LaunchReport): string {
  if (report.request.stockQuoteId && !report.fundingCurrency) throw new Error('Generate live stock funding before exporting this report.')
  const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"` }
  const showWallets = !isXLayer(report.modelId)
  const walletNotes = showWallets ? undefined : launchReportCautions(report).join(' ')
  const headers = ['model', 'quote', 'target_percent', 'actual_percent', 'initial_liquidity', 'phase', 'purchases', 'operations', 'model_reserves', 'provider_fee', 'recipient_buffers', 'source_gas', 'funding', ...(showWallets ? ['aged_wallets'] : []), 'injection_mm_liquidity', 'total', 'mc_quote', 'mc_usd', 'status', 'notes']
  const rows = report.rows.map(r => [report.modelId, (report.fundingCurrency?.symbol || report.request.quote.symbol), r.targetPct, r.actualPct, r.amounts?.initialLiquidity, r.phase, r.amounts?.buys, r.amounts?.operations, r.amounts?.modelReserves, r.amounts?.providerFee, r.amounts?.recipientBuffers, r.amounts?.sourceGas, r.amounts?.funding, ...(showWallets ? [r.amounts?.agedWallets] : []), r.amounts?.injectionLiquidity ?? (r.status === 'ok' ? '0' : ''), r.amounts?.total, r.fdvQuote, r.fdvUsd, r.status, r.error || walletNotes || r.warnings.join('; ')])
  return [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
