import { Prisma } from "@prisma/client";
import type { AuditDetail, AuditKind } from "./audit";
import { prisma } from "./prisma";
import type { PeriodWindow } from "./periodWindow";

export const LOG_ACTIONS = ["votes", "verdicts", "submissions", "corrections", "emails", "exports", "accounts", "settings"] as const;
export type LogAction = (typeof LOG_ACTIONS)[number];

const ACTION_OF: Record<AuditKind, LogAction | null> = {
  login: null,
  committee_vote: "votes", tag_vote: "votes",
  verdict_changed: "verdicts",
  submission_added: "submissions", submission_merged: "submissions",
  budget_overridden: "corrections", project_dates_changed: "corrections", application_corrected: "corrections",
  reference_checked: "corrections", tags_corrected: "corrections", fellow_changed: "corrections",
  reminder_sent: "emails", reminder_failed: "emails", email_unsubscribed: "emails", email_resubscribed: "emails",
  email_paused: "emails", email_unpaused: "emails", email_preferences: "emails",
  applications_printed: "exports",
  user_created: "accounts", user_updated: "accounts", user_deleted: "accounts",
  periods_changed: "settings", bundle_changed: "settings",
};

export const kindsOf = (actions: readonly LogAction[]): AuditKind[] =>
  (Object.keys(ACTION_OF) as AuditKind[]).filter((k) => {
    const action = ACTION_OF[k];
    return action !== null && (actions.length === 0 || actions.includes(action));
  });

const PAGE = 100;

async function aboutCall(window: PeriodWindow): Promise<Prisma.AuditEventWhereInput> {
  const applications = await prisma.application.findMany({
    where: { submittedAt: window },
    select: { id: true, emailAddress: true, projectName: true, projectNameSubmitted: true },
  });
  const ids = applications.map((a) => a.id);
  const emails = [...new Set(applications.map((a) => a.emailAddress))];
  const [elsewhere, sent, onboarding] = await Promise.all([
    prisma.application.findMany({
      where: { emailAddress: { in: emails }, id: { notIn: ids } }, select: { emailAddress: true }, distinct: ["emailAddress"],
    }),
    prisma.emailSendLog.findMany({ where: { applicationId: { in: ids } }, select: { id: true } }),
    prisma.formSubmission.findMany({
      where: { formKey: "onboarding", emailAddress: { in: emails, mode: "insensitive" } }, select: { id: true },
    }),
  ]);

  const repeat = new Set(elsewhere.map((a) => a.emailAddress));
  const submission = { subjectType: { notIn: ["user", "subscription"] }, kind: { in: kindsOf(["submissions"]) } };
  return {
    OR: [
      { subjectType: "application", subjectId: { in: ids.map(String) } },
      { subjectType: "email_send_log", subjectId: { in: sent.map((s) => String(s.id)) } },
      { subjectType: "onboarding_response", subjectId: { in: onboarding.map((o) => String(o.id)) } },
      { ...submission, subjectId: { in: emails.filter((e) => !repeat.has(e)) } },
      ...applications.filter((a) => repeat.has(a.emailAddress)).map((a) => ({
        ...submission, subjectId: a.emailAddress,
        OR: [
          { detail: { equals: Prisma.DbNull } },
          ...[a.projectName, a.projectNameSubmitted].filter((n): n is string => !!n)
            .map((name) => ({ detail: { path: ["project"], equals: name } })),
        ],
      })),
    ],
  };
}

export interface LogQuery {
  programId: number;
  window:    PeriodWindow | null;
  actions:   LogAction[];
  before:    number | null;
}

export async function listLogs({ programId, window, actions, before }: LogQuery) {
  const scope: Prisma.AuditEventWhereInput = { programId, ...(window ? await aboutCall(window) : {}) };
  const [rows, kinds] = await Promise.all([
    prisma.auditEvent.findMany({
      where:   { AND: [scope, { kind: { in: kindsOf(actions) } }, before === null ? {} : { id: { lt: before } }] },
      orderBy: { id: "desc" },
      take:    PAGE + 1,
      select:  { id: true, occurredAt: true, kind: true, actorName: true, summary: true, detail: true },
    }),
    prisma.auditEvent.groupBy({ by: ["kind"], where: scope, _count: { _all: true } }),
  ]);

  const counts = Object.fromEntries(LOG_ACTIONS.map((a) => [a, 0])) as Record<LogAction, number>;
  for (const k of kinds) {
    const action = ACTION_OF[k.kind as AuditKind];
    if (action) counts[action] += k._count._all;
  }
  const page = rows.slice(0, PAGE);
  return {
    events: page.map((e) => ({
      id: e.id, at: e.occurredAt.toISOString(), action: ACTION_OF[e.kind as AuditKind]!,
      actor: e.actorName, summary: e.summary,
      comment: (e.detail as AuditDetail | null)?.comment?.trim() || null,
    })),
    counts,
    next: rows.length > PAGE ? page[page.length - 1].id : null,
  };
}
