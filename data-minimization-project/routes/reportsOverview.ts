import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireRole } from "../middleware/requireAuth";
import { listReportsOverview, updateProjectReview } from "../controllers/reportsOverview";

export const reportsOverviewRouter = Router();

reportsOverviewRouter.get("/", asyncHandler(listReportsOverview));
reportsOverviewRouter.patch("/:id", requireRole("coordinator"), asyncHandler(updateProjectReview));
