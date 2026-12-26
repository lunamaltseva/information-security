import { Router } from "express";
import {
  getApplicantHistory, listApplicants, patchApplicantProfile, patchApplicationDetails,
} from "../controllers/applicants";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireRole } from "../middleware/requireAuth";

export const applicantsRouter = Router();

applicantsRouter.get("/", asyncHandler(listApplicants));
applicantsRouter.get("/history/:emailAddress", asyncHandler(getApplicantHistory));
applicantsRouter.patch("/profile", requireRole("coordinator"), asyncHandler(patchApplicantProfile));
applicantsRouter.patch(
  "/applications/:id",
  requireRole("coordinator"),
  asyncHandler(patchApplicationDetails),
);
