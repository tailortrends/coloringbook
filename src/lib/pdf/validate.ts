import crypto from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { sha256Hex } from "@/lib/crypto";
import { getEnv, HARD_MAX_PDF_UPLOAD_MB } from "@/lib/env";

export type PdfValidationCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "INVALID_MIME"
  | "INVALID_SIGNATURE"
  | "ENCRYPTED_PDF"
  | "CORRUPT_PDF"
  | "ZERO_PAGES";

export function getMaxPdfSizeBytes(): number {
  const effectiveMb = Math.min(getEnv().MAX_PDF_UPLOAD_MB, HARD_MAX_PDF_UPLOAD_MB);
  return effectiveMb * 1024 * 1024;
}

/**
 * Incrementally streams a PDF to enforce the hard size cap, verify the %PDF- header,
 * and compute SHA-256 without doubling peak memory allocation prior to parsing.
 */
export async function readAndVerifyPdfStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes = getMaxPdfSizeBytes()
): Promise<{ sizeBytes: number; checksum: string; chunks: Uint8Array[] }> {
  const reader = stream.getReader();
  const hash = crypto.createHash("sha256");
  const chunks: Uint8Array[] = [];
  let total = 0;
  let headerChecked = false;
  let headerBuf = Buffer.alloc(0);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("PDF exceeds maximum allowed size").catch(() => {});
        throw new PdfValidationError(
          `This PDF exceeds the hard ${(maxBytes / (1024 * 1024)).toFixed(0)} MB upload limit.`,
          "FILE_TOO_LARGE"
        );
      }

      if (!headerChecked) {
        headerBuf = Buffer.concat([headerBuf, Buffer.from(value)]);
        if (headerBuf.length >= 5) {
          if (headerBuf.subarray(0, 5).toString("ascii") !== "%PDF-") {
            await reader.cancel("Invalid PDF header").catch(() => {});
            throw new PdfValidationError(
              "The selected file is not a valid PDF document (invalid file signature).",
              "INVALID_SIGNATURE"
            );
          }
          headerChecked = true;
          headerBuf = Buffer.alloc(0);
        }
      }

      hash.update(value);
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    throw new PdfValidationError("Uploaded PDF file is empty.", "EMPTY_FILE");
  }
  if (!headerChecked) {
    throw new PdfValidationError(
      "The selected file is not a valid PDF document (truncated header).",
      "INVALID_SIGNATURE"
    );
  }

  return { sizeBytes: total, checksum: hash.digest("hex"), chunks };
}

export interface ValidatedPdfMetadata {
  sizeBytes: number;
  checksum: string;
  pageCount: number;
  pageWidthPt: number;
  pageHeightPt: number;
  orientation: "portrait" | "landscape" | "square";
  mimeType: "application/pdf";
}

export class PdfValidationError extends Error {
  public readonly code: PdfValidationCode;

  constructor(message: string, code: PdfValidationCode = "CORRUPT_PDF") {
    super(message);
    this.name = "PdfValidationError";
    this.code = code;
  }
}

export function sanitizeOriginalFilename(filename: string): string {
  const base = filename.split(/[/\\]/).pop() || "coloring-book.pdf";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
}

/**
 * Strips internal staging/version markers (e.g. -CANDIDATE, _draft, -v2) so Vercel Private Blob's
 * pathname basename — which customers see on download — stays clean and customer-facing.
 */
export function toCustomerFriendlyBlobName(filename: string, productSlug = "coloring-book"): string {
  const safe = sanitizeOriginalFilename(filename);
  const withoutExt = safe.replace(/\.pdf$/i, "");
  const cleaned = withoutExt
    .replace(/((^|[-_]+)(candidate|draft|staging|temp|tmp|copy|final|test|v\d+))+$/gi, "")
    .replace(/[-_]+candidate[-_]+/gi, "-")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!cleaned) {
    return `${productSlug}-digital-edition.pdf`;
  }
  return `${cleaned}.pdf`;
}

export async function validatePdfBuffer(
  buffer: Buffer,
  declaredMimeType?: string
): Promise<ValidatedPdfMetadata> {
  const maxBytes = getMaxPdfSizeBytes();
  const maxMb = getEnv().MAX_PDF_UPLOAD_MB;

  if (!buffer || buffer.length === 0) {
    throw new PdfValidationError("Uploaded PDF file is empty.", "EMPTY_FILE");
  }
  if (buffer.length > maxBytes) {
    throw new PdfValidationError(
      `This PDF (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) exceeds the configured ${maxMb} MB upload limit.`,
      "FILE_TOO_LARGE"
    );
  }
  if (
    declaredMimeType &&
    declaredMimeType !== "application/pdf" &&
    declaredMimeType !== "application/octet-stream"
  ) {
    throw new PdfValidationError(
      "The selected file is not a valid PDF (application/pdf required).",
      "INVALID_MIME"
    );
  }

  // Verify magic bytes "%PDF-"
  const header = buffer.subarray(0, 5).toString("ascii");
  if (header !== "%PDF-") {
    throw new PdfValidationError(
      "The selected file is not a valid PDF document (invalid file signature).",
      "INVALID_SIGNATURE"
    );
  }

  let doc: PDFDocument;
  let pageCount = 0;
  let width = 0;
  let height = 0;
  try {
    doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    if (doc.isEncrypted) {
      throw new PdfValidationError(
        "This PDF is encrypted and cannot be delivered automatically.",
        "ENCRYPTED_PDF"
      );
    }
    pageCount = doc.getPageCount();
    if (pageCount < 1) {
      throw new PdfValidationError("This PDF contains zero pages.", "ZERO_PAGES");
    }
    const firstPage = doc.getPage(0);
    const size = firstPage.getSize();
    width = size.width;
    height = size.height;
  } catch (err: unknown) {
    if (err instanceof PdfValidationError) throw err;
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (msg.includes("encrypt")) {
      throw new PdfValidationError(
        "This PDF is password-protected or encrypted and cannot be processed.",
        "ENCRYPTED_PDF"
      );
    }
    throw new PdfValidationError(
      "The PDF could not be parsed. It may be truncated or corrupted.",
      "CORRUPT_PDF"
    );
  }
  const orientation: ValidatedPdfMetadata["orientation"] =
    Math.abs(width - height) < 1 ? "square" : width > height ? "landscape" : "portrait";

  return {
    sizeBytes: buffer.length,
    checksum: sha256Hex(buffer),
    pageCount,
    pageWidthPt: Math.round(width * 100) / 100,
    pageHeightPt: Math.round(height * 100) / 100,
    orientation,
    mimeType: "application/pdf",
  };
}
