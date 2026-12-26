import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { currentProgramId } from "./programScope";
import { loadProfileOverlay, profileKey } from "./applicantProfile";

export type AuditKind =
  | "login"
  | "user_created"
  | "user_updated"
  | "user_deleted"
  | "submission_added"
  | "submission_merged"
  | "verdict_changed"
  | "committee_vote"
  | "budget_overridden"
  | "project_dates_changed"
  | "application_corrected"
  | "periods_changed"
  | "reminder_sent"
  | "reminder_failed"
  | "tag_vote"
  | "reference_checked"
  | "tags_corrected"
  | "applications_printed"
  | "email_unsubscribed"
  | "email_resubscribed"
  | "email_paused"
  | "email_unpaused"
  | "email_preferences"
  | "fellow_changed"
  | "bundle_changed";

export interface AuditInput {
  kind:         AuditKind;
  programId?:   number | null;
  actorId?:     number | null;
  actorName?:   string | null;
  actorRole?:   string | null;
  subjectType?: string | null;
  subjectId?:   string | null;
  summary:      string;
  detail?:      AuditDetail | null;
}

export interface AuditDetail {
  project?: string | null;
  from?:    string | null;
  to?:      string | null;
  comment?: string | null;
}

const PROGRAM_SCOPED_KINDS = new Set<AuditKind>([
  "user_created", "user_updated", "user_deleted",
  "submission_added", "submission_merged", "verdict_changed", "committee_vote", "budget_overridden",
  "project_dates_changed", "application_corrected", "periods_changed", "reminder_sent", "reminder_failed",
  "tag_vote", "reference_checked", "tags_corrected", "applications_printed",
  "email_unsubscribed", "email_resubscribed", "email_paused", "email_unpaused", "bundle_changed",
]);

export async function logAudit(event: AuditInput): Promise<void> {
  const programId = event.programId !== undefined
    ? event.programId
    : (PROGRAM_SCOPED_KINDS.has(event.kind) ? currentProgramId() : null);
  try {
    await prisma.auditEvent.create({
      data: {
        kind:        event.kind,
        programId,
        actorId:     event.actorId     ?? null,
        actorName:   event.actorName   ?? null,
        actorRole:   event.actorRole   ?? null,
        subjectType: event.subjectType ?? null,
        subjectId:   event.subjectId   ?? null,
        summary:     event.summary,
        ...(event.detail ? { detail: event.detail as Prisma.InputJsonObject } : {}),
      },
    });
  } catch (e) {
    console.error("[audit] Failed to write event:", e);
  }
}

export async function resolveApplicantName(email: string): Promise<string | null> {
  const app = await prisma.application.findFirst({
    where:  { emailAddress: email },
    select: { fullName: true },
    orderBy: { submittedAt: "desc" },
  });

  const overlay = await loadProfileOverlay([email]);
  const corrected = overlay.get(profileKey(email))?.values.fullName?.trim();
  return corrected || app?.fullName?.trim() || null;
}
