import dotenv from "dotenv";
import { MatchingConfig } from "../types";

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

function getEnvNumber(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (isNaN(parsed)) {
    throw new Error(`Environment variable ${key} must be a number, got: "${raw}"`);
  }
  return parsed;
}

// ─── App Config ───────────────────────────────────────────────────────────────
export const config = {
  port: getEnvNumber("PORT", 3000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  mongoUri: process.env.MONGODB_URI ?? "mongodb://localhost:27017/koinx_reconciliation",

  // Reconciliation defaults — overridable per request
  matching: {
    timestampToleranceSeconds: getEnvNumber("TIMESTAMP_TOLERANCE_SECONDS", 300),
    quantityTolerancePct: getEnvNumber("QUANTITY_TOLERANCE_PCT", 0.01),
  } satisfies MatchingConfig,
} as const;
