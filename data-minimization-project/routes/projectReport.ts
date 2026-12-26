import { Router } from "express";
import {
  listProjectsForPeriod, getProjectReport, updateProjectDates, locateApplication,
} from "../controllers/projectReport";
import { requireRole } from "../middleware/requireAuth";
import { asyncHandler } from "../middleware/asyncHandler";
import { getAttachmentWorkbook } from "../controllers/budgetWorkbook";
import { getDriveMedia } from "../controllers/driveMedia";
import { getApplicationDocument } from "../controllers/documents";
import {
  createVerdictComment,
  deleteVerdictComment,
  listVerdictComments,
  updateVerdictComment,
} from "../controllers/verdictComments";
import { patchReference, patchTags, putTagVote } from "../controllers/groupReview";

export const projectReportRouter = Router();

projectReportRouter.get("/", listProjectsForPeriod);
projectReportRouter.get("/applications/:applicationId/budget", asyncHandler(getAttachmentWorkbook));
projectReportRouter.get("/applications/:applicationId/workbooks/:kind", asyncHandler(getAttachmentWorkbook));
projectReportRouter.get("/applications/:applicationId/documents/:kind", asyncHandler(getApplicationDocument));
projectReportRouter.get("/media/:fileId", asyncHandler(getDriveMedia));
projectReportRouter.get("/applications/:applicationId/comments", listVerdictComments);
projectReportRouter.post("/applications/:applicationId/comments", createVerdictComment);
projectReportRouter.patch("/comments/:commentId", updateVerdictComment);
projectReportRouter.delete("/comments/:commentId", deleteVerdictComment);
projectReportRouter.patch(
  "/applications/:applicationId/dates",
  requireRole("coordinator"),
  asyncHandler(updateProjectDates),
);
projectReportRouter.put("/applications/:applicationId/tag-vote", asyncHandler(putTagVote));
projectReportRouter.patch("/applications/:applicationId/reference", asyncHandler(patchReference));
projectReportRouter.patch(
  "/applications/:applicationId/tags",
  requireRole("coordinator"),
  asyncHandler(patchTags),
);
projectReportRouter.get("/applications/:applicationId/locate", asyncHandler(locateApplication));
projectReportRouter.get("/:emailAddress", getProjectReport);
