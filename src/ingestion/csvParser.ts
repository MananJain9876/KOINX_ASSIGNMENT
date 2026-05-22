import { parse } from "csv-parse/sync";
import fs from "fs";
import {
  RawCsvRow,
  ParsedTransaction,
  IngestionRowResult,
  TransactionSource,
  TransactionType,
  DataQualityIssue,
} from "../types";
import { normaliseAsset } from "../utils/assetNormaliser";
import { logger } from "../utils/logger";

// ─── Type mapping: exchange perspective ↔ user perspective ────────────────────
// TRANSFER_IN (exchange) = TRANSFER_OUT (user)  — same tx, opposite sides
const TRANSFER_PERSPECTIVE_MAP: Record<string, TransactionType> = {
  TRANSFER_IN: "TRANSFER_IN",
  TRANSFER_OUT: "TRANSFER_OUT",
};

const VALID_TYPES = new Set(["BUY", "SELL", "TRANSFER_IN", "TRANSFER_OUT"]);

// ─── Parse a raw CSV file or string content ────────────────────────────────────
export function parseCsvFile(filePathOrContent: string): RawCsvRow[] {
  const isRawContent =
    filePathOrContent.includes("\n") ||
    filePathOrContent.includes(",") ||
    (!filePathOrContent.toLowerCase().endsWith(".csv") && filePathOrContent.length > 256);

  const content = isRawContent
    ? filePathOrContent
    : fs.readFileSync(filePathOrContent, "utf-8");

  return parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as RawCsvRow[];
}

// ─── Validate and convert a single raw row ────────────────────────────────────
export function validateRow(
  raw: RawCsvRow,
  source: TransactionSource
): IngestionRowResult {
  const issues: DataQualityIssue[] = [];
  
  // Clean empty columns in raw row
  const cleanedRaw = { ...raw };
  for (const key of Object.keys(cleanedRaw) as Array<keyof RawCsvRow>) {
    if (cleanedRaw[key] === undefined || cleanedRaw[key] === null) {
      cleanedRaw[key] = "";
    }
  }

  // ── transaction_id ─────────────────────────────────────────────────────────
  if (!cleanedRaw.transaction_id?.trim()) {
    issues.push({
      field: "transaction_id",
      reason: "Missing transaction ID",
      rawValue: cleanedRaw.transaction_id ?? "",
    });
  }

  // ── timestamp ──────────────────────────────────────────────────────────────
  let parsedTimestamp: Date | null = null;
  if (!cleanedRaw.timestamp?.trim()) {
    issues.push({
      field: "timestamp",
      reason: "Missing timestamp",
      rawValue: cleanedRaw.timestamp ?? "",
    });
  } else {
    parsedTimestamp = new Date(cleanedRaw.timestamp.trim());
    if (isNaN(parsedTimestamp.getTime())) {
      issues.push({
        field: "timestamp",
        reason: `Invalid timestamp format: "${cleanedRaw.timestamp.trim()}"`,
        rawValue: cleanedRaw.timestamp,
      });
      parsedTimestamp = null;
    }
  }

  // ── type ───────────────────────────────────────────────────────────────────
  const normType = cleanedRaw.type?.trim().toUpperCase();
  if (!normType || !VALID_TYPES.has(normType)) {
    issues.push({
      field: "type",
      reason: `Unknown transaction type: "${cleanedRaw.type}"`,
      rawValue: cleanedRaw.type ?? "",
    });
  }

  // ── asset ──────────────────────────────────────────────────────────────────
  if (!cleanedRaw.asset?.trim()) {
    issues.push({
      field: "asset",
      reason: "Missing asset",
      rawValue: cleanedRaw.asset ?? "",
    });
  }

  // ── quantity ───────────────────────────────────────────────────────────────
  const parsedQty = parseFloat(cleanedRaw.quantity);
  if (isNaN(parsedQty)) {
    issues.push({
      field: "quantity",
      reason: `Non-numeric quantity: "${cleanedRaw.quantity}"`,
      rawValue: cleanedRaw.quantity ?? "",
    });
  } else if (parsedQty <= 0) {
    issues.push({
      field: "quantity",
      reason: `Quantity must be positive, got: ${parsedQty}`,
      rawValue: cleanedRaw.quantity,
    });
  }

  // ── price_usd (optional, but flag if present and invalid) ──────────────────
  let parsedPrice: number | null = null;
  if (cleanedRaw.price_usd?.trim()) {
    parsedPrice = parseFloat(cleanedRaw.price_usd);
    if (isNaN(parsedPrice)) {
      issues.push({
        field: "price_usd",
        reason: `Non-numeric price_usd: "${cleanedRaw.price_usd}"`,
        rawValue: cleanedRaw.price_usd,
      });
      parsedPrice = null;
    }
  }

  // ── fee ────────────────────────────────────────────────────────────────────
  const parsedFee = parseFloat(cleanedRaw.fee ?? "0");
  if (isNaN(parsedFee)) {
    issues.push({
      field: "fee",
      reason: `Non-numeric fee: "${cleanedRaw.fee}"`,
      rawValue: cleanedRaw.fee ?? "",
    });
  }

  // ── If any critical field failed, return as flagged ────────────────────────
  if (issues.length > 0) {
    return { ok: false, rawRow: cleanedRaw, issues, source };
  }

  const transaction: ParsedTransaction = {
    transactionId: cleanedRaw.transaction_id.trim(),
    timestamp: parsedTimestamp!,
    type: normType as TransactionType,
    asset: normaliseAsset(cleanedRaw.asset),
    quantity: parsedQty,
    priceUsd: parsedPrice,
    fee: isNaN(parsedFee) ? 0 : parsedFee,
    note: cleanedRaw.note?.trim() ?? "",
    source,
    rawRow: cleanedRaw,
  };

  return { ok: true, transaction };
}

// ─── Ingest an entire CSV file or CSV string content ───────────────────────────
export function ingestFile(
  filePathOrContent: string,
  source: TransactionSource
): { valid: ParsedTransaction[]; flagged: Array<{ rawRow: RawCsvRow; issues: DataQualityIssue[]; source: TransactionSource }> } {
  logger.info(`Ingesting ${source} data...`);

  let rawRows: RawCsvRow[] = [];
  try {
    rawRows = parseCsvFile(filePathOrContent);
  } catch (err: any) {
    logger.error(`[${source}] Failed to parse CSV input: ${err.message}`);
    return { valid: [], flagged: [] };
  }
  const valid: ParsedTransaction[] = [];
  const flagged: Array<{ rawRow: RawCsvRow; issues: DataQualityIssue[]; source: TransactionSource }> = [];

  // Track seen IDs within this file to catch duplicates
  const seenIds = new Map<string, number>(); // id → line index

  rawRows.forEach((row, idx) => {
    const result = validateRow(row, source);

    if (!result.ok) {
      logger.warn(
        `[${source}] Row ${idx + 2} flagged — ${result.issues
          .map((i) => i.reason)
          .join("; ")}`
      );
      flagged.push({ rawRow: result.rawRow, issues: result.issues, source: result.source });
      return;
    }

    // Check for duplicate transaction IDs within the same source file
    const txId = result.transaction.transactionId;
    if (seenIds.has(txId)) {
      logger.warn(
        `[${source}] Duplicate transaction ID "${txId}" at row ${idx + 2} (first seen at row ${seenIds.get(txId)! + 2}). Skipping duplicate.`
      );
      flagged.push({
        rawRow: row,
        issues: [
          {
            field: "transaction_id",
            reason: `Duplicate transaction ID "${txId}" — already seen at row ${seenIds.get(txId)! + 2}`,
            rawValue: txId,
          },
        ],
        source,
      });
      return;
    }

    seenIds.set(txId, idx);
    valid.push(result.transaction);
  });

  logger.info(
    `[${source}] Ingestion complete — ${valid.length} valid, ${flagged.length} flagged`
  );

  return { valid, flagged };
}
