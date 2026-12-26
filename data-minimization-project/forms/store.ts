import type { FormSubmission, Prisma } from "@prisma/client";
import { prisma } from "../services/prisma";
import type { FormModule, FormRole, Submission } from "./types";

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function revive(value: unknown): unknown {
  if (typeof value === "string" && ISO_INSTANT.test(value)) {
    const at = new Date(value);
    return Number.isNaN(at.getTime()) ? value : at;
  }
  if (Array.isArray(value)) return value.map(revive);
  return value;
}

export function toSubmission<A extends object>(row: FormSubmission): Submission<A> {
  const answers: Record<string, unknown> = {};
  const raw = row.answers && typeof row.answers === "object" && !Array.isArray(row.answers)
    ? row.answers as Record<string, unknown> : {};
  for (const [k, v] of Object.entries(raw)) answers[k] = revive(v);
  const state = row.state && typeof row.state === "object" && !Array.isArray(row.state)
    ? row.state as Record<string, unknown> : {};
  return {
    ...(answers as A),
    id:             row.id,
    formKey:        row.formKey,
    emailAddress:   row.emailAddress,
    submittedAt:    row.submittedAt,
    sheetTimestamp: row.sheetTimestamp,
    stampSyncedAt:  row.stampSyncedAt,
    applicationId:  row.applicationId,
    createdAt:      row.createdAt,
    updatedAt:      row.updatedAt,
    state,
  };
}

export function storedAnswers(answers: object): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(answers)) as Prisma.InputJsonObject;
}

type Query = {
  where?:   Omit<Prisma.FormSubmissionWhereInput, "formKey">;
  orderBy?: Prisma.FormSubmissionOrderByWithRelationInput | Prisma.FormSubmissionOrderByWithRelationInput[];
  skip?:    number;
  take?:    number;
};

export async function findSubmissions<A extends object>(form: FormModule<A>, query: Query = {}): Promise<Submission<A>[]> {
  const rows = await prisma.formSubmission.findMany({
    where:   { ...query.where, formKey: form.key },
    orderBy: query.orderBy,
    skip:    query.skip,
    take:    query.take,
  });
  return rows.map((r) => toSubmission<A>(r));
}

export async function findSubmission<A extends object>(form: FormModule<A>, query: Omit<Query, "take" | "skip"> = {}): Promise<Submission<A> | null> {
  const row = await prisma.formSubmission.findFirst({
    where:   { ...query.where, formKey: form.key },
    orderBy: query.orderBy,
  });
  return row ? toSubmission<A>(row) : null;
}

export function countSubmissions(form: FormModule<object>, query: Pick<Query, "where"> = {}): Promise<number> {
  return prisma.formSubmission.count({ where: { ...query.where, formKey: form.key } });
}

export function roleOf(form: FormModule<object>, sub: object, role: "startDate" | "endDate"): Date | null;
export function roleOf(form: FormModule<object>, sub: object, role: "projectName" | "attachment"): string | null;
export function roleOf(form: FormModule<object>, sub: object, role: FormRole): Date | string | null {
  const field = form.roles[role];
  if (!field) return null;
  const value = (sub as Record<string, unknown>)[field];
  if (role === "startDate" || role === "endDate") return value instanceof Date ? value : null;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function submissionData(
  form: FormModule<object>,
  flat: { programId: number; emailAddress: string; submittedAt: Date; applicationId?: number | null } & Record<string, unknown>,
): Prisma.FormSubmissionUncheckedCreateInput {
  const { programId, emailAddress, submittedAt, applicationId, ...answers } = flat;
  return {
    programId, formKey: form.key, emailAddress, submittedAt, sheetTimestamp: submittedAt,
    applicationId: applicationId ?? null,
    answers: storedAnswers(answers),
  };
}
