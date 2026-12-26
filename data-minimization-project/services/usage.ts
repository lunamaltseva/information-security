import type { Request, Response, NextFunction } from "express";
import { prisma } from "./prisma";

export const ACTIVITY_SECONDS = 60;

const MAX_CREDIT_MS = ACTIVITY_SECONDS * 1.5 * 1000;
const SESSION_GAP_MS = 30 * 60_000;

export function creditFor(last: Date | null, now: Date): { seconds: number; newSession: boolean } {
  if (!last) return { seconds: 0, newSession: true };
  const gap = now.getTime() - last.getTime();
  return {
    seconds:    gap > 0 && gap <= MAX_CREDIT_MS ? Math.round(gap / 1000) : 0,
    newSession: gap > SESSION_GAP_MS,
  };
}

export async function recordActivity(userId: number, now = new Date()): Promise<void> {
  const row = await prisma.userUsage.findUnique({ where: { userId }, select: { lastActiveAt: true } });
  const { seconds, newSession } = creditFor(row?.lastActiveAt ?? null, now);
  const add = { activeSeconds: { increment: seconds }, sessions: { increment: newSession ? 1 : 0 }, lastActiveAt: now };
  await prisma.userUsage.upsert({
    where:  { userId },
    create: { userId, sessions: 1, lastActiveAt: now },
    update: add,
  });
}

const MAX_VOTE_MS = 30 * 60_000;
const opened = new Map<number, { applicationId: number; at: number }>();

export function noteOpened(userId: number, applicationId: number, now = Date.now()): void {
  if (opened.get(userId)?.applicationId === applicationId) return;
  opened.set(userId, { applicationId, at: now });
}

export function takeVoteTime(userId: number, applicationId: number, now = Date.now()): number | null {
  const open = opened.get(userId);
  if (!open || open.applicationId !== applicationId) return null;
  opened.set(userId, { applicationId, at: Number.NEGATIVE_INFINITY });
  const ms = now - open.at;
  return ms <= MAX_VOTE_MS ? Math.round(ms / 1000) : null;
}

export function noteVoted(userId: number, applicationId: number): void {
  const seconds = takeVoteTime(userId, applicationId);
  if (seconds === null) return;
  prisma.userUsage.upsert({
    where:  { userId },
    create: { userId, voteSeconds: seconds, votesTimed: 1 },
    update: { voteSeconds: { increment: seconds }, votesTimed: { increment: 1 } },
  }).catch((e) => console.warn("[usage] could not record a vote's time:", e));
}

const FLUSH_MS = 60_000;
const pendingBytes = new Map<number, number>();
let timer: NodeJS.Timeout | null = null;

export async function flushUsage(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const batch = [...pendingBytes];
  pendingBytes.clear();
  for (const [userId, bytes] of batch) {
    await prisma.userUsage.upsert({
      where:  { userId },
      create: { userId, bytes },
      update: { bytes: { increment: bytes } },
    }).catch((e) => console.warn("[usage] could not record traffic:", e));
  }
}

export function countTraffic(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session?.id;
  if (userId === undefined) { next(); return; }
  const socket = req.socket;
  const before = socket.bytesWritten;
  const received = Number(req.headers["content-length"]) || 0;
  res.once("close", () => {
    const total = Math.max(0, socket.bytesWritten - before) + received;
    pendingBytes.set(userId, (pendingBytes.get(userId) ?? 0) + total);
    if (!timer) {
      timer = setTimeout(() => { void flushUsage(); }, FLUSH_MS);
      timer.unref();
    }
  });
  next();
}
