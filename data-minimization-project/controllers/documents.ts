import type { Request, Response } from "express";
import { getPipeline } from "../pipelines";
import { safeUploadType } from "../services/uploads";
import { fetchDriveDocument } from "../services/driveDocument";

export async function getApplicationDocument(req: Request, res: Response) {
  const applicationId = Number(req.params.applicationId);
  if (!Number.isInteger(applicationId)) {
    res.status(400).json({ error: "Invalid application id" });
    return;
  }
  const kind = String(req.params.kind ?? "");
  const doc = getPipeline(req.program!.pipelineKey).documents?.find((d) => d.kind === kind);
  if (!doc) {
    res.status(404).json({ error: `This program's forms carry no "${kind}" document` });
    return;
  }
  const url = await doc.resolve(applicationId);
  if (!url) {
    res.status(404).json({ error: `No ${doc.label.toLowerCase()} is attached to this application` });
    return;
  }

  try {
    const file = await fetchDriveDocument(url);
    res.setHeader("Cache-Control", "private, max-age=600");
    res.setHeader("Content-Type", safeUploadType(file.mimeType));
    res.setHeader("Content-Length", String(file.buffer.length));
    res.setHeader("X-File-Name", encodeURIComponent(file.name));
    res.setHeader("X-File-Renders", file.renders ? "1" : "0");
    res.setHeader("Access-Control-Expose-Headers", "X-File-Name, X-File-Renders");
    res.send(file.buffer);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : "Could not load that document from Drive" });
  }
}
