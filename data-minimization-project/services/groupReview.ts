import { prisma } from "./prisma";
import { requireProgramId } from "./programScope";
import { COMMITTEE_GRANTS } from "./roleSelect";
import { identityFor } from "./committee";
import { rosterChecksFor, parseRosterLinks, type RosterChecks } from "./rosters";
import { answersOf } from "../pipelines/answers";
import { votesByTag, type Pipeline, type RecordRow, type ReviewFlag } from "../pipelines/types";
import { zoneForPlace } from "./countryZones";
import { zonedDayStart } from "./periodWindow";

export const TAG_VOTES = ["Yes", "No"] as const;
export type TagVerdict = (typeof TAG_VOTES)[number] | null;

export function parseTagVerdict(raw: unknown): TagVerdict | undefined {
  if (raw === null || raw === "" || raw === "Pending") return null;
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "yes") return "Yes";
  if (v === "no") return "No";
  return undefined;
}

export interface Viewer {
  id: number;
  role: "coordinator" | "committee";
  fullName: string | null;
  email: string;
  committeeKey?: string | null;
  scopeTags: string[];
}

export function viewerTags(viewer: Viewer, appTags: string[]): string[] {
  return viewer.role === "coordinator" ? appTags : appTags.filter((t) => viewer.scopeTags.includes(t));
}

export interface TagMember { userId: number; name: string; email: string; memberKey: string; tags: string[] }

export async function listTagMembers(): Promise<TagMember[]> {
  const rows = await prisma.userProgram.findMany({
    where: { programId: requireProgramId(), role: { in: [...COMMITTEE_GRANTS] }, qaTeam: false, user: { active: true } },
    select: { scopeTags: true, user: { select: { id: true, fullName: true, email: true, committeeKey: true } } },
  });
  return rows.map(({ scopeTags, user }) => {
    const { memberKey, memberName } = identityFor(user);
    return { userId: user.id, name: memberName, email: user.email, memberKey, tags: scopeTags ?? [] };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export type { ReviewFlag };

export interface TagVoteRow { tag: string; verdict: TagVerdict; setByName: string | null; setAt: string | null }

async function linkedRosters(pipeline: Pipeline) {
  const declared = pipeline.rosters ?? [];
  if (!declared.length) return [];
  const cfg = await prisma.programSheetsConfig.findUnique({
    where: { programId: requireProgramId() }, select: { rosters: true },
  });
  const links = parseRosterLinks(cfg?.rosters, declared);
  return declared.filter((d) => links[d.key]);
}

export interface ApplicantDeadline {
  at:      string;
  zone:    string;
  country: string | null;
  basis:   string;
  late:    boolean;
}

export function applicantDeadline(
  submittedAt: Date, livesIn: string | null, minutes: number,
  calls: { start: string; end: string }[], programZone: string, basis = "where they live",
): ApplicantDeadline | null {
  const call = calls
    .filter((c) => zonedDayStart(c.start, programZone).getTime() <= submittedAt.getTime())
    .sort((a, b) => b.start.localeCompare(a.start))[0];
  if (!call) return null;
  const { zone, country } = zoneForPlace(livesIn);
  const at = new Date(zonedDayStart(call.end, zone).getTime() + minutes * 60_000);
  return { at: at.toISOString(), zone, country, basis, late: submittedAt.getTime() > at.getTime() };
}

export interface GroupSummary {
  deadline: ApplicantDeadline | null;
  tags:     string[];
  tagVotes: TagVoteRow[];
  myVote:   TagVerdict;
  flags:    ReviewFlag[];
  rosters:  RosterChecks;
}

export async function groupSummaries(
  apps: { id: number; emailAddress: string; fullName: string; submittedAt: Date; yearOfStudy: string | null;
          aiPercent: number | null; answers: unknown; scopeTags: string[] }[],
  viewer: Viewer,
  pipeline: Pipeline,
  aiLikelyPercent: number,
): Promise<Map<number, GroupSummary>> {
  const out = new Map<number, GroupSummary>();
  if (!apps.length) return out;
  const rule = pipeline.applicantDeadline;
  const [votes, checks, calls, config] = await Promise.all([
    votesByTag(pipeline) ? prisma.tagVote.findMany({ where: { applicationId: { in: apps.map((a) => a.id) } } }) : [],
    rosterChecksFor(apps, await linkedRosters(pipeline)),
    rule ? prisma.programPeriod.findMany({ where: { isCall: true }, select: { start: true, end: true } }) : [],
    rule ? prisma.programReportingConfig.findUnique({ where: { programId: requireProgramId() }, select: { timezone: true } }) : null,
  ]);
  const byTag = votesByTag(pipeline);
  for (const app of apps) {
    const mine = viewerTags(viewer, app.scopeTags);
    const tagVotes = !byTag ? [] : app.scopeTags
      .filter((t) => mine.includes(t))
      .map((tag) => {
        const v = votes.find((x) => x.applicationId === app.id && x.tag === tag);
        return { tag, verdict: (v?.verdict as TagVerdict) ?? null, setByName: v?.setByName ?? null, setAt: v?.setAt?.toISOString() ?? null };
      });
    const rosters = checks.get(app.id) ?? {};
    const deadline = rule
      ? applicantDeadline(app.submittedAt, rule.livesIn(answersOf(app.answers)), rule.minutes, calls, config?.timezone ?? "UTC", rule.basis)
      : null;
    const flags = pipeline.flags?.(app, rosters, aiLikelyPercent) ?? [];
    if (deadline?.late) {
      const hrs = (app.submittedAt.getTime() - Date.parse(deadline.at)) / 3_600_000;
      const span = hrs >= 48 ? `${Math.round(hrs / 24)} days` : hrs >= 1 ? `${Math.round(hrs)} h` : "under an hour";
      flags.unshift({ key: "overdue", label: `Overdue by ${span}`,
        tip: `Submitted after 23:59 ${deadline.country ? `in ${deadline.country} (${deadline.zone})` : "Anywhere on Earth"}, `
           + `inferred from ${deadline.basis}` });
    }
    out.set(app.id, {
      deadline,
      tags: app.scopeTags,
      tagVotes,
      myVote: byTag && viewer.role === "committee" ? (tagVotes[0]?.verdict ?? null) : null,
      flags,
      rosters,
    });
  }
  return out;
}

export interface GroupOverview {
  coordinators: { tag: string; name: string; email: string }[];
  comments:     { member: string; tag: string; text: string }[];
  myComment:    string | null;
}

export async function groupOverviews(
  apps: { id: number; scopeTags: string[] }[],
  viewer: Viewer,
): Promise<Map<number, GroupOverview>> {
  const out = new Map<number, GroupOverview>();
  if (!apps.length) return out;
  const [roster, comments] = await Promise.all([
    listTagMembers(),
    prisma.committeeVote.findMany({
      where: { applicationId: { in: apps.map((a) => a.id) }, comment: { not: null } },
      select: { applicationId: true, memberKey: true, comment: true },
    }),
  ]);
  const me = viewer.role === "committee" ? identityFor(viewer).memberKey : null;
  for (const app of apps) {
    const shown = viewerTags(viewer, app.scopeTags);
    const coordinators = shown.flatMap((tag) => roster.filter((m) => m.tags.includes(tag))
      .map((m) => ({ tag, name: m.name, email: m.email, memberKey: m.memberKey })));
    const said = new Map(comments.filter((c) => c.applicationId === app.id).map((c) => [c.memberKey, c.comment!]));
    const seen = new Set<string>();
    out.set(app.id, {
      coordinators: coordinators.map(({ tag, name, email }) => ({ tag, name, email })),
      comments: coordinators.flatMap((m) => {
        const text = said.get(m.memberKey)?.trim();
        if (!text || seen.has(m.memberKey)) return [];
        seen.add(m.memberKey);
        return [{ member: m.name, tag: m.tag, text }];
      }),
      myComment: me ? said.get(me)?.trim() || null : null,
    });
  }
  return out;
}

export interface GroupBlock extends GroupSummary {
  reported:  string[];
  corrected: boolean;
  editedBy:  string | null;
  mine:      string[];
  members:   { tag: string; name: string; memberKey: string; comment: string | null; you: boolean }[];
  others:    { name: string; comment: string }[];
  reference: { status: string | null; note: string | null; editedBy: string | null; editedAt: string | null };
  records:   RecordRow[];
}

export async function groupBlockFor(
  app: { id: number; emailAddress: string; fullName: string; submittedAt: Date; yearOfStudy: string | null;
         aiPercent: number | null; answers: unknown; scopeTags: string[]; scopeTagsReported: string[];
         scopeTagsCorrected: boolean; scopeTagsEditedByName: string | null;
         referenceStatus: string | null; referenceNote: string | null;
         referenceEditedByName: string | null; referenceEditedAt: Date | null },
  viewer: Viewer,
  pipeline: Pipeline,
  aiLikelyPercent: number,
): Promise<GroupBlock> {
  const [summary, roster, comments] = await Promise.all([
    groupSummaries([app], viewer, pipeline, aiLikelyPercent).then((m) => m.get(app.id)!),
    listTagMembers(),
    prisma.committeeVote.findMany({
      where: { applicationId: app.id, comment: { not: null } },
      select: { memberKey: true, memberName: true, comment: true },
    }),
  ]);
  const shown = viewerTags(viewer, app.scopeTags);
  const me = identityFor(viewer).memberKey;
  const commentOf = new Map(comments.map((c) => [c.memberKey, c]));

  const members = shown.flatMap((tag) => roster
    .filter((m) => m.tags.includes(tag))
    .map((m) => ({ tag, name: m.name, memberKey: m.memberKey, comment: commentOf.get(m.memberKey)?.comment ?? null, you: m.memberKey === me })));
  const placed = new Set(members.map((m) => m.memberKey));
  const others = viewer.role === "coordinator"
    ? comments.filter((c) => !placed.has(c.memberKey)).map((c) => ({ name: c.memberName, comment: c.comment! }))
    : [];

  return {
    ...summary,
    reported:  app.scopeTagsReported,
    corrected: app.scopeTagsCorrected,
    editedBy:  app.scopeTagsCorrected ? app.scopeTagsEditedByName : null,
    mine:      viewer.role === "committee" ? shown : [],
    members,
    others,
    reference: {
      status:   app.referenceStatus,
      note:     app.referenceNote,
      editedBy: app.referenceEditedByName,
      editedAt: app.referenceEditedAt?.toISOString() ?? null,
    },
    records: pipeline.records?.(answersOf(app.answers), summary.rosters) ?? [],
  };
}

export const REFERENCE_STATES = ["Not contacted", "Requested", "Received", "No response"] as const;
