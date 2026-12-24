import { PDFDocument } from "pdf-lib";
import { sha256Hex } from "@/lib/crypto";
import { getEnv } from "@/lib/env";

export type PdfValidationCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "INVALID_MIME"
  | "INVALID_SIGNATURE"
  | "ENCRYPTED_PDF"
  | "CORRUPT_PDF"
  | "ZERO_PAGES";

export function getMaxPdfSizeBytes(): number {
  return getEnv().MAX_PDF_UPLOAD_MB * 1024 * 1024;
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
