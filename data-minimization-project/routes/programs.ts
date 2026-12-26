import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireRole } from "../middleware/requireAuth";
import { listPrograms, switchProgram, updateProgramSettings } from "../controllers/programs";

export const programsRouter = Router();

programsRouter.get("/",        asyncHandler(listPrograms));
programsRouter.post("/switch", asyncHandler(switchProgram));

programsRouter.patch("/settings", requireRole("coordinator"), asyncHandler(updateProgramSettings));
