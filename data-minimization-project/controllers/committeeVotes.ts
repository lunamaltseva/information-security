import type { Request, Response } from "express";
import {
  castCommitteeVote, identityFor, parseVoteInput, VOTE_INPUTS,
} from "../services/committeeVotes";
import { MAX_NOTE, noteTooLong } from "../services/noteLimit";
import { notify } from "../services/live";
import { noteVoted } from "../services/usage";

export async function putMyVote(req: Request, res: Response) {
  const applicationId = Number(req.params.applicationId);
  if (!Number.isFinite(applicationId)) {
    res.status(400).json({ error: "Invalid application id" });
    return;
  }

  const body = req.body as { verdict?: unknown; comment?: unknown };

  let verdict: "Greenlit" | "Rejected" | null | undefined;
  if ("verdict" in body) {
    verdict = parseVoteInput(body.verdict);
    if (verdict === undefined) {
      res.status(400).json({ error: `verdict must be one of ${VOTE_INPUTS.join(", ")}, or null` });
      return;
    }
  }

  let comment: string | null | undefined;
  if ("comment" in body) {
    if (body.comment === null) comment = null;
    else if (noteTooLong(body.comment)) {
      res.status(400).json({ error: `A comment can be up to ${MAX_NOTE} characters` });
      return;
    }
    else if (typeof body.comment === "string") comment = body.comment;
    else {
      res.status(400).json({ error: "comment must be a string or null" });
      return;
    }
  }

  if (verdict === undefined && comment === undefined) {
    res.status(400).json({ error: "nothing to update — send verdict, comment, or both" });
    return;
  }

  const user = req.user!;
  const result = await castCommitteeVote({
    applicationId,
    identity: identityFor(user),
    ...(verdict !== undefined ? { verdict } : {}),
    ...(comment !== undefined ? { comment } : {}),
    actor: { id: user.id, email: user.email, role: user.role, fullName: user.fullName },
  });

  if (!result) {
    res.status(404).json({ error: "Application not found" });
    return;
  }

  if (verdict) noteVoted(user.id, applicationId);
  res.json({ ...result, castAt: result.castAt?.toISOString() ?? null });
  notify(req, "vote", applicationId);
}
