import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireRole } from "../middleware/requireAuth";
import { listCommitteeMembers, listCommitteeKeys } from "../controllers/committeeMembers";

export const committeeMembersRouter = Router();
committeeMembersRouter.get("/", asyncHandler(listCommitteeMembers));
committeeMembersRouter.get("/keys", requireRole("coordinator"), asyncHandler(listCommitteeKeys));
