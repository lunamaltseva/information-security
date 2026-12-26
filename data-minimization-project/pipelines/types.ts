import type { SheetType } from "../types";
import type { FormModule } from "../forms/types";
import type { ColumnSpec, MemberColumn } from "./columns";
import type { RosterChecks } from "../services/rosters";

export interface FormDefinition {
  key:            string;
  label:          string;
  order:          number;
  recurring:      boolean;
  sheetType:      SheetType | null;
  hasSubmissions: boolean;
}

export interface UpsertResult {
  rowsSynced: number;
  note:       string | null;
  owed?: {
    applicationIds: number[];
    internal: boolean;
  };
}

export interface WorkbookAttachment {
  kind:  string;
  label: string;
  resolve(applicationId: number): Promise<string | null>;
}

export interface DocumentAttachment {
  kind:  string;
  label: string;
  resolve(applicationId: number): Promise<string | null>;
}

export interface ReviewFlag {
  key:   string;
  label: string;
  tip:   string;
  tone?: "rule";
}

export interface RecordRow {
  key:      string;
  state:    "ok" | "bad" | "warn" | "none";
  conflict?: boolean;
}

export interface FlagInput {
  submittedAt: Date;
  yearOfStudy: string | null;
  aiPercent:   number | null;
  answers:     unknown;
}

export interface TagDefinition {
  key:      string;
  label:    string;
  answers:  string[];
  country?: string;
}

export interface TagScheme {
  noun:      string;
  catalogue: TagDefinition[];
  mode?:     "split" | "label";
  votes?:    "member" | "tag";
  single?:   boolean;
  cap?:      number;
}

export function splitsReview(pipeline: { tags?: TagScheme }): boolean {
  return !!pipeline.tags && (pipeline.tags.mode ?? "split") === "split";
}

export function votesByTag(pipeline: { tags?: TagScheme }): boolean {
  return splitsReview(pipeline) && pipeline.tags!.votes === "tag";
}

export interface RosterDefinition {
  key:         string;
  label:       string;
  description: string;
  defaultTab:  string;
  emailHeaders: string[];
  nameHeaders:  string[][];
  dateHeaders:  string[];
}

export interface InternalTable {
  headers: string[];
  rows:    { values: string[]; email: string; stamp: string }[];
}

export interface Pipeline {
  key: string;
  tags?: TagScheme;
  rosters?: RosterDefinition[];
  flags?: (app: FlagInput, rosters: RosterChecks, aiLikelyPercent: number) => ReviewFlag[];
  documents?: DocumentAttachment[];
  overviewAnswers?: string[];
  databaseAnswers?: string[];
  records?: (answers: Record<string, unknown>, rosters: RosterChecks) => RecordRow[];
  applicantDeadline?: {
    minutes: number;
    livesIn: (answers: Record<string, unknown>) => string | null;
    basis?: string;
  };
  internalTable?: (programId: number, zone: string) => Promise<InternalTable>;
  aiFields?: { field: string; label: string }[];
  profileFacts?: (answers: Record<string, unknown>) => { label: string; value: string; private?: boolean }[];
  forms: FormModule<object>[];
  workbooks: WorkbookAttachment[];
  tabName(sheetType: SheetType): string;
  columns(sheetType: SheetType): ColumnSpec[];
  memberColumns(headerRow: string[]): MemberColumn[];
  upsertRows(sheetType: SheetType, headerRow: string[], rows: string[][], context?: { timeZone?: string | null }): Promise<UpsertResult>;
}
