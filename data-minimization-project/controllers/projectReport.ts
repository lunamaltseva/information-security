import { Request, Response } from "express";
import type { Application } from "@prisma/client";
import { prisma } from "../services/prisma";
import { resolvePeriodWindow } from "../services/periodWindow";
import { likertAnswers } from "../services/likert";
import { identityFor, greenlitRatesFor } from "../services/committee";
import { noteOpened } from "../services/usage";
import { applyProfile, applyProfiles, loadProfileOverlay } from "../services/applicantProfile";
import { requestInternalMirror } from "../services/sheetMirror";
import { logAudit } from "../services/audit";
import { getPipeline } from "../pipelines";
import { votesByTag } from "../pipelines/types";
import { groupBlockFor, groupSummaries } from "../services/groupReview";
import { viewerOf } from "./requestUser";
import { findOnboarding } from "../forms/library/onboarding";
import { toSubmission } from "../forms/store";
import type { Submission } from "../forms/types";
import { baselineForm, impactForm, reportForm, signoffForm, type BaselineAnswers } from "../forms/library/sidp";

function recordFor(application: Application, coordinator: boolean) {
  const {
    programId: _p, createdAt: _c, updatedAt: _u, detailsEditedById: _d, datesEditedById: _t,
    voteNurzhamal: _v1, voteDaniyar: _v2, voteSagynbek: _v3, votePhilippe: _v4,
    committeeComments: _cc, verdictComments: _vc,
    ...shown
  } = application;
  if (coordinator) return shown;
  const { individualVerdict: _iv, acceptedAt: _a, verdictChangedAt: _ch, ...forCommittee } = shown;
  return forCommittee;
}

export async function listProjectsForPeriod(req: Request, res: Response) {
  const { start, end } = req.query as { start?: string; end?: string };

  const where: object[] = [];
  const submittedAt = await resolvePeriodWindow(req.program!.id, start, end);
  if (submittedAt.gte || submittedAt.lt) where.push({ submittedAt });

  const ownKey = req.user && req.user.role !== "coordinator"
    ? identityFor(req.user).memberKey
    : null;

  const data = await prisma.application.findMany({
    where: where.length ? { AND: where } : undefined,
    select: {
      id: true,
      emailAddress: true,
      fullName: true,
      projectName: true,
      submittedAt: true,
      individualVerdict: true,
      aiPercent: true,
      budgetRequested: true,
      committeeVotes: ownKey
        ? { where: { memberKey: ownKey }, select: { verdict: true }, take: 1 }
        : false,
      scopeTags: true, yearOfStudy: true, answers: true,
    },
    orderBy: { submittedAt: "asc" },
  });
  const pipeline = getPipeline(req.program!.pipelineKey);
  const groups = pipeline.tags
    ? await groupSummaries(data, viewerOf(req), pipeline, req.program!.aiLikelyPercent)
    : null;
  const byTag = votesByTag(pipeline);

  const rates = ownKey
    ? new Map<number, number | null>()
    : await greenlitRatesFor(data.map((row) => row.id));

  const overlay = await loadProfileOverlay(data.map((row) => row.emailAddress));
  res.json(applyProfiles(overlay, data).map(({ committeeVotes, answers, yearOfStudy: _y, ...rest }) => {
    const group = groups?.get(rest.id);
    return {
      ...rest,
      individualVerdict: ownKey ? null : rest.individualVerdict,
      myVerdict:   ownKey ? (byTag ? group!.myVote : committeeVotes?.[0]?.verdict ?? null) : null,
      greenlitPct: ownKey || byTag ? null : (rates.get(rest.id) ?? null),
      ...(group ? {
        group: { tagVotes: group.tagVotes, flags: group.flags },
        preferredName: typeof (answers as Record<string, unknown> | null)?.preferredName === "string"
          ? (answers as Record<string, string>).preferredName : null,
      } : {}),
    };
  }));
}

export async function locateApplication(req: Request, res: Response) {
  const id = Number(req.params.applicationId);
  const app = Number.isInteger(id) && id > 0
    ? await prisma.application.findFirst({ where: { id }, select: { emailAddress: true, submittedAt: true } })
    : null;
  if (!app) { res.status(404).json({ error: "Application not found" }); return; }
  res.json({ emailAddress: app.emailAddress, submittedAt: app.submittedAt.toISOString() });
}

export async function getProjectReport(req: Request, res: Response) {
  const emailAddress = String(req.params.emailAddress);
  const { start, end, version } = req.query as { start?: string; end?: string; version?: string };

  const submittedAt = await resolvePeriodWindow(req.program!.id, start, end);
  const inPeriod = submittedAt.gte || submittedAt.lt ? { submittedAt } : {};
  const latest =
    await prisma.application.findFirst({
      where:   { emailAddress, ...inPeriod },
      orderBy: { submittedAt: "desc" },
    })
    ?? await prisma.application.findFirst({
      where:   { emailAddress },
      orderBy: { submittedAt: "desc" },
    });

  if (latest) noteOpened(req.user!.id, latest.id);

  const versionRows = latest && latest.version > 1
    ? await prisma.applicationVersion.findMany({
        where:   { applicationId: latest.id },
        orderBy: { version: "asc" },
        select:  { version: true, sheetTimestamp: true, data: true },
      })
    : [];
  const versions = latest && latest.version > 1
    ? [
        ...versionRows.map((v) => ({ version: v.version, submittedAt: v.sheetTimestamp })),
        { version: latest.version, submittedAt: latest.sheetTimestamp ?? latest.submittedAt },
      ]
    : [];
  const shown = versionRows.find((v) => String(v.version) === version);
  const application = latest && shown
    ? {
        ...latest,
        ...(shown.data as Record<string, unknown>),
        version: shown.version,
        projectNameSubmitted: null, budgetRequestedSubmitted: null, budgetRequestedCorrected: false,
      } as typeof latest
    : latest;

  const pipeline = getPipeline(req.program!.pipelineKey);
  const linked = application ? { applicationId: application.id } : null;

  const projectForms = pipeline.forms.filter((f) => f.keep === "response");
  const forms: Record<string, Submission[]> = Object.fromEntries(projectForms.map((f) => [f.key, []]));
  if (linked && projectForms.length) {
    const rows = await prisma.formSubmission.findMany({
      where:   { ...linked, formKey: { in: projectForms.map((f) => f.key) } },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
    });
    for (const r of rows) forms[r.formKey].push(toSubmission(r));
  }
  const baseline = (forms[baselineForm.key]?.[0] ?? null) as unknown as Submission<BaselineAnswers> | null;
  const reports  = forms[reportForm.key] ?? [];
  const signoff  = forms[signoffForm.key]?.at(-1) ?? null;
  const impact   = forms[impactForm.key]?.at(-1) ?? null;

  const ownKey = req.user?.role === "coordinator" ? null : identityFor(req.user!).memberKey;
  const committeeVotes = application
    ? await prisma.committeeVote.findMany({
        where: {
          applicationId: application.id,
          ...(ownKey ? { memberKey: ownKey } : {}),
        },
        orderBy: { memberName: "asc" },
        select:  { memberKey: true, memberName: true, verdict: true, comment: true },
      })
    : [];

  const priorApplications = application
    ? await prisma.application.findMany({
        where: {
          emailAddress: application.emailAddress,
          submittedAt:  { lt: application.submittedAt },
        },
        orderBy: { submittedAt: "desc" },
        select:  { id: true, projectName: true, submittedAt: true, individualVerdict: true },
      })
    : [];

  const overlay = application
    ? await loadProfileOverlay([application.emailAddress])
    : await loadProfileOverlay([]);

  const onboarding = application && req.user?.role === "coordinator" && pipeline.forms.some((f) => f.sheetType === "onboarding")
    ? await (async () => {
        const ans = (application.answers ?? {}) as Record<string, unknown>;
        const emails = [application.emailAddress, ans.institutionalEmail, ans.alternativeEmail]
          .filter((e): e is string => typeof e === "string" && !!e.trim()).map((e) => e.trim().toLowerCase());
        return (await findOnboarding({ orderBy: { submittedAt: "desc" } }))
          .find((o) => [o.emailAddress, o.institutionalEmail, o.contactEmail].some((e) => !!e && emails.includes(e))) ?? null;
      })()
    : null;

  const group = application && pipeline.tags
    ? await groupBlockFor(application, viewerOf(req), pipeline, req.program!.aiLikelyPercent)
    : null;

  res.json({
    application: application ? recordFor(applyProfile(overlay, application), req.user!.role === "coordinator") : null,
    versions,
    group,
    baseline,
    projectDates: application ? {
      startDate: application.startDateOverride ?? baseline?.startDate ?? application.startDate ?? null,
      endDate:   application.endDateOverride   ?? baseline?.endDate   ?? application.endDate   ?? null,
      startOverridden: application.startDateOverride != null,
      endOverridden:   application.endDateOverride   != null,
      editedBy:  application.datesEditedByName,
      editedAt:  application.datesEditedAt,
    } : null,
    reports,
    signoff,
    impact,
    onboarding,
    forms: onboarding ? { ...forms, onboarding: [onboarding] } : forms,
    committeeVotes,
    priorApplications: priorApplications.map((p) => ({
      id:          p.id,
      projectName: p.projectName,
      submittedAt: p.submittedAt,
      verdict:     p.individualVerdict,
    })),
    likert: {
      application: likertAnswers(application as Record<string, unknown> | null),
      ...Object.fromEntries(Object.entries(forms)
        .map(([key, list]) => [key, likertAnswers((list.at(-1) ?? null) as Record<string, unknown> | null)] as const)
        .filter(([key, answers]) => Object.keys(answers).length > 0 || key === signoffForm.key || key === impactForm.key)),
    },
  });
}

function fmtDay(d: Date | null | undefined): string {
  return d ? d.toISOString().slice(0, 10) : "—";
}

export async function updateProjectDates(req: Request, res: Response) {
  const applicationId = Number(req.params.applicationId);
  if (!Number.isInteger(applicationId)) {
    res.status(400).json({ error: "Invalid application id" });
    return;
  }

  const body = req.body as { startDate?: string | null; endDate?: string | null };

  const existing = await prisma.application.findUnique({
    where:  { id: applicationId },
    select: {
      id: true, projectName: true, emailAddress: true,
      startDateOverride: true, endDateOverride: true,
    },
  });
  if (!existing) { res.status(404).json({ error: "Application not found" }); return; }

  const data: {
    startDateOverride?: Date | null;
    endDateOverride?:   Date | null;
    datesEditedById:    number | null;
    datesEditedByName:  string | null;
    datesEditedAt:      Date;
  } = {
    datesEditedById:   req.user?.id ?? null,
    datesEditedByName: req.user?.fullName?.trim() || req.user?.email || null,
    datesEditedAt:     new Date(),
  };

  for (const key of ["startDate", "endDate"] as const) {
    const raw = body[key];
    if (raw === undefined) continue;
    const field = key === "startDate" ? "startDateOverride" : "endDateOverride";
    if (raw === null || raw === "") { data[field] = null; continue; }
    if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      res.status(400).json({ error: `${key} must be a YYYY-MM-DD date or null` });
      return;
    }
    const [y, m, d] = raw.split("-").map(Number);
    const parsed = new Date(Date.UTC(y, m - 1, d));
    if (Number.isNaN(parsed.getTime())) {
      res.status(400).json({ error: `${key} is not a real date` });
      return;
    }
    data[field] = parsed;
  }

  if (data.startDateOverride === undefined && data.endDateOverride === undefined) {
    res.status(400).json({ error: "No dates to update" });
    return;
  }

  const start = data.startDateOverride !== undefined ? data.startDateOverride : existing.startDateOverride;
  const end   = data.endDateOverride   !== undefined ? data.endDateOverride   : existing.endDateOverride;
  if (start && end && end < start) {
    res.status(400).json({ error: "The end date cannot be before the start date" });
    return;
  }

  const updated = await prisma.application.update({
    where:  { id: applicationId },
    data,
    select: {
      startDateOverride: true, endDateOverride: true,
      datesEditedAt: true, datesEditedByName: true,
    },
  });

  await logAudit({
    actorId:     req.user?.id ?? null,
    actorName:   req.user?.fullName?.trim() || req.user?.email || null,
    actorRole:   req.user?.role ?? null,
    kind:        "project_dates_changed",
    subjectType: "application",
    subjectId:   String(applicationId),
    summary:     `Set project dates on ${existing.projectName}: ` +
                 `${fmtDay(start)} → ${fmtDay(end)}`,
  });

  await requestInternalMirror(`project dates on application ${applicationId}`);

  res.json({
    startDate: updated.startDateOverride,
    endDate:   updated.endDateOverride,
    editedAt:  updated.datesEditedAt,
    editedBy:  updated.datesEditedByName,
  });
}
