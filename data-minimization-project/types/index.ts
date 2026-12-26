export const VOTE_SOURCE_APP = "artemis";

export type SheetType = string;

export const USER_ROLES = ["coordinator", "committee"] as const;
export type UserRole = typeof USER_ROLES[number];

export const MEMBERSHIP_ROLES = ["coordinator", "committee", "both"] as const;
export type MembershipRole = typeof MEMBERSHIP_ROLES[number];

export interface SessionUser {
  id:            number;
  email:         string;
  username:      string | null;
  fullName:      string | null;
  committeeKey:  string | null;
  lastProgramId: number | null;
  welcomeSeen:   boolean;
}

export interface AuthedUser extends SessionUser {
  role: UserRole;
  grantedRole: MembershipRole;
  scopeTags: string[];
}

export interface ActiveProgram {
  id:           number;
  key:          string;
  name:         string;
  pipelineKey:  string;
  organization: string | null;

  aiFlagPercent:   number;
  aiLikelyPercent: number;
  budgetCap:       number | null;
  budgetCurrency:  string;

  dateFormat:      string;

  lastExportAt:    Date | null;
}

declare global {
  namespace Express {
    interface Request {
      session?: SessionUser;
      user?:    AuthedUser;
      program?: ActiveProgram;
    }
  }
}

export interface PaginatedQuery {
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ApplicationFilters extends PaginatedQuery {
  verdict?: string;
  emailAddress?: string;
  projectName?: string;
  thematicPremise?: string;
}

