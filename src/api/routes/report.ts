import { Router, Request, Response, NextFunction } from "express";
import path from "path";
import fs from "fs";
import {
  ReconciliationRunModel,
  ReconciliationEntryModel,
  FlaggedRowModel,
} from "../../db/models";

export const reportRouter = Router();

// ─── GET /report/:runId ────────────────────────────────────────────────────────
/**
 * Returns the full reconciliation report for a run.
 */
reportRouter.get(
  "/:runId",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { runId } = req.params;

    try {
      const run = await ReconciliationRunModel.findOne({ runId }).lean();
      if (!run) {
        res.status(404).json({ error: `Run "${runId}" not found` });
        return;
      }

      const entries = await ReconciliationEntryModel.find({ runId })
        .select("-__v -_id -createdAt -updatedAt")
        .lean();

      res.json({ runId, summary: run, entries });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /report/:runId/summary ────────────────────────────────────────────────
/**
 * Returns just the counts (matched, conflicting, unmatched).
 */
reportRouter.get(
  "/:runId/summary",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { runId } = req.params;

    try {
      const run = await ReconciliationRunModel.findOne({ runId })
        .select("-__v -_id")
        .lean();

      if (!run) {
        res.status(404).json({ error: `Run "${runId}" not found` });
        return;
      }

      res.json(run);
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /report/:runId/unmatched ──────────────────────────────────────────────
/**
 * Returns only unmatched rows (both UNMATCHED_USER and UNMATCHED_EXCHANGE)
 * with their reasons.
 */
reportRouter.get(
  "/:runId/unmatched",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { runId } = req.params;

    try {
      const run = await ReconciliationRunModel.findOne({ runId }).lean();
      if (!run) {
        res.status(404).json({ error: `Run "${runId}" not found` });
        return;
      }

      const unmatched = await ReconciliationEntryModel.find({
        runId,
        category: { $in: ["UNMATCHED_USER", "UNMATCHED_EXCHANGE"] },
      })
        .select("-__v -_id -createdAt -updatedAt")
        .lean();

      res.json({
        runId,
        totalUnmatched: unmatched.length,
        entries: unmatched,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /report/:runId/flagged ────────────────────────────────────────────────
/**
 * Returns all flagged rows with ingestion errors for a run.
 */
reportRouter.get(
  "/:runId/flagged",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { runId } = req.params;

    try {
      const run = await ReconciliationRunModel.findOne({ runId }).lean();
      if (!run) {
        res.status(404).json({ error: `Run "${runId}" not found` });
        return;
      }

      const flagged = await FlaggedRowModel.find({ runId })
        .select("-__v -_id -createdAt -updatedAt")
        .lean();

      res.json({
        runId,
        totalFlagged: flagged.length,
        flagged,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ─── GET /report/:runId/download ──────────────────────────────────────────────
/**
 * Streams the generated CSV report file for download.
 */
reportRouter.get(
  "/:runId/download",
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { runId } = req.params;

    try {
      const run = await ReconciliationRunModel.findOne({ runId }).lean();
      if (!run) {
        res.status(404).json({ error: `Run "${runId}" not found` });
        return;
      }

      const reportsDir = path.join(process.cwd(), "reports");
      const filePath = path.join(reportsDir, `reconciliation_${runId}.csv`);

      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: "CSV report file was not found on the server" });
        return;
      }

      res.download(filePath, `reconciliation_report_${runId}.csv`);
    } catch (err) {
      next(err);
    }
  }
);
