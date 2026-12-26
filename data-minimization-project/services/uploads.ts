import crypto from "crypto";
import fs from "fs/promises";
import path from "path";

export const UPLOAD_ROOT = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(__dirname, "../../uploads/email-assets");

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_TEMPLATE_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_TEMPLATE = 3;

interface AllowedType {
  mime: string;
  ext:  string;
  magic: Buffer[];
  label: string;
  article: string;
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const ALLOWED: AllowedType[] = [
  {
    mime: XLSX_MIME,
    ext: ".xlsx",
    magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])],
    label: "Excel workbook",
    article: "An",
  },
  {
    mime: "application/pdf",
    ext: ".pdf",
    magic: [Buffer.from("%PDF-", "latin1")],
    label: "PDF",
    article: "A",
  },
];

export const ALLOWED_MIME_TYPES = ALLOWED.map((a) => a.mime);

export class UploadRejected extends Error {}

export function sanitiseOriginalName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "file";
  const cleaned = base
    .replace(/[\r\n\0]/g, "")
    .replace(/["\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "file").slice(0, 200);
}

function matchType(declaredMime: string, originalName: string, buffer: Buffer): AllowedType {
  const entry = ALLOWED.find((a) => a.mime === declaredMime);
  if (!entry) {
    throw new UploadRejected("Only .xlsx workbooks and .pdf files can be attached.");
  }
  if (path.extname(originalName).toLowerCase() !== entry.ext) {
    throw new UploadRejected(`${entry.article} ${entry.label} must have a ${entry.ext} extension.`);
  }
  const looksRight = entry.magic.some(
    (m) => buffer.length >= m.length && buffer.subarray(0, m.length).equals(m),
  );
  if (!looksRight) {
    throw new UploadRejected(`That file is not a real ${entry.label}.`);
  }
  return entry;
}

export interface StoredUpload {
  originalName: string;
  storedName:   string;
  mimeType:     string;
  byteSize:     number;
  sha256:       string;
}

export async function storeUpload(
  file: { originalname: string; mimetype: string; buffer: Buffer },
): Promise<StoredUpload> {
  if (file.buffer.length === 0) throw new UploadRejected("That file is empty.");
  if (file.buffer.length > MAX_UPLOAD_BYTES) {
    throw new UploadRejected(`Files must be under ${Math.floor(MAX_UPLOAD_BYTES / 1024 / 1024)}MB.`);
  }

  const originalName = sanitiseOriginalName(file.originalname);
  const type = matchType(file.mimetype, originalName, file.buffer);

  const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");
  const storedName = await writeUpload(file.buffer, type.ext);

  return { originalName, storedName, mimeType: type.mime, byteSize: file.buffer.length, sha256 };
}

export async function writeUpload(bytes: Buffer, ext: string): Promise<string> {
  const storedName = `${crypto.randomUUID()}${ext}`;
  await fs.mkdir(UPLOAD_ROOT, { recursive: true });
  await fs.writeFile(path.join(UPLOAD_ROOT, storedName), bytes, { flag: "wx", mode: 0o640 });
  return storedName;
}

export const readUpload = (storedName: string): Promise<Buffer> => fs.readFile(resolveAssetPath(storedName));

export function resolveAssetPath(storedName: string): string {
  const full = path.resolve(UPLOAD_ROOT, storedName);
  const root = path.resolve(UPLOAD_ROOT);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new UploadRejected("Invalid asset path.");
  }
  return full;
}

export async function assetExists(storedName: string): Promise<boolean> {
  try {
    await fs.access(resolveAssetPath(storedName));
    return true;
  } catch {
    return false;
  }
}

export async function deleteUpload(storedName: string): Promise<void> {
  try {
    await fs.unlink(resolveAssetPath(storedName));
  } catch {
  }
}

export function contentDisposition(originalName: string): string {
  const ascii = originalName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(originalName)}`;
}

export function safeUploadType(mimeType: string): string {
  const type = mimeType.split(";")[0].trim().toLowerCase();
  const inert = /^(image|video|audio)\//.test(type) && type !== "image/svg+xml";
  const document = type === "application/pdf" || type.startsWith("application/vnd.openxmlformats-officedocument.")
    || type === "application/msword";
  return inert || document ? type : "application/octet-stream";
}
