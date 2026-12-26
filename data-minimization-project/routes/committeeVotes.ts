import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireRole } from "../middleware/requireAuth";
import { putMyVote } from "../controllers/committeeVotes";

export const committeeVotesRouter = Router();

committeeVotesRouter.put("/:applicationId/mine", requireRole("committee"), asyncHandler(putMyVote));
