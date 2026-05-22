import { Router, Request, Response, NextFunction } from "express";
import path from "path";
import multer from "multer";
import { runReconciliation } from "../../reconciliation/reconciliationService";
import { config } from "../../config";

export const reconcileRouter = Router();

// Configure multer memory storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB limit
});

/**
 * POST /reconcile
 * Triggers a new reconciliation run.
 * Supports both JSON payload (with local file paths) AND multipart/form-data CSV uploads.
 */
reconcileRouter.post(
  "/",
  upload.fields([
    { name: "userFile", maxCount: 1 },
    { name: "exchangeFile", maxCount: 1 },
  ]),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      let userSource = "";
      let exchangeSource = "";

      const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;

      // Check if files were uploaded in multipart form data
      if (files?.userFile?.[0] && files?.exchangeFile?.[0]) {
        userSource = files.userFile[0].buffer.toString("utf-8");
        exchangeSource = files.exchangeFile[0].buffer.toString("utf-8");
      } else {
        // Fallback to local files if path fields are provided in request body
        userSource = req.body.userFilePath || path.join("data", "user_transactions.csv");
        exchangeSource = req.body.exchangeFilePath || path.join("data", "exchange_transactions.csv");
      }

      // Parse tolerances (robust parsing that handles string form-data values)
      const parseNumber = (val: any, fallback: number): number => {
        if (val === undefined || val === null || val === "") return fallback;
        const parsed = Number(val);
        return isNaN(parsed) ? fallback : parsed;
      };

      const timestampToleranceSeconds = parseNumber(
        req.body.timestampToleranceSeconds,
        config.matching.timestampToleranceSeconds
      );
      const quantityTolerancePct = parseNumber(
        req.body.quantityTolerancePct,
        config.matching.quantityTolerancePct
      );
      const proximityWindowSeconds = parseNumber(
        req.body.proximityWindowSeconds,
        3600
      );

      const result = await runReconciliation({
        userFilePath: userSource,
        exchangeFilePath: exchangeSource,
        matchingConfig: {
          timestampToleranceSeconds,
          quantityTolerancePct,
          proximityWindowSeconds,
        },
      });

      res.status(202).json({
        runId: result.runId,
        summary: result.summary,
        reportCsvPath: result.reportCsvPath,
      });
    } catch (err) {
      next(err);
    }
  }
);
