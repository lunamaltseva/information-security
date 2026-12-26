import "dotenv/config";
import { MAIL_DOMAIN } from "./config/programEmail";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { formsRouter } from "./routes/forms";
import { syncRouter } from "./routes/sync";
import { sheetMirrorRouter } from "./routes/sheetMirror";
import { dashboardRouter } from "./routes/dashboard";
import { authRouter } from "./routes/auth";
import { projectReportRouter } from "./routes/projectReport";
import { applicantsRouter } from "./routes/applicants";
import { reportsOverviewRouter } from "./routes/reportsOverview";
import { usersRouter } from "./routes/users";
import { exportRouter } from "./routes/export";
import { sheetsConfigRouter } from "./routes/sheetsConfig";
import { committeeMembersRouter } from "./routes/committeeMembers";
import { committeeVotesRouter } from "./routes/committeeVotes";
import { logsRouter } from "./routes/logs";
import { statisticsRouter } from "./routes/statistics";
import { analysisRouter } from "./routes/analysis";
import { programsRouter } from "./routes/programs";
import { periodsRouter } from "./routes/periods";
import { printArchiveRouter } from "./routes/printArchive";
import { revisionDocxRouter } from "./routes/revisionDocx";
import { requireAuth, requireRole } from "./middleware/requireAuth";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { asyncHandler } from "./middleware/asyncHandler";
import { rateLimit } from "./middleware/rateLimit";
import { reportingConfigRouter } from "./routes/reportingConfig";
import { fellowsRouter } from "./routes/fellows";
import { programDesignRouter } from "./routes/programDesign";
import { emailTemplatesRouter } from "./routes/emailTemplates";
import { emailAssetsRouter } from "./routes/emailAssets";
import { aiCheckRouter } from "./routes/aiCheck";
import { aiCheckConfigRouter } from "./routes/aiCheckConfig";
import { publicMailRouter } from "./routes/publicMail";
import { bundlesRouter } from "./routes/bundles";
import { mailRouter } from "./routes/mail";
import { resolveProgram } from "./middleware/resolveProgram";
import { serveStream } from "./services/live";
import { startSyncScheduler } from "./services/syncScheduler";
import { startMirrorWorker, stopMirrorWorker } from "./services/sheetMirror";
import { hasSheetsCredentials } from "./services/sheetsSync";
import { startReminderScheduler } from "./services/reminderScheduler";
import { isSesConfigured, mailConfig, sesBlockedReason } from "./services/ses";
import { ensureBootstrapCoordinator } from "./services/users";
import { describeSchemaDrift } from "./services/schemaCheck";
import { startHeartbeat, stopHeartbeat } from "./services/heartbeat";
import { countTraffic, flushUsage } from "./services/usage";
import { healthCheck } from "./controllers/health";

const app = express();
const PORT = process.env.PORT ?? 3000;

app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_URL ?? "http://localhost:5173" }));

app.use("/api/public", publicMailRouter);
app.use(express.json({ limit: "512kb" }));
app.use((req, _res, next) => { req.body ??= {}; next(); });

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.get("/api/health", rateLimit({
  windowMs: 60_000,
  max:      60,
  message:  "Too many health checks. Try again in a minute.",
}), asyncHandler(healthCheck));

app.use("/api/auth", rateLimit({
  windowMs: 5 * 60_000,
  max:      30,
  message:  "Too many sign-in attempts. Wait a few minutes and try again.",
  skip:     (req) => req.method === "GET",
}), authRouter);

app.use("/api", asyncHandler(requireAuth));
app.use("/api", countTraffic);

app.use("/api", rateLimit({
  windowMs: 60_000,
  max:      240,
  message:  "Too many changes in a short time. Wait a minute and try again.",
  keyFor:   (req) => `u:${req.session?.id ?? req.ip ?? "anon"}`,
  skip:     (req) => req.method === "GET",
}));
app.use("/api", rateLimit({
  windowMs: 60_000,
  max:      3000,
  message:  "Too many requests in a short time. Wait a minute and try again.",
  keyFor:   (req) => `u:${req.session?.id ?? req.ip ?? "anon"}`,
  skip:     (req) => req.method !== "GET",
}));

app.use("/api", asyncHandler(resolveProgram));

app.use("/api/programs", programsRouter);

app.get("/api/live", (req, res) => serveStream(req.program!.id, req.user!.id, req, res));

app.use("/api/periods",             periodsRouter);
app.use("/api/reports-overview",    reportsOverviewRouter);
app.use("/api/project-report",      projectReportRouter);
app.use("/api/applicants",          applicantsRouter);
app.use("/api/committee-members",   committeeMembersRouter);
app.use("/api/committee-votes",     committeeVotesRouter);
app.use("/api/reporting-config",    reportingConfigRouter);
app.use("/api/program-design",      programDesignRouter);
app.use("/api/sheet-mirror",        sheetMirrorRouter);

app.use("/api/statistics",          statisticsRouter);

const coordinatorOnly = requireRole("coordinator");
app.use("/api/forms",        coordinatorOnly, formsRouter);
app.use("/api/sync",         coordinatorOnly, syncRouter);
app.use("/api/dashboard",    coordinatorOnly, dashboardRouter);
app.use("/api/users",        coordinatorOnly, usersRouter);
app.use("/api/export",        coordinatorOnly, exportRouter);
app.use("/api/print-archive", coordinatorOnly, printArchiveRouter);
app.use("/api/revision-docx", coordinatorOnly, revisionDocxRouter);
app.use("/api/sheets-config", coordinatorOnly, sheetsConfigRouter);
app.use("/api/analysis",            coordinatorOnly, analysisRouter);
app.use("/api/logs",                coordinatorOnly, logsRouter);
app.use("/api/email-templates", coordinatorOnly, emailTemplatesRouter);
app.use("/api/email-assets",    coordinatorOnly, emailAssetsRouter);
app.use("/api/bundles",         coordinatorOnly, bundlesRouter);
app.use("/api/mail",            coordinatorOnly, mailRouter);
app.use("/api/fellows",         coordinatorOnly, fellowsRouter);
app.use("/api/ai-check",        coordinatorOnly, aiCheckRouter);
app.use("/api/ai-check-config", coordinatorOnly, aiCheckConfigRouter);

app.use("/api", notFoundHandler);
app.use(errorHandler);

app.listen(PORT, async () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  try {
    await ensureBootstrapCoordinator();
  } catch (e) {
    const drift = describeSchemaDrift(e);
    if (drift) console.error(`[schema] ${drift}`);
    else console.error("[users] Failed to bootstrap coordinator:", e);
  }

  await startHeartbeat();

  if (process.env.SYNC_ENABLED === "false") {
    console.log("Google Sheets access disabled by SYNC_ENABLED");
  } else if (await hasSheetsCredentials()) {
    startSyncScheduler();
    startMirrorWorker();
  } else {
    console.log("Google Sheets credentials not configured");
  }

  const mail = mailConfig();
  startReminderScheduler();
  if (!isSesConfigured()) {
    console.log(`Amazon SES not configured (${sesBlockedReason()})`);
  } else if (mail.dryRun) {
    console.log("MAIL_DRY_RUN is on");
  } else {
    const guards = [
      mail.redirectTo ? `redirecting every recipient to ${mail.redirectTo}` : null,
      mail.allowedDomains.length > 0 ? `only ${mail.allowedDomains.join(", ")}` : null,
    ].filter(Boolean);
    console.log(
      `Amazon SES LIVE via ${mail.region} as no-reply-<program>@${MAIL_DOMAIN}` +
      (guards.length > 0 ? ` (${guards.join("; ")})` : ""),
    );
  }
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    console.log(`[shutdown] ${signal} -- waiting for the sheet write in flight`);
    stopMirrorWorker()
      .catch((e) => console.warn("[shutdown] mirror worker did not stop cleanly", e))
      .then(() => flushUsage())
      .then(() => stopHeartbeat())
      .finally(() => process.exit(0));
  });
}
