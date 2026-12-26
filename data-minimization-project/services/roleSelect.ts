import { MEMBERSHIP_ROLES, USER_ROLES, type MembershipRole, type UserRole } from "../types";

export const COORDINATOR_GRANTS = ["coordinator", "both"] as const;
export const COMMITTEE_GRANTS = ["committee", "both"] as const;

export function asMembershipRole(raw: string): MembershipRole {
  return (MEMBERSHIP_ROLES as readonly string[]).includes(raw)
    ? (raw as MembershipRole)
    : "committee";
}

export function rolesGrantedBy(granted: MembershipRole): UserRole[] {
  return granted === "both" ? ["coordinator", "committee"] : [granted];
}

export function grantsRole(granted: MembershipRole, role: UserRole): boolean {
  return rolesGrantedBy(granted).includes(role);
}

export function chooseRole(
  granted: MembershipRole,
  requested: string | null | undefined,
): UserRole {
  const want = requested?.trim().toLowerCase();
  if (want && (USER_ROLES as readonly string[]).includes(want)
      && grantsRole(granted, want as UserRole)) {
    return want as UserRole;
  }
  return granted === "committee" ? "committee" : "coordinator";
}
