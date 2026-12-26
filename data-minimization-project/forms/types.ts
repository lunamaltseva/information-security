import type { ColumnSpec, HeaderMap } from "../pipelines/columns";
import type { FormDefinition } from "../pipelines/types";
import type { SheetType } from "../types";

export type FormStage = "starts" | "progress" | "completes";

export type FormRole = "projectName" | "startDate" | "endDate" | "attachment";

export type FormKeeping = "response" | "respondent";

export interface PrepareContext {
  row:       string[];
  headerRow: string[];
  map:       HeaderMap;
}

export interface FormModule<A extends object = Record<string, unknown>> extends FormDefinition {
  key:       SheetType;
  sheetType: SheetType;
  color:     string;
  tab:       string;
  columns:   ColumnSpec[];
  roles:     Partial<Record<FormRole, string>>;
  stage:     FormStage | null;
  keep:      FormKeeping;
  required?: string[];
  logsArrivals: boolean;
  prepare?: (data: Record<string, unknown>, ctx: PrepareContext) => { emailAddress?: string; answers: A };
  readonly __answers?: A;
}

export interface SubmissionBase {
  id:             number;
  formKey:        string;
  emailAddress:   string;
  submittedAt:    Date;
  sheetTimestamp: Date | null;
  stampSyncedAt:  Date;
  applicationId:  number | null;
  createdAt:      Date;
  updatedAt:      Date;
  state:          Record<string, unknown>;
}

export type Submission<A extends object = Record<string, unknown>> = SubmissionBase & A;

export type AnswersOf<F> = F extends FormModule<infer A> ? A : never;
