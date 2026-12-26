import { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../services/prisma";
import { logAudit } from "../services/audit";
import { requestApplicationMirror } from "../services/sheetMirror";
import { voteBlocksFor, identityFor, greenlitRatesFor } from "../services/committee";
import { resolvePeriodWindow } from "../services/periodWindow";
import { applyProfile, applyProfiles, loadProfileOverlay } from "../services/applicantProfile";
import { getPipeline } from "../pipelines";
import { votesByTag } from "../pipelines/types";
import { groupOverviews, groupSummaries } from "../services/groupReview";
import { notify } from "../services/live";
import { textOrNull } from "../services/format";

const SELECT = {
  id: true,
  emailAddress: true,
  fullName: true,
  projectName: true,
  version: true,
  submittedAt: true,
  individualVerdict: true,
  budgetRequested: true,
  thematicPremise: true,
  projectMission: true,
  targetGroup: true,
  smartGoal: true,
  phoneNumber: true,
  whatsappNumber: true,
  major: true,
  yearOfStudy: true,
  studentId: true,
  citizenship: true,
  budgetOverride: true,
  aiPercent: true,
  aiCheckedAt: true,
  scopeTags: true,
  answers: true,
  staffCount: true,
  startDate: true,
} as const;

function forCommittee<T extends { individualVerdict: string | null }>(row: T) {
  return {
    ...row, phoneNumber: null, whatsappNumber: null, studentId: null, citizenship: null,
    individualVerdict: row.individualVerdict?.trim().toLowerCase() === "accepted" ? row.individualVerdict : null,
  };
}

function pickAnswers(answers: unknown, keys: string[] | undefined): Record<string, unknown> | null {
  if (!keys?.length || !answers || typeof answers !== "object") return null;
  const a = answers as Record<string, unknown>;
  return Object.fromEntries(keys.filter((k) => k in a).map((k) => [k, a[k]]));
}

function impactOf(row: { targetGroup: string | null; staffCount: number | null; startDate: Date | null }, answers: unknown) {
  const a = (answers ?? {}) as Record<string, unknown>;
  const num  = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    operatesIn:        textOrNull(a.operatesIn),
    communities:       row.targetGroup,
    socialIssue:       textOrNull(a.socialIssue),
    measuringImpact:   textOrNull(a.measuringImpact),
    leaders:           num(a.leaders),
    volunteers:        row.staffCount,
    hoursPerWeek:      num(a.hoursPerWeek),
    activitiesPerYear: num(a.activitiesPerYear),
    startDate:         row.startDate?.toISOString() ?? null,
  };
}

function serialize(
  row: Prisma.ApplicationGetPayload<{ select: typeof SELECT }>,
  block?: { votes: Record<string, string | null>; comments: { member: string; text: string }[] },
  greenlitPct?: number | null,
) {
  return {
    ...row,
    budgetRequested: row.budgetRequested != null ? Number(row.budgetRequested) : null,
    budgetOverride:  row.budgetOverride  != null ? Number(row.budgetOverride)  : null,
    aiCheckedAt:     row.aiCheckedAt?.toISOString() ?? null,
    greenlitPct:     greenlitPct ?? null,
    ...(block?.votes ?? {}),
    committeeComments: block?.comments ?? [],
  };
}

export async function listReportsOverview(req: Request, res: Response) {
  const { start, end } = req.query as { start?: string; end?: string };
  if (!start || !end) {
    res.status(400).json({ error: "start and end query params are required" });
    return;
  }

  const submittedAt = await resolvePeriodWindow(req.program!.id, start, end);

  const data = await prisma.application.findMany({
    where: { submittedAt },
    orderBy: { submittedAt: "desc" },
    select: SELECT,
  });

  const earlier = submittedAt.gte
    ? await prisma.application.findMany({
        where: { submittedAt: { lt: submittedAt.gte } },
        select: { emailAddress: true },
        distinct: ["emailAddress"],
      })
    : [];
  const seen = new Set(earlier.map((r) => r.emailAddress.trim().toLowerCase()));

  const isCoordinator = req.user?.role === "coordinator";
  const blocks = await voteBlocksFor(
    data.map((row) => row.id),
    isCoordinator ? {} : { onlyMemberKey: identityFor(req.user!).memberKey },
  );

  const overlay = await loadProfileOverlay(data.map((row) => row.emailAddress));

  const threads = new Map<number, { id: number; member: string; text: string; at: string; mine: boolean }[]>();
  if (isCoordinator && data.length > 0) {
    const rows = await prisma.verdictComment.findMany({
      where:   { applicationId: { in: data.map((row) => row.id) } },
      orderBy: { createdAt: "asc" },
      select:  { id: true, applicationId: true, authorId: true, authorName: true, text: true, createdAt: true },
    });
    for (const c of rows) {
      if (!c.text.trim()) continue;
      const list = threads.get(c.applicationId) ?? [];
      list.push({
        id: c.id, member: c.authorName, text: c.text.trim(), at: c.createdAt.toISOString(),
        mine: c.authorId === req.user?.id,
      });
      threads.set(c.applicationId, list);
    }
  }

  const rates = isCoordinator
    ? await greenlitRatesFor(data.map((row) => row.id))
    : new Map<number, number | null>();

  const pipeline = getPipeline(req.program!.pipelineKey);
  const viewer = {
    id: req.user!.id, role: req.user!.role, fullName: req.user!.fullName, email: req.user!.email,
    committeeKey: req.user!.committeeKey, scopeTags: req.user!.scopeTags,
  };
  const byTag = votesByTag(pipeline);
  const [groups, extras] = pipeline.tags
    ? await Promise.all([
        groupSummaries(data, viewer, pipeline, req.program!.aiLikelyPercent),
        byTag ? groupOverviews(data, viewer) : null,
      ])
    : [null, null];

  res.json(applyProfiles(overlay, data).map((row) => {
    const { answers, ...rest } = isCoordinator ? row : forCommittee(row);
    const group = groups?.get(row.id);
    return {
      ...serialize(rest as typeof row, blocks.get(row.id), rates.get(row.id) ?? null),
      returning: seen.has(row.emailAddress.trim().toLowerCase()),
      coordinatorComments: threads.get(row.id) ?? [],
      impact: pipeline.tags?.mode === "label" ? null : impactOf(row, answers),
      ...(group ? {
        group: {
          tagVotes: group.tagVotes, flags: group.flags, myVote: group.myVote,
          ...(extras?.get(row.id) ?? { coordinators: [], comments: [], myComment: null }),
        },
        answers: pickAnswers(answers, pipeline.overviewAnswers),
        preferredName: typeof (answers as Record<string, unknown> | null)?.preferredName === "string"
          ? (answers as Record<string, string>).preferredName : null,
      } : {}),
    };
  }));
}

const ALLOWED_VERDICTS = ["Pending", "Rejected", "Accepted", "Declined"];

export async function updateProjectReview(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const { budgetOverride, individualVerdict } = req.body as {
    budgetOverride?:    number | null;
    individualVerdict?: string | null;
  };

  const data: Prisma.ApplicationUpdateInput = {};

  if (budgetOverride !== undefined) {
    if (budgetOverride === null) {
      data.budgetOverride = null;
    } else if (typeof budgetOverride === "number" && Number.isFinite(budgetOverride) && budgetOverride >= 0) {
      data.budgetOverride = new Prisma.Decimal(budgetOverride);
    } else {
      res.status(400).json({ error: "budgetOverride must be a non-negative number or null" });
      return;
    }
  }

  if (individualVerdict !== undefined) {
    if (individualVerdict === null) {
      data.individualVerdict = null;
    } else if (ALLOWED_VERDICTS.includes(individualVerdict)) {
      data.individualVerdict = individualVerdict;
    } else {
      res.status(400).json({ error: `individualVerdict must be one of ${ALLOWED_VERDICTS.join(", ")}` });
      return;
    }
  }

  if (Object.keys(data).length === 0) {
    res.status(400).json({ error: "no fields to update" });
    return;
  }

  const prior = await prisma.application.findUnique({
    where: { id },
    select: {
      projectName: true,
      fullName: true,
      individualVerdict: true,
      budgetOverride: true,
      acceptedAt: true,
    },
  });
  if (!prior) {
    res.status(404).json({ error: "Application not found" });
    return;
  }

  if (data.individualVerdict === "Accepted" && !prior.acceptedAt) {
    data.acceptedAt = new Date();
  }

  if (data.individualVerdict !== undefined
      && (data.individualVerdict as string | null) !== prior.individualVerdict) {
    data.verdictChangedAt = new Date();
  }

  try {
    const updated = await prisma.application.update({
      where: { id },
      data,
      select: SELECT,
    });
    const overlay = await loadProfileOverlay([updated.emailAddress]);

    const actor = {
      actorId:   req.user?.id ?? null,
      actorName: req.user?.fullName?.trim() || req.user?.email || null,
      actorRole: req.user?.role ?? null,
    };
    const projectLabel = prior?.projectName?.trim()
      || updated.projectName?.trim()
      || prior?.fullName
      || `application #${id}`;

    if (data.individualVerdict !== undefined) {
      const from = prior?.individualVerdict ?? "Pending";
      const to   = (data.individualVerdict as string | null) ?? "Pending";
      if (from !== to) {
        await logAudit({
          ...actor,
          kind:        "verdict_changed",
          subjectType: "application",
          subjectId:   String(id),
          summary:     `Verdict on "${projectLabel}" changed from ${from} to ${to}`,
          detail:      { project: projectLabel, from, to },
        });
      }
    }
    if (data.budgetOverride !== undefined) {
      const fromVal = prior?.budgetOverride != null ? Number(prior.budgetOverride) : null;
      const toVal   = data.budgetOverride === null
        ? null
        : Number(data.budgetOverride as Prisma.Decimal);
      if (fromVal !== toVal) {
        const fromStr = fromVal === null ? "default" : `$${fromVal.toLocaleString()}`;
        const toStr   = toVal   === null ? "default" : `$${toVal.toLocaleString()}`;
        await logAudit({
          ...actor,
          kind:        "budget_overridden",
          subjectType: "application",
          subjectId:   String(id),
          summary:     `Budget override on "${projectLabel}" changed from ${fromStr} to ${toStr}`,
          detail:      { project: projectLabel, from: fromStr, to: toStr },
        });
      }
    }

    if (data.individualVerdict !== undefined || data.budgetOverride !== undefined) {
      await requestApplicationMirror(id, `application ${id}`);
    }

    const block = (await voteBlocksFor([updated.id])).get(updated.id);
    const rate = (await greenlitRatesFor([updated.id])).get(updated.id) ?? null;
    res.json(serialize(applyProfile(overlay, updated), block, rate));
    notify(req, "review", updated.id);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
      res.status(404).json({ error: "Application not found" });
      return;
    }
    throw e;
  }
}
