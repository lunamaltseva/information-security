import { Request, Response } from "express";
import { prisma } from "../services/prisma";
import { requestInternalMirror } from "../services/sheetMirror";
import { notify } from "../services/live";
import { MAX_NOTE, noteTooLong } from "../services/noteLimit";

function visibleWhere(req: Request, applicationId: number) {
  if (req.user?.role === "coordinator") return { applicationId };
  return { applicationId, authorId: req.user!.id };
}

async function applicationInProgram(applicationId: number): Promise<boolean> {
  const app = await prisma.application.findFirst({
    where: { id: applicationId },
    select: { id: true },
  });
  return !!app;
}

function serializeComment(c: {
  id: number;
  applicationId: number;
  authorId: number;
  authorName: string;
  authorRole: string;
  text: string;
  createdAt: Date;
  updatedAt: Date;
}, req: Request) {
  return {
    ...c,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    canEdit: req.user?.role === "coordinator" || c.authorId === req.user?.id,
  };
}

async function syncQuietly(applicationId: number) {
  await requestInternalMirror(`comment on application ${applicationId}`);
}

export async function listVerdictComments(req: Request, res: Response) {
  const applicationId = Number(req.params.applicationId);
  if (!Number.isFinite(applicationId)) {
    res.status(400).json({ error: "Invalid application id" });
    return;
  }

  if (!(await applicationInProgram(applicationId))) {
    res.status(404).json({ error: "Application not found" });
    return;
  }

  const comments = await prisma.verdictComment.findMany({
    where: visibleWhere(req, applicationId),
    orderBy: { createdAt: "asc" },
  });
  res.json(comments.map((c) => serializeComment(c, req)));
}

export async function createVerdictComment(req: Request, res: Response) {
  const applicationId = Number(req.params.applicationId);
  const text = String(req.body?.text ?? "").trim();
  if (!Number.isFinite(applicationId) || !text) {
    res.status(400).json({ error: "Application id and text are required" });
    return;
  }
  if (noteTooLong(text)) {
    res.status(400).json({ error: `A comment can be up to ${MAX_NOTE} characters` });
    return;
  }

  const app = await prisma.application.findUnique({ where: { id: applicationId }, select: { id: true } });
  if (!app) {
    res.status(404).json({ error: "Application not found" });
    return;
  }

  const comment = await prisma.verdictComment.create({
    data: {
      applicationId,
      authorId: req.user!.id,
      authorName: req.user!.fullName?.trim() || req.user!.email,
      authorRole: req.user!.role,
      text,
    },
  });
  await syncQuietly(applicationId);
  res.status(201).json(serializeComment(comment, req));
  notify(req, "comment", applicationId);
}

export async function updateVerdictComment(req: Request, res: Response) {
  const id = Number(req.params.commentId);
  const text = String(req.body?.text ?? "").trim();
  if (!Number.isFinite(id) || !text) {
    res.status(400).json({ error: "Comment id and text are required" });
    return;
  }
  if (noteTooLong(text)) {
    res.status(400).json({ error: `A comment can be up to ${MAX_NOTE} characters` });
    return;
  }

  const existing = await prisma.verdictComment.findUnique({ where: { id } });
  if (!existing || !(await applicationInProgram(existing.applicationId))) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }
  if (req.user?.role !== "coordinator" && existing.authorId !== req.user?.id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const comment = await prisma.verdictComment.update({ where: { id }, data: { text } });
  await syncQuietly(existing.applicationId);
  res.json(serializeComment(comment, req));
  notify(req, "comment", existing.applicationId);
}

export async function deleteVerdictComment(req: Request, res: Response) {
  const id = Number(req.params.commentId);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid comment id" });
    return;
  }

  const existing = await prisma.verdictComment.findUnique({ where: { id } });
  if (!existing || !(await applicationInProgram(existing.applicationId))) {
    res.status(404).json({ error: "Comment not found" });
    return;
  }
  if (req.user?.role !== "coordinator" && existing.authorId !== req.user?.id) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  await prisma.verdictComment.delete({ where: { id } });
  await syncQuietly(existing.applicationId);
  res.status(204).send();
  notify(req, "comment", existing.applicationId);
}
