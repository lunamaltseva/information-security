import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { getUserById, touchLastSeen } from "../services/users";
import { jwtSecret } from "../services/jwt";
import { USER_ROLES, type UserRole } from "../types";

interface TokenPayload {
  sub:   string;
  email: string;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorised" });
    return;
  }

  const token = header.slice(7);

  let payload: TokenPayload;
  try {
    payload = jwt.verify(token, jwtSecret(), { algorithms: ["HS256"] }) as TokenPayload;
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  const id = Number(payload.sub);
  if (!Number.isFinite(id)) {
    res.status(401).json({ error: "Malformed token" });
    return;
  }

  const user = await getUserById(id);
  if (!user) {
    res.status(401).json({ error: "Account no longer exists" });
    return;
  }

  touchLastSeen(user.id);

  req.session = user;
  next();
}

export function requireRole(...allowed: UserRole[]) {
  const allowedSet = new Set<string>(allowed.length ? allowed : USER_ROLES.slice());
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorised" });
      return;
    }
    if (!allowedSet.has(req.user.role)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  };
}
