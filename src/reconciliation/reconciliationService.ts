import { v4 as uuidv4 } from "uuid";
import fs from "fs";
import path from "path";
import {
  ParsedTransaction,
  ReconciliationEntry,
  ReconciliationSummary,
  MatchingConfig,
  RawCsvRow,
  DataQualityIssue,
  TransactionSource,
} from "../types";
import { ingestFile } from "../ingestion/csvParser";
import { matchTransactions } from "../matching/matchingEngine";
import {
  TransactionModel,
  FlaggedRowModel,
  ReconciliationEntryModel,
  ReconciliationRunModel,
} from "../db/models";
import { logger } from "../utils/logger";
import { config } from "../config";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RunReconciliationOptions {
  userFilePath: string;
  exchangeFilePath: string;
  matchingConfig?: Partial<MatchingConfig>;
}

export interface RunResult {
  runId: string;
  summary: ReconciliationSummary;
  reportCsvPath: string;
}

// ─── Reconciliation run ───────────────────────────────────────────────────────

export async function runReconciliation(
  opts: RunReconciliationOptions
): Promise<RunResult> {
  const runId = uuidv4();
  const createdAt = new Date();

  const effectiveConfig: MatchingConfig = {
    timestampToleranceSeconds:
      opts.matchingConfig?.timestampToleranceSeconds ??
      config.matching.timestampToleranceSeconds,
    quantityTolerancePct:
      opts.matchingConfig?.quantityTolerancePct ??
      config.matching.quantityTolerancePct,
    proximityWindowSeconds:
      opts.matchingConfig?.proximityWindowSeconds ??
      3600,
  };

  logger.info(`Starting reconciliation run ${runId}`);

  // ── Step 1: Ingest ─────────────────────────────────────────────────────────
  const { valid: userTxns, flagged: userFlagged } = ingestFile(
    opts.userFilePath,
    "user"
  );
  const { valid: exchangeTxns, flagged: exchangeFlagged } = ingestFile(
    opts.exchangeFilePath,
    "exchange"
  );

  // ── Step 2: Persist valid transactions ────────────────────────────────────
  if (userTxns.length > 0) {
    await TransactionModel.insertMany(
      userTxns.map((t) => ({ ...t, runId }))
    );
  }
  if (exchangeTxns.length > 0) {
    await TransactionModel.insertMany(
      exchangeTxns.map((t) => ({ ...t, runId }))
    );
  }

  // ── Step 3: Persist flagged rows ──────────────────────────────────────────
  const allFlagged = [...userFlagged, ...exchangeFlagged];
  if (allFlagged.length > 0) {
    await FlaggedRowModel.insertMany(allFlagged.map((f) => ({ ...f, runId })));
  }

  // ── Step 4: Match ──────────────────────────────────────────────────────────
  const entries = matchTransactions(userTxns, exchangeTxns, effectiveConfig);

  // ── Step 5: Persist reconciliation entries ─────────────────────────────────
  await ReconciliationEntryModel.insertMany(
    entries.map((e) => ({ ...e, runId }))
  );

  // ── Step 6: Build & persist summary ───────────────────────────────────────
  const summary: ReconciliationSummary = {
    runId,
    createdAt,
    totalMatched: entries.filter((e) => e.category === "MATCHED").length,
    totalConflicting: entries.filter((e) => e.category === "CONFLICTING").length,
    totalUnmatchedUser: entries.filter((e) => e.category === "UNMATCHED_USER").length,
    totalUnmatchedExchange: entries.filter(
      (e) => e.category === "UNMATCHED_EXCHANGE"
    ).length,
    totalFlagged: allFlagged.length,
  };

  await ReconciliationRunModel.create(summary);

  // ── Step 7: Write CSV report ───────────────────────────────────────────────
  const reportCsvPath = await writeReportCsv(runId, entries);

  logger.info(`Reconciliation run ${runId} complete`);
  return { runId, summary, reportCsvPath };
}

// ─── CSV report writer ────────────────────────────────────────────────────────

function txnToCsvCols(
  txn: ParsedTransaction | null,
  prefix: "user" | "exchange"
): Record<string, string> {
  if (!txn) {
    return {
      [`${prefix}_transaction_id`]: "",
      [`${prefix}_timestamp`]: "",
      [`${prefix}_type`]: "",
      [`${prefix}_asset`]: "",
      [`${prefix}_quantity`]: "",
      [`${prefix}_price_usd`]: "",
      [`${prefix}_fee`]: "",
      [`${prefix}_note`]: "",
    };
  }
  return {
    [`${prefix}_transaction_id`]: txn.transactionId,
    [`${prefix}_timestamp`]: txn.timestamp.toISOString(),
    [`${prefix}_type`]: txn.type,
    [`${prefix}_asset`]: txn.asset,
    [`${prefix}_quantity`]: String(txn.quantity),
    [`${prefix}_price_usd`]: txn.priceUsd !== null ? String(txn.priceUsd) : "",
    [`${prefix}_fee`]: String(txn.fee),
    [`${prefix}_note`]: txn.note,
  };
}

function escapeCsvField(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function writeReportCsv(
  runId: string,
  entries: ReconciliationEntry[]
): Promise<string> {
  const reportsDir = path.join("reports");
  if (!fs.existsSync(reportsDir)) fs.mkdirSync(reportsDir, { recursive: true });

  const filePath = path.join(reportsDir, `reconciliation_${runId}.csv`);

  const headers = [
    "category",
    "reason",
    "user_transaction_id",
    "user_timestamp",
    "user_type",
    "user_asset",
    "user_quantity",
    "user_price_usd",
    "user_fee",
    "user_note",
    "exchange_transaction_id",
    "exchange_timestamp",
    "exchange_type",
    "exchange_asset",
    "exchange_quantity",
    "exchange_price_usd",
    "exchange_fee",
    "exchange_note",
  ];

  const lines: string[] = [headers.join(",")];

  for (const entry of entries) {
    const userCols = txnToCsvCols(entry.userTransaction, "user");
    const exchangeCols = txnToCsvCols(entry.exchangeTransaction, "exchange");

    const row = [
      entry.category,
      entry.reason,
      userCols["user_transaction_id"],
      userCols["user_timestamp"],
      userCols["user_type"],
      userCols["user_asset"],
      userCols["user_quantity"],
      userCols["user_price_usd"],
      userCols["user_fee"],
      userCols["user_note"],
      exchangeCols["exchange_transaction_id"],
      exchangeCols["exchange_timestamp"],
      exchangeCols["exchange_type"],
      exchangeCols["exchange_asset"],
      exchangeCols["exchange_quantity"],
      exchangeCols["exchange_price_usd"],
      exchangeCols["exchange_fee"],
      exchangeCols["exchange_note"],
    ].map(escapeCsvField);

    lines.push(row.join(","));
  }

  fs.writeFileSync(filePath, lines.join("\n"), "utf-8");
  logger.info(`Report written to ${filePath}`);
  return filePath;
}
