import type { Request, Response } from "express";
import { prisma } from "../services/prisma";
import { getPipeline } from "../pipelines";
import { votesByTag } from "../pipelines/types";
import { logAudit } from "../services/audit";
import { requestInternalMirror } from "../services/sheetMirror";
import {
  parseTagVerdict, REFERENCE_STATES, TAG_VOTES, viewerTags,
} from "../services/groupReview";
import { notify } from "../services/live";
import { noteVoted } from "../services/usage";
import { actorName, viewerOf } from "./requestUser";

function idParam(req: Request, res: Response): number | null {
  const id = Number(req.params.applicationId);
  if (!Number.isInteger(id)) { res.status(400).json({ error: "Invalid application id" }); return null; }
  return id;
}

function requireTagged(req: Request, res: Response): boolean {
  if (getPipeline(req.program!.pipelineKey).tags) return true;
  res.status(404).json({ error: "This program does not split applications by group" });
  return false;
}

export async function putTagVote(req: Request, res: Response) {
  if (!requireTagged(req, res)) return;
  if (!votesByTag(getPipeline(req.program!.pipelineKey))) {
    res.status(404).json({ error: "This program's committee votes one by one, not by group" });
    return;
  }
  const applicationId = idParam(req, res);
  if (applicationId == null) return;
  if (req.user!.role !== "committee") {
    res.status(403).json({ error: "Only an institution coordinator casts an institution's vote" });
    return;
  }
  const verdict = parseTagVerdict((req.body as { verdict?: unknown }).verdict);
  if (verdict === undefined) {
    res.status(400).json({ error: `verdict must be ${TAG_VOTES.join(" or ")}, or null` });
    return;
  }

  const app = await prisma.application.findFirst({
    where: { id: applicationId }, select: { id: true, projectName: true, scopeTags: true },
  });
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  const tags = viewerTags(viewerOf(req), app.scopeTags);
  if (!tags.length) { res.status(404).json({ error: "Application not found" }); return; }

  const before = await prisma.tagVote.findMany({ where: { applicationId, tag: { in: tags } } });
  const stamp = { verdict, setById: req.user!.id, setByName: actorName(req), setAt: new Date() };
  const rows = await Promise.all(tags.map((tag) => prisma.tagVote.upsert({
    where:  { applicationId_tag: { applicationId, tag } },
    create: { applicationId, tag, ...stamp },
    update: stamp,
  })));

  for (const tag of tags) {
    const from = (before.find((b) => b.tag === tag)?.verdict ?? null) as string | null;
    if (from === verdict) continue;
    await logAudit({
      actorId: req.user!.id, actorName: actorName(req), actorRole: req.user!.role,
      kind: "tag_vote", subjectType: "application", subjectId: String(applicationId),
      summary: `${actorName(req)} set ${tag}'s vote to ${verdict ?? "Pending"} on "${app.projectName}"`
             + (from ? ` (was ${from})` : ""),
      detail: { project: app.projectName, from, to: verdict },
    });
  }
  if (verdict) noteVoted(req.user!.id, applicationId);
  await requestInternalMirror(`institution vote on application ${applicationId}`);

  res.json(rows.map((r) => ({ tag: r.tag, verdict: r.verdict, setByName: r.setByName, setAt: r.setAt?.toISOString() ?? null })));
  notify(req, "vote", applicationId);
}

export async function patchReference(req: Request, res: Response) {
  if (!requireTagged(req, res)) return;
  const applicationId = idParam(req, res);
  if (applicationId == null) return;
  const body = req.body as { status?: unknown; note?: unknown };

  const data: { referenceStatus?: string | null; referenceNote?: string | null } = {};
  if ("status" in body) {
    if (body.status !== null && !(REFERENCE_STATES as readonly unknown[]).includes(body.status)) {
      res.status(400).json({ error: `status must be one of ${REFERENCE_STATES.join(", ")}` });
      return;
    }
    data.referenceStatus = body.status as string | null;
  }
  if ("note" in body) {
    if (body.note !== null && typeof body.note !== "string") {
      res.status(400).json({ error: "note must be text or null" });
      return;
    }
    data.referenceNote = typeof body.note === "string" ? body.note.trim().slice(0, 4000) || null : null;
  }
  if (!Object.keys(data).length) { res.status(400).json({ error: "Nothing to update" }); return; }

  const app = await prisma.application.findFirst({
    where: { id: applicationId }, select: { id: true, projectName: true, referenceStatus: true },
  });
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  const updated = await prisma.application.update({
    where: { id: applicationId },
    data: { ...data, referenceEditedByName: actorName(req), referenceEditedAt: new Date() },
    select: { referenceStatus: true, referenceNote: true, referenceEditedByName: true, referenceEditedAt: true },
  });

  if (data.referenceStatus !== undefined && data.referenceStatus !== app.referenceStatus) {
    await logAudit({
      actorId: req.user!.id, actorName: actorName(req), actorRole: req.user!.role,
      kind: "reference_checked", subjectType: "application", subjectId: String(applicationId),
      summary: `${actorName(req)} marked the reference for "${app.projectName}" ${data.referenceStatus ?? "Not contacted"}`,
      detail: { project: app.projectName, from: app.referenceStatus, to: data.referenceStatus },
    });
  }
  await requestInternalMirror(`reference check on application ${applicationId}`);

  res.json({
    status: updated.referenceStatus, note: updated.referenceNote,
    editedBy: updated.referenceEditedByName, editedAt: updated.referenceEditedAt?.toISOString() ?? null,
  });
  notify(req, "review", applicationId);
}

export async function patchTags(req: Request, res: Response) {
  if (!requireTagged(req, res)) return;
  const applicationId = idParam(req, res);
  if (applicationId == null) return;
  const { tags } = req.body as { tags?: unknown };

  const scheme = getPipeline(req.program!.pipelineKey).tags!;
  const known = new Set(scheme.catalogue.map((t) => t.key));
  if (tags !== null && !(Array.isArray(tags) && tags.length > 0 && tags.every((t) => typeof t === "string" && known.has(t)))) {
    res.status(400).json({ error: "tags must be a non-empty list of known institutions, or null to restore the reported ones" });
    return;
  }
  if (tags !== null && scheme.single && new Set(tags as string[]).size !== 1) {
    res.status(400).json({ error: "An application belongs to exactly one institution here" });
    return;
  }

  const app = await prisma.application.findFirst({
    where: { id: applicationId }, select: { id: true, projectName: true, scopeTags: true, scopeTagsReported: true },
  });
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }

  const next = tags === null ? app.scopeTagsReported : [...new Set(tags as string[])];
  const corrected = tags !== null && next.join("|") !== app.scopeTagsReported.join("|");
  const updated = await prisma.application.update({
    where: { id: applicationId },
    data: {
      scopeTags: next, scopeTagsCorrected: corrected,
      scopeTagsEditedByName: corrected ? actorName(req) : null,
      scopeTagsEditedAt: corrected ? new Date() : null,
    },
    select: { scopeTags: true, scopeTagsReported: true, scopeTagsCorrected: true, scopeTagsEditedByName: true },
  });

  await logAudit({
    actorId: req.user!.id, actorName: actorName(req), actorRole: req.user!.role,
    kind: "tags_corrected", subjectType: "application", subjectId: String(applicationId),
    summary: `${actorName(req)} moved "${app.projectName}" to ${next.join(", ") || "no institution"}`
           + ` (was ${app.scopeTags.join(", ") || "none"})`,
    detail: { project: app.projectName, from: app.scopeTags.join(", ") || null, to: next.join(", ") || null },
  });
  await requestInternalMirror(`institutions corrected on application ${applicationId}`);

  res.json({
    tags: updated.scopeTags, reported: updated.scopeTagsReported,
    corrected: updated.scopeTagsCorrected, editedBy: updated.scopeTagsEditedByName,
  });
  notify(req, "tags", applicationId);
}
