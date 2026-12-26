import { prisma } from "./prisma";
import { logAudit } from "./audit";
import { normaliseVoteVerdict } from "../pipelines/columns";
import { identityFor, type VoteIdentity } from "./committee";
import { requestApplicationMirror } from "./sheetMirror";
import { VOTE_SOURCE_APP } from "../types";

export { identityFor };

export type VoteVerdict = "Greenlit" | "Rejected" | null;

export const VOTE_INPUTS = ["Greenlit", "Rejected", "Pending"] as const;

export function parseVoteInput(raw: unknown): VoteVerdict | undefined {
  if (raw === null) return null;
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (text === "" || text.toLowerCase() === "pending") return null;
  const normalised = normaliseVoteVerdict(text);
  return normalised ?? undefined;
}

export interface CastVoteInput {
  applicationId: number;
  identity:      VoteIdentity;
  verdict?:      VoteVerdict;
  comment?:      string | null;
  actor:         { id: number; email: string; role: string; fullName?: string | null };
}

export interface CastVoteResult {
  memberKey:  string;
  memberName: string;
  verdict:    VoteVerdict;
  comment:    string | null;
  castAt:     Date | null;
}

export async function castCommitteeVote(input: CastVoteInput): Promise<CastVoteResult | null> {
  const { applicationId, identity, actor } = input;

  const app = await prisma.application.findFirst({
    where:  { id: applicationId },
    select: { id: true, projectName: true, fullName: true },
  });
  if (!app) return null;

  const existing = await prisma.committeeVote.findUnique({
    where:  { applicationId_memberKey: { applicationId, memberKey: identity.memberKey } },
    select: { verdict: true, comment: true },
  });

  const verdict = input.verdict !== undefined ? input.verdict : (existing?.verdict as VoteVerdict ?? null);
  const comment = input.comment !== undefined
    ? (input.comment?.trim() || null)
    : (existing?.comment ?? null);

  const stamp = { source: VOTE_SOURCE_APP, castAt: new Date(), authorId: actor.id };

  const vote = await prisma.committeeVote.upsert({
    where:  { applicationId_memberKey: { applicationId, memberKey: identity.memberKey } },
    create: {
      applicationId,
      memberKey:  identity.memberKey,
      memberName: identity.memberName,
      verdict, comment,
      ...stamp,
    },
    update: {
      memberName: identity.memberName,
      ...(input.verdict !== undefined ? { verdict: input.verdict } : {}),
      ...(input.comment !== undefined ? { comment } : {}),
      ...stamp,
    },
    select: { memberKey: true, memberName: true, verdict: true, comment: true, castAt: true },
  });

  const projectLabel = app.projectName?.trim() || app.fullName || `application #${applicationId}`;
  const from = (existing?.verdict as VoteVerdict) ?? null;
  if (from !== verdict) {
    await logAudit({
      actorId:     actor.id,
      actorName:   actor.fullName?.trim() || actor.email,
      actorRole:   actor.role,
      kind:        "committee_vote",
      subjectType: "application",
      subjectId:   String(applicationId),
      summary:     `${identity.memberName} voted ${verdict ?? "Pending"} on "${projectLabel}"`
                 + (from ? ` (was ${from})` : ""),
      detail:      { project: projectLabel, from, to: verdict, comment },
    });
  }

  await requestApplicationMirror(applicationId, `vote on application ${applicationId}`);

  return {
    memberKey:  vote.memberKey,
    memberName: vote.memberName,
    verdict:    vote.verdict as VoteVerdict,
    comment:    vote.comment,
    castAt:     vote.castAt,
  };
}
