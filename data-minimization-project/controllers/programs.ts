import { Request, Response } from "express";
import { z } from "zod";
import {
  listAccessibleMemberships, setLastProgram, updateProgramPolicy,
  type ProgramPolicyPatch,
} from "../services/programs";
import { getPipeline, listForms } from "../pipelines";
import { REVISION_FORMS } from "../config/revisionForms";

export async function listPrograms(req: Request, res: Response) {
  const memberships = await listAccessibleMemberships(req.user!.id);
  const programs = memberships.map((m) => {
    const pipeline = getPipeline(m.program.pipelineKey);
    return {
      ...m.program,
      role:  m.role,
      forms: listForms(m.program.pipelineKey),
      tags:  pipeline.tags ?? null,
      revisionDocs: m.program.key in REVISION_FORMS,
      scopeTags: m.scopeTags,
    };
  });

  res.json({ programs, activeKey: req.program?.key ?? null });
}

export async function switchProgram(req: Request, res: Response) {
  const { key } = req.body as { key?: string };
  if (typeof key !== "string" || !key) {
    res.status(400).json({ error: "key is required" });
    return;
  }

  const memberships = await listAccessibleMemberships(req.user!.id);
  const target = memberships.find((m) => m.program.key === key);
  if (!target) {
    res.status(403).json({ error: "You do not have access to that program" });
    return;
  }

  await setLastProgram(req.user!.id, target.program.id);
  res.json({ program: target.program });
}

const policySchema = z.object({
  aiFlagPercent:   z.number().int().min(0).max(100).optional(),
  aiLikelyPercent: z.number().int().min(0).max(100).optional(),
  budgetCap:       z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  budgetCurrency:  z.enum(["USD", "KGS", "EUR"]).optional(),
  dateFormat:      z.enum(["day-month-year", "month-day-year"]).optional(),
}).strict();

export async function updateProgramSettings(req: Request, res: Response) {
  const parsed = policySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid program settings", issues: parsed.error.issues });
    return;
  }
  const patch = parsed.data as ProgramPolicyPatch;
  if (Object.keys(patch).length === 0) {
    res.status(400).json({ error: "Nothing to change." });
    return;
  }

  const current = req.program!;
  const flag   = patch.aiFlagPercent   ?? current.aiFlagPercent;
  const likely = patch.aiLikelyPercent ?? current.aiLikelyPercent;
  if (likely < flag) {
    res.status(400).json({
      error: "The \u201clikely AI-generated\u201d threshold cannot be below the \u201csuspicious\u201d one.",
    });
    return;
  }

  const program = await updateProgramPolicy(current.id, patch);
  res.json({ program });
}
