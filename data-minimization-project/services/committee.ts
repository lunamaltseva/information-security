import { prisma } from "./prisma";
import { memberKeyFor } from "../pipelines/columns";
import { requireProgramId } from "./programScope";
import { COMMITTEE_GRANTS } from "./roleSelect";
import { getPipeline } from "../pipelines";
import { splitsReview } from "../pipelines/types";

export function voteKeyFor(displayName: string): string {
  return voteKeyOf(memberKeyFor(displayName));
}

export interface VoteIdentity {
  memberKey:  string;
  memberName: string;
}

export function identityFor(
  user: { fullName: string | null; email: string; committeeKey?: string | null },
): VoteIdentity {
  const memberName = user.fullName?.trim() || user.email;
  const claimed = user.committeeKey?.trim().toLowerCase();
  return { memberKey: claimed || memberKeyFor(memberName), memberName };
}

export interface CommitteeMember {
  id:        number | null;
  name:      string;
  memberKey: string;
  voteKey:   string;
  tags:      string[] | null;
}

export async function listCommitteeFor(
  role: string,
  user: { id: number; fullName: string | null; email: string; committeeKey?: string | null },
): Promise<CommitteeMember[]> {
  if (role === "coordinator") return listCommittee();
  const { memberKey, memberName } = identityFor(user);
  return [{
    id: user.id, name: memberName, memberKey,
    voteKey: voteKeyOf(memberKey),
    tags: null,
  }];
}

function voteKeyOf(memberKey: string): string {
  if (!memberKey) return "vote";
  return "vote" + memberKey.charAt(0).toUpperCase() + memberKey.slice(1);
}

export async function qaMemberKeys(programId: number = requireProgramId()): Promise<Set<string>> {
  const rows = await prisma.userProgram.findMany({
    where:  { programId, qaTeam: true },
    select: { user: { select: { fullName: true, email: true, committeeKey: true } } },
  });
  const keys = new Set<string>();
  for (const { user } of rows) {
    keys.add(identityFor(user).memberKey);
    keys.add(memberKeyFor(user.fullName?.trim() || user.email));
  }
  keys.delete("");
  return keys;
}

export async function listCommittee(): Promise<CommitteeMember[]> {
  const programId = requireProgramId();

  const [qaKeys, program, memberships, voted] = await Promise.all([
    qaMemberKeys(programId),
    prisma.program.findUnique({ where: { id: programId }, select: { pipelineKey: true } }),
    prisma.userProgram.findMany({
      where:  { programId, role: { in: [...COMMITTEE_GRANTS] }, qaTeam: false, user: { active: true } },
      select: {
        scopeTags: true,
        user: { select: { id: true, fullName: true, email: true, committeeKey: true } },
      },
    }),
    prisma.application.findMany({
      select: { committeeVotes: { select: { memberKey: true, memberName: true } } },
    }),
  ]);

  const byKey = new Map<string, CommitteeMember>();
  const split = !!program && splitsReview(getPipeline(program.pipelineKey));

  for (const { user, scopeTags } of memberships) {
    const { memberKey, memberName } = identityFor(user);
    byKey.set(memberKey, {
      id: user.id, name: memberName, memberKey, voteKey: voteKeyOf(memberKey),
      tags: split ? scopeTags ?? [] : null,
    });
  }

  for (const app of voted) {
    for (const vote of app.committeeVotes) {
      const key = vote.memberKey;
      if (qaKeys.has(key)) continue;
      if (!byKey.has(key)) {
        byKey.set(key, {
          id: null, name: vote.memberName, memberKey: key, voteKey: voteKeyOf(key),
          tags: split ? [] : null,
        });
      }
    }
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface MemberKeyUsage {
  memberKey: string;
  memberName: string;
  votes:      number;
  claimedBy:  { id: number; email: string; fullName: string | null } | null;
  derived:    boolean;
}

export async function listMemberKeys(): Promise<MemberKeyUsage[]> {
  const programId = requireProgramId();

  const [apps, memberships] = await Promise.all([
    prisma.application.findMany({
      select: {
        committeeVotes: {
          select: { memberKey: true, memberName: true, updatedAt: true },
        },
      },
    }),
    prisma.userProgram.findMany({
      where:  { programId },
      select: {
        user: { select: { id: true, email: true, fullName: true, committeeKey: true } },
      },
    }),
  ]);

  const claimedBy = new Map<string, { id: number; email: string; fullName: string | null }>();
  const derivedKeys = new Set<string>();
  for (const { user } of memberships) {
    const claim = user.committeeKey?.trim().toLowerCase();
    if (claim) claimedBy.set(claim, { id: user.id, email: user.email, fullName: user.fullName });
    else derivedKeys.add(memberKeyFor(user.fullName?.trim() || user.email));
  }

  const tally = new Map<string, { memberName: string; at: Date; votes: number }>();
  for (const app of apps) {
    for (const vote of app.committeeVotes) {
      const entry = tally.get(vote.memberKey);
      if (!entry) {
        tally.set(vote.memberKey, { memberName: vote.memberName, at: vote.updatedAt, votes: 1 });
        continue;
      }
      entry.votes += 1;
      if (vote.updatedAt > entry.at) {
        entry.memberName = vote.memberName;
        entry.at = vote.updatedAt;
      }
    }
  }

  return [...tally.entries()]
    .map(([memberKey, e]) => ({
      memberKey,
      memberName: e.memberName,
      votes:      e.votes,
      claimedBy:  claimedBy.get(memberKey) ?? null,
      derived:    derivedKeys.has(memberKey),
    }))
    .sort((a, b) => b.votes - a.votes || a.memberKey.localeCompare(b.memberKey));
}

export interface CommitteeComment {
  member:     string;
  memberKey?: string;
  text:       string;
}

export interface VoteBlock {
  votes:    Record<string, string | null>;
  comments: CommitteeComment[];
}

export interface VoteBlockOptions {
  onlyMemberKey?: string;
}

export async function voteBlocksFor(
  applicationIds: number[],
  options: VoteBlockOptions = {},
): Promise<Map<number, VoteBlock>> {
  const out = new Map<number, VoteBlock>();
  if (applicationIds.length === 0) return out;

  const votes = await prisma.committeeVote.findMany({
    where: {
      applicationId: { in: applicationIds },
      ...(options.onlyMemberKey ? { memberKey: options.onlyMemberKey } : {}),
    },
    orderBy: { memberName: "asc" },
    select:  {
      applicationId: true, memberKey: true, memberName: true,
      verdict: true, comment: true,
    },
  });

  for (const id of applicationIds) out.set(id, { votes: {}, comments: [] });

  const qaKeys = options.onlyMemberKey ? new Set<string>() : await qaMemberKeys();

  for (const vote of votes) {
    if (qaKeys.has(vote.memberKey)) continue;
    const block = out.get(vote.applicationId);
    if (!block) continue;
    block.votes[voteKeyOf(vote.memberKey)] = vote.verdict;
    if (vote.comment && vote.comment.trim()) {
      block.comments.push({ member: vote.memberName, memberKey: vote.memberKey, text: vote.comment.trim() });
    }
  }

  return out;
}

export async function greenlitRatesFor(
  applicationIds: number[],
): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>();
  if (applicationIds.length === 0) return out;

  const committee = await listCommittee();
  const narrowed = committee.some((m) => m.tags);
  const tagsOf = narrowed
    ? new Map((await prisma.application.findMany({
        where: { id: { in: applicationIds } }, select: { id: true, scopeTags: true },
      })).map((a) => [a.id, a.scopeTags]))
    : new Map<number, string[]>();
  const sizeOf = (id: number) => !narrowed ? committee.length
    : committee.filter((m) => !m.tags || m.tags.some((t) => tagsOf.get(id)?.includes(t))).length;
  for (const id of applicationIds) out.set(id, sizeOf(id) === 0 ? null : 0);
  if (committee.length === 0) return out;

  const votes = await prisma.committeeVote.findMany({
    where:  { applicationId: { in: applicationIds }, verdict: { equals: "Greenlit", mode: "insensitive" } },
    select: { applicationId: true, memberKey: true },
  });
  const memberOf = new Map(committee.map((m) => [m.memberKey, m]));
  const counts = (memberKey: string, id: number) => {
    if (!narrowed) return true;
    const m = memberOf.get(memberKey);
    return !!m && (!m.tags || m.tags.some((t) => tagsOf.get(id)?.includes(t)));
  };

  const qaKeys = await qaMemberKeys();
  const greenlit = new Map<number, number>();
  for (const v of votes) {
    if (qaKeys.has(v.memberKey) || !counts(v.memberKey, v.applicationId)) continue;
    greenlit.set(v.applicationId, (greenlit.get(v.applicationId) ?? 0) + 1);
  }
  for (const id of applicationIds) {
    const size = sizeOf(id);
    if (size > 0) out.set(id, Math.min(1, (greenlit.get(id) ?? 0) / size));
  }

  return out;
}
