#!/usr/bin/env node
import { prepareCalculatorFixture } from './launch-calculator-fixtures.mjs'

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Module from 'node:module'
import ts from 'typescript'

// Exercise the real handlers and action executor without Telegram or a live database.
const rows = new Map()
const reads = []
const messages = []
const reportJobs = []
let reportWorkerRuns = 0
let nextId = 1
const clone = (value) => structuredClone(value)
const matches = (row, query) => Object.entries(query).every(([key, value]) => {
  if (value && typeof value === 'object') {
    if ('$ne' in value) return String(row[key]) !== String(value.$ne)
    if ('$in' in value) return value.$in.map(String).includes(String(row[key]))
  }
  return String(row[key]) === String(value)
})
const db = { collection(name) {
  if (!rows.has(name)) rows.set(name, [])
  const items = rows.get(name)
  return {
    async findOne(query) { reads.push(name); return clone(items.find(row => matches(row, query)) || null) },
    find(query = {}) {
      reads.push(name)
      let found = items.filter(row => matches(row, query))
      return { sort() { return this }, limit(n) { found = found.slice(0, n); return this }, async toArray() { return clone(found) } }
    },
    async insertOne(row) {
      const _id = row._id || `test-${nextId++}`
      items.push(clone({ ...row, _id }))
      return { insertedId: _id }
    },
    async updateOne(query, update, options = {}) {
      let row = items.find(item => matches(item, query))
      if (!row && options.upsert) {
        row = { ...query, ...update.$setOnInsert, _id: query._id || `test-${nextId++}` }
        items.push(row)
      }
      if (row) {
        Object.assign(row, clone(update.$set || {}))
        for (const key of Object.keys(update.$unset || {})) delete row[key]
      }
      return { matchedCount: row ? 1 : 0, modifiedCount: row ? 1 : 0 }
    },
    async deleteOne(query) {
      const index = items.findIndex(row => matches(row, query))
      if (index >= 0) items.splice(index, 1)
      return { deletedCount: index >= 0 ? 1 : 0 }
    },
  }
} }

const overrides = {
  'server-only': {},
  '@/lib/launch-report-jobs': {
    queueLaunchReport: async input => { reportJobs.push(input); return { job: { ...input, status: 'queued' }, duplicate: false } },
    runLaunchReportJobs: async () => { reportWorkerRuns++; return { ok: true, processed: 0 } },
  },
  '@/lib/db': { getDb: async () => db },
  '@/lib/telegram-user-client': {},
  '@/lib/trader-schedule-image': {},
  '@/lib/payroll-report-image': {},
  '@/lib/ops-sheets': { createDefaultSheetsForProject: async () => {} },
  '@/lib/telegram-bot': {
    isTelegramCaptureActive: () => false,
    getTelegramBotToken: async () => 'test-bot-token',
    getTelegramBotUsername: () => 'test_bot',
    sendTelegramMessage: async (_token, chatId, text, options) => { messages.push({ chatId, text, options }); return nextId++ },
    editTelegramMessage: async (_token, chatId, messageId, text, options) => { messages.push({ chatId, messageId, text, options }); return true },
    sendChatAction: async () => {},
    telegramApi: async () => true,
    telegramApiJson: async (_token, method) => {
      assert.equal(method, 'deleteMessage', 'Tests must not send live Telegram requests')
      return { ok: true }
    },
    withTelegramLoading: async (_token, chatId, options) => {
      const result = await options.work()
      messages.push({ chatId, text: result.text })
    },
  },
}
const modules = new Map()
function load(file, extra = '') {
  const absolute = path.resolve(file)
  if (modules.has(absolute)) return modules.get(absolute).exports
  const loaded = new Module(absolute)
  loaded.filename = absolute
  loaded.paths = Module._nodeModulePaths(process.cwd())
  modules.set(absolute, loaded)
  const baseRequire = loaded.require.bind(loaded)
  loaded.require = (id) => {
    if (id in overrides) return overrides[id]
    if (id.startsWith('@/')) return load(`${id.slice(2)}.ts`)
    if (id.startsWith('.') && id.endsWith('.ts')) return load(path.resolve(path.dirname(absolute), id))
    if (id.startsWith('.') && fs.existsSync(path.resolve(path.dirname(absolute), `${id}.ts`))) return load(path.resolve(path.dirname(absolute), `${id}.ts`))
    return baseRequire(id)
  }
  const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8') + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  loaded._compile(code, absolute)
  return loaded.exports
}
const stockPairFixtures = [{ id:'9a25b687886d', symbol:'NVDAX', name:'NVIDIA', address:'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', decimals:8 }]
overrides['@/lib/launch-reports/stock-pairs'] = {
  ...load('lib/launch-reports/stock-pairs.ts'),
  listStockPairs: async (model, query = '') => stockPairFixtures.filter(p => `${p.symbol} ${p.name} ${p.address}`.toLowerCase().includes(query.toLowerCase())),
  resolveStockPair: async (model, id) => { const p = stockPairFixtures.find(p => p.id === id); if (!p) throw new Error('Unknown fixture stock'); return p },
}
// The flow tests isolate pair lookup; live math is exercised by the stock suite.
overrides['./stock-pairs'] = overrides['@/lib/launch-reports/stock-pairs']
overrides['@/lib/launch-calculator'] = {
  ...load('lib/launch-calculator.ts'),
  prepareLaunchQuote: async input => {
    const base = load('lib/launch-reports/catalog.ts').createDefaultRequest(input.venueId)
    if (input.stockQuoteId) base.stockQuoteId = input.stockQuoteId
    const draft = input.taxPercent == null ? base : load('lib/launch-reports/tax.ts').applyLaunchTax(base, input.taxPercent)
    return load('lib/launch-calculator.ts').calculateLaunchQuote(input, await prepareCalculatorFixture(draft))
  },
}
const permissions = load('lib/bot-permissions.ts')
const access = load('lib/team-access.ts')
const ops = load('lib/ops-bot.ts', '\nexport { normalizeActionDates };')
const webhook = load('app/api/telegram/webhook/route.ts', '\nexport { handleCallback, processState, routeText, getLaunchSetupAction, aiPermissionPolicy, createGuidedLaunchDraft };')
assert.equal((await webhook.POST({ headers: new Headers(), json: async () => { throw new Error('An unauthenticated update must never be parsed') } })).status, 401)
const webhookSecret = load('lib/telegram-webhook-auth.ts').telegramWebhookSecret('test-bot-token')
assert.equal((await webhook.POST({ headers: new Headers({ 'x-telegram-bot-api-secret-token': webhookSecret }), json: async () => ({}) })).status, 200)
const req = { nextUrl: new URL('http://localhost:3000/api/telegram/webhook'), headers: new Headers({ host: 'localhost:3000', 'x-forwarded-proto': 'http' }) }
const chatId = -100
const memberId = 2
const adminId = 3
const dmId = 4
for (const [telegramId, role, launchDmAccess] of [[1, 'member', false], [memberId, 'member', false], [adminId, 'admin', false], [dmId, 'member', true]]) {
  await db.collection('guardMembers').insertOne({ _id: `member-${telegramId}`, telegramId, accessRole: role, launchDmAccess, status: 'active', timeZone: 'America/New_York' })
}
await db.collection('opsChatProfiles').insertOne({ chatId: String(chatId), profile: 'launch', status: 'active' })
await db.collection('opsChatProfiles').insertOne({ chatId: '-200', profile: 'trade', status: 'active' })
const payload = {
  name: 'Shared Launch', launchAt: '2030-09-09T18:00:00Z', launchTimeZone: 'America/New_York',
  launchVenue: 'pump_fun', launchMethod: 'sumo', chain: 'solana', quoteToken: 'SOL',
  referrerStatus: 'none', feeConfigurationConfirmed: true, dailyTradingFeeEnabled: true,
  dailyTradingFeeUsd: 500, launchFeeUsd: 1000,
}
async function draft(id, changes = {}) {
  await db.collection('opsAiActions').insertOne({ _id: id, actionType: 'create_project', telegramId: 1, chatId: String(chatId), permissionScope: 'launch', allowedActionTypes: ['create_project'], status: 'pending', payload: clone(payload), ...changes })
}
async function callback(user, data, sourceChat = chatId, useNative = true) {
  messages.length = 0
  await webhook.handleCallback('test', sourceChat, user, data, req, { message_id: 100, chat: { id: sourceChat } })
  if (useNative && (/^launch:venue:/.test(data) || /^lm:review:/.test(data))) {
    const native = lastButtons().find(b => /^ls:choose:.*:native$/.test(b.callback_data))
    if (native) { messages.length = 0; await webhook.handleCallback('test', sourceChat, user, native.callback_data, req, {message_id:100, chat:{id:sourceChat}}) }
  }
  return messages.map(message => message.text).join('\n')
}

// A planner guess cannot override the new-launch default or silently change an existing method.
for (const guessedMethod of [undefined, 'senzu_plugin', 'other_mm_plugin']) {
  const normalized = ops.normalizeActionDates('create_project', { ...payload, launchMethod: guessedMethod }, 'Add Alpha launch tomorrow at 3 PM', 'America/New_York', new Date())
  assert.equal(normalized.launchMethod, 'sumo')
  const update = ops.normalizeActionDates('update_project', { launchMethod: guessedMethod }, 'Move Alpha launch to tomorrow at 3 PM', 'America/New_York', new Date())
  assert.equal(Object.hasOwn(update, 'launchMethod'), false, 'Timing edits must preserve the stored method')
}
for (const [requested, expected] of [['sumo launch', 'sumo'], ['senzu plugin', 'other_mm_plugin'], ['other MM plugin', 'other_mm_plugin']]) {
  for (const actionType of ['create_project', 'update_project']) {
    assert.equal(ops.normalizeActionDates(actionType, { launchMethod: 'senzu_plugin' }, `Use ${requested}`, 'America/New_York', new Date()).launchMethod, expected)
  }
}
const defaultDraft = await webhook.createGuidedLaunchDraft(db, { telegramId: memberId, chatId, name: 'Default Method', launchAt: payload.launchAt, timeZone: 'America/New_York' })
assert.equal(defaultDraft.payload.launchMethod, 'sumo')
const projectApi = load('app/api/ops/projects/route.ts', '\nexport { cleanProject };')
assert.equal((await projectApi.cleanProject({ name: 'Default method' })).launchMethod, 'sumo')
for (const launchMethod of ['other_mm_plugin', 'senzu_plugin']) assert.equal((await projectApi.cleanProject({ name: 'Plugin method', launchMethod })).launchMethod, 'other_mm_plugin')
await callback(memberId, `launchsetup:setmethod:${defaultDraft._id}:senzu_plugin`)
assert.equal((await db.collection('opsAiActions').findOne({ _id: defaultDraft._id })).payload.launchMethod, 'other_mm_plugin', 'Legacy draft selections must map to Other MM plugin')
await callback(memberId, `launchsetup:method:${defaultDraft._id}`)
assert.equal(messages.at(-1).options.replyMarkup.inline_keyboard.flat().some(button => /senzu/i.test(button.text)), false)

await draft('shared')
for (const user of [memberId, adminId]) {
  assert.match(await callback(user, 'launchsetup:noref:shared'), /No referrer confirmed/)
}
await callback(memberId, 'launchsetup:name:shared')
assert.equal((await db.collection('opsBotStates').findOne({ telegramId: memberId })).action, 'launch_setup_name')
await webhook.processState('test', chatId, memberId, 'Renamed Shared Launch', Date.now(), { message_id: 101 })
assert.equal((await db.collection('opsAiActions').findOne({ _id: 'shared' })).payload.name, 'Renamed Shared Launch')
assert.equal((await db.collection('opsAiActions').findOne({ _id: 'shared' })).telegramId, 1, 'Editing must preserve the creator')
assert.match(await callback(adminId, 'launchsetup:create:shared'), /Launch scheduled successfully/)
assert.equal((await db.collection('opsAiActions').findOne({ _id: 'shared' })).executedByTelegramId, adminId)
const projectCount = rows.get('opsProjects').length
assert.match(await callback(memberId, 'launchsetup:create:shared'), /already confirmed/)
assert.equal(rows.get('opsProjects').length, projectCount, 'Replaying confirmation must not create a duplicate')
assert.match(await ops.rejectOpsAiAction('shared', memberId, { currentChatId: chatId }), /already confirmed/)

// Open launches and reminder buttons must use the same contextual timing flow.
const timingProjectId = 'timing-launch'
await db.collection('opsProjects').insertOne({ ...payload, _id: timingProjectId, status: 'scheduled', launchTimingStatus: 'confirmed', scheduleVersion: 1 })
const timingProject = () => db.collection('opsProjects').findOne({ _id: timingProjectId })
const lastButtons = () => messages.at(-1)?.options?.replyMarkup?.inline_keyboard?.flat() || []
function buttonWithText(label) {
  const button = lastButtons().find(item => item.text === label)
  assert.ok(button?.callback_data, `Missing ${label}: ${JSON.stringify(messages.at(-1))}`)
  return button.callback_data
}
async function timingReply(text, user = memberId, sourceChat = chatId) {
  messages.length = 0
  await webhook.routeText('test', sourceChat, user, text, req, Date.now(), { message_id: 101, chat: { id: sourceChat } })
  return messages.map(message => message.text).join('\n')
}
// Reports use shared math for all active team members, without admin/finance access.
for (const [user, sourceChat] of [[memberId, chatId], [memberId, memberId], [adminId, -200], [dmId, dmId]]) {
  assert.match(await timingReply('/launchmath', user, sourceChat), /Ghost Launch Math/)
  assert.ok(lastButtons().some(button => button.callback_data === 'lm:group:solana'))
  assert.equal(lastButtons().some(button => button.url), false, 'No admin login needed for team reports')
}
await db.collection('opsBotStates').updateOne({ telegramId: adminId }, { $set: { action: 'ai', chatId: String(chatId) } }, { upsert: true })
assert.match(await timingReply('/launchmath@test_bot', adminId), /Ghost Launch Math/)
assert.equal(await db.collection('opsBotStates').findOne({ telegramId: adminId }), null)
assert.match(await timingReply('/launchcalc', memberId), /Launch capital calculator/)
assert.match(await timingReply('📊 Launch Math', memberId), /Ghost Launch Math/)
assert.match(await timingReply('/launchcalc@test_bot', memberId), /Launch capital calculator/)
assert.match(await timingReply('🚀 Launch Calc', memberId), /Launch capital calculator/)
assert.match(await callback(memberId, 'launch:chain:sol'), /Solana launchpad/)
const catalogue = load('lib/launch-reports/venues.ts').getLaunchVenues()
for (const group of ['solana', 'bnb', 'robinhood', 'xlayer', 'dex']) {
  await callback(memberId, `launch:chain:${group}`)
  assert.deepEqual(lastButtons().filter(button => button.callback_data.startsWith('launch:venue:')).map(button => button.callback_data.slice('launch:venue:'.length)), catalogue.filter(venue => venue.chainId === group).map(venue => venue.id))
}
for (const venueId of ['pumpfun', 'stonkfun', 'pons']) {
  assert.match(await callback(memberId, `launch:venue:${venueId}`, chatId, false), /Choose a pair/)
  const stockButton = lastButtons().find(b => b.callback_data.endsWith(':9a25b687886d'))
  assert(stockButton)
  assert.match(await callback(adminId, stockButton.callback_data), /expired/, 'Another teammate cannot use this pending pair selection')
  assert.match(await callback(memberId, stockButton.callback_data, -200), /expired/, 'A stock choice stays in its originating chat')
  assert.match(await callback(memberId, stockButton.callback_data), /creator fee|creator tax|holder tax/i)
  await callback(memberId, `launch:initialtax:0:${venueId}`)
  const target = lastButtons().find(b => b.callback_data.startsWith('launch:metric:budget:'))
  assert(target.callback_data.endsWith(':9a25b687886d'))
  await callback(memberId, target.callback_data)
  const state = await db.collection('opsBotStates').findOne({telegramId:memberId})
  assert.equal(state.launchStockQuoteId, '9a25b687886d')
  assert.equal(state.launchMetric, 'budget')
  await timingReply('/cancel')
}
await callback(memberId, 'launch:venue:pumpfun', chatId, false)
assert.match(await timingReply('NVDA'), /NVDAX|Choose a pair/)
const staleStockButton = lastButtons().find(b => b.callback_data.endsWith(':9a25b687886d'))
await timingReply('/cancel')
assert.match(await callback(memberId, staleStockButton.callback_data), /expired/)
assert.match(await callback(memberId, 'lm:review:pons:compare', chatId, false), /Choose a pair/)
await callback(memberId, lastButtons().find(b => b.callback_data.endsWith(':9a25b687886d')).callback_data)
assert(messages.at(-1).text.includes('NVDAX'))
await callback(memberId, lastButtons().find(b => b.callback_data.startsWith('lm:wallets:')).callback_data)
await timingReply('50')
const stockGenerate = lastButtons().find(b => b.callback_data.startsWith('lm:generate:'))
assert(stockGenerate.callback_data.endsWith(':9a25b687886d'))
await callback(memberId, stockGenerate.callback_data)
assert.equal(reportJobs.at(-1).selection.stockQuoteId,'9a25b687886d')
assert.equal(reportJobs.at(-1).selection.agedWalletCount,50)
assert.equal(reportWorkerRuns, 1, 'Stock image generation starts the durable worker')
reportJobs.length = 0
reportWorkerRuns = 0
assert.match(await callback(memberId, 'launch:venue:pumpfun'), /solve for/)
assert.match(await callback(memberId, 'launch:metric:supply:pumpfun'), /desired total supply control/)
assert.match(await timingReply('70%'), /Capital requirement:.*70% supply control/s)
assert.match(messages.at(-1).text, /12\.5 SOL for aged wallets \+ Husher funding/)
assert.equal(reportJobs.length, 0, 'Text quotes must not queue an image')
assert.match(await callback(memberId, 'launch:adjust:target'), /desired total supply control/)
assert.match(await timingReply('85%'), /85% supply control/)
assert.match(messages.at(-1).text, /for supply accumulation\n/)
assert.doesNotMatch(messages.at(-1).text, /launch fees, operations and funding buffers|curve \+ migrated pool/)
assert.match(await callback(memberId, 'launch:adjust:mm'), /MM trading/)
assert.match(await timingReply('45'), /45 SOL designated for initial MM/)
assert.match(await callback(memberId, 'launch:metric:budget:pumpfun'), /total budget.*USD/s)
assert.match(await timingReply('20%'), /valid total budget in USD/)
assert.match(await timingReply('20k'), /Total budget:.*20K/s)
assert(lastButtons().some(b => b.text === '💰 Change budget'))
assert.match(await callback(memberId, 'launch:adjust:wallets'), /Current: 125/)
assert.match(await timingReply('50'), /Total budget:.*20K/s)
assert.match(messages.at(-1).text, /5 SOL for aged wallets/)
await callback(memberId, 'launch:adjust:mm')
assert.match(await timingReply('45'), /45 SOL designated for initial MM/)
assert.match(messages.at(-1).text, /Total budget:.*20K/s)
await callback(memberId, 'launch:adjust:target')
assert.match(await timingReply('$25,000'), /Total budget:.*25K/s)
assert.match(messages.at(-1).text, /45 SOL designated for initial MM/)
await callback(memberId, 'launch:metric:budget:pumpfun')
assert.match(await timingReply('1000'), /budget is too low/)
assert(lastButtons().some(b => b.callback_data === 'launch:adjust:mm'))
assert.match(await callback(memberId, 'launch:adjust:mm'), /Current reserve: automatic/)
assert.match(await timingReply('0'), /budget is too low/)
// The user can retry a budget reply and reduce wallets without first generating a quote.
await callback(memberId, 'launch:metric:budget:pumpfun')
await timingReply('4000')
assert.match(await callback(memberId, 'launch:adjust:wallets'), /Current: 125/)
assert.match(await timingReply('0'), /Total budget:.*4K/s)
assert.match(await callback(memberId, 'launch:metric:market_cap:pumpfun'), /launch market cap/)
assert.match(await timingReply('$500k'), /~\$500K launch MC/)
assert.match(messages.at(-1).text, /30(?:\.0+)? SOL designated for initial MM/, 'New target selection resets an earlier custom MM reserve')
await callback(memberId, 'launch:adjust:target')
assert.match(await timingReply('$1m'), /60(?:\.0+)? SOL designated for initial MM/)
await callback(memberId, 'launch:adjust:mm')
assert.match(await timingReply('45'), /45 SOL designated for initial MM/)
await callback(memberId, 'launch:adjust:target')
assert.match(await timingReply('$2m'), /45 SOL designated for initial MM/, 'An explicit custom reserve persists when changing the target')
await callback(memberId, 'launch:metric:supply:pons')
assert.match(await callback(memberId, 'launch:initialtax:0:pons'), /desired total supply control/)
assert.match(await timingReply('82.97'), /Creator tax: 0%/)
assert(lastButtons().some(button => button.callback_data === 'launch:adjust:tax'))
assert.equal(await callback(memberId, 'launch:adjust:tax'), 'Reply with the Pons creator tax (0–10%).')
assert.equal(lastButtons().length, 0, 'Pons tax editing takes a reply without preset buttons')
assert.match(await timingReply('10.01'), /0% to 10%/)
assert.match(await timingReply('2.5%'), /Creator tax: 2.5%/)
assert.match(await callback(memberId, 'launch:adjust:wallets'), /Current: 125/)
for (const invalid of ['-1', '2.5', '10001', '50%']) assert.match(await timingReply(invalid), /whole number of aged wallets/)
assert.match(await timingReply('50'), /0\.5 ETH for aged wallets \+ Husher funding/)
assert.match(messages.at(-1).text, /82\.97% supply control/)
assert.match(messages.at(-1).text, /Creator tax: 2\.5%/)
await callback(memberId, 'launch:adjust:target')
assert.match(await timingReply('80'), /Creator tax: 2.5%/)
assert.match(messages.at(-1).text, /0\.5 ETH for aged wallets \+ Husher funding/)
await callback(memberId, 'launch:adjust:mm')
assert.match(await timingReply('1.8'), /Creator tax: 2.5%/)
await callback(memberId, 'launch:adjust:tax')
assert.match(await callback(memberId, 'launch:tax:0'), /Creator tax: 0%/)
assert.match(messages.at(-1).text, /1.8 ETH designated/)
assert.match(messages.at(-1).text, /0\.5 ETH for aged wallets \+ Husher funding/)
await callback(memberId, 'launch:adjust:wallets')
assert.match(await timingReply('0'), /~0 ETH for aged wallets \+ Husher funding/)
assert.match(messages.at(-1).text, /1.8 ETH designated/)
await callback(memberId, 'launch:metric:market_cap:stonkfun')
assert.match(await callback(memberId, 'launch:initialtax:0:stonkfun'), /launch market cap/)
assert.match(await timingReply('$15k'), /Holder tax: 0%/)
await callback(memberId, 'launch:adjust:tax')
assert.match(await callback(memberId, 'launch:tax:3'), /Holder tax: 3%/)
assert.match(messages.at(-1).text, /~\$15K launch MC/)
await callback(memberId, 'launch:adjust:tax')
assert.match(await timingReply('2'), /Choose 0% standard, 1% or 3%/)
assert.match(await timingReply('1'), /Holder tax: 1%/)
assert.equal(await callback(memberId, 'lm:tax:pons:compare:0'), 'Reply with the Pons creator tax (0–10%).')
assert.match(await timingReply('3.25%'), /Creator tax: 3.25%/)
assert(lastButtons().some(button => button.callback_data === 'lm:generate:pons:compare:3.25'))
assert.match(await callback(memberId, 'lm:wallets:pons:compare:3.25'), /Current: 125/)
assert.match(await timingReply('50'), /50 aged wallets/)
assert(lastButtons().some(button => button.callback_data === 'lm:generate:pons:compare:3.25:50'))
await callback(memberId, 'lm:tax:pons:compare:3.25:50')
assert.match(await timingReply('1'), /50 aged wallets/)
assert(lastButtons().some(button => button.callback_data === 'lm:generate:pons:compare:1:50'))
assert.match(await callback(memberId, 'lm:review:stonkfun:compare:3'), /Holder tax: 3%/)
assert(lastButtons().some(button => button.callback_data === 'lm:generate:stonkfun:compare:3'))
assert.match(await callback(memberId, 'launch:metric:supply:uniswap-v2'), /initial LP/)
assert.match(await timingReply('1'), /desired total supply control/)
assert.match(await timingReply('60%'), /Assuming a 1 ETH initial LP/)
assert.match(messages.at(-1).text, /1\.25 ETH for aged wallets \+ Husher funding/)
assert.match(await callback(memberId, 'launch:metric:supply:fourmeme'), /desired total supply control/)
assert.match(await timingReply('60%'), /2\.5 BNB for aged wallets \+ Husher funding/)
for (const venue of catalogue) {
  const prepared = await prepareCalculatorFixture(load('lib/launch-reports/catalog.ts').createDefaultRequest(venue.id))
  const quote = load('lib/launch-calculator.ts').calculateLaunchQuote({ venueId: venue.id, metric: 'supply', target: 67.37, ...(venue.requiresLiquidity ? { initialLp: venue.defaultLp } : {}) }, prepared)
  for (const [metric, value] of [['supply', '67.37%'], ['market_cap', String(quote.launchMarketCapUsd)], ['budget', String(Math.ceil(Number(quote.capitalTotal) * Number(prepared.quote.usdPrice)))]]) {
    await callback(memberId, `launch:metric:${metric}:${venue.id}`)
    if (load('lib/launch-reports/tax.ts').launchTaxConfig(venue.id)) await callback(memberId, `launch:initialtax:${venue.id.startsWith("meteora-") ? 0.25 : 0}:${venue.id}`)
    if (venue.requiresLiquidity) await callback(memberId, `launch:lp:default:${venue.id}`)
    if (venue.id.startsWith("meteora-")) await callback(memberId, `launch:bundle:default:${venue.id}`)
    assert.match(await timingReply(value), /Capital requirement/, `${venue.id} ${metric} Telegram flow`)
    assert(messages.at(-1).text.length < 4096, `${venue.id} text fits Telegram`)
    assert.equal(reportJobs.length, 0, 'All calculator venues return text without queueing images')
    if (venue.chainId === 'xlayer') {
      assert.doesNotMatch(messages.at(-1).text, /0 OKB for fresh wallets|aged wallets|Sumo/i)
      assert.match(messages.at(-1).text, /22 OKB designated for initial MM trading liquidity/)
      assert.ok(!lastButtons().some(button => button.callback_data === 'launch:adjust:wallets'))
      continue
    }
    assert(lastButtons().some(button => button.text === (venue.id.startsWith('meteora-') ? 'Bundle wallets (25)' : 'Change aged wallets (125)')), 'New quotes reset the wallet count')
    await callback(memberId, 'launch:adjust:wallets')
    assert.match(await timingReply('50'), /Capital requirement/, `${venue.id} ${metric} wallet adjustment`)
    assert(lastButtons().some(button => button.text === (venue.id.startsWith('meteora-') ? 'Bundle wallets (50)' : 'Change aged wallets (50)')))
  }
}
// Meteora configuration is collected up front and survives every result edit.
for (const venueId of ['meteora-damm-v2', 'meteora-damm-v2-usdc']) {
  const symbol = venueId.endsWith('usdc') ? 'USDC' : 'SOL'
  assert.match(await callback(memberId, `launch:venue:${venueId}`), /pool trading fee/)
  assert(lastButtons().some(b => b.callback_data === `launch:initialtax:0.25:${venueId}`))
  assert.match(await timingReply('0'), /0.01% to 99%/)
  assert.match(await timingReply('3.25%'), /What should the calculator solve for/)
  await callback(memberId, buttonWithText('🎯 Desired supply control'))
  assert.match(await timingReply(symbol === 'SOL' ? '35' : '3500'), /bundle wallets/)
  assert.match(await callback(adminId, `launch:bundle:default:${venueId}`), /expired/)
  for (const bad of ['0', '201', '2.5']) assert.match(await timingReply(bad), /whole number of bundle wallets/)
  assert.match(await timingReply('32'), /desired total supply control/)
  assert.match(await timingReply('70%'), /32 bundle wallets/)
  assert.match(messages.at(-1).text, /Pool fee: 3.25%/)
  assert(lastButtons().some(b => b.callback_data === 'launch:adjust:lp'))
  await callback(memberId, 'launch:adjust:bundle')
  assert.match(await timingReply('8'), /8 bundle wallets/)
  await callback(memberId, 'launch:adjust:lp')
  assert.match(await timingReply(symbol === 'SOL' ? '40' : '4000'), new RegExp(`Assuming a ${symbol === 'SOL' ? 40 : 4000} ${symbol} initial LP`))
  await callback(memberId, 'launch:adjust:tax')
  assert.match(await timingReply('5%'), /Pool fee: 5%/)
  await callback(memberId, 'launch:adjust:wallets')
  assert.match(await timingReply('200'), /200 bundle wallets/)
  assert.match(messages.at(-1).text, symbol === 'SOL' ? /20 SOL for aged wallets/ : /2000 USDC for aged wallets/)
  assert(!lastButtons().some(b => /aged wallets/i.test(b.text)), 'One wallet count, no separate aged-wallet control')
  assert.match(messages.at(-1).text, /Pool fee: 5%/)
  await callback(memberId, 'launch:adjust:mm')
  assert.match(await timingReply('10'), /10 .*initial MM trading liquidity \(custom\)/)
  await callback(memberId, 'launch:adjust:target')
  assert.match(await timingReply('75%'), /75% supply control/)
  const state = await db.collection('opsBotStates').findOne({ telegramId: memberId })
  assert.equal(state.launchBundleWalletCount, 200)
  assert.equal(state.launchAgedWalletCount, 200)
  assert.equal(state.launchTaxPercent, 5)
  assert.equal(state.launchMmOverride, 10)
  assert.equal(state.launchInitialLp, symbol === 'SOL' ? 40 : 4000)
  for (const b of lastButtons()) if (b.callback_data) assert(Buffer.byteLength(b.callback_data) <= 64)
  assert.equal(reportJobs.length, 0)
}
// A new taxed quote chooses its rate immediately after the venue, before either target mode.
for (const [venueId, rates, label, marketCap] of [
  ['pons', [0, 2.5, 10], 'Creator tax', '$300k'],
  ['stonkfun', [0, 1, 3], 'Holder tax', '$15k'],
  ['launchlab', [0, 1, 3], 'Holder tax', '$15k'],
]) for (const taxPercent of rates) for (const metric of ['supply', 'market_cap']) {
  const prompt = await callback(memberId, `launch:venue:${venueId}`)
  assert.match(prompt, venueId === 'pons' ? /Pons creator tax \(0–10%\)/ : /Choose the holder tax/)
  assert.doesNotMatch(prompt, /Capital requirement/)
  assert(lastButtons().some(button => button.callback_data === `launch:initialtax:0:${venueId}`), 'Keep a default shortcut at the start')
  const chosen = venueId === 'pons' && taxPercent > 0 ? await timingReply(`${taxPercent}%`) : await callback(memberId, `launch:initialtax:${taxPercent}:${venueId}`)
  assert.match(chosen, /solve for/)
  assert(chosen.includes(`${label}: ${taxPercent}%`))
  const targetButton = lastButtons().find(button => button.callback_data === `launch:metric:${metric}:${venueId}:${taxPercent}`)
  assert(targetButton, 'Each target-mode choice carries the selected tax')
  await callback(memberId, targetButton.callback_data)
  const quoteText = await timingReply(metric === 'supply' ? '60%' : marketCap)
  assert.match(quoteText, /Capital requirement/)
  assert(quoteText.includes(`${label}: ${taxPercent}%`), 'The first quote must use the chosen tax')
  assert.equal(reportJobs.length, 0)
}
await callback(memberId, 'launch:venue:pons')
for (const invalid of ['10.01', '-1', '2.555']) assert.match(await timingReply(invalid), /tax.*percentage|tax from 0% to 10%/)
assert.match(await timingReply('/cancel'), /Cancelled/)
assert.match(await callback(memberId, 'launch:initialtax:0:pons'), /expired/)
await callback(memberId, 'launch:venue:stonkfun')
assert.match(await callback(memberId, 'launch:initialtax:2:stonkfun'), /Choose 0% standard, 1% or 3%/)
assert.match(await timingReply('3%'), /Holder tax: 3%/)
await callback(memberId, 'launch:venue:pons')
await callback(memberId, 'launch:chain:solana')
assert.equal(await db.collection('opsBotStates').findOne({telegramId:memberId}), null, 'Backing out clears the pending tax reply')
assert.match(await callback(memberId, 'launch:initialtax:3:stonkfun'), /expired/)
assert.match(await callback(memberId, 'launch:metric:supply:pons:11'), /0% to 10%/)
assert.match(await callback(memberId, 'launch:metric:supply:pumpfun:1'), /does not offer/)
for (const [user, sourceChat] of [[memberId, memberId], [memberId, -200], [adminId, -200]]) {
  assert.match(await timingReply('/launchcalc', user, sourceChat), /Launch capital calculator/)
  await callback(user, 'launch:metric:supply:pumpfun', sourceChat)
  assert.match(await timingReply('60%', user, sourceChat), /Capital requirement/)
}
await callback(memberId, 'launch:metric:supply:pumpfun')
assert.match(await timingReply('100%'), /below 100%/)
assert.match(await timingReply('/cancel'), /Cancelled/)
for (const sourceChat of [-999, -401]) {
  if(sourceChat===-401)await db.collection('opsChatProfiles').insertOne({chatId:String(sourceChat),profile:'finance',status:'active'})
  assert.match(await timingReply('/launchcalc', memberId, sourceChat), /active Ghost teammates/)
  assert.match(await callback(memberId, 'launch:metric:supply:pumpfun', sourceChat), /active Ghost teammates/)
}
assert.match(await callback(999, 'launch:metric:supply:pumpfun'), /active Ghost teammates/)
await callback(memberId, 'launch:metric:supply:pumpfun')
await db.collection('guardMembers').updateOne({telegramId:memberId},{$set:{status:'inactive'}})
assert.match(await timingReply('60%'), /active Ghost teammates/)
await db.collection('guardMembers').updateOne({telegramId:memberId},{$set:{status:'active'}})
assert.equal(reportJobs.length, 0)

assert.match(await callback(memberId, 'lm:group:solana'), /Where will the token launch/)
assert.match(await callback(memberId, 'lm:review:pumpfun:compare'), /125 aged wallets/)
assert.ok(buttonWithText('📊 Generate image'))
assert.match(await callback(memberId, buttonWithText('📊 Generate image')), /Preparing your Pump.fun/)
assert.equal(reportJobs.length, 1)
assert.deepEqual(reportJobs[0], { chatId, telegramId: memberId, messageId: 100, selection: { modelId: 'pumpfun', liquidity: 'compare' } })
assert.equal(reportWorkerRuns, 1)
const newMenuId = await webhook.handleCallback('test', chatId, memberId, 'lm:home', req, { message_id: 100, chat: { id: chatId } })
assert.ok(newMenuId > 0 && newMenuId !== 100, 'New report creates a new menu identity, allowing fresh figures for the same venue')
assert.equal(messages.at(-1).messageId, undefined, 'New report must not recycle the completed status card')
assert.match(await callback(memberId, 'lm:generate:not-real:compare'), /Ghost Launch Math/)
assert.equal(reportJobs.length, 1, 'Tampered callbacks cannot create a job')
for (const sourceChat of [-999, -400]) {
  if (sourceChat === -400) await db.collection('opsChatProfiles').insertOne({ chatId: String(sourceChat), profile: 'finance', status: 'active' })
  assert.match(await callback(memberId, 'lm:generate:pumpfun:compare', sourceChat), /active Ghost teammates/)
}
assert.match(await callback(999, 'lm:generate:pumpfun:compare'), /active Ghost teammates/)
assert.equal(reportJobs.length, 1, 'Unknown members and disallowed chats cannot queue reports')
async function editTiming(user = memberId, sourceChat = chatId) {
  const project = await timingProject()
  await callback(user, `calendar:launch:${project._id}:${project.scheduleVersion}`, sourceChat)
  assert.match(await callback(user, buttonWithText('Change launch timing'), sourceChat), /Send the launch timing/)
}
function assertTimingCard() {
  assert.equal(messages.at(-1).messageId, 100, 'Saving must update the existing card')
  assert.match(messages.at(-1).text, /Notes\nNo notes yet/)
  assert.match(buttonWithText('Change launch timing'), /^calendar:timing:/)
}

// Saved launch methods are editable in Launch Chat and launch-enabled DMs.
const methodProjectId = 'method-launch'
await db.collection('opsProjects').insertOne({ ...payload, _id: methodProjectId, launchMethod: 'senzu_plugin', status: 'scheduled', scheduleVersion: 1, notes: 'Keep these notes' })
const methodProject = () => db.collection('opsProjects').findOne({ _id: methodProjectId })
await callback(memberId, `calendar:launch:${methodProjectId}:1`)
assert.match(await callback(memberId, buttonWithText('Change launch method')), /Current method: Other MM plugin/)
assert.deepEqual(lastButtons().map(button => button.text), ['Sumo', 'Other MM plugin', 'Back'])
const staleMethod = buttonWithText('Other MM plugin')
assert.match(await callback(memberId, buttonWithText('Sumo')), /Launch method updated to Sumo/)
assert.equal(messages.at(-1).messageId, 100)
const sumoProject = await methodProject()
assert.equal(sumoProject.launchMethod, 'sumo')
assert.equal(sumoProject.launchMethodUpdatedByTelegramId, memberId)
for (const field of ['launchAt', 'launchVenue', 'chain', 'quoteToken', 'referrerStatus', 'dailyTradingFeeUsd', 'launchFeeUsd']) assert.equal(sumoProject[field], payload[field])
assert.equal(sumoProject.notes, 'Keep these notes')
assert.match(await callback(memberId, staleMethod), /no longer available/)
assert.deepEqual(await methodProject(), sumoProject)
assert.match(await callback(memberId, `calendar:method:${methodProjectId}:1`), /already updated/)
for (const [label, value] of [['Other MM plugin', 'other_mm_plugin'], ['Sumo', 'sumo']]) {
  await callback(dmId, `calendar:method:${methodProjectId}:${(await methodProject()).scheduleVersion}`, dmId)
  await callback(dmId, buttonWithText(label), dmId)
  assert.equal((await methodProject()).launchMethod, value)
}
const finalMethodProject = await methodProject()
await callback(memberId, `calendar:setmethod:${methodProjectId}:sumo~${finalMethodProject.scheduleVersion}`)
assert.deepEqual(await methodProject(), finalMethodProject, 'Selecting the current method should not change the project')
assert.match(await callback(memberId, `calendar:setmethod:${methodProjectId}:invalid~${finalMethodProject.scheduleVersion}`), /no longer available/)
assert.match(await callback(memberId, `calendar:setmethod:${methodProjectId}:senzu_plugin~${finalMethodProject.scheduleVersion}`, memberId), /launch scheduling access/)
assert.deepEqual(await methodProject(), finalMethodProject)
await db.collection('opsProjects').updateOne({ _id: methodProjectId }, { $set: { status: 'inactive' } })
assert.match(await callback(memberId, `calendar:setmethod:${methodProjectId}:senzu_plugin~${finalMethodProject.scheduleVersion}`), /no longer available/)
assert.equal((await methodProject()).launchMethod, 'sumo')

// Completing either readiness step must leave the other step on the same card.
const feeButton = '✅ Use standard $1K launch + $500/day fees'
for (const [first, user, sourceChat] of [['refnone', memberId, chatId], ['fees', dmId, dmId]]) {
  const projectId = `readiness-${first}`
  const project = () => db.collection('opsProjects').findOne({ _id: projectId })
  await db.collection('opsProjects').insertOne({
    ...payload, _id: projectId, status: 'scheduled', scheduleVersion: 7,
    launchAt: '2026-09-01T18:00:00.000Z', referrerStatus: 'pending', feeConfigurationConfirmed: false,
  })
  assert.match(await callback(user, `lifecycle:ontime:${projectId}:7`, sourceChat), /before activation/)
  assert.ok(buttonWithText(feeButton))
  assert.ok(buttonWithText('Confirm no referrer'))
  const firstButton = buttonWithText(first === 'refnone' ? 'Confirm no referrer' : feeButton)
  assert.match(await callback(user, firstButton, sourceChat), /Still needed/)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].messageId, 100, 'Readiness steps must update the existing card')
  assert.equal((await project()).status, 'scheduled', 'One remaining step must prevent activation')
  assert.equal((await project()).feeConfigurationConfirmed, first === 'fees')
  assert.equal((await project()).referrerStatus, first === 'refnone' ? 'none' : 'pending')
  assert.equal(lastButtons().length, 1, 'Only the remaining readiness action should be shown')
  const remaining = buttonWithText(first === 'refnone' ? feeButton : 'Confirm no referrer')
  assert.ok(remaining.endsWith(':7'), 'Continuation must carry the current schedule version')
  assert.match(await callback(user, remaining, sourceChat), /is Active/)
  assert.equal(messages[0].messageId, 100)
  assert.equal((await project()).actualLaunchAt, '2026-09-01T18:00:00.000Z')
  assert.equal(lastButtons().length, 0)
  assert.match(await callback(user, remaining, sourceChat), /already active/)
  assert.equal(rows.get('opsProjectLifecycleEvents').filter(row => row.projectId === projectId && row.action === 'activated').length, 1)
}

// Ordinary setup edits must never offer launch confirmation, regardless of timing.
for (const [timing, fields] of [
  ['future', { launchAt: new Date(Date.now() + 86400000).toISOString() }],
  ['overdue', { launchAt: new Date(Date.now() - 86400000).toISOString(), activationOverdue: true }],
  ['tentative', { launchAt: null, launchDate: null, tentativeLaunchDate: '2030-09-09', launchTimingStatus: 'tentative' }],
]) {
  for (const first of ['refnone', 'fees']) {
    const projectId = `readiness-no-intent-${timing}-${first}`
    const project = () => db.collection('opsProjects').findOne({ _id: projectId })
    await db.collection('opsProjects').insertOne({
      ...payload, ...fields, _id: projectId, status: 'scheduled', scheduleVersion: 3,
      referrerStatus: 'pending', feeConfigurationConfirmed: false,
    })
    assert.match(await callback(memberId, `lifecycle:${first}:${projectId}:3`), /Still needed/)
    const remaining = buttonWithText(first === 'refnone' ? feeButton : 'Confirm no referrer')
    const completedText = await callback(memberId, remaining)
    assert.match(completedText, /Launch setup is complete/)
    assert.doesNotMatch(completedText, /ready to activate|is Active/)
    assert.equal(messages.length, 1)
    assert.equal(messages[0].messageId, 100)
    assert.equal((await project()).status, 'scheduled')
    assert.equal(Boolean((await project()).pendingActivationIntent), false)
    assert.equal(lastButtons().some(button => /^lifecycle:(ontime|now):/.test(button.callback_data)), false)
    assert.equal(rows.get('opsProjectLifecycleEvents').filter(row => row.projectId === projectId && row.action === 'activated').length, 0)
    assert.equal(buttonWithText('Open launch'), `calendar:launch:${projectId}:3`)
    await callback(memberId, buttonWithText('Open launch'))
    assert.ok(buttonWithText('Change launch timing'))
    assert.equal(messages[0].messageId, 100)
  }
}

// Continuation buttons retain stale-schedule protection.
const staleProjectId = 'readiness-stale'
await db.collection('opsProjects').insertOne({
  ...payload, _id: staleProjectId, status: 'scheduled', scheduleVersion: 1,
  launchAt: '2026-09-01T18:00:00.000Z', referrerStatus: 'pending', feeConfigurationConfirmed: false,
})
await callback(memberId, `lifecycle:refnone:${staleProjectId}:1`)
const staleFeeButton = buttonWithText(feeButton)
await db.collection('opsProjects').updateOne({ _id: staleProjectId }, { $set: { scheduleVersion: 2 } })
assert.match(await callback(memberId, staleFeeButton), /schedule was updated/)
assert.equal((await db.collection('opsProjects').findOne({ _id: staleProjectId })).feeConfigurationConfirmed, false)

// Calendar chain edits recover blank-chain launches and preserve unrelated settings.
const chainProjectId = 'chain-launch'
const chainProject = () => db.collection('opsProjects').findOne({ _id: chainProjectId })
await db.collection('opsProjects').insertOne({
  ...payload, _id: chainProjectId, status: 'scheduled', scheduleVersion: 1,
  chain: '', quoteToken: '', launchVenue: '', launchVenueLabel: '',
  notes: 'Keep this note', dailyTradingFeeEnabled: false, launchFeeUsd: 1250,
})
await callback(memberId, `calendar:launch:${chainProjectId}:1`)
assert.ok(buttonWithText('Change chain'))
assert.match(await callback(memberId, buttonWithText('Change launch venue / DEX')), /Choose the chain/)
const selectSolana = buttonWithText('Solana')
assert.match(await callback(memberId, selectSolana), /Chain updated to Solana/)
assert.equal(messages.at(-1).messageId, 100, 'Chain changes must edit the existing card')
assert.equal((await chainProject()).chain, 'solana')
assert.equal((await chainProject()).revenueChain, 'solana')
assert.equal((await chainProject()).quoteToken, 'SOL')
assert.deepEqual((await chainProject()).acceptedRevenueAssets, ['SOL', 'USDC'])
assert.match(await callback(memberId, buttonWithText('Stonks')), /Solana\/Stonks/)
const stonksProject = await chainProject()
assert.equal(stonksProject.launchVenue, 'stonks')
assert.equal(stonksProject.launchVenueLabel, 'Stonks')
assert.equal(stonksProject.launchFundingAsset, 'SOL')
assert.equal(stonksProject.launchAt, payload.launchAt)
assert.equal(stonksProject.notes, 'Keep this note')
assert.equal(stonksProject.dailyTradingFeeEnabled, false)
assert.equal(stonksProject.launchFeeUsd, 1250)
assert.match(await callback(memberId, selectSolana), /no longer available/)
assert.deepEqual(await chainProject(), stonksProject, 'Old chain buttons must not change the project')

// Selecting the current chain keeps custom quotes and multi-asset revenue settings.
await db.collection('opsProjects').updateOne({ _id: chainProjectId }, { $set: {
  quoteToken: 'CUSTOM', quoteAssets: ['CUSTOM'], quoteTokenAddress: 'original-contract', quoteTokenDecimals: 6,
  acceptedRevenueAssets: ['CUSTOM', 'SOL', 'USDC'],
} })
const customChainProject = await chainProject()
await callback(dmId, `calendar:chain:${chainProjectId}:${customChainProject.scheduleVersion}`, dmId)
await callback(dmId, buttonWithText('Solana'), dmId)
assert.deepEqual(await chainProject(), customChainProject)
await callback(memberId, `calendar:chain:${chainProjectId}:${customChainProject.scheduleVersion}`)
assert.match(await callback(memberId, buttonWithText('BNB Chain')), /Chain updated to BNB Chain/)
assert.equal(lastButtons().some(button => button.text === 'Stonks'), false)
const bnbProject = await chainProject()
assert.equal(bnbProject.chain, 'bnb')
assert.equal(bnbProject.launchVenue, '')
assert.equal(bnbProject.launchVenueLabel, '')
assert.equal(bnbProject.quoteToken, 'BNB')
assert.equal(bnbProject.quoteTokenAddress, '')
assert.equal(bnbProject.quoteTokenDecimals, null)
assert.deepEqual(bnbProject.acceptedRevenueAssets, ['BNB', 'USDC'])
assert.equal(bnbProject.launchAt, payload.launchAt)
assert.match(await callback(memberId, `calendar:setvenue:${chainProjectId}:stonks~${bnbProject.scheduleVersion}`), /no longer available/)
assert.match(await callback(memberId, `calendar:setchain:${chainProjectId}:invalid~${bnbProject.scheduleVersion}`), /no longer available/)
assert.match(await callback(memberId, `calendar:setchain:${chainProjectId}:sol~${bnbProject.scheduleVersion}`, memberId), /launch scheduling access/)
assert.deepEqual(await chainProject(), bnbProject)
await db.collection('opsProjects').updateOne({ _id: chainProjectId }, { $set: { status: 'inactive' } })
assert.match(await callback(memberId, `calendar:setchain:${chainProjectId}:sol~${bnbProject.scheduleVersion}`), /no longer available/)
assert.equal((await chainProject()).chain, 'bnb')
const venues = load('lib/launch-venues.ts')
assert.equal(venues.operationalLaunchVenue('stonks').calculatorSupported, false)
assert.equal(load('lib/project-lifecycle.ts').inferLaunchConfiguration('Mcdonalds on Stonks').launchVenue, 'stonks')

// Exercise every X Layer venue through the actual Telegram wizard and saved calendar.
const xlayerVenues = ['VECT', 'Flap', 'Uniswap V2', 'Uniswap V3', 'Uniswap V4']
const xlayerDraft = await webhook.createGuidedLaunchDraft(db, { telegramId: memberId, chatId, name: 'X Layer Wizard', launchAt: payload.launchAt, timeZone: 'America/New_York' })
await callback(memberId, `launchsetup:chain:${xlayerDraft._id}`)
await callback(memberId, buttonWithText('X Layer'))
assert.deepEqual(lastButtons().slice(0, -1).map(b => b.text), xlayerVenues)
await callback(memberId, buttonWithText('VECT'))
assert.deepEqual(lastButtons().slice(0, 2).map(b => b.text), ['OKB', 'USDC'])
await callback(memberId, buttonWithText('OKB'))
await callback(memberId, `launchsetup:noref:${xlayerDraft._id}`)
assert.match(await callback(memberId, `launchsetup:create:${xlayerDraft._id}`), /Launch scheduled successfully/)
const xlayerProject = () => db.collection('opsProjects').findOne({ name: 'X Layer Wizard' })
const createdXlayer = await xlayerProject()
assert.equal(createdXlayer.chain, 'xlayer')
assert.equal(createdXlayer.launchVenue, 'vect')
assert.equal(createdXlayer.quoteToken, 'OKB')
for (const label of xlayerVenues.slice(1)) {
  const current = await xlayerProject()
  await callback(memberId, `calendar:launch:${current._id}:${current.scheduleVersion}`)
  await callback(memberId, buttonWithText('Change launch venue / DEX'))
  const card = await callback(memberId, buttonWithText(label))
  assert.ok(card.includes('X Layer/' + label.replace('Uniswap', 'Uni')), card)
  assert.equal((await xlayerProject()).launchFundingAsset, 'OKB')
}
await db.collection('opsProjects').updateOne({ _id: createdXlayer._id }, { $set: {
  chain: 'bnb', quoteToken: 'CUSTOM', quoteTokenAddress: 'old-contract', quoteTokenDecimals: 6, acceptedRevenueAssets: ['BNB'],
} })
await draft('move-xlayer', {
  telegramId: memberId, actionType: 'update_project', allowedActionTypes: ['update_project'],
  payload: { projectName: createdXlayer.name, ...load('lib/project-lifecycle.ts').inferLaunchConfiguration('Move launch to X Layer Flap') },
})
assert.match(await ops.executeOpsAiAction('move-xlayer', memberId, { currentChatId: chatId, dataScope: 'launch' }), /Project updated/)
const movedXlayer = await xlayerProject()
assert.equal(movedXlayer.chain, 'xlayer')
assert.equal(movedXlayer.launchVenue, 'flap-xlayer')
assert.equal(movedXlayer.quoteTokenAddress, '')
assert.equal(movedXlayer.quoteTokenDecimals, null)
assert.deepEqual(movedXlayer.acceptedRevenueAssets, ['OKB', 'USDC'])
await db.collection('opsProjects').updateOne({ _id: createdXlayer._id }, { $set: { status: 'inactive' } })

await timingReply('/calendar 2030-09-09')
await callback(memberId, buttonWithText('Open launches'))
const launchButton = lastButtons().find(button => button.callback_data.startsWith(`calendar:launch:${timingProjectId}:`))
assert.ok(launchButton, 'Open launches must include the scheduled project')
await callback(memberId, launchButton.callback_data)
assert.match(messages.at(-1).text, /Sep 9/)
await callback(memberId, buttonWithText('Change launch timing'))
const staleTimingCallback = `calendar:timing:${timingProjectId}:1`
assert.equal((await db.collection('opsBotStates').findOne({ telegramId: memberId })).returnToCalendar, true)
assert.match(await timingReply('3:30'), /AM or PM/)
assert.equal((await timingProject()).launchAt, payload.launchAt, 'Ambiguous input must not change the schedule')
assert.match(await timingReply('3:30 PM ET'), /rescheduled/)
assert.equal((await timingProject()).launchAt, '2030-09-09T19:30:00.000Z', 'A time alone must retain the launch date')
assert.equal(await db.collection('opsBotStates').findOne({ telegramId: memberId }), null)
assertTimingCard()
assert.match(await callback(memberId, staleTimingCallback), /already updated/)

await editTiming()
await timingReply('September 12, 2030')
assert.equal((await timingProject()).launchAt, '2030-09-12T19:30:00.000Z', 'A day alone must retain the launch time')
assert.equal(buttonWithText('Back to launches'), 'calendar:edit:2030-09-12')
assertTimingCard()

await editTiming()
assert.match(await timingReply('time TBD'), /is tentative/)
assert.equal((await timingProject()).launchAt, null)
assert.equal((await timingProject()).tentativeLaunchDate, '2030-09-12')
assertTimingCard()
await editTiming()
assert.match(await timingReply('September 13, 2030'), /What time should it launch/)
await timingReply('noon')
assert.equal((await timingProject()).launchAt, '2030-09-13T16:00:00.000Z', 'A follow-up time must use the requested day')
assert.equal((await timingProject()).launchTimingStatus, 'confirmed')
assertTimingCard()

await editTiming()
await callback(memberId, buttonWithText('Set time to TBD'))
assert.equal((await timingProject()).tentativeLaunchDate, '2030-09-13')
assertTimingCard()
await editTiming()
const beforeCancel = await timingProject()
assert.match(await timingReply('/cancel'), /Timing edit cancelled/)
assert.deepEqual(await timingProject(), beforeCancel)
assertTimingCard()

await editTiming()
await timingReply('/calendar 2030-09-13')
assert.equal(await db.collection('opsBotStates').findOne({ telegramId: memberId }), null, 'Calendar commands must leave timing entry')
await editTiming(dmId, dmId)
assert.match(await timingReply('2 PM PT', dmId, dmId), /rescheduled/)
assert.equal((await timingProject()).launchAt, '2030-09-13T21:00:00.000Z')
assertTimingCard()

// Existing reminder and older calendar buttons remain valid.
let currentTimingProject = await timingProject()
await callback(memberId, `lifecycle:delay:${timingProjectId}:${currentTimingProject.scheduleVersion}`)
assert.equal((await db.collection('opsBotStates').findOne({ telegramId: memberId })).returnToCalendar, false)
await timingReply('4 PM ET')
assert.equal((await timingProject()).launchAt, '2030-09-13T20:00:00.000Z')
assert.equal(lastButtons().length, 0, 'Reminder replies retain their completion message')
currentTimingProject = await timingProject()
await callback(memberId, `lifecycle:settime:${timingProjectId}:${currentTimingProject.scheduleVersion}`)
await callback(memberId, buttonWithText('Set time to TBD'))
assert.equal((await timingProject()).launchTimingStatus, 'tentative')
assert.equal(lastButtons().length, 0)
assert.match(await callback(memberId, `calendar:timing:${timingProjectId}:${(await timingProject()).scheduleVersion}`, -200), /not available/)

await editTiming()
await db.collection('opsProjects').updateOne({ _id: timingProjectId }, { $set: { scheduleVersion: (await timingProject()).scheduleVersion + 1 } })
assert.match(await timingReply('5 PM ET'), /already updated/, 'Another member’s timing update must not be overwritten')
assert.equal((await timingProject()).launchTimingStatus, 'tentative')
await db.collection('opsProjects').updateOne({ _id: timingProjectId }, { $set: { status: 'active' } })
await callback(memberId, `calendar:launch:${timingProjectId}:${(await timingProject()).scheduleVersion}`)
assert.ok(!lastButtons().some(button => button.text === 'Change launch timing'), 'Activated launches must not be rescheduled')

await draft('cancel-shared')
assert.match(await callback(memberId, 'launchsetup:cancel:cancel-shared'), /Refused/)
assert.equal((await db.collection('opsAiActions').findOne({ _id: 'cancel-shared' })).rejectedByTelegramId, memberId)
await draft('private', { chatId: '1' })
assert.match(await callback(memberId, 'launchsetup:noref:private'), /chat where it was started/)
assert.match(await callback(memberId, 'ai:confirm:private'), /chat where it was started/)
assert.match(await callback(memberId, 'launchsetup:noref:private', 1), /creator/)
await draft('other-chat', { chatId: '-300' })
assert.match(await callback(memberId, 'launchsetup:noref:other-chat'), /chat where it was started/)
assert.match(await callback(memberId, 'launchsetup:noref:other-chat', -200), /not available/)
await draft('not-launch', { actionType: 'create_payroll' })
assert.match(await ops.executeOpsAiAction('not-launch', memberId, { currentChatId: chatId, dataScope: 'launch', allowedActionTypes: ['create_project'] }), /could not find/)
assert.match(await ops.rejectOpsAiAction('not-launch', memberId, { currentChatId: chatId }), /could not find/)

const dmContext = await permissions.getBotPermissionContext({ telegramId: dmId, chatId: dmId })
assert.equal(dmContext.profile, 'launch')
assert.equal(dmContext.role, 'member')
assert.equal(permissions.canEditLaunchSchedule(dmContext), true)
for (const capability of ['finance', 'management', 'trade']) assert.equal(permissions.canUseBotCapability(dmContext, capability), false)
assert.equal(webhook.aiPermissionPolicy(dmContext).dataScope, 'launch')
assert.ok(webhook.aiPermissionPolicy(dmContext).allowedActionTypes.includes('create_project'))
assert.ok(!webhook.aiPermissionPolicy(dmContext).allowedActionTypes.includes('create_payroll'))
assert.equal((await permissions.getBotPermissionContext({ telegramId: dmId, chatId: -200 })).profile, 'trade', 'DM grant must not change group profiles')
await draft('dm-launch', { telegramId: dmId, chatId: String(dmId) })
assert.match(await callback(dmId, 'launchsetup:create:dm-launch', dmId), /Launch scheduled successfully/)

for (const command of ['/payroll', '/profit', '/report', '/fees', '/log test']) {
  reads.length = 0
  messages.length = 0
  await webhook.routeText('test', dmId, dmId, command, req, Date.now(), { chat: { id: dmId, type: 'private' } })
  assert.match(messages.map(message => message.text).join('\n'), /Financial, revenue, receipt, and payroll information is not available/)
  assert.ok(!reads.some(name => /payroll|revenue|treasury/i.test(name)), `${command} must be denied before reading financial data`)
}
for (const question of ['What is our treasury balance?', '/ai What is our payroll total?']) {
  reads.length = 0
  messages.length = 0
  await webhook.routeText('test', dmId, dmId, question, req, Date.now())
  assert.match(messages.map(message => message.text).join('\n'), /I can add, update, reschedule/)
  assert.ok(!reads.some(name => /payroll|revenue|treasury|opsSheets/i.test(name)), 'Financial questions must never reach the finance data reader')
}
messages.length = 0
await webhook.routeText('test', dmId, dmId, '/schedulelaunch', req, Date.now())
assert.match(messages.map(message => message.text).join('\n'), /Send the launch in natural language/)
const scheduledProject = rows.get('opsProjects')[0]
assert.match(await callback(dmId, `lifecycle:settime:${scheduledProject._id}:${scheduledProject.scheduleVersion}`, dmId), /Send the launch timing/)
assert.equal((await db.collection('opsBotStates').findOne({ telegramId: dmId })).action, 'reschedule_launch')
for (const data of ['payroll:add', 'payroll:paid:secret', 'receipt:confirm:secret', 'consol:confirm:secret', 'fee:confirm:secret']) {
  reads.length = 0
  assert.match(await callback(dmId, data, dmId), /Financial, revenue, receipt, and payroll information is not available/)
  assert.ok(!reads.some(name => /payroll|revenue|treasury/i.test(name)), 'Forged callbacks must not read finance data')
}
await db.collection('opsBotStates').updateOne({ telegramId: dmId }, { $set: { action: 'add_payroll', telegramChatId: String(dmId) } }, { upsert: true })
messages.length = 0
await webhook.processState('test', dmId, dmId, 'Secret | 100', Date.now())
assert.match(messages.map(message => message.text).join('\n'), /not available/)
assert.equal(await db.collection('opsBotStates').findOne({ telegramId: dmId }), null)

await access.updateGuardMemberLaunchDmAccess(`member-${dmId}`, false, 'test-admin')
assert.equal(permissions.canEditLaunchSchedule(await permissions.getBotPermissionContext({ telegramId: dmId, chatId: dmId })), false)
assert.equal((await access.getTeamAccess(dmId)).member.accessRole, 'member')
await access.updateGuardMemberLaunchDmAccess(`member-${dmId}`, true, 'test-admin')
await access.deactivateGuardMember(`member-${dmId}`)
const deactivated = await permissions.getBotPermissionContext({ telegramId: dmId, chatId: dmId })
assert.equal(permissions.canUseLaunchReports(deactivated), false)
assert.match(await callback(dmId, 'lm:generate:pumpfun:compare', dmId), /active Ghost teammates/)
assert.equal(reportJobs.length, 1, 'Revoked members cannot queue reports')
assert.equal(permissions.canEditLaunchSchedule(deactivated), false)
assert.equal(permissions.canUseBotCapability(deactivated, 'launch'), false)
assert.equal(permissions.canUseBotCapability(await permissions.getBotPermissionContext({ telegramId: 999, chatId }), 'launch'), false)

let adminCookie = ''
overrides['next/headers'] = { cookies: () => ({ get: () => adminCookie ? { value: adminCookie } : undefined }) }
overrides['@/lib/auth'] = { verifyAdminToken: async token => {
  if (token !== 'valid-admin') throw new Error('Invalid admin token')
  return { sub: 'test-admin', role: 'admin' }
} }
const adminRoute = load('app/api/admin/guard-team/route.ts')
const grantRequest = { json: async () => ({ action: 'update-member-launch-dm-access', id: 'member-2', enabled: true }) }
assert.equal((await adminRoute.GET()).status, 401)
assert.equal((await adminRoute.POST(grantRequest)).status, 401)
adminCookie = 'invalid'
assert.equal((await adminRoute.POST(grantRequest)).status, 401)
adminCookie = 'valid-admin'
assert.equal((await adminRoute.POST(grantRequest)).status, 200)
assert.equal((await access.getTeamAccess(memberId)).member.launchDmAccess, true)
assert.equal((await access.getTeamAccess(memberId)).member.accessRole, 'member')
assert.equal(rows.get('opsPermissionAudit').at(-1).actor, 'test-admin')
assert.equal((await adminRoute.POST({ json: async () => ({ action: 'update-member-launch-dm-access', id: 'member-2', enabled: 'true' }) })).status, 400)
console.log('PASS: shared drafts, readiness continuation in both orders, calendar chain/venue edits, Stonks, calendar/reminder timing edits, TBD, stale schedules, chat isolation, launch DMs, financial denials, revocation, and admin-only access changes.')
