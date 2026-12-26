import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { getStatistics, postActivity } from "../controllers/statistics";

export const statisticsRouter = Router();

statisticsRouter.get("/", asyncHandler(getStatistics));
statisticsRouter.post("/activity", asyncHandler(postActivity));
