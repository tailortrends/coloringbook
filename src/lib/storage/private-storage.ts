import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { del, get as blobGet, head as blobHead, issueSignedToken, presignUrl, put as blobPut } from "@vercel/blob";
import {
  ConfigValidationError,
  getEnv,
  isPlaceholderValue,
  isPublicR2DevHost,
  isS3StorageConfigured,
  isVercelBlobConfigured,
} from "@/lib/env";

export interface PrivateObjectMetadata {
  exists: boolean;
  sizeBytes: number | null;
  contentType: string | null;
}

export interface PrivateStorageProvider {
  readonly name: string;
  readonly isPersistent: boolean;
  generateKey(prefix?: string, ext?: string, friendlyName?: string): string;
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  getBuffer(key: string): Promise<Buffer>;
  getStream?(key: string): Promise<ReadableStream<Uint8Array> | null>;
  headObject(key: string): Promise<PrivateObjectMetadata>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  createPresignedPutUrl?(
    key: string,
    contentType: string,
    expiresSeconds?: number,
    maxSizeBytes?: number
  ): Promise<string> | string;
  createPresignedGetUrl?(
    key: string,
    downloadFilename: string,
    disposition?: "attachment" | "inline",
    expiresSeconds?: number
  ): Promise<string> | string;
}

const SAFE_KEY_PATTERN = /^[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/;

function assertSafeKey(key: string): void {
  if (!SAFE_KEY_PATTERN.test(key) || key.includes("..") || key.startsWith("/")) {
    throw new Error("Invalid private storage key.");
  }
}

function buildStorageKey(prefix = "products", ext = "pdf", friendlyName?: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "products";
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 10) || "pdf";
  const uuid = crypto.randomUUID();
  if (friendlyName) {
    const base = friendlyName
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (base) {
      return `${safePrefix}/${uuid}/${base}.${safeExt}`;
    }
  }
  return `${safePrefix}/${uuid}.${safeExt}`;
}

function sanitizeHeaderFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 120) || "coloring-book.pdf";
}

export class LocalPrivateStorage implements PrivateStorageProvider {
  public readonly name = "local";
  public readonly isPersistent: boolean;
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    const env = getEnv();
    let configured = rootDir || env.PRIVATE_STORAGE_DIR;
    if (!rootDir && env.isVercel && !path.isAbsolute(configured)) {
      configured = path.join("/tmp", "tmcb-private-storage");
      this.isPersistent = false;
    } else {
      this.isPersistent = !env.isVercel;
    }

    this.rootDir = path.isAbsolute(configured)
      ? path.resolve(configured)
      : path.resolve(process.cwd(), configured);
    const publicDir = path.resolve(process.cwd(), "public");
    if (this.rootDir === publicDir || this.rootDir.startsWith(`${publicDir}${path.sep}`)) {
      throw new Error("SECURITY ERROR: PRIVATE_STORAGE_DIR must NEVER be inside public/.");
    }
  }

  private resolveSafePath(key: string): string {
    assertSafeKey(key);
    const resolved = path.resolve(this.rootDir, key);
    if (!resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new Error("Path traversal detected in private storage key.");
    }
    return resolved;
  }

  generateKey(prefix = "products", ext = "pdf", friendlyName?: string): string {
    return buildStorageKey(prefix, ext, friendlyName);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, data, { mode: 0o600 });
  }

  async getBuffer(key: string): Promise<Buffer> {
    const filePath = this.resolveSafePath(key);
    return fs.readFile(filePath);
  }

  async headObject(key: string): Promise<PrivateObjectMetadata> {
    const filePath = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return { exists: false, sizeBytes: null, contentType: null };
      return { exists: true, sizeBytes: stat.size, contentType: "application/pdf" };
    } catch {
      return { exists: false, sizeBytes: null, contentType: null };
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.headObject(key)).exists;
  }

  async delete(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    try {
      await fs.unlink(filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }
  }
}

/**
 * Vercel Blob private storage adapter.
 * Uses private access mode (`access: "private"`) so objects are NEVER publicly readable.
 * Supports client direct uploads (bypassing Vercel's 4.5 MB request body limit) and
 * short-lived presigned GET URLs for serving 35+ MB PDFs directly.
 */
export class VercelBlobPrivateStorage implements PrivateStorageProvider {
  public readonly name = "vercel_blob";
  public readonly isPersistent = true;
  private readonly token: string;

  constructor(token?: string) {
    const env = getEnv();
    this.token = (token || env.BLOB_READ_WRITE_TOKEN).trim();
    if (!this.token) {
      throw new Error("BLOB_READ_WRITE_TOKEN is required for Vercel Private Blob storage.");
    }
  }

  generateKey(prefix = "products", ext = "pdf", friendlyName?: string): string {
    return buildStorageKey(prefix, ext, friendlyName);
  }

  async put(key: string, data: Buffer, contentType = "application/pdf"): Promise<void> {
    assertSafeKey(key);
    await blobPut(key, data, {
      access: "private",
      contentType,
      addRandomSuffix: false,
      allowOverwrite: false,
      token: this.token,
    });
  }

  async getBuffer(key: string): Promise<Buffer> {
    assertSafeKey(key);
    const res = await blobGet(key, {
      access: "private",
      token: this.token,
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      throw new Error("Private blob object could not be read.");
    }
    const reader = res.stream.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)));
  }

  async getStream(key: string): Promise<ReadableStream<Uint8Array> | null> {
    assertSafeKey(key);
    const res = await blobGet(key, {
      access: "private",
      token: this.token,
      useCache: false,
    });
    if (!res || res.statusCode !== 200 || !res.stream) {
      return null;
    }
    return res.stream;
  }

  async headObject(key: string): Promise<PrivateObjectMetadata> {
    assertSafeKey(key);
    try {
      const meta = await blobHead(key, { token: this.token });
      return {
        exists: true,
        sizeBytes: typeof meta.size === "number" ? meta.size : null,
        contentType: meta.contentType || null,
      };
    } catch {
      return { exists: false, sizeBytes: null, contentType: null };
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.headObject(key)).exists;
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    try {
      await del(key, { token: this.token });
    } catch {
      // Ignore already-deleted blob
    }
  }

  async createPresignedPutUrl(
    key: string,
    contentType: string,
    expiresSeconds = 600,
    maxSizeBytes?: number
  ): Promise<string> {
    assertSafeKey(key);
    const validUntil = Date.now() + Math.min(Math.max(expiresSeconds, 60), 3600) * 1000;
    const issued = await issueSignedToken({
      token: this.token,
      pathname: key,
      operations: ["put"],
      validUntil,
      allowedContentTypes: [contentType],
      ...(maxSizeBytes ? { maximumSizeInBytes: maxSizeBytes } : {}),
    });
    const { presignedUrl } = await presignUrl(issued, {
      access: "private",
      operation: "put",
      pathname: key,
      validUntil,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return presignedUrl;
  }

  /**
   * Verified @vercel/blob limitation (N-9): PresignGetUrlOptions only honors `validUntil`;
   * custom Content-Disposition download filenames cannot be overridden on private presigned GET URLs.
   * Browsers will use the blob pathname basename instead. Therefore, commercial assets uploaded to
   * Vercel Private Blob should use a clean customer-facing filename (never "-CANDIDATE.pdf").
   * S3/R2 supports `response-content-disposition` overrides directly.
   */
  async createPresignedGetUrl(
    key: string,
    _downloadFilename: string,
    _disposition: "attachment" | "inline" = "attachment",
    expiresSeconds = 120
  ): Promise<string> {
    assertSafeKey(key);
    void _downloadFilename;
    void _disposition;
    const validUntil = Date.now() + Math.min(Math.max(expiresSeconds, 60), 900) * 1000;
    const issued = await issueSignedToken({
      token: this.token,
      pathname: key,
      operations: ["get"],
      validUntil,
    });
    const { presignedUrl } = await presignUrl(issued, {
      access: "private",
      operation: "get",
      pathname: key,
      validUntil,
      useCache: false,
    });
    return presignedUrl;
  }
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeS3Path(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * S3 / Cloudflare R2 compatible private object storage adapter using native AWS SigV4.
 * Supports direct browser presigned PUT uploads and short-lived presigned GET downloads.
 */
export class S3PrivateStorage implements PrivateStorageProvider {
  public readonly name = "s3";
  public readonly isPersistent = true;
  private readonly bucket: string;
  private readonly region: string;
  private readonly endpointUrl: URL;
  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;

  constructor(config?: {
    bucket: string;
    region: string;
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
  }) {
    const env = getEnv();
    this.bucket = (config?.bucket || env.S3_BUCKET).trim();
    this.region = (config?.region || env.S3_REGION || "auto").trim();
    const endpointRaw = (config?.endpoint || env.S3_ENDPOINT).trim();
    this.accessKeyId = (config?.accessKeyId || env.S3_ACCESS_KEY_ID).trim();
    this.secretAccessKey = (config?.secretAccessKey || env.S3_SECRET_ACCESS_KEY).trim();

    if (!this.bucket || !endpointRaw || !this.accessKeyId || !this.secretAccessKey) {
      throw new ConfigValidationError(
        "S3/R2 private storage configuration is incomplete. Bucket, endpoint, access key, and secret are required."
      );
    }
    if (
      isPlaceholderValue(this.accessKeyId) ||
      isPlaceholderValue(this.secretAccessKey) ||
      isPlaceholderValue(this.bucket) ||
      isPlaceholderValue(endpointRaw)
    ) {
      throw new ConfigValidationError(
        "S3/R2 private storage credentials are placeholders and cannot be used."
      );
    }
    if (isPublicR2DevHost(endpointRaw)) {
      throw new ConfigValidationError(
        "Public r2.dev URLs cannot be used for private PDF storage. Use the private R2 S3 API endpoint."
      );
    }

    try {
      this.endpointUrl = new URL(endpointRaw);
    } catch {
      throw new ConfigValidationError("S3/R2 private storage endpoint is not a valid URL.");
    }
  }

  generateKey(prefix = "products", ext = "pdf", friendlyName?: string): string {
    return buildStorageKey(prefix, ext, friendlyName);
  }

  private getSigningKey(dateStamp: string): Buffer {
    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.region);
    const kService = hmacSha256(kRegion, "s3");
    return hmacSha256(kService, "aws4_request");
  }

  private buildObjectPath(key: string): string {
    assertSafeKey(key);
    return `/${encodeURIComponent(this.bucket)}/${encodeS3Path(key)}`;
  }

  private signHeaders(method: string, key: string, payloadHash: string, extraHeaders: Record<string, string> = {}) {
    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const canonicalUri = this.buildObjectPath(key);
    const host = this.endpointUrl.host;
    const headers: Record<string, string> = {
      host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...Object.fromEntries(
        Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v.trim()])
      ),
    };
    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join("");
    const signedHeaders = sortedKeys.join(";");
    const canonicalRequest = [
      method.toUpperCase(),
      canonicalUri,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const signature = crypto
      .createHmac("sha256", this.getSigningKey(dateStamp))
      .update(stringToSign, "utf8")
      .digest("hex");

    return {
      url: `${this.endpointUrl.origin}${canonicalUri}`,
      headers: {
        ...headers,
        Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      },
    };
  }

  createPresignedPutUrl(key: string, contentType: string, expiresSeconds = 600): string {
    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const canonicalUri = this.buildObjectPath(key);
    const host = this.endpointUrl.host;
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const query = new URLSearchParams({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.accessKeyId}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(Math.min(Math.max(expiresSeconds, 60), 3600)),
      "X-Amz-SignedHeaders": "content-type;host",
    });
    const sortedQuery = Array.from(query.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    const canonicalHeaders = `content-type:${contentType}\nhost:${host}\n`;
    const canonicalRequest = [
      "PUT",
      canonicalUri,
      sortedQuery,
      canonicalHeaders,
      "content-type;host",
      "UNSIGNED-PAYLOAD",
    ].join("\n");
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const signature = crypto
      .createHmac("sha256", this.getSigningKey(dateStamp))
      .update(stringToSign, "utf8")
      .digest("hex");

    return `${this.endpointUrl.origin}${canonicalUri}?${sortedQuery}&X-Amz-Signature=${signature}`;
  }

  createPresignedGetUrl(
    key: string,
    downloadFilename: string,
    disposition: "attachment" | "inline" = "attachment",
    expiresSeconds = 120
  ): string {
    const { amzDate, dateStamp } = formatAmzDate(new Date());
    const canonicalUri = this.buildObjectPath(key);
    const host = this.endpointUrl.host;
    const scope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const safeName = sanitizeHeaderFilename(downloadFilename);
    const query = new URLSearchParams({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.accessKeyId}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(Math.min(Math.max(expiresSeconds, 60), 900)),
      "X-Amz-SignedHeaders": "host",
      "response-content-disposition": `${disposition}; filename="${safeName}"`,
      "response-content-type": "application/pdf",
    });
    const sortedQuery = Array.from(query.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    const canonicalHeaders = `host:${host}\n`;
    const canonicalRequest = [
      "GET",
      canonicalUri,
      sortedQuery,
      canonicalHeaders,
      "host",
      "UNSIGNED-PAYLOAD",
    ].join("\n");
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const signature = crypto
      .createHmac("sha256", this.getSigningKey(dateStamp))
      .update(stringToSign, "utf8")
      .digest("hex");

    return `${this.endpointUrl.origin}${canonicalUri}?${sortedQuery}&X-Amz-Signature=${signature}`;
  }

  async put(key: string, data: Buffer, contentType = "application/pdf"): Promise<void> {
    const signed = this.signHeaders("PUT", key, sha256(data), {
      "content-type": contentType,
    });
    const res = await fetch(signed.url, {
      method: "PUT",
      headers: signed.headers,
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      throw new Error(`Private object upload failed (HTTP ${res.status}).`);
    }
  }

  async getBuffer(key: string): Promise<Buffer> {
    const signed = this.signHeaders("GET", key, sha256(""));
    const res = await fetch(signed.url, { method: "GET", headers: signed.headers });
    if (!res.ok) {
      throw new Error(`Private object read failed (HTTP ${res.status}).`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async headObject(key: string): Promise<PrivateObjectMetadata> {
    const signed = this.signHeaders("HEAD", key, sha256(""));
    const res = await fetch(signed.url, { method: "HEAD", headers: signed.headers });
    if (!res.ok) {
      return { exists: false, sizeBytes: null, contentType: null };
    }
    const lenRaw = res.headers.get("content-length");
    return {
      exists: true,
      sizeBytes: lenRaw ? Number(lenRaw) : null,
      contentType: res.headers.get("content-type"),
    };
  }

  async exists(key: string): Promise<boolean> {
    return (await this.headObject(key)).exists;
  }

  async delete(key: string): Promise<void> {
    const signed = this.signHeaders("DELETE", key, sha256(""));
    const res = await fetch(signed.url, { method: "DELETE", headers: signed.headers });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Private object delete failed (HTTP ${res.status}).`);
    }
  }
}

export function getPrivateStorage(overrideDir?: string): PrivateStorageProvider {
  if (overrideDir) return new LocalPrivateStorage(overrideDir);
  const env = getEnv();

  if (env.PRIVATE_STORAGE_PROVIDER === "vercel_blob") {
    if (!isVercelBlobConfigured(env)) {
      throw new ConfigValidationError(
        "PRIVATE_STORAGE_PROVIDER=vercel_blob is set but BLOB_READ_WRITE_TOKEN is missing or invalid."
      );
    }
    return new VercelBlobPrivateStorage();
  }

  if (env.PRIVATE_STORAGE_PROVIDER === "s3") {
    if (!isS3StorageConfigured(env)) {
      throw new ConfigValidationError(
        "PRIVATE_STORAGE_PROVIDER=s3 is set but R2/S3 credentials, bucket, or endpoint are missing or invalid. Refusing to fall back to local disk storage."
      );
    }
    return new S3PrivateStorage();
  }

  if (env.APP_ENV === "production") {
    throw new ConfigValidationError(
      "Persistent private object storage is required in production. Local disk fallback is disabled."
    );
  }

  return new LocalPrivateStorage();
}
