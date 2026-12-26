import type { Request, Response } from "express";
import { buildStatistics } from "../services/statistics";
import { recordActivity } from "../services/usage";

export async function getStatistics(req: Request, res: Response) {
  res.json(await buildStatistics(req.session!, req.program!.id));
}

export async function postActivity(req: Request, res: Response) {
  await recordActivity(req.session!.id);
  res.status(204).end();
}
