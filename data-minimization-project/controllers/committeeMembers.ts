import type { Request, Response } from "express";
import { listCommitteeFor, listMemberKeys } from "../services/committee";

export async function listCommitteeMembers(req: Request, res: Response) {
  res.json(await listCommitteeFor(req.user!.role, req.user!));
}

export async function listCommitteeKeys(_req: Request, res: Response) {
  res.json(await listMemberKeys());
}
