import mongoose, { Schema, Document, Model } from "mongoose";
import {
  ParsedTransaction,
  ReconciliationEntry,
  ReconciliationSummary,
  DataQualityIssue,
  RawCsvRow,
  TransactionSource,
} from "../types";

// ─── Mongoose connection ───────────────────────────────────────────────────────
export async function connectDb(uri: string): Promise<void> {
  await mongoose.connect(uri);
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

// ─────────────────────────────────────────────────────────────────────────────
// Transaction Document
// ─────────────────────────────────────────────────────────────────────────────
export interface TransactionDoc extends ParsedTransaction, Document {
  runId: string;
}

const transactionSchema = new Schema<TransactionDoc>(
  {
    runId: { type: String, required: true, index: true },
    transactionId: { type: String, required: true },
    timestamp: { type: Date, required: true },
    type: { type: String, required: true },
    asset: { type: String, required: true },
    quantity: { type: Number, required: true },
    priceUsd: { type: Number, default: null },
    fee: { type: Number, required: true },
    note: { type: String, default: "" },
    source: { type: String, enum: ["user", "exchange"], required: true },
    rawRow: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

// Compound index: source + transactionId must be unique within a run, and query by runId is fast
transactionSchema.index({ runId: 1, source: 1 });
transactionSchema.index({ runId: 1, source: 1, transactionId: 1 });

export const TransactionModel: Model<TransactionDoc> =
  mongoose.models.Transaction ??
  mongoose.model<TransactionDoc>("Transaction", transactionSchema);

// ─────────────────────────────────────────────────────────────────────────────
// Flagged Row Document  (rows that failed validation)
// ─────────────────────────────────────────────────────────────────────────────
interface FlaggedRowDoc extends Document {
  runId: string;
  source: TransactionSource;
  rawRow: RawCsvRow;
  issues: DataQualityIssue[];
  createdAt: Date;
}

const flaggedRowSchema = new Schema<FlaggedRowDoc>(
  {
    runId: { type: String, required: true, index: true },
    source: { type: String, enum: ["user", "exchange"], required: true },
    rawRow: { type: Schema.Types.Mixed, required: true },
    issues: [
      {
        field: String,
        reason: String,
        rawValue: String,
      },
    ],
  },
  { timestamps: true }
);

export const FlaggedRowModel: Model<FlaggedRowDoc> =
  mongoose.models.FlaggedRow ??
  mongoose.model<FlaggedRowDoc>("FlaggedRow", flaggedRowSchema);

// ─────────────────────────────────────────────────────────────────────────────
// Reconciliation Entry Document
// ─────────────────────────────────────────────────────────────────────────────
interface ReconciliationEntryDoc extends ReconciliationEntry, Document {
  runId: string;
}

const reconciliationEntrySchema = new Schema<ReconciliationEntryDoc>(
  {
    runId: { type: String, required: true, index: true },
    category: {
      type: String,
      enum: ["MATCHED", "CONFLICTING", "UNMATCHED_USER", "UNMATCHED_EXCHANGE"],
      required: true,
    },
    reason: { type: String, required: true },
    userTransaction: { type: Schema.Types.Mixed, default: null },
    exchangeTransaction: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

reconciliationEntrySchema.index({ runId: 1, category: 1 });

export const ReconciliationEntryModel: Model<ReconciliationEntryDoc> =
  mongoose.models.ReconciliationEntry ??
  mongoose.model<ReconciliationEntryDoc>(
    "ReconciliationEntry",
    reconciliationEntrySchema
  );

// ─────────────────────────────────────────────────────────────────────────────
// Reconciliation Run Document  (summary / metadata per run)
// ─────────────────────────────────────────────────────────────────────────────
interface ReconciliationRunDoc extends ReconciliationSummary, Document {}

const reconciliationRunSchema = new Schema<ReconciliationRunDoc>(
  {
    runId: { type: String, required: true, unique: true },
    createdAt: { type: Date, required: true },
    totalMatched: { type: Number, required: true },
    totalConflicting: { type: Number, required: true },
    totalUnmatchedUser: { type: Number, required: true },
    totalUnmatchedExchange: { type: Number, required: true },
    totalFlagged: { type: Number, required: true },
  },
  { timestamps: false }
);

export const ReconciliationRunModel: Model<ReconciliationRunDoc> =
  mongoose.models.ReconciliationRun ??
  mongoose.model<ReconciliationRunDoc>(
    "ReconciliationRun",
    reconciliationRunSchema
  );
