import { inflateSync } from "node:zlib";
import type { ProgramDesign } from "@prisma/client";
import { prisma } from "./prisma";
import { LOGO_SRC } from "./emailBlocks";
import { UploadRejected, assetExists, deleteUpload, readUpload, resolveAssetPath, writeUpload } from "./uploads";
import type { MailAttachment } from "./ses";

export const LOGO_VIEWS = ["square", "circle"] as const;
export type LogoView = (typeof LOGO_VIEWS)[number];

export const MAX_LOGO_BYTES = 1024 * 1024;
const MIN_SIDE = 128;
const MAX_SIDE = 1024;
export const ZOOM = { min: 50, max: 100 };

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const KEEP = new Set(["IHDR", "PLTE", "tRNS", "sRGB", "gAMA", "IDAT", "IEND"]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

const broken = () => new UploadRejected("That file is not a readable PNG.");

export function cleanPng(file: Buffer): Buffer {
  if (file.length > MAX_LOGO_BYTES) throw new UploadRejected("The logo must be under 1 MB.");
  if (file.length < 57 || !file.subarray(0, 8).equals(SIGNATURE)) throw new UploadRejected("The logo must be a PNG file.");

  const kept: Buffer[] = [SIGNATURE];
  const pixels: Buffer[] = [];
  let header: Buffer | null = null;
  let ended = false;
  for (let at = 8; at + 12 <= file.length && !ended;) {
    const length = file.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > file.length) throw broken();
    const type = file.toString("latin1", at + 4, at + 8);
    const data = file.subarray(at + 8, at + 8 + length);
    if (crc32(file.subarray(at + 4, at + 8 + length)) !== file.readUInt32BE(end - 4)) throw broken();
    if (!header && type !== "IHDR") throw broken();
    if (type === "IHDR") {
      if (header || length !== 13) throw broken();
      header = data;
    }
    if (type === "IDAT") pixels.push(data);
    if (type === "IEND") ended = true;
    if (KEEP.has(type)) kept.push(file.subarray(at, end));
    at = end;
  }
  if (!header || !ended || !pixels.length) throw broken();

  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  if (width !== height) throw new UploadRejected("The logo must be square.");
  if (width < MIN_SIDE || width > MAX_SIDE) throw new UploadRejected(`The logo must be ${MIN_SIDE} to ${MAX_SIDE} pixels a side.`);
  const channels = CHANNELS[header[9]];
  if (!channels || ![1, 2, 4, 8, 16].includes(header[8]) || header[12] !== 0) throw broken();

  const expected = height * (1 + Math.ceil((width * channels * header[8]) / 8));
  try {
    if (inflateSync(Buffer.concat(pixels), { maxOutputLength: expected }).length !== expected) throw broken();
  } catch {
    throw broken();
  }
  return Buffer.concat(kept);
}

const stored = (d: Pick<ProgramDesign, "logoFile" | "logoCircleFile">) =>
  [d.logoFile, d.logoCircleFile].filter((f): f is string => !!f);

async function replaceLogo(programId: number, data: Pick<ProgramDesign, "logoFile" | "logoCircleFile" | "logoZoom">): Promise<ProgramDesign> {
  const [before, next] = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "program_design" WHERE "programId" = ${programId} FOR UPDATE`;
    const row = await tx.programDesign.findUniqueOrThrow({ where: { programId } });
    return [row, await tx.programDesign.update({ where: { programId }, data })] as const;
  });
  await Promise.all(stored(before).map(deleteUpload));
  return next;
}

export async function saveLogo(design: ProgramDesign, files: Record<LogoView, Buffer>, zoom: number): Promise<ProgramDesign> {
  const square = cleanPng(files.square);
  const circle = cleanPng(files.circle);
  const logoFile = await writeUpload(square, ".png");
  const logoCircleFile = await writeUpload(circle, ".png");
  try {
    return await replaceLogo(design.programId, { logoFile, logoCircleFile, logoZoom: zoom });
  } catch (e) {
    await Promise.all([logoFile, logoCircleFile].map(deleteUpload));
    throw e;
  }
}

export const removeLogo = (design: ProgramDesign): Promise<ProgramDesign> =>
  replaceLogo(design.programId, { logoFile: null, logoCircleFile: null, logoZoom: null });

export function logoInfo(design: ProgramDesign): { version: string; zoom: number } | null {
  if (!design.logoFile || !design.logoCircleFile) return null;
  return { version: design.logoCircleFile.slice(0, 8), zoom: design.logoZoom ?? 70 };
}

export async function readLogo(design: ProgramDesign, view: LogoView): Promise<Buffer | null> {
  const name = view === "circle" ? design.logoCircleFile : design.logoFile;
  return name && await assetExists(name) ? readUpload(name) : null;
}

export async function emailLogoOf(design: ProgramDesign): Promise<string | null> {
  const name = design.logoCircleFile;
  return name && await assetExists(name) ? resolveAssetPath(name) : null;
}

export function logoAttachment(path: string): MailAttachment {
  return { filename: "logo.png", contentType: "image/png", path, cid: LOGO_SRC.slice(4) };
}

export async function withPreviewLogo(html: string, design: ProgramDesign): Promise<string> {
  if (!html.includes(LOGO_SRC)) return html;
  const png = await readLogo(design, "circle");
  return html.split(LOGO_SRC).join(png ? `data:image/png;base64,${png.toString("base64")}` : "");
}
