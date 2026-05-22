// ─── Raw CSV Row (before validation) ──────────────────────────────────────────
export interface RawCsvRow {
  transaction_id: string;
  timestamp: string;
  type: string;
  asset: string;
  quantity: string;
  price_usd: string;
  fee: string;
  note: string;
}

// ─── Transaction Source ────────────────────────────────────────────────────────
export type TransactionSource = "user" | "exchange";

// ─── Transaction Type (normalised) ────────────────────────────────────────────
export type TransactionType = "BUY" | "SELL" | "TRANSFER_IN" | "TRANSFER_OUT";

// ─── Parsed, validated transaction ────────────────────────────────────────────
export interface ParsedTransaction {
  transactionId: string;
  timestamp: Date;
  type: TransactionType;
  asset: string;          // normalised to uppercase symbol, e.g. "BTC"
  quantity: number;
  priceUsd: number | null;
  fee: number;
  note: string;
  source: TransactionSource;
  rawRow: RawCsvRow;
  runId?: string;
}

// ─── Data quality issue attached to a row ─────────────────────────────────────
export interface DataQualityIssue {
  field: string;
  reason: string;
  rawValue: string;
}

// ─── Ingestion result for a single row ────────────────────────────────────────
export type IngestionRowResult =
  | { ok: true; transaction: ParsedTransaction }
  | { ok: false; rawRow: RawCsvRow; issues: DataQualityIssue[]; source: TransactionSource };

// ─── Reconciliation categories ────────────────────────────────────────────────
export type ReconciliationCategory =
  | "MATCHED"
  | "CONFLICTING"
  | "UNMATCHED_USER"
  | "UNMATCHED_EXCHANGE";

// ─── A single reconciliation result row ───────────────────────────────────────
export interface ReconciliationEntry {
  category: ReconciliationCategory;
  reason: string;
  userTransaction: ParsedTransaction | null;
  exchangeTransaction: ParsedTransaction | null;
}

// ─── Full reconciliation run summary ──────────────────────────────────────────
export interface ReconciliationSummary {
  runId: string;
  createdAt: Date;
  totalMatched: number;
  totalConflicting: number;
  totalUnmatchedUser: number;
  totalUnmatchedExchange: number;
  totalFlagged: number;   // bad rows that couldn't be parsed
}

// ─── Matching config (can be overridden per request) ──────────────────────────
export interface MatchingConfig {
  timestampToleranceSeconds: number;
  quantityTolerancePct: number;
  proximityWindowSeconds?: number;
}
