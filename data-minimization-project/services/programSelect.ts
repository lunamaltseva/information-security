import type { Membership } from "./programs";

export type ProgramChoice =
  | { ok: true; membership: Membership }
  | { ok: false; reason: "no-access"; requestedKey: string }
  | { ok: false; reason: "no-programs" };

export function chooseProgram(
  memberships: Membership[],
  requestedKey: string | null | undefined,
  lastProgramId: number | null,
): ProgramChoice {
  if (memberships.length === 0) return { ok: false, reason: "no-programs" };

  const key = requestedKey?.trim().toLowerCase();
  if (key) {
    const requested = memberships.find((m) => m.program.key === key);
    return requested
      ? { ok: true, membership: requested }
      : { ok: false, reason: "no-access", requestedKey: key };
  }

  const last = memberships.find((m) => m.program.id === lastProgramId);
  return { ok: true, membership: last ?? memberships[0] };
}
