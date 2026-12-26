import { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import {
  listUsers, addMember, updateMember, removeMember, getMember, countCoordinators,
} from "../services/users";
import { logAudit } from "../services/audit";
import { dropStreams } from "../services/live";
import { validTimezone } from "./auth";
import { MEMBERSHIP_ROLES, type MembershipRole } from "../types";
import { grantsRole } from "../services/roleSelect";
import { getPipeline } from "../pipelines";
import { splitsReview } from "../pipelines/types";

function cleanScopeTags(req: Request, raw: unknown): string[] | null {
  const pipeline = getPipeline(req.program!.pipelineKey);
  const scheme = pipeline.tags;
  if (!scheme || !splitsReview(pipeline)) return Array.isArray(raw) && raw.length === 0 ? [] : null;
  if (!Array.isArray(raw)) return null;
  const known = new Set(scheme.catalogue.map((t) => t.key));
  if (!raw.every((t) => typeof t === "string" && known.has(t))) return null;
  return [...new Set(raw as string[])];
}

function actorFromReq(req: Request) {
  return {
    actorId:   req.user?.id ?? null,
    actorName: req.user?.fullName?.trim() || req.user?.email || null,
    actorRole: req.user?.role ?? null,
  };
}
function displayName(u: { fullName?: string | null; email: string }) {
  return u.fullName?.trim() || u.email;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME = 120;
const validName = (v: unknown): v is string | null => v === null || (typeof v === "string" && v.length <= MAX_NAME);

function isRole(v: unknown): v is MembershipRole {
  return typeof v === "string" && (MEMBERSHIP_ROLES as readonly string[]).includes(v);
}

export async function listAll(req: Request, res: Response) {
  res.json(await listUsers(req.program!.id, req.user!.id));
}

export async function create(req: Request, res: Response) {
  const programId = req.program!.id;
  const { email, role, fullName, active, scopeTags } = req.body as {
    email?: string; role?: string; fullName?: string | null; active?: boolean; scopeTags?: unknown;
  };

  if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
    res.status(400).json({ error: "a valid email address is required" });
    return;
  }
  if (!isRole(role)) {
    res.status(400).json({ error: `role must be one of ${MEMBERSHIP_ROLES.join(", ")}` });
    return;
  }

  const tags = scopeTags === undefined ? [] : cleanScopeTags(req, scopeTags);
  if (!tags) {
    res.status(400).json({ error: "scopeTags must be a list of this program's groups" });
    return;
  }
  if (fullName !== undefined && !validName(fullName)) {
    res.status(400).json({ error: `fullName must be text of up to ${MAX_NAME} characters, or null` });
    return;
  }
  if (active !== undefined && typeof active !== "boolean") {
    res.status(400).json({ error: "active must be a boolean" });
    return;
  }

  try {
    const created = await addMember(programId, req.user!.id, {
      email:    email.trim(),
      role,
      fullName: fullName ?? null,
      active:   active ?? true,
      scopeTags: tags,
    });
    await logAudit({
      ...actorFromReq(req),
      kind:        "user_created",
      subjectType: "user",
      subjectId:   String(created.id),
      summary:     `Added ${displayName(created)} to ${req.program!.name} as ${role}`,
    });
    res.status(201).json(created);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      res.status(409).json({ error: "this person is already a member of this program" });
      return;
    }
    throw e;
  }
}

export async function update(req: Request, res: Response) {
  const programId = req.program!.id;
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "invalid id" }); return; }

  const existing = await getMember(programId, id, req.user!.id);
  if (!existing) { res.status(404).json({ error: "user not found in this program" }); return; }

  const { email, role, fullName, active, committeeKey, qaTeam, scopeTags, timezone } = req.body as {
    email?: string; role?: string; fullName?: string | null;
    active?: boolean; committeeKey?: string | null; qaTeam?: boolean; scopeTags?: unknown;
    timezone?: unknown;
  };

  const patch: Parameters<typeof updateMember>[3] = {};
  if (email !== undefined) {
    if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) {
      res.status(400).json({ error: "a valid email address is required" });
      return;
    }
    patch.email = email.trim();
  }
  if (role !== undefined) {
    if (!isRole(role)) {
      res.status(400).json({ error: `role must be one of ${MEMBERSHIP_ROLES.join(", ")}` });
      return;
    }
    if (!grantsRole(role, "coordinator") && grantsRole(existing.role, "coordinator")
        && await countCoordinators(programId) <= 1) {
      res.status(400).json({
        error: `${req.program!.name} would be left with no coordinator`,
      });
      return;
    }
    patch.role = role;
  }
  if (fullName !== undefined) {
    if (!validName(fullName)) {
      res.status(400).json({ error: `fullName must be text of up to ${MAX_NAME} characters, or null` });
      return;
    }
    patch.fullName = fullName;
  }
  if (committeeKey !== undefined) {
    if (committeeKey !== null && typeof committeeKey !== "string") {
      res.status(400).json({ error: "committeeKey must be a string or null" });
      return;
    }
    const trimmed = typeof committeeKey === "string" ? committeeKey.trim() : null;
    patch.committeeKey = trimmed ? trimmed.toLowerCase() : null;
  }
  if (qaTeam !== undefined) {
    if (typeof qaTeam !== "boolean") {
      res.status(400).json({ error: "qaTeam must be a boolean" });
      return;
    }
    patch.qaTeam = qaTeam;
  }
  if (scopeTags !== undefined) {
    const tags = cleanScopeTags(req, scopeTags);
    if (!tags) {
      res.status(400).json({ error: "scopeTags must be a list of this program's groups" });
      return;
    }
    patch.scopeTags = tags;
  }
  if (timezone !== undefined) {
    if (existing.signedIn) {
      res.status(400).json({ error: "this account's timezone comes from their browser now that they have signed in" });
      return;
    }
    const zone = timezone === null || timezone === "" ? null : validTimezone(timezone);
    if (timezone !== null && timezone !== "" && !zone) {
      res.status(400).json({ error: "unknown timezone" });
      return;
    }
    patch.timezone = zone;
  }
  if (active !== undefined) {
    if (typeof active !== "boolean") {
      res.status(400).json({ error: "active must be a boolean" });
      return;
    }
    if (req.user?.id === id && active === false) {
      res.status(400).json({ error: "you cannot disable your own account" });
      return;
    }
    patch.active = active;
  }

  if (Object.keys(patch).length === 0) {
    res.status(400).json({ error: "no fields to update" });
    return;
  }

  const ACCOUNT_FIELDS = ["email", "fullName", "active", "committeeKey", "timezone"] as const;
  for (const field of ACCOUNT_FIELDS) {
    if (patch[field] === undefined) continue;
    const next = field === "email" ? patch.email!.toLowerCase() : patch[field];
    if (next === existing[field]) delete patch[field];
    else if (!existing.accountEditable) {
      res.status(403).json({
        error: `${displayName(existing)} is also in a program you do not coordinate, so only their role here can be changed`,
      });
      return;
    }
  }
  if (Object.keys(patch).length === 0) { res.json(existing); return; }

  try {
    const updated = await updateMember(programId, id, req.user!.id, patch);
    if (patch.active === false) dropStreams(id);
    const changed = Object.keys(patch);
    await logAudit({
      ...actorFromReq(req),
      kind:        "user_updated",
      subjectType: "user",
      subjectId:   String(updated.id),
      summary:     `Updated ${displayName(updated)} in ${req.program!.name} (${changed.join(", ")})`,
    });
    res.json(updated);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError) {
      if (e.code === "P2002") {
        res.status(409).json({ error: "an account with this email already exists" });
        return;
      }
      if (e.code === "P2025") {
        res.status(404).json({ error: "user not found" });
        return;
      }
    }
    throw e;
  }
}

export async function remove(req: Request, res: Response) {
  const programId = req.program!.id;
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "invalid id" }); return; }

  if (req.user?.id === id) {
    res.status(400).json({ error: "you cannot remove your own account" });
    return;
  }

  const target = await getMember(programId, id, req.user!.id);
  if (!target) { res.status(404).json({ error: "user not found in this program" }); return; }

  if (grantsRole(target.role, "coordinator") && await countCoordinators(programId) <= 1) {
    res.status(400).json({ error: `${req.program!.name} would be left with no coordinator` });
    return;
  }

  const { accountDeleted } = await removeMember(programId, id);
  dropStreams(id, programId);
  await logAudit({
    ...actorFromReq(req),
    kind:        "user_deleted",
    subjectType: "user",
    subjectId:   String(id),
    summary: accountDeleted
      ? `Removed ${displayName(target)} from ${req.program!.name} and deleted their account (no programs left)`
      : `Removed ${displayName(target)} from ${req.program!.name}`,
  });
  res.status(204).end();
}
