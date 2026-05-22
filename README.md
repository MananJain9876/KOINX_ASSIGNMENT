# KoinX — Transaction Reconciliation Engine

This repo contains a small, focused Node.js + TypeScript service that helps reconcile two CSV sources of transaction data: one exported from a user's view (wallet/ledger) and one exported from an exchange. The goal is to pair records that represent the same real-world event, flag problems, and produce a clear CSV report that analysts can act on.

I've rewritten the README to be practical and human-friendly. Below you'll find a short tour of the code, what each file does, how the matching works at a high level, and how to run and interact with the service.

---

## Quick overview

- Input: two CSV files (`data/user_transactions.csv`, `data/exchange_transactions.csv`) with transaction rows.
- Process: parse and validate rows, normalise assets/types, run a best-match algorithm with configurable tolerances, flag bad rows, and write a reconciliation CSV into `reports/`.
- Output: a CSV report per run plus lightweight JSON endpoints to fetch run summaries and details.

---

## Files and responsibilities

This section explains the important files you will see in the codebase and what each one is responsible for.

- `src/index.ts` — Application entrypoint. Loads config, connects to MongoDB, and starts the HTTP server.
- `src/config/index.ts` — Central place for environment variables and defaults (port, DB URI, tolerances).
- `src/types/index.ts` — Shared TypeScript interfaces and small enums (transaction types, result categories).
- `src/db/models.ts` — Mongoose schemas used to persist raw rows, matches, flagged rows, and run metadata.
- `src/ingestion/csvParser.ts` — CSV parsing and row-level validation. Converts CSV strings into typed objects, normalises asset names, and emits invalid rows to `FlaggedRow` with reasons.
- `src/matching/matchingEngine.ts` — Core matching logic. Accepts two arrays of validated rows and returns match candidates, conflicts, and unmatched lists.
- `src/reconciliation/reconciliationService.ts` — Orchestrates the full run: call the parser, call the matching engine, persist results, and write the final report CSV to `reports/`.
- `src/api/app.ts` — Express app factory that wires routes and middleware.
- `src/api/routes/reconcile.ts` — Implements `POST /reconcile` to trigger runs. Accepts request-level overrides for tolerances and file paths.
- `src/api/routes/report.ts` — Implements `GET /report/:runId`, `GET /report/:runId/summary`, and `GET /report/:runId/unmatched`.
- `src/api/middleware/validation.ts` — Zod-based request validation and a centralized error handler.
- `src/utils/logger.ts` — Winston logger configured for console and file output.
- `src/utils/assetNormaliser.ts` — Small helper to normalise asset names and aliases (e.g. `bitcoin` → `BTC`).

Other folders:
- `data/` — Sample input CSVs for local runs.
- `reports/` — Where generated reconciliation CSV files are stored.
- `logs/` — Application log files.

---

## Main logic and flow (plain English)

This is how a reconciliation run proceeds from end to end.

1. The API receives a request to reconcile (or you run the local command). The request can include file paths and per-run tolerances.
2. The ingestion layer reads both CSV files line-by-line. Each row is validated and normalised:
   - required fields are checked (id, timestamp, amount, asset, type),
   - timestamps are parsed, quantities coerced to numbers, assets normalised,
   - malformed rows are saved to `FlaggedRow` with an explicit reason.
3. Valid rows are stored (or streamed) into memory for matching. Each row carries its original source tag (USER or EXCHANGE).
4. The matching engine runs a greedy best-match per user row:
   - apply hard filters first: asset must match (case-insensitive alias lookup), and transaction types must be compatible (e.g., `TRANSFER_OUT` ↔ `TRANSFER_IN`).
   - among candidates that pass hard filters, score by timestamp difference (lower is better) and then by quantity difference.
   - if the best candidate is within configured timestamp and quantity tolerances, mark as `MATCHED`.
   - if it passes hard filters but violates a tolerance, mark as `CONFLICTING` (record the reason: timestamp/quantity mismatch).
   - after a match is made, the matched exchange row is removed from further consideration (greedy assignment).
5. Any rows that remain unmatched on either side are labelled `UNMATCHED_USER` or `UNMATCHED_EXCHANGE`.
6. The reconciliation service writes a CSV report containing one row per input row with columns: original fields, `matchStatus` (MATCHED/CONFLICTING/UNMATCHED_*), `matchedId` (if any), and `reason` (if flagged or conflicting).
7. Run metadata (counts, tolerances used, timestamps) and flagged rows are stored in MongoDB for auditing.

This flow keeps the system simple to reason about while still making it easy to re-run with different tolerances for investigations.

---

## Matching details (technical summary)

- Asset matching: `assetNormaliser` maps common names and synonyms to canonical tickers.
- Type compatibility: the code contains a small mapping of compatible type pairs (e.g., `DEPOSIT` with `DEPOSIT`, `TRANSFER_OUT` with `TRANSFER_IN`).
- Scoring: timestamp difference is the primary key for ordering candidates; quantity percentage difference is the secondary key.
- Complexity: the algorithm is greedy O(n×m). For the CSV sizes this project targets, that's acceptable and easier to audit than a global optimiser.

---

## API (what you will use)

All endpoints are JSON-based except report download which is a CSV file.

- `POST /reconcile` — Start a reconciliation run.
  - Body (example):

```json
{
  "userFilePath": "data/user_transactions.csv",
  "exchangeFilePath": "data/exchange_transactions.csv",
  "timestampToleranceSeconds": 300,
  "quantityTolerancePct": 0.01
}
```

  - Returns `202` with `runId` and a short summary and path to the generated CSV in `reports/` when the run completes.

- `GET /report/:runId` — Returns the whole reconciliation as JSON (or a CSV download if you prefer; the route supports both).
- `GET /report/:runId/summary` — Returns counts and basic run metadata.
- `GET /report/:runId/unmatched` — Returns only unmatched rows with reasons.
- `GET /health` — Simple health check: `{ "status": "ok" }`.

Example curl to start a run:

```bash
curl -X POST http://localhost:3000/reconcile \
  -H "Content-Type: application/json" \
  -d '{"userFilePath":"data/user_transactions.csv","exchangeFilePath":"data/exchange_transactions.csv"}'
```

---

## Running locally

1. Install dependencies:

```bash
npm install
```

2. Copy the example env and set your MongoDB URI if you have one (or run with an in-memory DB for quick tests):

```bash
cp .env.example .env
# edit .env
```

3. Start in development mode:

```bash
npm run dev
```

4. Trigger a run via the API or add your CSVs to `data/` and call `POST /reconcile`.

---

## Troubleshooting & notes

- If rows you expect to match are flagged, inspect `reports/reconciliation_<runId>.csv` and the `FlaggedRow` collection for reasons.
- If a lot of entries are `CONFLICTING`, try increasing `timestampToleranceSeconds` or `quantityTolerancePct` for that run.
- Logs are written to `logs/` and include the `runId` so you can correlate server logs with a specific run.

---

If you want, I can also:
- add a small example run script that executes a reconciliation using the sample CSVs, or
- add a short developer guide showing where to change the matching heuristics (timestamp vs quantity weighting).

Tell me which of those you prefer and I'll implement it.
