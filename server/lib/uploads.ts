import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { appConfig } from "@/config/app";

const UPLOADS_ROOT = process.env.UPLOAD_DIR?.trim()
  ? path.resolve(process.env.UPLOAD_DIR.trim())
  : path.resolve(process.cwd(), ".orcha", "uploads");
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
let lastSweepAt = 0;

async function sweepExpiredUploads() {
  const now = Date.now();
  if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
  lastSweepAt = now;
  try {
    const visitorDirs = await readdir(UPLOADS_ROOT, { withFileTypes: true });
    for (const dirEntry of visitorDirs) {
      if (!dirEntry.isDirectory()) continue;
      const dirPath = path.join(UPLOADS_ROOT, dirEntry.name);
      const files = await readdir(dirPath, { withFileTypes: true });
      for (const fileEntry of files) {
        if (!fileEntry.isFile()) continue;
        const fullPath = path.join(dirPath, fileEntry.name);
        const info = await stat(fullPath).catch(() => null);
        if (info && now - info.mtimeMs > UPLOAD_TTL_MS) {
          await rm(fullPath, { force: true }).catch(() => {});
        }
      }
      const remaining = await readdir(dirPath).catch(() => ["keep"]);
      if (remaining.length === 0) {
        await rm(dirPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    // Ignore sweep errors when uploads directory does not exist yet
  }
}
const FILE_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

const EXT_TO_MIME: Record<string, string> = {
  ".csv": "text/csv",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".tsv": "text/tab-separated-values",
  ".txt": "text/plain",
  ".webp": "image/webp",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xml": "application/xml",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
};

const MIME_TO_EXT = Object.fromEntries(
  Object.entries(EXT_TO_MIME).map(([extension, mimeType]) => [mimeType, extension]),
);

export type StoredUpload = {
  id: string;
  visitorId: string;
  name: string;
  mimeType: string;
  fileName: string;
  size: number;
};

export class UploadError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function visitorDirectory(visitorId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(visitorId)) {
    throw new UploadError("Invalid visitor session.");
  }
  return path.join(UPLOADS_ROOT, visitorId);
}

function sanitizeName(name: string) {
  return path.basename(name || "attachment").replace(/[\r\n\0]/g, "").slice(0, 180);
}

function resolveFileType(file: File) {
  const extension = path.extname(file.name).toLowerCase();
  const declaredMime = file.type.trim().toLowerCase().split(";")[0];
  if (extension && EXT_TO_MIME[extension]) {
    return { extension, mimeType: EXT_TO_MIME[extension] };
  }
  if (declaredMime && MIME_TO_EXT[declaredMime]) {
    return { extension: MIME_TO_EXT[declaredMime], mimeType: declaredMime };
  }
  throw new UploadError(
    `Unsupported file type. Use images, PDF, TXT, Markdown, CSV, JSON, Word, or Excel files.`,
  );
}

export async function saveVisitorUpload(visitorId: string, file: File): Promise<StoredUpload> {
  if (!appConfig.allowFileUploads) throw new UploadError("File uploads are disabled.", 403);
  if (file.size <= 0) throw new UploadError("Cannot upload an empty file.");
  if (file.size > appConfig.maxFileSizeMb * 1024 * 1024) {
    throw new UploadError(`Files must be ${appConfig.maxFileSizeMb} MB or smaller.`);
  }

  const { extension, mimeType } = resolveFileType(file);
  const id = randomUUID().replaceAll("-", "");
  const originalName = sanitizeName(file.name);
  const fileName = `${id}-${originalName || `attachment${extension}`}`;
  const directory = visitorDirectory(visitorId);
  const bytes = Buffer.from(await file.arrayBuffer());
  const metadata: StoredUpload = {
    id,
    visitorId,
    name: originalName,
    mimeType,
    fileName,
    size: bytes.byteLength,
  };

  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(path.join(directory, fileName), bytes),
    writeFile(path.join(directory, `${id}.meta.json`), JSON.stringify(metadata), "utf8"),
  ]);
  void sweepExpiredUploads();
  return metadata;
}

export async function resolveVisitorUpload(visitorId: string, fileId: string) {
  if (!FILE_ID_PATTERN.test(fileId)) throw new UploadError("Invalid attachment ID.");
  const directory = visitorDirectory(visitorId);
  let metadata: StoredUpload;
  try {
    metadata = JSON.parse(
      await readFile(path.join(directory, `${fileId}.meta.json`), "utf8"),
    ) as StoredUpload;
  } catch {
    throw new UploadError("Attachment not found.", 404);
  }
  if (metadata.visitorId !== visitorId) throw new UploadError("Attachment not found.", 404);

  const filePath = path.join(directory, path.basename(metadata.fileName));
  try {
    await stat(filePath);
  } catch {
    throw new UploadError("Attachment file is missing.", 404);
  }
  return { metadata, filePath };
}
