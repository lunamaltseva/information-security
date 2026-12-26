import { parseSheetTimestamp, readRow, resolveHeaders, type ColumnSpec } from "../../pipelines/columns";
import { splitChoices } from "../../pipelines/answers";
import { textOrNull } from "../../services/format";
import { defineForm } from "../define";
import { findSubmissions, toSubmission } from "../store";
import type { PrepareContext, Submission, SubmissionBase } from "../types";

export const ONBOARDING_AREAS = [
  "Monthly Civic Engagement Workshops",
  "Global Engagement Fellows Annual Magazine",
  "Civic Engagement Podcast",
  "Marketing & Communication Outreach",
  "Weekly Wellbeing Articles",
  "Youth Leadership Mentoring Program",
  "Alumni Engagement",
  "English and Mindfulness Tutoring Program for Students in Afghanistan",
];

export const ONBOARDING_COLUMNS: ColumnSpec[] = [
  { field: "submittedAt",        headers: ["Timestamp"], parse: "date" },
  { field: "emailAddress",       headers: ["Email", "Email Address"], parse: "text" },
  { field: "institutionalEmail", headers: ["Institutional Email"], parse: "text" },
  { field: "preferredName",      headers: ["Preferred Name"], parse: "text" },
  { field: "standing",           headers: ["Are you a New or a Continuing Global Fellow?"], parse: "text" },
  { field: "timezoneAnswer",     headers: ["Timezone"], parse: "text" },
  { field: "interests",          headers: ["Which aspects of the Global Engagement Fellowship Program are you interested in?"], parse: "text" },
  { field: "priority",           headers: ["Keeping in mind your professional competencies, which aspects of the program would you like to be given priority in being assigned?"], parse: "text" },
  { field: "fullName",           headers: ["Full Name"], parse: "text" },
  { field: "institution",        headers: ["Home Institution"], parse: "text" },
  { field: "bio",                headers: ["Bio"], parse: "text" },
  { field: "photoUrl",           headers: ["Your Photo"], parse: "text" },
  { field: "contactEmail",       headers: ["Contact Email"], parse: "text" },
];

const ZONE_BY_ABBR: [RegExp, string][] = [
  [/\bCST\b|\bCDT\b|Tuskegee/i,           "America/Chicago"],
  [/\bEST\b|\bEDT\b|Bard Ann/i,           "America/New_York"],
  [/\bCOT\b|los Andes/i,                  "America/Bogota"],
  [/\bGMT\b|Ashesi/i,                     "Africa/Accra"],
  [/\bCET\b|\bCEST\b|Bard Berlin|\bCEU\b/i, "Europe/Berlin"],
  [/\bEET\b|\bEEST\b|\bAUBG\b/i,          "Europe/Sofia"],
  [/\bSAST\b|WITS/i,                      "Africa/Johannesburg"],
  [/\bEAT\b|HUBS/i,                       "Africa/Nairobi"],
  [/\bAFT\b|AUAF/i,                       "Asia/Kabul"],
  [/\bKGT\b|AUCA/i,                       "Asia/Bishkek"],
  [/\bBST\b|BRAC/i,                       "Asia/Dhaka"],
  [/\bMMT\b|Parami/i,                     "Asia/Yangon"],
];

export function zoneFromAnswer(answer: string | null | undefined): string | null {
  const raw = (answer ?? "").trim();
  if (!raw) return null;
  for (const [re, zone] of ZONE_BY_ABBR) if (re.test(raw)) return zone;

  if (/^[A-Za-z]+\/[A-Za-z_]+(\/[A-Za-z_]+)?$/.test(raw) && validZone(raw)) return raw;

  const m = /(?:UTC|GMT)?\s*([+-−])\s*(\d{1,2})(?::?(\d{2}))?/i.exec(raw);
  if (m) {
    const sign = m[1] === "+" ? 1 : -1;
    const hours = Number(m[2]);
    const minutes = Number(m[3] ?? 0);
    if (minutes === 0 && hours <= 14) return hours === 0 ? "Etc/GMT" : `Etc/GMT${sign > 0 ? "-" : "+"}${hours}`;
  }
  if (/^(UTC|GMT)\s*(0|\+0|-0)?$/i.test(raw)) return "Etc/GMT";
  return null;
}

export function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export interface OnboardingAnswers {
  institutionalEmail: string | null;
  preferredName:      string | null;
  standing:           "new" | "returning" | null;
  timezoneAnswer:     string | null;
  timezone:           string | null;
  interests:          string[];
  interestsOther:     string | null;
  priority:           string | null;
  fullName:           string | null;
  institution:        string | null;
  bio:                string | null;
  photoUrl:           string | null;
  contactEmail:       string | null;
  responses:          [string, string][];
}

const NOT_ANSWERS = new Set(["timestamp", "score"]);

function prepare(data: Record<string, unknown>, { row, headerRow }: PrepareContext) {
  const { picked, other } = splitChoices(textOrNull(data.interests), ONBOARDING_AREAS);
  const standingRaw = textOrNull(data.standing)?.toLowerCase() ?? "";
  const tz = textOrNull(data.timezoneAnswer);

  const responses: [string, string][] = [];
  headerRow.forEach((header, i) => {
    const h = (header ?? "").trim();
    const v = (row[i] ?? "").trim();
    if (!h || !v || NOT_ANSWERS.has(h.toLowerCase())) return;
    responses.push([h, v]);
  });

  const answers: OnboardingAnswers = {
    institutionalEmail: textOrNull(data.institutionalEmail)?.toLowerCase() ?? null,
    preferredName:      textOrNull(data.preferredName),
    standing:           standingRaw.startsWith("new") ? "new" : /return|continu/.test(standingRaw) ? "returning" : null,
    timezoneAnswer:     tz,
    timezone:           zoneFromAnswer(tz),
    interests:          picked,
    interestsOther:     other,
    priority:           textOrNull(data.priority),
    fullName:           textOrNull(data.fullName),
    institution:        textOrNull(data.institution),
    bio:                textOrNull(data.bio),
    photoUrl:           textOrNull(data.photoUrl),
    contactEmail:       textOrNull(data.contactEmail)?.toLowerCase() ?? null,
    responses,
  };
  return { emailAddress: textOrNull(data.emailAddress)?.toLowerCase(), answers };
}

export const onboardingForm = defineForm<OnboardingAnswers>({
  key: "onboarding", label: "On-boarding", color: "#0f766e", order: 1, recurring: false,
  tab: "On-boarding Responses",
  columns: ONBOARDING_COLUMNS,
  roles: {},
  stage: null,
  keep: "respondent",
  required: ["submittedAt", "emailAddress", "preferredName", "standing", "timezoneAnswer", "interests", "priority"],
  logsArrivals: false,
  prepare,
});

export interface FellowState {
  assignedAreas:   string[];
  status:          string;
  statusChangedAt: Date | null;
  statusChangedBy: string | null;
  isFellow:        boolean | null;
  isFellowAt:      Date | null;
  isFellowBy:      string | null;
}

export type OnboardingResponse = SubmissionBase & Omit<OnboardingAnswers, "responses"> & FellowState & {
  answers: [string, string][];
};

const dateOr = (v: unknown): Date | null => (v instanceof Date ? v : typeof v === "string" && v ? new Date(v) : null);
const textOf = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function onboardingOf(s: Submission<OnboardingAnswers>): OnboardingResponse {
  const { responses, state, ...rest } = s;
  return {
    ...rest,
    state,
    interests:       Array.isArray(rest.interests) ? rest.interests : [],
    answers:         Array.isArray(responses) ? responses.filter(
      (p): p is [string, string] => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string") : [],
    assignedAreas:   Array.isArray(state.assignedAreas) ? state.assignedAreas.filter((a): a is string => typeof a === "string") : [],
    status:          textOf(state.status) ?? "contributing",
    statusChangedAt: dateOr(state.statusChangedAt),
    statusChangedBy: textOf(state.statusChangedBy),
    isFellow:        typeof state.isFellow === "boolean" ? state.isFellow : null,
    isFellowAt:      dateOr(state.isFellowAt),
    isFellowBy:      textOf(state.isFellowBy),
  };
}

export async function findOnboarding(where: Parameters<typeof findSubmissions>[1] = {}): Promise<OnboardingResponse[]> {
  return (await findSubmissions(onboardingForm, where)).map(onboardingOf);
}

export const onboardingRow = (row: Parameters<typeof toSubmission>[0]) => onboardingOf(toSubmission<OnboardingAnswers>(row));

export function parseOnboardingRow(row: string[], headerRow: string[], timeZone?: string | null) {
  const map = resolveHeaders(headerRow, ONBOARDING_COLUMNS);
  const data = readRow(row, map, ONBOARDING_COLUMNS);
  if (timeZone) {
    const at = map.byField.get("submittedAt")?.indices.map((i) => parseSheetTimestamp(row[i], timeZone)).find(Boolean);
    if (at) data.submittedAt = at;
  }
  const submittedAt = data.submittedAt instanceof Date ? data.submittedAt : null;
  const { emailAddress, answers } = prepare(data, { row, headerRow, map });
  return emailAddress && submittedAt ? { emailAddress, submittedAt, ...answers } : null;
}
