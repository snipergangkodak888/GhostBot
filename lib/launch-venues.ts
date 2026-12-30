import { LAUNCH_CHAINS, LAUNCH_PADS, type LaunchChainId } from "@/lib/launch-math"
import type { RevenueChain } from "@/lib/revenue-types"

export const REVENUE_CHAIN_BY_LAUNCH_CHAIN: Record<LaunchChainId, RevenueChain> = {
  sol: "solana",
  eth: "ethereum",
  bsc: "bnb",
  base: "base",
  rh: "robinhood",
  arc: "arc",
  elysium: "elysium",
  xlayer: "xlayer",
}

export type OperationalLaunchVenue = {
  id: string
  chainId: LaunchChainId
  name: string
  symbol: "SOL" | "ETH" | "BNB" | "USDC" | "HYPE" | "OKB"
  calculatorSupported: boolean
}

const EXTRA_OPERATIONAL_VENUES: OperationalLaunchVenue[] = [
  { id: "uni-arc-v3", chainId: "arc", name: "Uniswap V3", symbol: "USDC", calculatorSupported: false },
  { id: "argus", chainId: "arc", name: "Argus", symbol: "USDC", calculatorSupported: false },
  { id: "montra", chainId: "elysium", name: "Montra", symbol: "HYPE", calculatorSupported: false },
  { id: "volta", chainId: "elysium", name: "Volta", symbol: "HYPE", calculatorSupported: false },
  { id: "ascend", chainId: "elysium", name: "Ascend", symbol: "HYPE", calculatorSupported: false },
  {
    id: "stonks",
    chainId: "sol",
    name: "Stonks",
    symbol: "SOL",
    calculatorSupported: false,
  },
  {
    id: "uni-rh-v4",
    chainId: "rh",
    name: "Uniswap V4",
    symbol: "ETH",
    calculatorSupported: false,
  },
  { id: "vect", chainId: "xlayer", name: "VECT", symbol: "OKB", calculatorSupported: false },
  { id: "flap-xlayer", chainId: "xlayer", name: "Flap", symbol: "OKB", calculatorSupported: false },
  { id: "uni-xlayer-v2", chainId: "xlayer", name: "Uniswap V2", symbol: "OKB", calculatorSupported: false },
  { id: "uni-xlayer-v3", chainId: "xlayer", name: "Uniswap V3", symbol: "OKB", calculatorSupported: false },
  { id: "uni-xlayer-v4", chainId: "xlayer", name: "Uniswap V4", symbol: "OKB", calculatorSupported: false },
]

export const OPERATIONAL_LAUNCH_VENUES: OperationalLaunchVenue[] = [
  ...LAUNCH_PADS.map((venue) => ({
    id: venue.id,
    chainId: venue.chainId,
    name: venue.name,
    symbol: venue.symbol,
    calculatorSupported: true,
  })),
  ...EXTRA_OPERATIONAL_VENUES,
]

export function operationalLaunchVenue(id: unknown) {
  return OPERATIONAL_LAUNCH_VENUES.find((venue) => venue.id === String(id || "")) || null
}

export function operationalVenuesForChain(chainId: LaunchChainId) {
  return OPERATIONAL_LAUNCH_VENUES.filter((venue) => venue.chainId === chainId)
}

export function launchLocation(project: { chain?: string; revenueChain?: string; launchVenue?: string; launchVenueLabel?: string }) {
  const chain = String(project.chain || project.revenueChain || "").trim().toLowerCase()
  const launchChain = LAUNCH_CHAINS.find(({ id }) => REVENUE_CHAIN_BY_LAUNCH_CHAIN[id] === chain)
  const chainLabel = launchChain?.id === "rh" ? "Robinhood" : launchChain?.name || "Chain TBD"
  const venue = (operationalLaunchVenue(project.launchVenue)?.name || String(project.launchVenueLabel || project.launchVenue || ""))
    .replace(/^Uniswap\s+/i, "Uni ")
    .replace(/\s*\(full range\)$/i, "")
  return venue ? `${chainLabel}/${venue}` : chainLabel
}
