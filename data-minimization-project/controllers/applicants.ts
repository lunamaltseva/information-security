import { Request, Response } from "express";
import { prisma } from "../services/prisma";
import { requestInternalMirror } from "../services/sheetMirror";
import { Prisma } from "@prisma/client";
import { listCommittee, qaMemberKeys } from "../services/committee";
import { logAudit } from "../services/audit";
import {
  ANSWER_OVERRIDES, DATE_FIELDS, PROFILE_FIELDS, applyProfile, isProfileField, loadProfileOverlay, overrideMeta,
  overriddenFields, profileKey, saveProfile, type ProfileField, type ProfilePatch,
} from "../services/applicantProfile";
import { planDetailsPatch, type DetailsPatch } from "../services/applicationCorrections";
import { getPipeline } from "../pipelines";
import { votesByTag, type Pipeline } from "../pipelines/types";
import { answersOf } from "../pipelines/answers";
import { notify } from "../services/live";
import { daysBetween } from "../services/deadlines";
import { actorName } from "./requestUser";
import { findSubmissions } from "../forms/store";
import { baselineForm, impactForm, reportForm, signoffForm } from "../forms/library/sidp";

const PERSON_SELECT = {
  id: true, emailAddress: true, fullName: true, major: true, yearOfStudy: true,
  projectName: true, submittedAt: true, individualVerdict: true, budgetRequested: true,
  thematicPremise: true, projectCountry: true, projectCity: true,
  scopeTags: true, answers: true,
} as const;

const COORDINATOR_SELECT = {
  ...PERSON_SELECT,
  gender: true, citizenship: true, phoneNumber: true, whatsappNumber: true, studentId: true,
  overallGreenlitBudget: true, budgetOverride: true, participantCount: true,
  startDate: true, endDate: true, startDateOverride: true, endDateOverride: true,
  datesEditedByName: true, datesEditedAt: true,
  projectNameSubmitted: true, budgetRequestedSubmitted: true, budgetRequestedCorrected: true,
  detailsEditedByName: true, detailsEditedAt: true,
} as const;

type BaseRow = Prisma.ApplicationGetPayload<{ select: typeof PERSON_SELECT }>;
type FullRow = Prisma.ApplicationGetPayload<{ select: typeof COORDINATOR_SELECT }>;

const num = (d: Prisma.Decimal | number | null | undefined) => (d != null ? Number(d) : null);
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const isAccepted = (v: string | null) => (v ?? "").trim().toLowerCase() === "accepted";

function publicApplication(app: BaseRow, pipeline: Pipeline) {
  const answers = answersOf(app.answers);
  const keys = pipeline.databaseAnswers ?? [];
  return {
    id:              app.id,
    projectName:     app.projectName,
    submittedAt:     app.submittedAt.toISOString(),
    verdict:         app.individualVerdict,
    theme:           app.thematicPremise,
    country:         app.projectCountry,
    city:            app.projectCity,
    budgetRequested: num(app.budgetRequested),
    tags:            app.scopeTags,
    ...(keys.length ? { answers: Object.fromEntries(keys.filter((k) => k in answers).map((k) => [k, answers[k]])) } : {}),
  };
}

const answerText = (answers: unknown, key: string): string | null => {
  const v = answersOf(answers)[key];
  return typeof v === "string" && v.trim() ? v : null;
};

function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

function factsOf(pipeline: Pipeline, app: BaseRow, coordinator: boolean) {
  const facts = pipeline.profileFacts?.(answersOf(app.answers)) ?? [];
  return facts.filter((f) => coordinator || !f.private).map(({ label, value }) => ({ label, value }));
}

function groupByPerson<T extends { emailAddress: string }>(rows: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = profileKey(row.emailAddress);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

async function committeeDatabase(pipeline: Pipeline) {
  const rows = await prisma.application.findMany({
    orderBy: { submittedAt: "desc" },
    select:  PERSON_SELECT,
  });
  const overlay = await loadProfileOverlay(rows.map((r) => r.emailAddress));

  return groupByPerson(rows).map((apps) => {
    const latest = applyProfile(overlay, apps[0]);
    return {
      emailAddress: latest.emailAddress,
      fullName:     latest.fullName,
      major:        latest.major,
      yearOfStudy:  latest.yearOfStudy,
      facts:        factsOf(pipeline, latest, false),
      private:      null,
      applications: apps.map((app) => ({ ...publicApplication(app, pipeline), review: null })),
    };
  });
}

interface Correction {
  submitted: string | number | null;
  by:        string | null;
  at:        string | null;
}

async function coordinatorDatabase(pipeline: Pipeline) {
  const rows = await prisma.application.findMany({
    orderBy: { submittedAt: "desc" },
    select:  COORDINATOR_SELECT,
  });
  const ids = rows.map((r) => r.id);
  const acceptedIds = rows.filter((r) => isAccepted(r.individualVerdict)).map((r) => r.id);
  const linked = { applicationId: { in: acceptedIds } };

  const [overlay, committee, qaKeys, votes, baselines, reports, signoffs, impacts] = await Promise.all([
    loadProfileOverlay(rows.map((r) => r.emailAddress)),
    listCommittee(),
    qaMemberKeys(),
    ids.length === 0 ? [] : prisma.committeeVote.findMany({
      where:   { applicationId: { in: ids } },
      orderBy: { memberName: "asc" },
      select:  { applicationId: true, memberKey: true, memberName: true, verdict: true, comment: true },
    }),
    findSubmissions(baselineForm, {
      where: linked, orderBy: { submittedAt: "asc" },
    }),
    findSubmissions(reportForm, {
      where: linked, orderBy: { submittedAt: "asc" },
    }),
    findSubmissions(signoffForm, { where: linked }),
    findSubmissions(impactForm, { where: linked }),
  ]);
  const tagVotes = votesByTag(pipeline) && ids.length
    ? await prisma.tagVote.findMany({ where: { applicationId: { in: ids } }, orderBy: { tag: "asc" } })
    : [];

  const baselineByApp = new Map<number, (typeof baselines)[number]>();
  for (const b of baselines) {
    if (b.applicationId != null && !baselineByApp.has(b.applicationId)) baselineByApp.set(b.applicationId, b);
  }
  const reportsByApp = new Map<number, typeof reports>();
  for (const r of reports) {
    if (r.applicationId == null) continue;
    const list = reportsByApp.get(r.applicationId);
    if (list) list.push(r);
    else reportsByApp.set(r.applicationId, [r]);
  }
  const signedOff = new Set(signoffs.map((s) => s.applicationId));
  const assessed  = new Set(impacts.map((i) => i.applicationId));

  const votesByApp = new Map<number, { memberKey: string; member: string; verdict: string; comment: string | null }[]>();
  for (const vote of votes) {
    if (qaKeys.has(vote.memberKey) || !vote.verdict) continue;
    const entry = {
      memberKey: vote.memberKey, member: vote.memberName,
      verdict: vote.verdict, comment: vote.comment?.trim() || null,
    };
    const list = votesByApp.get(vote.applicationId);
    if (list) list.push(entry);
    else votesByApp.set(vote.applicationId, [entry]);
  }

  function review(app: FullRow) {
    const accepted   = isAccepted(app.individualVerdict);
    const baseline   = baselineByApp.get(app.id) ?? null;
    const filed      = reportsByApp.get(app.id) ?? [];
    const lastReport = filed[filed.length - 1] ?? null;

    const declaredStart = baseline?.startDate ?? app.startDate ?? null;
    const declaredEnd   = baseline?.endDate   ?? app.endDate   ?? null;
    const startDate     = app.startDateOverride ?? declaredStart;
    const endDate       = app.endDateOverride   ?? declaredEnd;

    const declaredGreenlit = num(app.overallGreenlitBudget);
    const budgetGreenlit   = num(app.budgetOverride) ?? declaredGreenlit;

    const corrections: Record<string, Correction> = {};
    const details = { by: app.detailsEditedByName, at: iso(app.detailsEditedAt) };
    const dates   = { by: app.datesEditedByName,   at: iso(app.datesEditedAt) };
    if (app.projectNameSubmitted != null) {
      corrections.projectName = { submitted: app.projectNameSubmitted, ...details };
    }
    if (app.budgetRequestedCorrected) {
      corrections.budgetRequested = { submitted: num(app.budgetRequestedSubmitted), ...details };
    }
    if (app.budgetOverride != null && declaredGreenlit != null && declaredGreenlit !== budgetGreenlit) {
      corrections.budgetGreenlit = { submitted: declaredGreenlit, by: null, at: null };
    }
    if (app.startDateOverride) corrections.startDate = { submitted: iso(declaredStart), ...dates };
    if (app.endDateOverride)   corrections.endDate   = { submitted: iso(declaredEnd),   ...dates };

    return {
      budgetGreenlit,
      budgetUsed:         accepted ? num(lastReport?.budgetUsed) : null,
      participants:       accepted ? lastReport?.targetAudienceEngaged ?? null : null,
      participantsTarget: accepted ? baseline?.expectedReach ?? app.participantCount ?? null : null,
      startDate:          iso(startDate),
      endDate:            iso(endDate),
      delayDays:          accepted && startDate && filed[0] ? daysBetween(startDate, filed[0].submittedAt) : null,
      hasBaseline:        !!baseline,
      hasReport:          filed.length > 0,
      hasSignoff:         signedOff.has(app.id),
      hasImpact:          assessed.has(app.id),
      reportCount:        filed.length,
      votes:              votesByApp.get(app.id) ?? [],
      tagVotes:           tagVotes.filter((v) => v.applicationId === app.id && v.verdict)
                            .map((v) => ({ tag: v.tag, verdict: v.verdict!, setBy: v.setByName })),
      corrections,
    };
  }

  const people = groupByPerson(rows).map((apps) => {
    const raw    = apps[0];
    const latest = applyProfile(overlay, raw);
    const meta   = overrideMeta(overlay, raw.emailAddress);

    const submitted: Partial<Record<ProfileField, string | null>> = {};
    for (const field of overriddenFields(overlay, raw.emailAddress)) {
      const answer = ANSWER_OVERRIDES[field];
      submitted[field] = answer ? answerText(raw.answers, answer) : (raw as unknown as Record<string, string | null>)[field] ?? null;
    }

    return {
      emailAddress: latest.emailAddress,
      fullName:     latest.fullName,
      major:        latest.major,
      yearOfStudy:  latest.yearOfStudy,
      facts:        factsOf(pipeline, latest, true),
      private: {
        phoneNumber:    latest.phoneNumber,
        whatsappNumber: latest.whatsappNumber,
        studentId:      latest.studentId,
        gender:         latest.gender,
        citizenship:    latest.citizenship,
        preferredName:  answerText(latest.answers, "preferredName"),
        departure:      answerText(latest.answers, "livesJune"),
        dateOfBirth:    answerText(latest.answers, "dateOfBirth"),
        corrections:    submitted,
        editedBy:       meta?.editedByName ?? null,
        editedAt:       meta?.editedAt ?? null,
      },
      applications: apps.map((app) => ({ ...publicApplication(app, pipeline), review: review(app) })),
    };
  });

  return {
    people,
    committee: committee.map((m) => ({ memberKey: m.memberKey, name: m.name, tags: m.tags })),
  };
}

export async function listApplicants(req: Request, res: Response) {
  const pipeline = getPipeline(req.program!.pipelineKey);
  if (req.user?.role === "coordinator") {
    res.json(await coordinatorDatabase(pipeline));
    return;
  }
  res.json({ people: await committeeDatabase(pipeline), committee: [] });
}

export async function patchApplicationDetails(req: Request, res: Response) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid application id" });
    return;
  }

  const body = (req.body ?? {}) as { projectName?: unknown; budgetRequested?: unknown };
  const patch: DetailsPatch = {};

  if (body.projectName !== undefined) {
    if (body.projectName !== null && typeof body.projectName !== "string") {
      res.status(400).json({ error: "The project name must be text." });
      return;
    }
    if (body.projectName && body.projectName.length > 200) {
      res.status(400).json({ error: "The project name is too long (200 characters maximum)." });
      return;
    }
    patch.projectName = body.projectName;
  }
  if (body.budgetRequested !== undefined) {
    const amount = body.budgetRequested;
    if (amount !== null
        && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 9_999_999_999)) {
      res.status(400).json({ error: "The requested budget must be a non-negative amount." });
      return;
    }
    patch.budgetRequested = amount === null ? null : Math.round(amount * 100) / 100;
  }
  if (patch.projectName === undefined && patch.budgetRequested === undefined) {
    res.status(400).json({ error: "Nothing to change." });
    return;
  }

  const existing = await prisma.application.findUnique({
    where:  { id },
    select: {
      projectName: true, projectNameSubmitted: true,
      budgetRequested: true, budgetRequestedSubmitted: true, budgetRequestedCorrected: true,
    },
  });
  if (!existing) {
    res.status(404).json({ error: "Application not found" });
    return;
  }

  const plan = planDetailsPatch({
    projectName:              existing.projectName,
    projectNameSubmitted:     existing.projectNameSubmitted,
    budgetRequested:          num(existing.budgetRequested),
    budgetRequestedSubmitted: num(existing.budgetRequestedSubmitted),
    budgetRequestedCorrected: existing.budgetRequestedCorrected,
  }, patch);

  if (plan.changes.length > 0) {
    const actor = actorName(req);
    await prisma.application.update({
      where: { id },
      data:  {
        ...plan.data,
        detailsEditedById:   req.user?.id ?? null,
        detailsEditedByName: actor,
        detailsEditedAt:     new Date(),
      },
    });

    const project = plan.data.projectName ?? existing.projectName;
    for (const change of plan.changes) {
      const what = change.field === "projectName" ? "Project name" : "Requested budget";
      await logAudit({
        actorId:     req.user?.id ?? null,
        actorName: actor,
        actorRole:   req.user?.role ?? null,
        kind:        "application_corrected",
        subjectType: "application",
        subjectId:   String(id),
        summary:     `${what} on "${project}" changed from ${change.from} to ${change.to}`,
        detail:      { project, from: change.from, to: change.to },
      });
    }

    await requestInternalMirror(`correction on application ${id}`);
  }

  res.json({ changed: plan.changes.map((c) => c.field) });
  notify(req, "applicant", id);
}

export async function patchApplicantProfile(req: Request, res: Response) {
  const body = req.body as { emailAddress?: unknown; patch?: unknown };
  const emailAddress = typeof body.emailAddress === "string" ? body.emailAddress.trim() : "";
  if (!emailAddress.includes("@")) {
    res.status(400).json({ error: "An applicant email address is required." });
    return;
  }

  if (!body.patch || typeof body.patch !== "object" || Array.isArray(body.patch)) {
    res.status(400).json({ error: "Nothing to change." });
    return;
  }

  const patch: ProfilePatch = {};
  for (const [field, value] of Object.entries(body.patch as Record<string, unknown>)) {
    if (!isProfileField(field)) {
      res.status(400).json({ error: `"${field}" is not an editable profile field.` });
      return;
    }
    if (value === null) { patch[field] = null; continue; }
    if (typeof value !== "string") {
      res.status(400).json({ error: `"${field}" must be text.` });
      return;
    }
    if (value.length > 200) {
      res.status(400).json({ error: `"${field}" is too long (200 characters maximum).` });
      return;
    }
    if (DATE_FIELDS.has(field) && value.trim() && !isCalendarDate(value.trim())) {
      res.status(400).json({ error: `"${field}" must be a date (YYYY-MM-DD).` });
      return;
    }
    patch[field] = value;
  }
  if (Object.keys(patch).length === 0) {
    res.status(400).json({ error: "Nothing to change." });
    return;
  }

  const known = await prisma.application.findFirst({
    where:  { emailAddress: { equals: emailAddress, mode: "insensitive" } },
    select: { id: true },
  });
  if (!known) {
    res.status(404).json({ error: "No applicant in this program has that address." });
    return;
  }

  const editor = {
    id:   req.user!.id,
    name: req.user!.fullName?.trim() || req.user!.email,
  };
  const saved = await saveProfile(req.program!.id, emailAddress, patch, editor);

  await requestInternalMirror(`profile correction for ${emailAddress}`);

  const overlay = await loadProfileOverlay([emailAddress]);
  const latest = await prisma.application.findFirst({
    where:   { emailAddress: { equals: emailAddress, mode: "insensitive" } },
    orderBy: { submittedAt: "desc" },
    select:  {
      emailAddress: true,
      fullName: true, phoneNumber: true, whatsappNumber: true, major: true,
      yearOfStudy: true, gender: true, studentId: true, citizenship: true, answers: true,
    },
  });

  const effective: Record<ProfileField, string | null> =
    Object.fromEntries(PROFILE_FIELDS.map((f) => [f, null])) as Record<ProfileField, string | null>;
  if (latest) {
    const merged = applyProfile(overlay, latest) as Record<string, unknown>;
    for (const field of PROFILE_FIELDS) {
      const answer = ANSWER_OVERRIDES[field];
      effective[field] = answer ? answerText(merged.answers, answer) : (merged[field] as string | null) ?? null;
    }
  }

  res.json({ ...saved, effective });
  notify(req, "applicant");
}

export async function getApplicantHistory(req: Request, res: Response) {
  const emailAddress = String(req.params.emailAddress ?? "").trim();
  if (!emailAddress.includes("@")) {
    res.status(400).json({ error: "An applicant email address is required." });
    return;
  }

  const rows = await prisma.application.findMany({
    where:   { emailAddress: { equals: emailAddress, mode: "insensitive" } },
    orderBy: { submittedAt: "desc" },
    select:  { id: true, projectName: true, submittedAt: true, individualVerdict: true },
  });

  res.json({
    emailAddress,
    projects: rows.map((r) => ({
      id:          r.id,
      projectName: r.projectName,
      submittedAt: r.submittedAt.toISOString(),
      verdict:     r.individualVerdict,
    })),
  });
}
