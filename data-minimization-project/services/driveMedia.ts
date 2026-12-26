import { getDriveAccessToken, getDriveClient, extractDriveFileId } from "./budgetWorkbook";
import { UPLOAD_NOT_SHARED, driveError } from "./driveErrors";

export interface DriveMedia {
  buffer:   Buffer;
  mimeType: string;
  name:     string;
}

const THUMBNAIL_SIZES = new Set(["w400", "w900", "w1600"]);

export function normaliseThumbnailSize(raw: string | undefined): string {
  return raw && THUMBNAIL_SIZES.has(raw) ? raw : "w900";
}

export async function fetchDriveMedia(
  fileId: string,
  size?: string,
): Promise<DriveMedia> {
  const drive = await getDriveClient();

  let mimeType = "";
  let name = "";
  let thumbnailLink: string | null = null;
  try {
    const meta = await drive.files.get({
      fileId,
      fields: "id,name,mimeType,thumbnailLink",
    });
    mimeType      = meta.data.mimeType ?? "";
    name          = meta.data.name ?? fileId;
    thumbnailLink = meta.data.thumbnailLink ?? null;
  } catch (e) {
    throw driveError(e, UPLOAD_NOT_SHARED);
  }

  if (size && thumbnailLink) {
    const sized = thumbnailLink.replace(/=s\d+(-[a-z]+)?$/i, `=${size.replace(/^w/, "s")}`);
    try {
      const token = await getDriveAccessToken();
      const res = await fetch(sized, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        return {
          buffer:   Buffer.from(await res.arrayBuffer()),
          mimeType: res.headers.get("content-type") ?? "image/jpeg",
          name,
        };
      }
    } catch {
    }
  }

  const response = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "arraybuffer" },
  );
  return {
    buffer: Buffer.from(response.data as ArrayBuffer),
    mimeType: mimeType || "application/octet-stream",
    name,
  };
}

export { extractDriveFileId };
