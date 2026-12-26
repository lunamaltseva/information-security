import { prisma } from "./prisma";
import { listAccessibleMemberships, listAllPrograms, type Membership } from "./programs";
import { getProgramDesign, parsePalette } from "./programDesign";
import { getPipeline, listForms, sheetTypesOf } from "../pipelines";
import { splitsReview } from "../pipelines/types";
import { runInProgram } from "./programScope";
import { countActiveRecipients } from "./activeRecipients";
import { onlineAnywhere } from "./live";
import { loadUptime } from "./uptime";
import { loadCloudflare } from "./cloudflare";
import { loadBackups } from "./backups";
import { keyFrom } from "./aiDetector";
import { isSesConfigured } from "./ses";
import { sheetsEnabled } from "./sheetsSync";
import type { SessionUser } from "../types";

const DAY_MS = 86_400_000;
const FAILED_DAYS = 30;

async function ownUsage(user: SessionUser, memberships: Membership[]) {
  const [usage, logins, counts] = await Promise.all([
    prisma.userUsage.findUnique({ where: { userId: user.id } }),
    prisma.auditEvent.count({ where: { kind: "login", actorId: user.id } }),
    Promise.all(memberships.map((m) => runInProgram(m.program.id, async () => {
      const limited = m.role === "committee" && splitsReview(getPipeline(m.program.pipelineKey));
      return prisma.application.count({ where: limited ? { scopeTags: { hasSome: m.scopeTags } } : undefined });
    }))),
  ]);
  const minutes = (seconds: number) => Math.round(seconds / 6) / 10;
  return {
    since:          usage?.since.toISOString() ?? null,
    minutes:        minutes(usage?.activeSeconds ?? 0),
    applications:   counts.reduce((a, b) => a + b, 0),
    programs:       counts.filter((n) => n > 0).length,
    voteMinutes:    usage?.votesTimed ? minutes(usage.voteSeconds / usage.votesTimed) : null,
    logins,
    sessionMinutes: usage?.sessions ? minutes(usage.activeSeconds / usage.sessions) : null,
    bytes:          Number(usage?.bytes ?? 0),
  };
}

async function sapling() {
  const row = await prisma.aiCheckConfig.findUnique({
    where: { id: 1 }, select: { charactersChecked: true, lastContactAt: true, lastOutcome: true, apiKey: true },
  });
  return {
    configured: !!keyFrom(row),
    characters: row?.charactersChecked ?? 0,
    lastAt:     row?.lastContactAt?.toISOString() ?? null,
    failed:     row?.lastOutcome === "error",
  };
}

const MAIL_CACHE_MS = 5 * 60_000;
let mailCache: { at: number; value: ReturnType<typeof mailTotals> } | null = null;

async function mailTotals() {
  const programs = await listAllPrograms();
  const perProgram = await Promise.all(programs.map((p) => runInProgram(p.id, async () => {
    const [outcomes, active] = await Promise.all([
      prisma.emailSendLog.groupBy({ by: ["deliveryStatus"], where: { status: "sent" }, _count: { _all: true } }),
      countActiveRecipients(p),
    ]);
    return { outcomes, active };
  })));
  const total = (status?: string) => perProgram.flatMap((p) => p.outcomes)
    .filter((o) => status === undefined || o.deliveryStatus === status)
    .reduce((n, o) => n + o._count._all, 0);
  return {
    configured: isSesConfigured(),
    sent: total(), delivered: total("delivered"), bounced: total("bounced"),
    complaints: total("complaint"), rejected: total("rejected"),
    activeRecipients: perProgram.reduce((n, p) => n + p.active, 0),
  };
}

function mail() {
  if (!mailCache || Date.now() - mailCache.at >= MAIL_CACHE_MS) {
    const value = mailTotals();
    value.catch(() => { mailCache = null; });
    mailCache = { at: Date.now(), value };
  }
  return mailCache.value;
}

async function fetchesOf({ program }: Membership, now: Date) {
  const pipeline = getPipeline(program.pipelineKey);
  const types = sheetTypesOf(program.pipelineKey) as string[];
  const labels = new Map(listForms(program.pipelineKey).flatMap((f) => (f.sheetType ? [[f.sheetType as string, f.label]] : [])));
  const [latest, failed, rosters, design] = await Promise.all([
    prisma.syncLog.findMany({
      where: { sheetType: { in: types }, status: { not: "running" } },
      distinct: ["sheetType"], orderBy: { startedAt: "desc" },
      select: { sheetType: true, startedAt: true, finishedAt: true, status: true, rowsSynced: true },
    }),
    prisma.syncLog.groupBy({
      by: ["sheetType"], _count: { _all: true },
      where: { sheetType: { in: types }, status: "error", startedAt: { gte: new Date(now.getTime() - FAILED_DAYS * DAY_MS) } },
    }),
    prisma.rosterEntry.groupBy({ by: ["roster"], _count: { _all: true }, _max: { syncedAt: true } }),
    getProgramDesign(program.id),
  ]);

  const forms = types.flatMap((type) => {
    const log = latest.find((l) => l.sheetType === type);
    return log ? [{
      name:   type === "application" ? "Application" : labels.get(type) ?? type,
      at:     log.startedAt.toISOString(),
      rows:   log.rowsSynced ?? 0,
      tookMs: log.finishedAt ? log.finishedAt.getTime() - log.startedAt.getTime() : null,
      failed: failed.find((f) => f.sheetType === type)?._count._all ?? 0,
      ok:     log.status !== "error",
    }] : [];
  });
  const lists = (pipeline.rosters ?? []).flatMap((def) => {
    const r = rosters.find((x) => x.roster === def.key);
    return r ? [{ name: def.label, at: r._max.syncedAt!.toISOString(), rows: r._count._all, tookMs: null, failed: null, ok: true }] : [];
  });
  return {
    key: program.key, name: program.name,
    color: parsePalette(design.palette)["600"], font: design.abbrevFont, fontWeight: design.abbrevWeight,
    sheets: [...forms, ...lists],
  };
}

const nameOf = (u: { fullName: string | null; email: string }) => u.fullName?.trim() || u.email.split("@")[0];

async function colleagues(user: SessionUser, programIds: number[], openProgramId: number) {
  const rows = await prisma.userProgram.findMany({
    where:   { programId: { in: programIds }, user: { active: true }, OR: [{ qaTeam: false }, { userId: user.id }] },
    orderBy: { program: { name: "asc" } },
    select:  {
      programId: true, role: true, program: { select: { pipelineKey: true } },
      user: { select: { id: true, fullName: true, email: true, lastSeenAt: true } },
    },
  });
  const online = onlineAnywhere();
  const byPerson = new Map<number, (typeof rows)[number]>();
  for (const row of rows) {
    if (!byPerson.has(row.user.id) || row.programId === openProgramId) byPerson.set(row.user.id, row);
  }
  return [...byPerson.values()]
    .map((r) => ({
      id: r.user.id, name: nameOf(r.user), you: r.user.id === user.id,
      role: r.role, pipelineKey: r.program.pipelineKey,
      online: online.has(r.user.id), lastAt: r.user.lastSeenAt?.toISOString() ?? null,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online)
      || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.name.localeCompare(b.name));
}

export async function buildStatistics(user: SessionUser, openProgramId: number, now = new Date()) {
  const memberships = await listAccessibleMemberships(user.id);
  const programs = memberships.map((m) => m.program);
  const [you, uptime, ai, email, cloudflare, backups, fetches, people] = await Promise.all([
    ownUsage(user, memberships),
    loadUptime(programs, now),
    sapling(),
    mail(),
    loadCloudflare(),
    loadBackups(now),
    Promise.all(memberships.map((m) => runInProgram(m.program.id, () => fetchesOf(m, now)))),
    colleagues(user, programs.map((p) => p.id), openProgramId),
  ]);
  return {
    generatedAt: now.toISOString(),
    you, uptime, sapling: ai, mail: email, cloudflare, backups,
    fetches: { enabled: sheetsEnabled(), programs: fetches },
    colleagues: people,
  };
}
