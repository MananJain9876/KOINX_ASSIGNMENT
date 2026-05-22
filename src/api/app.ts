import express, { Application } from "express";
import path from "path";
import { reconcileRouter } from "./routes/reconcile";
import { reportRouter } from "./routes/report";
import { errorHandler } from "./middleware/validation";

export function createApp(): Application {
  const app = express();

  // ── CORS Middleware ─────────────────────────────────────────────────────────
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header(
      "Access-Control-Allow-Headers",
      "Origin, X-Requested-With, Content-Type, Accept, Authorization"
    );
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    if (req.method === "OPTIONS") {
      res.sendStatus(200);
      return;
    }
    next();
  });

  // ── Body parsing ────────────────────────────────────────────────────────────
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // ── Serve Static Frontend ───────────────────────────────────────────────────
  const publicDir = path.join(process.cwd(), "public");
  app.use(express.static(publicDir));

  // ── Health check ────────────────────────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  // ── Routes ──────────────────────────────────────────────────────────────────
  app.use("/reconcile", reconcileRouter);
  app.use("/report", reportRouter);

  // ── 404 fallback ────────────────────────────────────────────────────────────
  app.use((_req, res) => {
    // If not API route and it is GET, fall back to index.html for SPA router support (optional but clean)
    if (_req.method === "GET" && !_req.path.startsWith("/reconcile") && !_req.path.startsWith("/report")) {
      res.sendFile(path.join(publicDir, "index.html"));
      return;
    }
    res.status(404).json({ error: "Not found" });
  });

  // ── Global error handler (must be last) ─────────────────────────────────────
  app.use(errorHandler);

  return app;
}
