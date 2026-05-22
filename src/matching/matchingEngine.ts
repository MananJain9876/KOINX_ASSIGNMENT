import { ParsedTransaction, ReconciliationEntry, MatchingConfig } from "../types";
import { assetsMatch } from "../utils/assetNormaliser";
import { logger } from "../utils/logger";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns the absolute difference in seconds between two dates.
 */
function timeDiffSeconds(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime()) / 1000;
}

/**
 * Returns the percentage difference between two quantities.
 * Avoids divide-by-zero by using the average as denominator.
 */
function quantityDiffPct(a: number, b: number): number {
  const avg = (a + b) / 2;
  if (avg === 0) return 0;
  return (Math.abs(a - b) / avg) * 100;
}

/**
 * Determines whether two transaction types are compatible.
 *
 * Same types always match.
 * TRANSFER_IN (exchange) ↔ TRANSFER_OUT (user) are considered the same
 * transaction viewed from opposite sides of the ledger.
 */
function typesAreCompatible(
  userType: string,
  exchangeType: string
): boolean {
  if (userType === exchangeType) return true;

  const opposites: [string, string][] = [
    ["TRANSFER_OUT", "TRANSFER_IN"],
    ["TRANSFER_IN", "TRANSFER_OUT"],
  ];

  return opposites.some(([u, e]) => u === userType && e === exchangeType);
}

// ─── Candidate match scoring ──────────────────────────────────────────────────

interface MatchScore {
  timeDiffSec: number;
  quantityDiffPct: number;
  withinTolerance: boolean;
}

function scoreCandidate(
  user: ParsedTransaction,
  exchange: ParsedTransaction,
  cfg: MatchingConfig
): MatchScore | null {
  const proximityWindow = cfg.proximityWindowSeconds ?? 3600;

  // Hard constraints
  if (!assetsMatch(user.asset, exchange.asset)) return null;
  if (!typesAreCompatible(user.type, exchange.type)) return null;

  const timeDiff = timeDiffSeconds(user.timestamp, exchange.timestamp);

  // Proximity constraint
  if (timeDiff > proximityWindow) return null;

  const qtyDiff = quantityDiffPct(user.quantity, exchange.quantity);

  const withinTolerance =
    timeDiff <= cfg.timestampToleranceSeconds &&
    qtyDiff <= cfg.quantityTolerancePct;

  return { timeDiffSec: timeDiff, quantityDiffPct: qtyDiff, withinTolerance };
}

// ─── Main matching function ───────────────────────────────────────────────────

export function matchTransactions(
  userTxns: ParsedTransaction[],
  exchangeTxns: ParsedTransaction[],
  cfg: MatchingConfig
): ReconciliationEntry[] {
  const proximityWindow = cfg.proximityWindowSeconds ?? 3600;
  logger.info(
    `Starting matching engine — ${userTxns.length} user txns, ${exchangeTxns.length} exchange txns`
  );
  logger.info(
    `Config: timestamp ±${cfg.timestampToleranceSeconds}s, quantity ±${cfg.quantityTolerancePct}%, proximity ±${proximityWindow}s`
  );

  const results: ReconciliationEntry[] = [];
  const matchedExchangeIds = new Set<string>();
  const matchedUserIds = new Set<string>();

  // ─── PASS 1: Match by Transaction ID ───────────────────────────────────────
  // Find transactions that have identical IDs. They must be paired.
  for (const user of userTxns) {
    const matchingExchange = exchangeTxns.find(
      (e) =>
        e.transactionId.trim().toLowerCase() ===
        user.transactionId.trim().toLowerCase()
    );

    if (matchingExchange) {
      const timeDiff = timeDiffSeconds(user.timestamp, matchingExchange.timestamp);
      const qtyDiff = quantityDiffPct(user.quantity, matchingExchange.quantity);
      const assetIsOk = assetsMatch(user.asset, matchingExchange.asset);
      const typeIsOk = typesAreCompatible(user.type, matchingExchange.type);

      const timeIsOk = timeDiff <= cfg.timestampToleranceSeconds;
      const qtyIsOk = qtyDiff <= cfg.quantityTolerancePct;

      const isExactMatch = assetIsOk && typeIsOk && timeIsOk && qtyIsOk;

      if (isExactMatch) {
        results.push({
          category: "MATCHED",
          reason: `Matched by ID — Δtime: ${timeDiff.toFixed(1)}s, Δqty: ${qtyDiff.toFixed(4)}%`,
          userTransaction: user,
          exchangeTransaction: matchingExchange,
        });
      } else {
        const issues: string[] = [];
        if (!assetIsOk) {
          issues.push(`asset mismatch (user: ${user.asset}, exchange: ${matchingExchange.asset})`);
        }
        if (!typeIsOk) {
          issues.push(`type mismatch (user: ${user.type}, exchange: ${matchingExchange.type})`);
        }
        if (!timeIsOk) {
          issues.push(`timestamp diff ${timeDiff.toFixed(1)}s exceeds tolerance ${cfg.timestampToleranceSeconds}s`);
        }
        if (!qtyIsOk) {
          issues.push(`quantity diff ${qtyDiff.toFixed(4)}% exceeds tolerance ${cfg.quantityTolerancePct}%`);
        }

        results.push({
          category: "CONFLICTING",
          reason: `Matched by ID but key fields conflict — ${issues.join("; ")}`,
          userTransaction: user,
          exchangeTransaction: matchingExchange,
        });
      }

      matchedUserIds.add(user.transactionId);
      matchedExchangeIds.add(matchingExchange.transactionId);
    }
  }

  // ─── PASS 2: Match by Proximity ────────────────────────────────────────────
  // For all unpaired user transactions, find the closest unmatched exchange transaction within proximity.
  for (const user of userTxns) {
    if (matchedUserIds.has(user.transactionId)) continue;

    let bestMatch: { exchange: ParsedTransaction; score: MatchScore } | null = null;

    for (const exchange of exchangeTxns) {
      if (matchedExchangeIds.has(exchange.transactionId)) continue;

      const score = scoreCandidate(user, exchange, cfg);
      if (!score) continue;

      // Prefer the closest match by time, breaking ties by quantity diff
      if (
        !bestMatch ||
        score.timeDiffSec < bestMatch.score.timeDiffSec ||
        (score.timeDiffSec === bestMatch.score.timeDiffSec &&
          score.quantityDiffPct < bestMatch.score.quantityDiffPct)
      ) {
        bestMatch = { exchange, score };
      }
    }

    if (bestMatch) {
      const { exchange, score } = bestMatch;

      if (score.withinTolerance) {
        results.push({
          category: "MATCHED",
          reason: `Matched by proximity — Δtime: ${score.timeDiffSec.toFixed(1)}s, Δqty: ${score.quantityDiffPct.toFixed(4)}%`,
          userTransaction: user,
          exchangeTransaction: exchange,
        });
      } else {
        const reasons: string[] = [];
        if (score.timeDiffSec > cfg.timestampToleranceSeconds) {
          reasons.push(`timestamp diff ${score.timeDiffSec.toFixed(1)}s exceeds tolerance ${cfg.timestampToleranceSeconds}s`);
        }
        if (score.quantityDiffPct > cfg.quantityTolerancePct) {
          reasons.push(`quantity diff ${score.quantityDiffPct.toFixed(4)}% exceeds tolerance ${cfg.quantityTolerancePct}%`);
        }

        results.push({
          category: "CONFLICTING",
          reason: `Candidate match found within proximity but outside tolerance — ${reasons.join("; ")}`,
          userTransaction: user,
          exchangeTransaction: exchange,
        });
      }

      matchedExchangeIds.add(exchange.transactionId);
      matchedUserIds.add(user.transactionId);
    } else {
      results.push({
        category: "UNMATCHED_USER",
        reason: "No matching transaction found in exchange data within proximity window",
        userTransaction: user,
        exchangeTransaction: null,
      });
    }
  }

  // ─── PASS 3: Unmatched Exchange Transactions ────────────────────────────────
  for (const exchange of exchangeTxns) {
    if (!matchedExchangeIds.has(exchange.transactionId)) {
      results.push({
        category: "UNMATCHED_EXCHANGE",
        reason: "No matching transaction found in user data within proximity window",
        userTransaction: null,
        exchangeTransaction: exchange,
      });
    }
  }

  // Log summary
  const counts = results.reduce(
    (acc, r) => {
      acc[r.category] = (acc[r.category] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );
  logger.info(`Matching complete — ${JSON.stringify(counts)}`);

  return results;
}
