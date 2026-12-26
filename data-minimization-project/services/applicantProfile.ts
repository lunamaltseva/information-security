import { prisma } from "./prisma";

export const PROFILE_FIELDS = [
  "fullName",
  "phoneNumber",
  "whatsappNumber",
  "major",
  "yearOfStudy",
  "gender",
  "studentId",
  "citizenship",
  "preferredName",
  "departure",
  "dateOfBirth",
] as const;

export const ANSWER_OVERRIDES: Partial<Record<(typeof PROFILE_FIELDS)[number], string>> = {
  preferredName: "preferredName",
  departure:     "livesJune",
  dateOfBirth:   "dateOfBirth",
};

export const DATE_FIELDS = new Set<ProfileField>(["dateOfBirth"]);

export type ProfileField = (typeof PROFILE_FIELDS)[number];
export type ProfilePatch = Partial<Record<ProfileField, string | null>>;

const FIELD_SET = new Set<string>(PROFILE_FIELDS);

export function isProfileField(name: string): name is ProfileField {
  return FIELD_SET.has(name);
}

export function profileKey(emailAddress: string): string {
  return emailAddress.trim().toLowerCase();
}

export interface ProfileOverride {
  values:       ProfilePatch;
  editedByName: string | null;
  updatedAt:    Date;
}

export type ProfileOverlay = Map<string, ProfileOverride>;

const EMPTY_OVERLAY: ProfileOverlay = new Map();

export async function loadProfileOverlay(emails?: string[]): Promise<ProfileOverlay> {
  if (emails && emails.length === 0) return EMPTY_OVERLAY;

  const rows = await prisma.applicantProfile.findMany({
    where: emails ? { emailAddress: { in: [...new Set(emails.map(profileKey))] } } : undefined,
  });

  const overlay: ProfileOverlay = new Map();
  for (const row of rows) {
    const values: ProfilePatch = {};
    for (const field of PROFILE_FIELDS) {
      const value = row[field];
      if (value != null && value !== "") values[field] = value;
    }
    if (Object.keys(values).length === 0) continue;
    overlay.set(profileKey(row.emailAddress), {
      values,
      editedByName: row.editedByName,
      updatedAt:    row.updatedAt,
    });
  }
  return overlay;
}

export function applyProfile<T extends { emailAddress: string }>(
  overlay: ProfileOverlay,
  row: T,
): T {
  const override = overlay.get(profileKey(row.emailAddress));
  if (!override) return row;

  const out = { ...row } as Record<string, unknown>;
  for (const [field, value] of Object.entries(override.values)) {
    const answer = ANSWER_OVERRIDES[field as ProfileField];
    if (answer) {
      if (out.answers && typeof out.answers === "object" && !Array.isArray(out.answers)) {
        out.answers = { ...(out.answers as Record<string, unknown>), [answer]: value };
      }
    } else if (field in out) out[field] = value;
  }
  return out as T;
}

export function applyProfiles<T extends { emailAddress: string }>(
  overlay: ProfileOverlay,
  rows: T[],
): T[] {
  if (overlay.size === 0) return rows;
  return rows.map((row) => applyProfile(overlay, row));
}

export function overriddenFields(overlay: ProfileOverlay, emailAddress: string): ProfileField[] {
  const override = overlay.get(profileKey(emailAddress));
  if (!override) return [];
  return PROFILE_FIELDS.filter((f) => override.values[f] != null);
}

export function overrideMeta(
  overlay: ProfileOverlay,
  emailAddress: string,
): { editedByName: string | null; editedAt: string } | null {
  const override = overlay.get(profileKey(emailAddress));
  if (!override) return null;
  return { editedByName: override.editedByName, editedAt: override.updatedAt.toISOString() };
}

export interface SaveProfileResult {
  overriddenFields: ProfileField[];
  editedByName:     string | null;
  editedAt:         string | null;
}

export async function saveProfile(
  programId: number,
  emailAddress: string,
  patch: ProfilePatch,
  editor: { id: number; name: string | null },
): Promise<SaveProfileResult> {
  const key = profileKey(emailAddress);

  const existing = await prisma.applicantProfile.findFirst({
    where: { programId, emailAddress: key },
  });

  const merged: Record<ProfileField, string | null> = {} as Record<ProfileField, string | null>;
  for (const field of PROFILE_FIELDS) {
    const incoming = field in patch ? patch[field] : undefined;
    const value = incoming === undefined
      ? (existing?.[field] ?? null)
      : (incoming?.trim() || null);
    merged[field] = value;
  }

  const anyOverride = PROFILE_FIELDS.some((f) => merged[f] != null);

  if (!anyOverride) {
    if (existing) await prisma.applicantProfile.delete({ where: { id: existing.id } });
    return { overriddenFields: [], editedByName: null, editedAt: null };
  }

  const row = await prisma.applicantProfile.upsert({
    where:  { programId_emailAddress: { programId, emailAddress: key } },
    create: {
      programId, emailAddress: key, ...merged,
      editedById: editor.id, editedByName: editor.name,
    },
    update: { ...merged, editedById: editor.id, editedByName: editor.name },
  });

  return {
    overriddenFields: PROFILE_FIELDS.filter((f) => row[f] != null),
    editedByName:     row.editedByName,
    editedAt:         row.updatedAt.toISOString(),
  };
}
