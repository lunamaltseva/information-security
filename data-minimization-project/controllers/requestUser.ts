import type { Request } from "express";
import type { Viewer } from "../services/groupReview";

export function viewerOf(req: Request): Viewer {
  const u = req.user!;
  return { id: u.id, role: u.role, fullName: u.fullName, email: u.email, committeeKey: u.committeeKey, scopeTags: u.scopeTags };
}

export function actorName(req: Request): string | null {
  return req.user?.fullName?.trim() || req.user?.email || null;
}
