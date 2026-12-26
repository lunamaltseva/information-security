import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma, PrismaClient } from "@prisma/client";

interface ProgramContext {
  programId: number;
  tags: readonly string[] | null;
}

const store = new AsyncLocalStorage<ProgramContext>();

export function runInProgram<T>(programId: number, fn: () => Promise<T>): Promise<T> {
  return store.run({ programId, tags: null }, fn);
}

export function currentProgramId(): number | null {
  return store.getStore()?.programId ?? null;
}

export function currentTagScope(): readonly string[] | null {
  return store.getStore()?.tags ?? null;
}

export function requireProgramId(): number {
  const id = currentProgramId();
  if (id == null) throw new Error("[scope] requireProgramId called without an active program context");
  return id;
}

export function enterProgramContext(
  programId: number, next: () => void, tags: readonly string[] | null = null,
): void {
  store.run({ programId, tags }, next);
}

const SCOPED_MODELS = new Set<Prisma.ModelName>([
  "Application",
  "ApplicantProfile",
  "SyncLog",
  "SheetMirrorTask",
  "EmailTemplate",
  "EmailAsset",
  "EmailSendLog",
  "ReminderRun",
  "ProgramPeriod",
  "RosterEntry",
  "Bundle",
  "Subscription",
  "MailEvent",
  "FormSubmission",
]);

const TAGGED_MODELS = new Map<Prisma.ModelName, string>([
  ["Application", "scopeTags"],
]);

const READ_ACTIONS = new Set([
  "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy",
]);

function withProgram(where: unknown, programId: number, model?: Prisma.ModelName) {
  const scope: Record<string, unknown> = { programId };
  const tagColumn = model ? TAGGED_MODELS.get(model) : undefined;
  const tags = currentTagScope();
  if (tagColumn && tags) scope[tagColumn] = { hasSome: [...tags] };
  if (where && typeof where === "object" && Object.keys(where).length > 0) {
    return { AND: [where, scope] };
  }
  return scope;
}

export const programScopeMiddleware: Prisma.Middleware = async (params, next) => {
  const model = params.model;
  if (!model || !SCOPED_MODELS.has(model)) return next(params);

  const action = params.action;
  const programId = currentProgramId();

  if (READ_ACTIONS.has(action)) {
    if (programId == null) {
      throw new Error(`[scope] ${model}.${action} ran without an active program context`);
    }
    params.args = params.args ?? {};
    params.args.where = withProgram(params.args.where, programId, model);
    return next(params);
  }

  if (action === "findUnique" || action === "findUniqueOrThrow") {
    if (programId == null) {
      throw new Error(`[scope] ${model}.${action} ran without an active program context`);
    }
    params.action = action === "findUnique" ? "findFirst" : "findFirstOrThrow";
    params.args = params.args ?? {};
    params.args.where = withProgram(params.args.where, programId, model);
    return next(params);
  }

  if (action === "create") {
    if (programId != null) {
      params.args = params.args ?? {};
      params.args.data = { programId, ...params.args.data };
    }
    return next(params);
  }
  if (action === "createMany") {
    if (programId != null && params.args?.data) {
      const rows = Array.isArray(params.args.data) ? params.args.data : [params.args.data];
      params.args.data = rows.map((d: Record<string, unknown>) => ({ programId, ...d }));
    }
    return next(params);
  }

  if (action === "updateMany" || action === "deleteMany") {
    if (programId == null) {
      throw new Error(`[scope] ${model}.${action} ran without an active program context`);
    }
    params.args = params.args ?? {};
    params.args.where = withProgram(params.args.where, programId, model);
    return next(params);
  }

  return next(params);
};

export function installProgramScope(client: PrismaClient) {
  const flagged = client as unknown as { __programScopeInstalled?: boolean };
  if (flagged.__programScopeInstalled) return;
  client.$use(programScopeMiddleware);
  flagged.__programScopeInstalled = true;
}
