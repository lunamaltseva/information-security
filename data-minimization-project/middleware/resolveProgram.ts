import { Request, Response, NextFunction } from "express";
import { prisma } from "../services/prisma";
import { listAccessibleMemberships } from "../services/programs";
import { enterProgramContext } from "../services/programScope";
import { chooseProgram } from "../services/programSelect";
import { chooseRole } from "../services/roleSelect";
import { getPipeline } from "../pipelines";
import { splitsReview } from "../pipelines/types";

export async function resolveProgram(req: Request, res: Response, next: NextFunction) {
  const user = req.session;
  if (!user) {
    res.status(401).json({ error: "Unauthorised" });
    return;
  }

  const memberships = await listAccessibleMemberships(user.id);
  const choice = chooseProgram(
    memberships,
    req.header("X-Program"),
    user.lastProgramId,
  );

  if (!choice.ok) {
    const missing = choice.reason !== "no-programs"
      && !(await prisma.program.findUnique({ where: { key: choice.requestedKey.toLowerCase() }, select: { id: true } }));
    res.status(403).json({
      code:  choice.reason === "no-programs" ? "no-programs" : missing ? "program-not-found" : "program-not-accessible",
      error: choice.reason === "no-programs"
        ? "Your account has no grant program access"
        : `You do not have access to the ${choice.requestedKey.toUpperCase()} program`,
    });
    return;
  }

  const granted = choice.membership.role;
  const role = chooseRole(granted, req.header("X-Role"));
  req.program = choice.membership.program;
  req.user = {
    ...user,
    role,
    grantedRole: granted,
    scopeTags:   choice.membership.scopeTags,
  };

  const tagged = splitsReview(getPipeline(choice.membership.program.pipelineKey));
  const tags = tagged && role === "committee" ? choice.membership.scopeTags : null;

  enterProgramContext(choice.membership.program.id, next, tags);
}
