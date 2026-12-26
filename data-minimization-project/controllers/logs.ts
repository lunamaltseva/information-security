import type { Request, Response } from "express";
import { LOG_ACTIONS, listLogs, type LogAction } from "../services/logs";
import { resolvePeriodWindow } from "../services/periodWindow";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function getLogs(req: Request, res: Response) {
  const { start, end, actions, before } = req.query;
  const inCall = start !== undefined || end !== undefined;
  if (inCall && ![start, end].every((d) => typeof d === "string" && ISO_DATE.test(d))) {
    res.status(400).json({ error: "start and end must both be YYYY-MM-DD dates" });
    return;
  }
  const wanted = typeof actions === "string" && actions ? actions.split(",") : [];
  if (!wanted.every((a) => (LOG_ACTIONS as readonly string[]).includes(a))) {
    res.status(400).json({ error: `actions must be among ${LOG_ACTIONS.join(", ")}` });
    return;
  }
  const cursor = before === undefined ? null : Number(before);
  if (cursor !== null && !(Number.isInteger(cursor) && cursor > 0 && cursor <= 2_147_483_647)) {
    res.status(400).json({ error: "before must be an event id" });
    return;
  }
  res.json(await listLogs({
    programId: req.program!.id,
    window:    inCall ? await resolvePeriodWindow(req.program!.id, start as string, end as string) : null,
    actions:   wanted as LogAction[],
    before:    cursor,
  }));
}
