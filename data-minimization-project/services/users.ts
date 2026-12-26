import { prisma } from "./prisma";
import type { AuthedUser, MembershipRole, SessionUser } from "../types";
import { asMembershipRole, chooseRole, COORDINATOR_GRANTS } from "./roleSelect";

interface SessionRow {
  id: number; email: string; username: string | null; fullName: string | null;
  committeeKey: string | null; lastProgramId: number | null;
  welcomeSeenAt: Date | null;
  welcomeVersion: number;
}

export const WELCOME_VERSION = 2;

function toSession(u: SessionRow): SessionUser {
  return {
    id: u.id, email: u.email, username: u.username, fullName: u.fullName,
    committeeKey: u.committeeKey, lastProgramId: u.lastProgramId,
    welcomeSeen: u.welcomeVersion >= WELCOME_VERSION,
  };
}

export async function markWelcomeSeen(userId: number): Promise<void> {
  await prisma.user.updateMany({
    where: { id: userId, welcomeVersion: { lt: WELCOME_VERSION } },
    data:  { welcomeSeenAt: new Date(), welcomeVersion: WELCOME_VERSION },
  });
}

export interface UserListed extends SessionUser {
  role:      MembershipRole;
  qaTeam:    boolean;
  scopeTags: string[];
  active:    boolean;
  createdAt: string;
  programCount: number;
  timezone:  string | null;
  signedIn:  boolean;
  accountEditable: boolean;
}

const SESSION_SELECT = {
  id: true, email: true, username: true, fullName: true,
  committeeKey: true, lastProgramId: true, welcomeSeenAt: true, welcomeVersion: true,
} as const;

export type AuthFailure = "unknown" | "disabled" | "other-google-account" | "no-access";

export async function authenticateByEmail(
  email: string,
  googleId: string,
  programId: number,
): Promise<{ user: AuthedUser } | { failure: AuthFailure }> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    select: { ...SESSION_SELECT, active: true, googleId: true },
  });
  if (!user) return { failure: "unknown" };
  if (!user.active) return { failure: "disabled" };
  if (user.googleId && user.googleId !== googleId) return { failure: "other-google-account" };

  const membership = await prisma.userProgram.findUnique({
    where:  { userId_programId: { userId: user.id, programId } },
    select: { role: true, scopeTags: true },
  });
  if (!membership) return { failure: "no-access" };

  if (!user.googleId) {
    await prisma.user.update({ where: { id: user.id }, data: { googleId } });
  }

  const granted = asMembershipRole(membership.role);
  return {
    user: {
      ...toSession(user), role: chooseRole(granted, null), grantedRole: granted,
      scopeTags: membership.scopeTags ?? [],
    },
  };
}

export async function getUserById(id: number): Promise<SessionUser | null> {
  const user = await prisma.user.findUnique({
    where:  { id },
    select: { ...SESSION_SELECT, active: true },
  });
  if (!user || !user.active) return null;
  return toSession(user);
}

const SEEN_EVERY_MS = 60_000;
const seenAt = new Map<number, number>();

export function touchLastSeen(id: number, now = Date.now()): void {
  if (now - (seenAt.get(id) ?? 0) < SEEN_EVERY_MS) return;
  seenAt.set(id, now);
  prisma.user.update({ where: { id }, data: { lastSeenAt: new Date(now) } })
    .catch((err) => console.warn("[users] could not stamp lastSeenAt:", err));
}

export async function coordinatesAll(userId: number, programIds: readonly number[]): Promise<boolean> {
  const wanted = new Set(programIds);
  const held = await prisma.userProgram.count({
    where: { userId, programId: { in: [...wanted] }, role: { in: [...COORDINATOR_GRANTS] } },
  });
  return held === wanted.size;
}

export async function coordinatesEveryProgram(userId: number): Promise<boolean> {
  const programs = await prisma.program.findMany({ select: { id: true } });
  return coordinatesAll(userId, programs.map((p) => p.id));
}

export async function listUsers(programId: number, viewerId: number): Promise<UserListed[]> {
  const coordinated = new Set((await prisma.userProgram.findMany({
    where: { userId: viewerId, role: { in: [...COORDINATOR_GRANTS] } }, select: { programId: true },
  })).map((m) => m.programId));

  const rows = await prisma.userProgram.findMany({
    where:  { programId },
    select: {
      role: true, qaTeam: true, scopeTags: true,
      user: {
        select: {
          ...SESSION_SELECT, active: true, createdAt: true, timezone: true, googleId: true,
          programs: { select: { programId: true } },
        },
      },
    },
  });

  return rows
    .map(({ role, qaTeam, scopeTags, user }) => ({
      ...toSession(user),
      role:         asMembershipRole(role),
      qaTeam,
      scopeTags:    scopeTags ?? [],
      active:       user.active,
      createdAt:    user.createdAt.toISOString(),
      programCount: user.programs.length,
      timezone:     user.timezone,
      signedIn:     user.googleId !== null,
      accountEditable: user.programs.every((p) => coordinated.has(p.programId)),
    }))
    .sort((a, b) =>
      Number(b.active) - Number(a.active) || a.email.localeCompare(b.email));
}

export async function getMember(programId: number, userId: number, viewerId: number): Promise<UserListed | null> {
  const all = await listUsers(programId, viewerId);
  return all.find((u) => u.id === userId) ?? null;
}

export async function addMember(programId: number, viewerId: number, input: {
  email:     string;
  role:      MembershipRole;
  scopeTags?: string[];
  fullName?: string | null;
  active?:   boolean;
}): Promise<UserListed> {
  const email = input.email.trim().toLowerCase();

  const user = await prisma.user.upsert({
    where:  { email },
    update: {},
    create: {
      email,
      fullName: input.fullName ?? null,
      active:   input.active ?? true,
    },
    select: { id: true },
  });

  await prisma.userProgram.create({
    data: { userId: user.id, programId, role: input.role, scopeTags: input.scopeTags ?? [] },
  });

  const listed = await getMember(programId, user.id, viewerId);
  if (!listed) throw new Error("[users] membership vanished immediately after creation");
  return listed;
}

export async function updateMember(programId: number, userId: number, viewerId: number, patch: {
  email?:        string;
  role?:         MembershipRole;
  fullName?:     string | null;
  active?:       boolean;
  committeeKey?: string | null;
  qaTeam?:       boolean;
  scopeTags?:    string[];
  timezone?:     string | null;
}): Promise<UserListed> {
  const accountData: Record<string, unknown> = {};
  if (patch.email        !== undefined) accountData.email        = patch.email.trim().toLowerCase();
  if (patch.fullName     !== undefined) accountData.fullName     = patch.fullName;
  if (patch.active       !== undefined) accountData.active       = patch.active;
  if (patch.committeeKey !== undefined) accountData.committeeKey = patch.committeeKey;
  if (patch.timezone     !== undefined) accountData.timezone     = patch.timezone;

  if (Object.keys(accountData).length > 0) {
    await prisma.user.update({ where: { id: userId }, data: accountData });
  }

  if (patch.role !== undefined || patch.qaTeam !== undefined || patch.scopeTags !== undefined) {
    await prisma.userProgram.update({
      where: { userId_programId: { userId, programId } },
      data:  {
        ...(patch.role      !== undefined ? { role: patch.role }           : {}),
        ...(patch.qaTeam    !== undefined ? { qaTeam: patch.qaTeam }       : {}),
        ...(patch.scopeTags !== undefined ? { scopeTags: patch.scopeTags } : {}),
      },
    });
  }

  const listed = await getMember(programId, userId, viewerId);
  if (!listed) throw new Error("[users] membership not found after update");
  return listed;
}

export async function removeMember(
  programId: number,
  userId: number,
): Promise<{ accountDeleted: boolean }> {
  return prisma.$transaction(async (tx) => {
    await tx.userProgram.delete({
      where: { userId_programId: { userId, programId } },
    });

    const remaining = await tx.userProgram.count({ where: { userId } });
    if (remaining > 0) return { accountDeleted: false };

    await tx.user.delete({ where: { id: userId } });
    return { accountDeleted: true };
  }, { isolationLevel: "Serializable" });
}

export async function countCoordinators(programId: number): Promise<number> {
  return prisma.userProgram.count({
    where: { programId, role: { in: [...COORDINATOR_GRANTS] }, user: { active: true } },
  });
}

export async function ensureBootstrapCoordinator(): Promise<void> {
  const programs = await prisma.program.findMany({ select: { id: true, key: true } });
  if (programs.length === 0) {
    console.warn(
      "[users] No programs in the database",
    );
    return;
  }

  const orphaned: { id: number; key: string }[] = [];
  for (const p of programs) {
    if ((await countCoordinators(p.id)) === 0) orphaned.push(p);
  }
  if (orphaned.length === 0) return;

  const email = process.env.AUTH_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  if (!email) {
    console.warn(
      `[users] ${orphaned.map((p) => p.key).join(", ")} ha${orphaned.length === 1 ? "s" : "ve"} ` +
      "no active coordinator and AUTH_BOOTSTRAP_EMAIL is not set in .env",
    );
    return;
  }

  const existing = await prisma.user.findUnique({
    where: { email }, select: { id: true, active: true },
  });
  const user = await prisma.user.upsert({
    where:  { email },
    update: { active: true },
    create: { email, fullName: null },
    select: { id: true },
  });
  if (existing && !existing.active) {
    console.warn(`[users] Re-enabled disabled account "${email}"`);
  }

  for (const p of orphaned) {
    const existingRow = await prisma.userProgram.findUnique({
      where:  { userId_programId: { userId: user.id, programId: p.id } },
      select: { role: true },
    });
    const role = existingRow && asMembershipRole(existingRow.role) !== "coordinator"
      ? "both"
      : "coordinator";
    await prisma.userProgram.upsert({
      where:  { userId_programId: { userId: user.id, programId: p.id } },
      update: { role },
      create: { userId: user.id, programId: p.id, role },
    });
  }
  console.log(
    `[users] Granted coordinator to "${email}" in ${orphaned.map((p) => p.key).join(", ")} ` +
    `(${existing ? "existing account" : "new account"}; ${orphaned.length} program` +
    `${orphaned.length === 1 ? "" : "s"} had none).`,
  );
}
