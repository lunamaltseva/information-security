import { prisma } from "./prisma";
import type { ActiveProgram, MembershipRole } from "../types";
import { asMembershipRole } from "./roleSelect";

const PROGRAM_SELECT = {
  id: true, key: true, name: true, pipelineKey: true, organization: true,
  aiFlagPercent: true, aiLikelyPercent: true, budgetCap: true, budgetCurrency: true,
  dateFormat: true, lastExportAt: true,
} as const;

export interface ProgramPolicyPatch {
  aiFlagPercent?:   number;
  aiLikelyPercent?: number;
  budgetCap?:       number | null;
  budgetCurrency?:  string;
  dateFormat?:      string;
}

export async function updateProgramPolicy(
  programId: number,
  patch: ProgramPolicyPatch,
): Promise<ActiveProgram> {
  return prisma.program.update({
    where:  { id: programId },
    data:   patch,
    select: PROGRAM_SELECT,
  });
}

export interface Membership {
  program: ActiveProgram;
  role:    MembershipRole;
  scopeTags: string[];
}

export async function listAccessibleMemberships(userId: number): Promise<Membership[]> {
  const rows = await prisma.userProgram.findMany({
    where:   { userId },
    select:  { role: true, scopeTags: true, program: { select: PROGRAM_SELECT } },
    orderBy: { program: { name: "asc" } },
  });
  return rows.map((r) => ({
    program: r.program, role: asMembershipRole(r.role), scopeTags: r.scopeTags ?? [],
  }));
}

export async function setLastProgram(userId: number, programId: number): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { lastProgramId: programId } });
}

export async function listAllPrograms(): Promise<ActiveProgram[]> {
  return prisma.program.findMany({ select: PROGRAM_SELECT, orderBy: { id: "asc" } });
}
