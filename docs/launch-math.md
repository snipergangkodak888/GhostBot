# Ghost Launch Math

Ghost Launch Math creates client launch-funding reports from the supplied AMM calculations. The web builder, Telegram image flow and command-line generator share one calculation engine and the same Ghost rendering. A new report automatically retrieves supported protocol settings and current conversion prices; clients do not need to enter an opening tick, curve constant or quote table.

The builder ships through Ghost's existing application deployment at `/admin/launch-math`. The earlier example images and delivery archive were cleared; research evidence remains available.

## Everyday workflow

1. Sign in as a Ghost administrator and open **Launch Math** at `/admin/launch-math`.
2. Choose the launchpad or DEX. A client name is optional. The standard supply comparisons, venue wallet defaults and operating allowances are already included.
3. For a new pool, keep the displayed standard liquidity comparison or tap a single pool amount. This is the money supplied before token purchases.
4. Tap **Generate report**. Ghost retrieves supported current protocol settings and prices, then scrolls to the results. Progress appears beside the button; failed requests have a visible retry action.
5. Tap **Download image** to share the report. CSV and JSON are also available. Exports use the configuration captured when the report was generated.

**Customize report · optional** contains report titles, different supply percentages, the wallet count, saved setups and imports. **Advanced launch settings · optional** contains allocation, taxes, operating allowances and technical settings. Most reports need neither section. Defaults describe the named launch profile, not every launch mode or network offered by that brand.

Each supply percentage is the share of total token supply held after purchases, including any retained allocation in the setup. MC (market cap) is the value of all tokens at the modeled price after purchases. Total funding includes launch funding, the aged-wallet budget and injection / MM liquidity; pool liquidity and unused reserves remain assets. These definitions also appear beside the web results.

## X Layer

Set the server-only `SUMO_API_KEY_READ_ONLY` to a Sumo read-only REST key. Ghost reads OKB/USD from `GET /market/sol-price-usd?chainId=eip155:196`, checks the returned chain and rejects prices older than five minutes. A failed price refresh stops generation. Sumo restricts launch terms to Trader accounts. The profiles use settings captured on 2026-12-30. Verify them before quoting and update the profile constants and their observation dates together if terms change. Ghost never creates a Sumo draft or places a trade.

Choose X Layer in Launch Math or Launch Calc. These profiles use one billion tokens, native OKB, no team allocation and fresh buyers. Flap uses 40 bundle wallets and one additional buyer above 80% control. Its 100 holder destinations have no purchase or funding charge. VECT uses 32 buyers, Uniswap V4 uses 16 and Uniswap V2 and V3 keep Ghost’s 32. Wallet acquisition and Husher funding cost zero. Funding includes a 0.01 OKB gas balance per buyer and a 0.1 OKB setup balance on VECT, Flap and Uniswap V4. Every new X Layer report includes one 2.5 OKB operational buffer in launch funding. The total adds a separate flat 22 OKB MM reserve. Neither changes the buy amount or modeled market cap. Replaying a saved report keeps its original reserves. Estimates exclude Sumo tickets and separate service fees.

- [VECT](https://docs.sumo.trade/launch-tokens/xlayer-vect-launch) and [Flap](https://docs.sumo.trade/launch-tokens/xlayer-flap-launch) model standard untaxed launches through 79% on the curve and graduation from 80%. They assume migration of the full raised reserve to Uniswap V2. Flap includes a refundable 2% buffer on the crossing purchase.
- [Uniswap V2](https://docs.sumo.trade/launch-tokens/xlayer-uniswap-v2-launch) and [full-range V3](https://docs.sumo.trade/launch-tokens/xlayer-uniswap-v3-launch) assume a 0.30% fee. The [V4](https://docs.sumo.trade/launch-tokens/xlayer-uniswap-v4-launch) profile models a locked, hookless full-range pool with a 1% fee for each selected LP amount. Single-sided liquidity is outside this profile. Pool reports compare 10 and 20 OKB by default.

## Quick reports in Telegram

1. Open the internal Ghost bot and send `/launchmath`, or tap **Launch Math**, for image reports.
2. Choose **Solana**, **BNB**, **Robinhood**, **X Layer** or **DEX examples**, then choose a venue.
3. Keep the displayed standard settings and tap **Generate image**. Pool examples also let you choose from the standard liquidity amounts.
4. Ghost checks current settings, calculates the report and displays an inline photo in the same conversation. Tap to view it or forward it directly. The original PNG remains available from the web builder. Temporary data failures retry automatically.

Client images keep the footer to supply accumulation, aged wallets, MM liquidity and the total funding definition, plus applicable model assumptions or exclusions. Telegram uses a two-line caption for standard reports, adding an exclusion or unavailable-scenario note only when needed. Full calculations, source records and detailed assumptions remain in the web report and JSON export.

The bot uses the same standard supply comparisons, 125-wallet default and fixed wallet prices as the web tool. **Change aged wallets** accepts a whole-number count, including zero for existing wallets, for every venue. The count stays with the report through tax/liquidity changes, generation and retries. There are no curve constants, opening ticks or quote tables to enter. For a client name or a custom setup, use the web builder.

`/launchcalc` (or **Launch Calc**) opens the separate text capital calculator. Choose the chain and venue. Venues with configurable tax ask for it next: Pons accepts a typed creator tax from 0–10% with a default 0% shortcut; Stonkfun and its LaunchLab profile offer 0%, 1% and 3% holder tax. Then choose a target supply-control percentage, launch MC in USD, or total budget in USD. A budget such as `20k` includes aged wallets, operations, any initial LP and MM liquidity; the remaining capital funds supply accumulation. The calculator solves for the affordable supply control and resulting MC, including any MM increase at higher MC. Wallet, tax and MM edits keep the total budget fixed and recalculate supply. Funds that cannot be allocated within the venue’s supported range remain unused. Stock budgets are checked against live funding routes before a result is returned. The selected tax applies to the first quote. DEX quotes also ask for initial pool liquidity. The response shows the capital requirement and breakdown, with controls to change the target, MM reserve, aged-wallet count and supported tax. Where available, aged wallet counts default to 125 and stay with the quote while editing other settings. A new quote resets to the default. The wallet line reads “for aged wallets + Husher funding”; per-wallet prices remain fixed. This flow does not create an image job.

This flow is available to active enrolled team members in direct messages or configured launch, trade and management groups. The detailed web builder retains the normal administrator login. Queued report jobs and duplicate protection prevent repeat taps or webhook delivery from starting the same job twice. Generating a report does not buy wallets or execute a launch; the existing launch workflow remains separate.

Saved setups in the builder belong to that browser. Export settings as JSON for a portable copy, then import the file when preparing another report. Changing the inputs requires generating a new report before exporting its results. Technical source details are available for audit; they are not part of the normal client input workflow.

## Funding policy

The standard aged-wallet prices are fixed in `lib/launch-reports/pricing.ts`:

| Native currency | Price per aged wallet | Default quantity | Acquisition subtotal |
|---|---:|---:|---:|
| SOL | 0.10 SOL | 125 | 12.50 SOL |
| ETH | 0.01 ETH | 125 | 1.25 ETH |
| BNB | 0.02 BNB | 125 | 2.50 BNB |

Aged wallets acquired, executing buyers and funded holder destinations are separate counts. For USDC or USDT funding, native wallet and operating allowances retain their native policy values and convert using recorded USD prices, rounding each amount upward to the quote token's smallest unit. They are not relabeled as stablecoin amounts.

Buy funding, launch fees, operating reserves, provider fees/buffers and aged-wallet acquisition remain separate in the calculation data. Operating allowances are editable planning assumptions, not universal network charges. A zero allowance means that component is excluded. Liquidity and unused reserves remain assets; total required funding is not the same as fees permanently spent.

### Injection / MM liquidity

Every newly generated report adds Ghost's trading-capital reserve as its own line item. **Total = launch funding + aged wallets + injection / MM liquidity.** This reserve is held separately from the initial pool liquidity; it does not execute additional buys, raise the modeled MC, or receive an extra launch-funding provider fee.

- Solana venues: 30 SOL through $500,000 post-buy MC, then proportional to MC (60 SOL at $1m).
- X Layer uses 22 OKB at every market cap. The `ghost-xlayer-flat-v1` policy stores the reserve in OKB. Earlier snapshots keep their saved ETH conversion.
- Other EVM venues use 1.3 ETH through $300,000 MC, linearly increasing to 2 ETH at $500,000 and $10,000 worth of ETH at $1m. The $1m anchor has a 2 ETH minimum so a rising ETH price cannot make larger launches require a smaller reserve. Above $1m, scale proportionally from that anchor (normally 1% of MC).
- BNB and stablecoin reports convert the reference reserve into their report currency using captured USD exchange rates. Native amounts round upward to the currency's smallest unit.

These are Ghost planning assumptions, not protocol-required fees or guarantees. For variable reserves, the request stores `ghost-injection-v1` and its dated reference FX so exports reproduce exactly. Legacy snapshots without that field retain their original totals and explicitly show that the MM reserve was excluded; fresh generation applies the current policy. MC is modeled post-buy price multiplied by total token supply. Existing internal JSON `fdvQuote`/`fdvUsd` fields remain compatible; client labels and CSV headers use MC.

## Supported profiles

The catalogue covers the sixteen report entries below. Coverage refers to these specific models and launch profiles, not every product version sharing the same brand name.

| Model ID | Practical scope |
|---|---|
| `pumpfun` | SOL or approved stock pairs, bonding curve and graduated PumpSwap pool; live registry, reserve and fee settings. |
| `pumpfun-custom` | USDC by default, plus the same verified stock-pair selection. Stock capital is reported in SOL. |
| `launchlab` | Stonkfun LaunchLab curve, native or supported custom pairs, standard/reward profiles. |
| `stonkfun` | Stonkfun LaunchLab curve with SOL or supported custom pairs and 0/1/3% holder tax. Targets stop at net curve inventory. |
| `pons` | Pons V2 on Robinhood Chain, including curve, graduated pool and creator/hook fees. |
| `raydium-cpmm` | Chosen SOL liquidity with current CPMM configuration 0 and creator fees disabled. |
| `uniswap-v2` | A new constant-product pool with chosen liquidity, allocation and fee; assumes no transfer tax. |
| `uniswap-v3` | A new single full-range position with chosen liquidity and supported fee; does not simulate an arbitrary existing multi-range pool. |
| `flap` | Standard native BNB launch on BNB Chain, untaxed token, 2% per-wallet cap and V2 migration; current Portal settings and matching launch profiles. |
| `letscash` | Native V4 launches using the ten supplied factory presets, verified against the factory. |
| `pools-instant` | Native instant-launch strategy with verified fixed launch settings. |
| `lunch-v3` | Native ETH V3 on Robinhood Chain; opening geometry comes from the launcher automatically. |
| `lunch-v4-tax` | Native ETH V4 on Robinhood Chain; automatic opening geometry and creator-selected buy tax. |
| `lunch-v4-rewards` | Native ETH V4 opening calculations; holder reward routing does not change the opening swap geometry. |
| `sushi-launchpad` | The supplied native ETH **V1** single-range model on Robinhood Chain; opening geometry, protocol reserve and launch fee are retrieved automatically. V2 Moon Mode has different geometry. |
| `fourmeme` | Standard native BNB curve and PancakeSwap V2 migration; two matching current launches and exact helper quotes verify the profile. Creator buy tax is a launch choice. Stablecoin, stock and alternate launch modes are outside this profile. |

Supply control includes an explicitly chosen retained allocation where the model supports it. The MC column is total token supply multiplied by the marginal price after the ordered buys, rather than circulating market cap. Targets outside a model's supported curve or pool range remain unavailable with a reason; a capped result is never relabeled as a larger target.

## Stock and custom quote pairs

Pump.fun, Stonkfun/LaunchLab and Pons offer a searchable pair menu before the tax and target questions. Keep the default native pair or search by ticker, name or token address. The web builder has the same selection. Both `/launchcalc` text and `/launchmath` images preserve the pair through tax, target, wallet edits and delivery retries.

- **Pump.fun:** only stock mints in the live Pump quote registry, with current custom-quote curve reserves and curve/pool fees. Creator fee 0 keeps the venue default; a custom fee is checked against the live limit. Active quote transfer taxes and unsupported Token-2022 transfer hooks are rejected.
- **Stonkfun/LaunchLab:** launchable pairs from the Stonkfun API, with pair-specific raise, curve and platform settings verified against RPC accounts. The current quote transfer tax, epoch and fee cap come from the mint. Each buyer's quote transfer is grossed up separately. The launched token's optional holder tax remains independent. This adapter covers the curve only.
- **Pons:** canonical Robinhood assets approved by the factory, with on-chain pair economics and decimals. Stock prices account for the issuer's corporate-action multiplier. Before a launch address exists, the graduated pool is modeled for both currency orderings: fund the more expensive result and show the lower MC. Arbitrary taxed ERC-20 tokens are not admitted; there is no universal ERC-20 tax getter.

The output remains native **SOL or ETH**, with supply accumulation, aged wallets + Husher funding, and MM liquidity. Stock funding has no additional USD-equivalent total; MC stays in USD. The original AMM files are unchanged.

Native-to-stock funding uses a read-only Jupiter Swap V2 quote (Raydium fallback) on Solana or KyberSwap on Robinhood. Funding is quoted at the actual purchase size and rechecked until output covers the plan, including a 2% slippage allowance and Sumo's default 0.5% treasury conversion fee. Native swap gas, existing launch operations and the funding-provider fee are included. Neither MM nor aged-wallet acquisition is swapped into the stock. No swap, approval or wallet transaction is executed.

Quote-token fees are fetched from Token-2022 mint data using the same RPC epoch snapshot; unknown token behavior, stale prices, a changed curve or unavailable swap route stops that scenario instead of estimating through it. Frozen reports retain the pair, mint, tax schedule, curve settings, funding route and timestamps, and reproduce native totals without requesting a newer price. New generations refresh these inputs. Catalogues cache for 60 seconds; the live launch settings and funding quotes are refreshed.

Sources: [Pump IDL](https://github.com/pump-fun/pump-public-docs/blob/main/idl/pump.json), [Stonkfun public API](https://www.stonkfun.xyz/api/public/v1/openapi.json), [Pons V2](https://docs.ponsfamily.com/v2), [Robinhood stock-token API](https://docs.robinhood.com/chain/stock-token-apis/), [Sumo custom swap](https://docs.sumo.trade/treasury/custom-swap).

## Current reports and reproducible snapshots

Normal generation refreshes protocol settings and supported USD prices. Temporary throttling and server/network failures are retried; Solana reads also fail over to another provider. Telegram keeps a temporarily blocked calculation in its durable queue for up to three attempts and tells the requester that it is retrying. Invalid protocol layouts, changed account owners and consistency failures still stop generation immediately. Ghost does not substitute old settings when all live sources fail.

### Production data connections

Set `LAUNCH_REPORT_SOLANA_RPC_URL` in Railway to the authenticated Solana mainnet RPC URL from the existing QuickNode account. This is a server secret. `LAUNCH_REPORT_SOLANA_RPC_FALLBACK_URL` optionally supplies a second private provider; fixed PublicNode and Solana endpoints are final backups. The report and logs retain only a safe provider label, never a credential-bearing URL. Concurrent identical Solana reads share one request; completed results are not cached as current data. Provider cooldowns respect `Retry-After`.

This RPC connection is separate from the existing QuickNode wallet webhooks: those push signed revenue/treasury transfers into `/api/webhooks/quicknode/revenue`, while Launch Math asks for current program settings. Adding the report connection does not alter wallet subscriptions or their signing secret.

Report jobs retain attempt counts, scheduled retry times and sanitized failure details. Railway logs emit single-line `retry-scheduled`, `failed`, `delivery-failed` and `complete` events with the job ID and venue. A successful delivery records Telegram's message ID. Only failed live-data reads automatically retry; an uncertain image delivery never automatically resends and risks a duplicate.

The exported JSON retains the full input configuration, pricing observations, source metadata, model version and exact raw amounts. It is the portable audit record. An explicit snapshot calculation uses those captured settings without network access; its original source dates continue to matter. A snapshot reproduces a prior calculation, not a promise that the old protocol settings remain current.

New chains, protocol versions and nonstandard launch modes need a verified adapter/profile before they can be offered automatically. Raw technical inputs are not a substitute for that integration in the client workflow.

## Command-line use

Use Node with the project's installed dependencies; Bun is not required.

```sh
node scripts/launch-report.mjs list
node scripts/launch-report.mjs init pumpfun --out /tmp/ghost-input.json
node scripts/launch-report.mjs generate /tmp/ghost-input.json --out /tmp/ghost-client-report
```

Edit the generated input's client name, targets and planning choices as needed. `generate` refreshes the supported live inputs by default. The output folder contains `input.json`, `report.json`, `report.csv`, `report.svg` and `report.png`.

To reproduce captured inputs without network requests:

```sh
node scripts/launch-report.mjs generate /tmp/ghost-client-report/input.json --snapshot --out /tmp/ghost-client-report-copy
```

Existing files are protected. Choose a new output folder or explicitly supply `--overwrite` when replacing an earlier export. For an incomplete profile, `--snapshot` cannot invent the missing protocol settings: first generate a current report successfully.

## Implementation and verification

The original supplied `amm-math` folder is unchanged. Byte-identical report-side copies are under `lib/launch-reports/amm-math`; the source manifest, adapters, refreshers, funding policy and rendering live outside that math directory, in `lib/launch-reports`. The engine preserves integer accounting and ordered buys. PNGs are deterministic renderings of the calculated table.

Run `npm run typecheck:launch` and `npm run launch:test` for the scoped checks. The suite covers numerical behavior, captured protocol responses, automatic preparation, API access controls, exports and CLI round trips. Telegram permission checks also run in `node scripts/test-launch-permissions.mjs`. The report flow uses the shared calculation and PNG rendering functions; it does not use the previous standalone launch calculator.

Run `npm run bot:test:launch-reports` for menu, permissions, duplicate handling, delivery retries, webhook authentication and worker recovery checks. These tests capture outgoing Telegram calls; they do not message the team. `npm run launch:test:live` checks all 16 catalog entries against current public sources, verifies exact funding totals and renders every PNG into a temporary directory. The September 20, 2026 check passed all 127 default scenarios; availability remains dependent on the public sources at generation time.

Telegram generation is stored in the existing document database as `launchReportJobs`. The application wakes the worker immediately and its internal ten-second poll recovers queued work after a restart. Conditional database updates prevent concurrent workers from claiming the same job. Failed image delivery reuses the saved report; an unconfirmed delivery asks the user to check the chat before retrying. A fresh report uses a new menu and current inputs. The worker checks team access both before calculation and before delivery.

Production webhook requests require Telegram's secret header. Both webhook setup routes register the derived credential; a deployment introducing this requirement must first register it with the existing webhook destination while preserving pending updates. The setup routes require administrator authentication in production.

Detailed protocol evidence is in [Four.meme native research](launch-math-four-native.md) and [EVM launch research](launch-reports-research-evm.md).


### Meteora DAMM v2 (SOL / USDC)

Launch Calc and Launch Math use the shared `meteora-damm-v2` and
`meteora-damm-v2-usdc` presets. In Launch Calc choose Solana → Meteora pair,
enter the pool trading fee, choose a target type, enter initial quote LP,
choose bundle wallets, then enter supply control, desired USD MC or total USD
budget. Results remain text. Pool fee, initial LP and bundle wallets can be edited
on the result. One bundle-wallet control drives execution and wallet funding;
the MM capital reserve remains a separate amount.

Defaults: 0.25% fixed pool fee, 25 bundle wallets, 15 SOL or 1,500 USDC quote LP,
100% of supply initially pooled (no assumed team allocation). The SOL fee and LP
defaults preserve the older Meteora entry in `lib/launch-math.ts`.
These are editable launch-scenario choices, not a claim about a deployed pool.
Pool fee accepts 0.01–99% (fee version 1); bundle count accepts 1–200 wallets.
Total aged wallets = bundle wallets + separately configured injection wallets
(default 0). Wallet cost is 0.1 SOL each, counted once. The bot uses bundle
wallets only; the advanced report editor can specify separate injection wallets.
Meteora has no holder distribution or cleanup allowance. Setup (0.09 SOL),
per-buyer gas (0.01 SOL) and tip (0.02 SOL) remain explicit operating allowances.
USDC reports convert these native costs at the captured SOL and USDC spot prices.
MM capital does not automatically imply extra wallets or change the bundle count.
New generations upgrade legacy Meteora drafts; persisted report rows stay intact.
The existing aged-wallet pricing and Solana MM policy apply to both pairs.

Model: a newly created full-range, non-compounding DAMM v2 position, token A =
launch token and token B = SOL/USDC, `OnlyB` fee collection. Dynamic fees,
fee schedulers, rate limiters, token transfer taxes and existing multi-position
pools are outside this preset. Pool fees include the protocol share; they are
charged once, not added again as a separate protocol tax. Q64 price and Q128
liquidity arithmetic follows [Meteora's official SDK](https://github.com/MeteoraAg/damm-v2-sdk/tree/79ebbfe59a225e641a2f37cd03404f26de1b0c8e/src/math).
The initial quadratic is solved with integers, then each wallet's exact-output
purchase is rounded up. Collected fees stay outside active reserves and do not
artificially increase MC. Creation/account costs are covered by the existing
0.09 SOL setup allowance; there is no separately assumed protocol creation fee.

Verification: `scripts/test-launch-meteora.mjs` checks 30 vectors generated by
`@meteora-ag/cp-amm-sdk@1.5.1` (fixture records the source revision), including
both currencies, 1–200 buyers, 0.01–99% fees and low/high supply control.
The optional `scripts/generate-meteora-sdk-fixtures.cjs` reproduces these vectors
using a separately installed SDK; production does not need that dependency. Calculator
and Telegram tests cover supply/MC/budget targets, defaults, typed inputs,
validation, cross-user callback protection, all subsequent edits and shared
image/text calculations. The supplied `amm-math` files remain unchanged.
