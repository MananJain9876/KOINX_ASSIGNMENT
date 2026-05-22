/**
 * Normalises an asset symbol to a canonical uppercase ticker.
 * Handles common aliases that users enter (e.g. "bitcoin" → "BTC").
 */

const ASSET_ALIASES: Record<string, string> = {
  bitcoin: "BTC",
  btc: "BTC",
  ethereum: "ETH",
  eth: "ETH",
  solana: "SOL",
  sol: "SOL",
  matic: "MATIC",
  polygon: "MATIC",
  tether: "USDT",
  usdt: "USDT",
  chainlink: "LINK",
  link: "LINK",
};

export function normaliseAsset(raw: string): string {
  const key = raw.trim().toLowerCase();
  return ASSET_ALIASES[key] ?? raw.trim().toUpperCase();
}

/**
 * Returns true when two asset strings refer to the same asset after normalisation.
 */
export function assetsMatch(a: string, b: string): boolean {
  return normaliseAsset(a) === normaliseAsset(b);
}
