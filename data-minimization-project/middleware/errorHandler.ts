import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { describeSchemaDrift } from "../services/schemaCheck";

export function clientFault(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === "number" && status >= 400 && status < 500) return status;
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2033" || err.code === "P2000" || err.code === "P2020") return 400;
  }
  const text = err instanceof Error && err.name.startsWith("PrismaClient") ? err.message : "";
  if (/invalid byte sequence for encoding|Unable to fit (integer )?value|Provided Date object is invalid/.test(text)) return 400;
  return null;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const fault = clientFault(err);
  if (fault !== null && !res.headersSent) {
    res.status(fault).json({ error: fault === 413 ? "That request is too large." : "That request could not be read." });
    return;
  }

  const id = Math.random().toString(36).slice(2, 10);

  const drift = describeSchemaDrift(err);
  if (drift) console.error(`[error ${id}] ${req.method} ${req.originalUrl}\n[schema] ${drift}`);
  else console.error(`[error ${id}] ${req.method} ${req.originalUrl}`, err);

  if (res.headersSent) {
    _next(err);
    return;
  }

  res.status(500).json({
    error: "Something went wrong on the server.",
    reference: id,
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: `No such endpoint: ${req.method} ${req.path}` });
}
