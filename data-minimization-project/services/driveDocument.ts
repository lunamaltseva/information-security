import { getDriveClient, extractDriveFileId } from "./budgetWorkbook";
import { MAX_DRIVE_BYTES, MAX_DRIVE_MB, UPLOAD_NOT_SHARED, driveError } from "./driveErrors";

const GOOGLE_DOC = "application/vnd.google-apps.document";
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PDF = "application/pdf";

const RENDERED = new Set([PDF, DOCX]);

export interface DriveDocument {
  buffer:   Buffer;
  mimeType: string;
  name:     string;
  renders:  boolean;
}

const explain = (e: unknown) => driveError(e, UPLOAD_NOT_SHARED);

export async function fetchDriveDocument(url: string): Promise<DriveDocument> {
  const fileId = extractDriveFileId(url);
  if (!fileId) throw new Error("That link is not a Google Drive file");
  const drive = await getDriveClient();

  let mimeType = "";
  let name = fileId;
  let size = 0;
  try {
    const meta = await drive.files.get({ fileId, fields: "id,name,mimeType,size" });
    mimeType = meta.data.mimeType ?? "";
    name     = meta.data.name ?? fileId;
    size     = Number(meta.data.size ?? 0);
  } catch (e) {
    throw explain(e);
  }
  if (size > MAX_DRIVE_BYTES) throw new Error(`${name} is ${Math.round(size / 1048576)} MB, over the ${MAX_DRIVE_MB} MB Artemis will preview`);

  try {
    if (mimeType === GOOGLE_DOC) {
      const res = await drive.files.export({ fileId, mimeType: PDF }, { responseType: "arraybuffer" });
      return { buffer: Buffer.from(res.data as ArrayBuffer), mimeType: PDF, name: `${name}.pdf`, renders: true };
    }
    const res = await drive.files.get({ fileId, alt: "media" }, { responseType: "arraybuffer" });
    const buffer = Buffer.from(res.data as ArrayBuffer);
    const type = mimeType || (/\.docx$/i.test(name) ? DOCX : /\.pdf$/i.test(name) ? PDF : "application/octet-stream");
    return { buffer, mimeType: type, name, renders: RENDERED.has(type) };
  } catch (e) {
    throw explain(e);
  }
}
