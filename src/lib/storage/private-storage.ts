import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getEnv, isS3StorageConfigured } from "@/lib/env";

export interface PrivateStorageProvider {
  readonly name: string;
  readonly isPersistent: boolean;
  generateKey(prefix?: string, ext?: string): string;
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  getBuffer(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  createPresignedPutUrl?(
    key: string,
    contentType: string,
    expiresSeconds?: number
  ): string;
}

const SAFE_KEY_PATTERN = /^[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/;

function assertSafeKey(key: string): void {
  if (!SAFE_KEY_PATTERN.test(key) || key.includes("..") || key.startsWith("/")) {
    throw new Error("Invalid private storage key.");
  }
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

  generateKey(prefix = "products", ext = "pdf"): string {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "products";
    const safeExt = ext.replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 10) || "pdf";
    return `${safePrefix}/${crypto.randomUUID()}.${safeExt}`;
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

  async exists(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile();
    } catch {
      return false;
    }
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
 * Supports direct browser presigned PUT uploads to bypass Vercel's 4.5 MB payload limit.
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
    const endpointRaw =
      (config?.endpoint || env.S3_ENDPOINT).trim() ||
      `https://s3.${this.region}.amazonaws.com`;
    this.endpointUrl = new URL(endpointRaw);
    this.accessKeyId = (config?.accessKeyId || env.S3_ACCESS_KEY_ID).trim();
    this.secretAccessKey = (config?.secretAccessKey || env.S3_SECRET_ACCESS_KEY).trim();

    if (!this.bucket || !this.accessKeyId || !this.secretAccessKey) {
      throw new Error("S3/R2 private storage credentials are incomplete.");
    }
  }

  generateKey(prefix = "products", ext = "pdf"): string {
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "products";
    const safeExt = ext.replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 10) || "pdf";
    return `${safePrefix}/${crypto.randomUUID()}.${safeExt}`;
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

  async exists(key: string): Promise<boolean> {
    const signed = this.signHeaders("HEAD", key, sha256(""));
    const res = await fetch(signed.url, { method: "HEAD", headers: signed.headers });
    return res.ok;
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
  if (isS3StorageConfigured(env)) {
    return new S3PrivateStorage();
  }
  return new LocalPrivateStorage();
}
