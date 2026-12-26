import { Request, Response } from "express";
import { prisma } from "../services/prisma";
import { extractDriveFileId } from "../services/budgetWorkbook";
import { fetchDriveMedia, normaliseThumbnailSize } from "../services/driveMedia";
import { safeUploadType } from "../services/uploads";
import { signoffForm } from "../forms/library/sidp";

const linksTo = (text: unknown, fileId: string): boolean =>
  (Array.isArray(text) ? text : [text]).some((t) => typeof t === "string"
    && t.split(/[\s,]+/).some((link) => extractDriveFileId(link) === fileId));
const answerOf = (row: { answers: unknown }, key: string) => (row.answers as Record<string, unknown> | null)?.[key];

async function isKnownMediaId(fileId: string): Promise<boolean> {
  const submissions = await prisma.formSubmission.findMany({
    where: {
      formKey: signoffForm.key,
      OR: [
        { answers: { path: ["mediaUrl"],    string_contains: fileId } },
        { answers: { path: ["datasetsUrl"], string_contains: fileId } },
      ],
    },
    select: { answers: true, applicationId: true },
  });
  for (const s of submissions) {
    if (!linksTo(answerOf(s, "mediaUrl"), fileId) && !linksTo(answerOf(s, "datasetsUrl"), fileId)) continue;
    if (s.applicationId != null
      && await prisma.application.findFirst({ where: { id: s.applicationId }, select: { id: true } })) return true;
  }
  const applications = await prisma.application.findMany({
    where:  { answers: { path: ["photos"], string_contains: fileId } },
    select: { answers: true },
  });
  return applications.some((a) => linksTo(answerOf(a, "photos"), fileId));
}

const FILE_ID = /^[A-Za-z0-9_-]{10,128}$/;

export async function getDriveMedia(req: Request, res: Response) {
  const fileId = String(req.params.fileId ?? "");
  if (!FILE_ID.test(fileId)) {
    res.status(400).json({ error: "Invalid file id" });
    return;
  }

  if (!(await isKnownMediaId(fileId))) {
    res.status(404).json({ error: "No submission in this program references that file" });
    return;
  }

  try {
    const size = normaliseThumbnailSize(
      typeof req.query.size === "string" ? req.query.size : undefined,
    );
    const media = await fetchDriveMedia(fileId, size);

    res.setHeader("Cache-Control", "private, max-age=600");
    res.setHeader("Content-Type", safeUploadType(media.mimeType));
    res.setHeader("Content-Length", String(media.buffer.length));
    res.send(media.buffer);
  } catch (e) {
    res.status(502).json({
      error: e instanceof Error ? e.message : "Could not load that file from Drive",
    });
  }
}
