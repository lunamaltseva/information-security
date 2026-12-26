import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { getLogs } from "../controllers/logs";

export const logsRouter = Router();

logsRouter.get("/", asyncHandler(getLogs));
