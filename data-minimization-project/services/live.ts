import type { Response } from "express";

export type LiveKind =
  | "review"
  | "vote"
  | "comment"
  | "tags"
  | "ai"
  | "applicant"
  | "sync"
  | "fellow"
  | "presence";

export interface LiveEvent {
  kind:           LiveKind;
  applicationId?: number;
  actorId?:       number;
  tab?:           string;
}

interface Connection {
  userId: number;
  res:    Pick<Response, "write"> & Partial<Pick<Response, "end">>;
}

const HEARTBEAT_MS = 25_000;

const MAX_STREAMS_PER_USER = 30;

const byProgram = new Map<number, Set<Connection>>();

function send(conn: Connection, event: LiveEvent): void {
  try {
    conn.res.write(`data: ${JSON.stringify(event)}\n\n`);
  } catch {
  }
}

export function publish(programId: number, event: LiveEvent): void {
  for (const conn of byProgram.get(programId) ?? []) send(conn, event);
}

export function connect(programId: number, userId: number, res: Connection["res"]): () => void {
  const conn: Connection = { userId, res };
  let set = byProgram.get(programId);
  if (!set) byProgram.set(programId, (set = new Set()));
  const wasOnline = onlineUserIds(programId).has(userId);
  set.add(conn);
  if (!wasOnline) publish(programId, { kind: "presence", actorId: userId });
  return () => {
    const current = byProgram.get(programId);
    if (!current?.delete(conn)) return;
    if (current.size === 0) byProgram.delete(programId);
    if (!onlineUserIds(programId).has(userId)) publish(programId, { kind: "presence", actorId: userId });
  };
}

export function onlineUserIds(programId: number): Set<number> {
  return new Set([...(byProgram.get(programId) ?? [])].map((c) => c.userId));
}

export function onlineAnywhere(): Set<number> {
  return new Set([...byProgram.values()].flatMap((set) => [...set].map((c) => c.userId)));
}

const streamsOf = (userId: number): Connection[] =>
  [...byProgram.values()].flatMap((set) => [...set].filter((c) => c.userId === userId));

export function dropStreams(userId: number, programId?: number): void {
  for (const conn of programId === undefined ? streamsOf(userId) : [...(byProgram.get(programId) ?? [])]) {
    if (conn.userId === userId) conn.res.end?.();
  }
}

export function serveStream(programId: number, userId: number, req: { on(ev: "close", fn: () => void): unknown }, res: Response): void {
  if (streamsOf(userId).length >= MAX_STREAMS_PER_USER) {
    res.status(429).json({ error: "Too many open tabs. Close some and reload." });
    return;
  }
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  res.write("retry: 2000\n\n");

  const disconnect = connect(programId, userId, res);
  const beat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
  req.on("close", () => {
    clearInterval(beat);
    disconnect();
  });
}

export function notify(
  req: { program?: { id: number }; user?: { id: number }; header(name: string): string | undefined },
  kind: LiveKind,
  applicationId?: number,
): void {
  if (!req.program) return;
  const tab = req.header("X-Live-Tab");
  publish(req.program.id, {
    kind, applicationId, actorId: req.user?.id,
    tab: tab && /^[a-z0-9]{1,16}$/.test(tab) ? tab : undefined,
  });
}
