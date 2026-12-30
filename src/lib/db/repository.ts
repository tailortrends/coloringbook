import crypto from "node:crypto";
import { getDbClient, type DbClient } from "@/lib/db/client";
import { generateOrderNumber, generateSecureToken, hashToken } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import type {
  ActivityItem,
  AdminAuditLogRecord,
  CustomerSummary,
  DashboardMetrics,
  DigitalAssetRecord,
  DownloadEntitlementRecord,
  DownloadEventRecord,
  EmailDeliveryRecord,
  EmailOutboxRecord,
  EnrichedOrderSummary,
  EnvironmentMode,
  FulfillmentStatus,
  OperationalAlertRecord,
  OrderRecord,
  PaymentStatus,
  PreviewImageItem,
  ProductRecord,
  ProductStatus,
  PublicAssetSummary,
  StorageDeletionRecord,
  StoreSettingsRecord,
  StripePaymentEventOutcome,
  StripePaymentEventRecord,
  UploadIntentRecord,
  WebhookEventRecord,
} from "@/lib/types";

export class UploadLeaseLostError extends Error {
  constructor(message = "Upload processing lease was lost to another worker.") {
    super(message);
    this.name = "UploadLeaseLostError";
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "23505") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("UNIQUE constraint failed") ||
    msg.includes("PRIMARY KEY constraint failed") ||
    msg.includes("duplicate key value violates unique constraint")
  );
}

export function redactStripeId(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 16) return `${value.slice(0, 4)}…`;
  return `${value.slice(0, 12)}…${value.slice(-4)}`;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapProduct(row: Record<string, unknown>): ProductRecord {
  return {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    subtitle: String(row.subtitle ?? ""),
    description: String(row.description ?? ""),
    priceCents: Number(row.price_cents),
    currency: String(row.currency ?? "usd"),
    status: String(row.status) as ProductStatus,
    productType: "one_time",
    deliveryType: "digital_download",
    coverImage: String(row.cover_image),
    galleryImages: parseJson<string[]>(row.gallery_images_json, []),
    previewImages: parseJson<PreviewImageItem[]>(row.preview_images_json, []),
    digitalAssetId: row.digital_asset_id ? String(row.digital_asset_id) : null,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAsset(row: Record<string, unknown>): DigitalAssetRecord {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    version: Number(row.version),
    originalFilename: String(row.original_filename),
    storageProvider: String(row.storage_provider),
    privateStorageKey: String(row.private_storage_key),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    checksum: String(row.checksum),
    pageCount: row.page_count === null || row.page_count === undefined ? null : Number(row.page_count),
    pageWidthPt: row.page_width_pt === null || row.page_width_pt === undefined ? null : Number(row.page_width_pt),
    pageHeightPt: row.page_height_pt === null || row.page_height_pt === undefined ? null : Number(row.page_height_pt),
    orientation: row.orientation ? (String(row.orientation) as DigitalAssetRecord["orientation"]) : null,
    isTestEdition: Number(row.is_test_edition) === 1,
    status: String(row.status) as DigitalAssetRecord["status"],
    uploadedAt: String(row.uploaded_at),
    updatedAt: String(row.updated_at),
  };
}

function mapUploadIntent(row: Record<string, unknown>): UploadIntentRecord {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    storageProvider: String(row.storage_provider),
    storageKey: String(row.storage_key),
    originalFilename: String(row.original_filename),
    expectedSizeBytes: Number(row.expected_size_bytes),
    status: String(row.status) as UploadIntentRecord["status"],
    createdByEmail: String(row.created_by_email),
    diagnosticId: String(row.diagnostic_id),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    assetId: row.asset_id ? String(row.asset_id) : null,
    leaseToken: row.lease_token ? String(row.lease_token) : null,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    expiresAt: String(row.expires_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function toPublicAssetSummary(asset: DigitalAssetRecord | null): PublicAssetSummary | null {
  if (!asset) return null;
  return {
    id: asset.id,
    version: asset.version,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    pageCount: asset.pageCount,
    pageWidthPt: asset.pageWidthPt,
    pageHeightPt: asset.pageHeightPt,
    orientation: asset.orientation,
    isTestEdition: asset.isTestEdition,
    status: asset.status,
  };
}

function mapOrder(row: Record<string, unknown>): OrderRecord {
  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    productId: String(row.product_id),
    customerEmail: row.customer_email ? String(row.customer_email) : null,
    amountSubtotal: Number(row.amount_subtotal),
    amountTax: Number(row.amount_tax),
    amountTotal: Number(row.amount_total),
    currency: String(row.currency),
    buyerCountry: row.buyer_country ? String(row.buyer_country) : null,
    paymentProvider: "stripe",
    paymentStatus: String(row.payment_status) as PaymentStatus,
    fulfillmentStatus: String(row.fulfillment_status) as FulfillmentStatus,
    stripeCheckoutSessionId: row.stripe_checkout_session_id ? String(row.stripe_checkout_session_id) : null,
    stripePaymentIntentId: row.stripe_payment_intent_id ? String(row.stripe_payment_intent_id) : null,
    environment: String(row.environment) as EnvironmentMode,
    createdAt: String(row.created_at),
    paidAt: row.paid_at ? String(row.paid_at) : null,
    refundedAt: row.refunded_at ? String(row.refunded_at) : null,
    updatedAt: String(row.updated_at),
  };
}

function mapEntitlement(row: Record<string, unknown>): DownloadEntitlementRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    digitalAssetId: String(row.digital_asset_id),
    status: String(row.status) as DownloadEntitlementRecord["status"],
    accessTokenHash: String(row.access_token_hash),
    expiresAt: String(row.expires_at),
    maximumDownloads: Number(row.maximum_downloads),
    downloadCount: Number(row.download_count),
    createdAt: String(row.created_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    lastDownloadedAt: row.last_downloaded_at ? String(row.last_downloaded_at) : null,
  };
}

function mapSettings(row: Record<string, unknown>): StoreSettingsRecord {
  return {
    id: String(row.id),
    businessName: String(row.business_name),
    legalEntity: String(row.legal_entity),
    supportEmail: String(row.support_email),
    storeStatus: String(row.store_status) as StoreSettingsRecord["storeStatus"],
    checkoutEnabled: Number(row.checkout_enabled) === 1,
    downloadExpiryDays: Number(row.download_expiry_days),
    maxDownloads: Number(row.max_downloads),
    refundRevokesAccess: Number(row.refund_revokes_access) === 1,
    replacementAssetBehavior: String(row.replacement_asset_behavior) as StoreSettingsRecord["replacementAssetBehavior"],
    announcementBanner: String(row.announcement_banner ?? ""),
    updatedAt: String(row.updated_at),
  };
}

async function db(client?: DbClient): Promise<DbClient> {
  return client || getDbClient();
}

// --- Products ---
export async function listProducts(client?: DbClient): Promise<ProductRecord[]> {
  const c = await db(client);
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM products ORDER BY created_at ASC"
  );
  return rows.map(mapProduct);
}

export async function getProductById(id: string, client?: DbClient): Promise<ProductRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM products WHERE id = ?",
    [id]
  );
  return row ? mapProduct(row) : null;
}

export async function getProductBySlug(slug: string, client?: DbClient): Promise<ProductRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM products WHERE slug = ?",
    [slug]
  );
  return row ? mapProduct(row) : null;
}

export function validateProductPublishReadiness(
  product: Pick<ProductRecord, "title" | "description" | "priceCents" | "coverImage">,
  activeAsset: DigitalAssetRecord | null
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!product.title || product.title.trim().length < 2) {
    missing.push("Product title (at least 2 characters)");
  }
  if (!product.description || product.description.trim().length < 10) {
    missing.push("Full description (at least 10 characters)");
  }
  if (!Number.isInteger(product.priceCents) || product.priceCents < 50) {
    missing.push("Valid selling price (at least $0.50 USD)");
  }
  if (!product.coverImage || !product.coverImage.trim()) {
    missing.push("Front cover image");
  }
  if (!activeAsset || activeAsset.status !== "ready") {
    missing.push("Verified private PDF digital asset");
  }
  return { ok: missing.length === 0, missing };
}

export async function createProduct(input: {
  id?: string;
  slug: string;
  title: string;
  subtitle?: string;
  description?: string;
  priceCents: number;
  status?: ProductStatus;
  coverImage?: string;
  galleryImages?: string[];
  previewImages?: PreviewImageItem[];
  metadata?: Record<string, unknown>;
}): Promise<ProductRecord> {
  const c = await db();
  const now = new Date().toISOString();
  const id = input.id || `prod_${crypto.randomUUID()}`;
  await c.execute(
    `INSERT INTO products (
      id, slug, title, subtitle, description, price_cents, currency, status,
      product_type, delivery_type, cover_image, gallery_images_json, preview_images_json,
      digital_asset_id, metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'usd', ?, 'one_time', 'digital_download', ?, ?, ?, NULL, ?, ?, ?)`,
    [
      id,
      input.slug,
      input.title,
      input.subtitle ?? "",
      input.description ?? "",
      input.priceCents,
      input.status ?? "draft",
      input.coverImage ?? "",
      JSON.stringify(input.galleryImages ?? []),
      JSON.stringify(input.previewImages ?? []),
      JSON.stringify(input.metadata ?? {}),
      now,
      now,
    ]
  );
  return (await getProductById(id, c))!;
}

export async function updateProduct(
  id: string,
  patch: Partial<{
    slug: string;
    title: string;
    subtitle: string;
    description: string;
    priceCents: number;
    status: ProductStatus;
    coverImage: string;
    galleryImages: string[];
    previewImages: PreviewImageItem[];
    digitalAssetId: string | null;
    metadata: Record<string, unknown>;
  }>
): Promise<ProductRecord | null> {
  const c = await db();
  const current = await getProductById(id, c);
  if (!current) return null;
  const now = new Date().toISOString();
  await c.execute(
    `UPDATE products SET
      slug = ?, title = ?, subtitle = ?, description = ?, price_cents = ?, status = ?,
      cover_image = ?, gallery_images_json = ?, preview_images_json = ?,
      digital_asset_id = ?, metadata_json = ?, updated_at = ?
    WHERE id = ?`,
    [
      patch.slug ?? current.slug,
      patch.title ?? current.title,
      patch.subtitle ?? current.subtitle,
      patch.description ?? current.description,
      patch.priceCents ?? current.priceCents,
      patch.status ?? current.status,
      patch.coverImage ?? current.coverImage,
      JSON.stringify(patch.galleryImages ?? current.galleryImages),
      JSON.stringify(patch.previewImages ?? current.previewImages),
      patch.digitalAssetId !== undefined ? patch.digitalAssetId : current.digitalAssetId,
      JSON.stringify(patch.metadata ?? current.metadata),
      now,
      id,
    ]
  );
  return getProductById(id, c);
}

// --- Digital Assets ---
export async function listDigitalAssetsForProduct(productId: string): Promise<DigitalAssetRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM digital_assets WHERE product_id = ? ORDER BY version DESC",
    [productId]
  );
  return rows.map(mapAsset);
}

export async function getDigitalAssetById(id: string, client?: DbClient): Promise<DigitalAssetRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM digital_assets WHERE id = ?",
    [id]
  );
  return row ? mapAsset(row) : null;
}

export async function getActiveDigitalAssetForProduct(productId: string): Promise<DigitalAssetRecord | null> {
  const c = await db();
  const product = await getProductById(productId, c);
  if (!product?.digitalAssetId) return null;
  const asset = await getDigitalAssetById(product.digitalAssetId, c);
  if (!asset || asset.status !== "ready") return null;
  return asset;
}

export async function createDigitalAsset(input: {
  productId: string;
  originalFilename: string;
  storageProvider: string;
  privateStorageKey: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  pageCount: number | null;
  pageWidthPt: number | null;
  pageHeightPt: number | null;
  orientation: "portrait" | "landscape" | "square" | null;
  isTestEdition?: boolean;
  setActive?: boolean;
  uploadIntentId?: string;
  uploadIntentLeaseToken?: string;
}): Promise<DigitalAssetRecord> {
  const c = await db();
  const now = new Date().toISOString();
  const id = `asset_${crypto.randomUUID()}`;

  await c.transaction(async (tx) => {
    // Lock product row in Postgres so concurrent uploads assign sequential versions safely
    if (tx.dialect === "postgres") {
      await tx.queryOne("SELECT id FROM products WHERE id = ? FOR UPDATE", [input.productId]);
    }
    const maxRow = await tx.queryOne<{ max_ver: number | string }>(
      "SELECT COALESCE(MAX(version), 0) AS max_ver FROM digital_assets WHERE product_id = ?",
      [input.productId]
    );
    const version = Number(maxRow?.max_ver ?? 0) + 1;

    await tx.execute(
      `INSERT INTO digital_assets (
        id, product_id, version, original_filename, storage_provider, private_storage_key,
        mime_type, size_bytes, checksum, page_count, page_width_pt, page_height_pt,
        orientation, is_test_edition, status, uploaded_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
      [
        id,
        input.productId,
        version,
        input.originalFilename,
        input.storageProvider,
        input.privateStorageKey,
        input.mimeType,
        input.sizeBytes,
        input.checksum,
        input.pageCount,
        input.pageWidthPt,
        input.pageHeightPt,
        input.orientation,
        input.isTestEdition ? 1 : 0,
        now,
        now,
      ]
    );

    if (input.setActive !== false) {
      await tx.execute(
        "UPDATE products SET digital_asset_id = ?, updated_at = ? WHERE id = ?",
        [id, now, input.productId]
      );
    }

    if (input.uploadIntentId) {
      const upd = input.uploadIntentLeaseToken
        ? await tx.execute(
            `UPDATE upload_intents
             SET status = 'completed', asset_id = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ?
             WHERE id = ? AND status = 'processing' AND lease_token = ?`,
            [id, now, input.uploadIntentId, input.uploadIntentLeaseToken]
          )
        : await tx.execute(
            `UPDATE upload_intents
             SET status = 'completed', asset_id = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ?
             WHERE id = ? AND status != 'completed'`,
            [id, now, input.uploadIntentId]
          );
      if (input.uploadIntentLeaseToken && upd.rowCount !== 1) {
        throw new UploadLeaseLostError();
      }
    }
  });

  return (await getDigitalAssetById(id, c))!;
}

export async function activateDigitalAsset(productId: string, assetId: string): Promise<DigitalAssetRecord | null> {
  const c = await db();
  return c.transaction(async (tx) => {
    if (tx.dialect === "postgres") {
      await tx.queryOne("SELECT id FROM products WHERE id = ? FOR UPDATE", [productId]);
    }
    const asset = await getDigitalAssetById(assetId, tx);
    if (!asset || asset.productId !== productId || asset.status !== "ready") return null;
    const now = new Date().toISOString();
    await tx.execute(
      "UPDATE products SET digital_asset_id = ?, updated_at = ? WHERE id = ?",
      [asset.id, now, productId]
    );
    return getDigitalAssetById(asset.id, tx);
  });
}

export async function countEntitlementsReferencingAsset(assetId: string): Promise<number> {
  const c = await db();
  const row = await c.queryOne<{ cnt: number | string }>(
    "SELECT COUNT(*) AS cnt FROM download_entitlements WHERE digital_asset_id = ?",
    [assetId]
  );
  return Number(row?.cnt ?? 0);
}

export async function deleteDigitalAssetRecord(assetId: string): Promise<DigitalAssetRecord | null> {
  const c = await db();
  const asset = await getDigitalAssetById(assetId, c);
  if (!asset) return null;
  await c.execute("DELETE FROM digital_assets WHERE id = ?", [assetId]);
  return asset;
}

// --- Upload Intents ---
export async function createUploadIntent(input: {
  productId: string;
  storageProvider: string;
  storageKey: string;
  originalFilename: string;
  expectedSizeBytes: number;
  createdByEmail: string;
  diagnosticId: string;
  ttlMinutes?: number;
}): Promise<UploadIntentRecord> {
  const c = await db();
  const id = `upl_${crypto.randomUUID()}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.ttlMinutes ?? 15) * 60 * 1000).toISOString();
  await c.execute(
    `INSERT INTO upload_intents (
      id, product_id, storage_provider, storage_key, original_filename,
      expected_size_bytes, status, created_by_email, diagnostic_id,
      failure_reason, asset_id, expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL, ?, ?, ?)`,
    [
      id,
      input.productId,
      input.storageProvider,
      input.storageKey,
      input.originalFilename,
      input.expectedSizeBytes,
      input.createdByEmail,
      input.diagnosticId,
      expiresAt,
      now.toISOString(),
      now.toISOString(),
    ]
  );
  return (await getUploadIntentById(id))!;
}

export async function getUploadIntentById(id: string): Promise<UploadIntentRecord | null> {
  const c = await db();
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM upload_intents WHERE id = ?",
    [id]
  );
  return row ? mapUploadIntent(row) : null;
}

export async function markUploadIntentFailed(
  id: string,
  reason: string,
  leaseToken?: string
): Promise<{ updated: boolean }> {
  const c = await db();
  const nowIso = new Date().toISOString();
  const res = leaseToken
    ? await c.execute(
        `UPDATE upload_intents
         SET status = 'failed', failure_reason = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status = 'processing' AND lease_token = ?`,
        [reason.slice(0, 300), nowIso, id, leaseToken]
      )
    : await c.execute(
        `UPDATE upload_intents
         SET status = 'failed', failure_reason = ?, lease_token = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND status != 'completed'`,
        [reason.slice(0, 300), nowIso, id]
      );
  return { updated: res.rowCount === 1 };
}

export async function getDigitalAssetByStorageKey(
  storageKey: string,
  client?: DbClient
): Promise<DigitalAssetRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM digital_assets WHERE private_storage_key = ?",
    [storageKey]
  );
  return row ? mapAsset(row) : null;
}

export type ClaimUploadIntentResult =
  | { outcome: "claimed"; intent: UploadIntentRecord; leaseToken: string }
  | { outcome: "already_completed"; intent: UploadIntentRecord; asset: DigitalAssetRecord | null }
  | { outcome: "in_progress"; intent: UploadIntentRecord }
  | { outcome: "expired"; intent: UploadIntentRecord }
  | { outcome: "not_found" }
  | { outcome: "forbidden"; reason: string };

/**
 * Atomically claims an upload intent for processing (`pending` -> `processing`)
 * with a unique fencing lease token and expiry (default 6 min > 300s function timeout).
 * Stale workers holding a superseded lease token cannot complete or fail the intent.
 */
export async function claimUploadIntentForProcessing(input: {
  intentId: string;
  productId: string;
  actorEmail: string;
  storageKey: string;
  staleLeaseMs?: number;
}): Promise<ClaimUploadIntentResult> {
  const c = await db();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const leaseMs = input.staleLeaseMs ?? 6 * 60_000;
  const leaseExpiresAt = new Date(now + leaseMs).toISOString();
  const staleIso = new Date(now - leaseMs).toISOString();

  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const row = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM upload_intents WHERE id = ?${lockClause}`,
      [input.intentId]
    );
    if (!row) return { outcome: "not_found" as const };
    const intent = mapUploadIntent(row);

    if (intent.productId !== input.productId) {
      return { outcome: "forbidden" as const, reason: "Upload intent belongs to a different product." };
    }
    if (intent.createdByEmail.toLowerCase() !== input.actorEmail.toLowerCase()) {
      return { outcome: "forbidden" as const, reason: "Upload intent belongs to a different administrator." };
    }
    if (intent.storageKey !== input.storageKey) {
      return { outcome: "forbidden" as const, reason: "Storage key does not match the issued upload intent." };
    }
    if (intent.status === "completed") {
      const asset = intent.assetId ? await getDigitalAssetById(intent.assetId, tx) : null;
      return { outcome: "already_completed" as const, intent, asset };
    }
    if (intent.status === "expired" || new Date(intent.expiresAt).getTime() <= now) {
      await tx.execute(
        "UPDATE upload_intents SET status = 'expired', lease_token = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ? AND status != 'completed'",
        [nowIso, intent.id]
      );
      return { outcome: "expired" as const, intent };
    }
    if (intent.status === "failed") {
      return { outcome: "forbidden" as const, reason: "Upload intent already failed. Please start a new upload." };
    }
    if (intent.status === "processing") {
      const leaseExp = row.lease_expires_at ? String(row.lease_expires_at) : null;
      const claimedAt = row.claimed_at ? String(row.claimed_at) : intent.updatedAt;
      const stillActive = leaseExp ? leaseExp > nowIso : claimedAt > staleIso;
      if (stillActive) {
        return { outcome: "in_progress" as const, intent };
      }
    }

    const leaseToken = crypto.randomUUID();
    await tx.execute(
      `UPDATE upload_intents
       SET status = 'processing', claimed_at = ?, lease_token = ?, lease_expires_at = ?, updated_at = ?
       WHERE id = ?`,
      [nowIso, leaseToken, leaseExpiresAt, nowIso, intent.id]
    );
    const updated = await tx.queryOne<Record<string, unknown>>(
      "SELECT * FROM upload_intents WHERE id = ?",
      [intent.id]
    );
    return { outcome: "claimed" as const, intent: mapUploadIntent(updated!), leaseToken };
  });
}

export async function cleanupExpiredUploadIntents(): Promise<UploadIntentRecord[]> {
  const c = await db();
  const now = new Date().toISOString();
  const expired = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM upload_intents WHERE status = 'pending' AND expires_at < ?",
    [now]
  );
  if (expired.length > 0) {
    await c.execute(
      "UPDATE upload_intents SET status = 'expired', updated_at = ? WHERE status = 'pending' AND expires_at < ?",
      [now, now]
    );
  }
  return expired.map(mapUploadIntent);
}

// --- Orders ---
export async function createPendingOrder(input: {
  productId: string;
  amountSubtotal: number;
  amountTax?: number;
  currency?: string;
  buyerCountry?: string | null;
  stripeCheckoutSessionId?: string | null;
  environment: EnvironmentMode;
  customerEmail?: string | null;
}): Promise<OrderRecord> {
  const c = await db();
  const now = new Date().toISOString();
  const id = `ord_${crypto.randomUUID()}`;
  const orderNumber = generateOrderNumber();
  const tax = input.amountTax ?? 0;
  const total = input.amountSubtotal + tax;

  await c.execute(
    `INSERT INTO orders (
      id, order_number, product_id, customer_email, amount_subtotal, amount_tax,
      amount_total, currency, buyer_country, payment_provider, payment_status, fulfillment_status,
      stripe_checkout_session_id, stripe_payment_intent_id, environment,
      created_at, paid_at, refunded_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'stripe', 'pending', 'unfulfilled', ?, NULL, ?, ?, NULL, NULL, ?)`,
    [
      id,
      orderNumber,
      input.productId,
      input.customerEmail ? input.customerEmail.toLowerCase() : null,
      input.amountSubtotal,
      tax,
      total,
      (input.currency || "usd").toLowerCase(),
      input.buyerCountry ? input.buyerCountry.toUpperCase() : null,
      input.stripeCheckoutSessionId ?? null,
      input.environment,
      now,
      now,
    ]
  );

  return (await getOrderById(id, c))!;
}

export async function attachStripeSessionToOrder(orderId: string, sessionId: string): Promise<void> {
  const c = await db();
  await c.execute(
    "UPDATE orders SET stripe_checkout_session_id = ?, updated_at = ? WHERE id = ?",
    [sessionId, new Date().toISOString(), orderId]
  );
}

export async function getOrderById(id: string, client?: DbClient): Promise<OrderRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM orders WHERE id = ?",
    [id]
  );
  return row ? mapOrder(row) : null;
}

export async function getOrderBySessionId(sessionId: string): Promise<OrderRecord | null> {
  const c = await db();
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM orders WHERE stripe_checkout_session_id = ?",
    [sessionId]
  );
  return row ? mapOrder(row) : null;
}

export async function getOrderByPaymentIntentId(paymentIntentId: string): Promise<OrderRecord | null> {
  const c = await db();
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM orders WHERE stripe_payment_intent_id = ?",
    [paymentIntentId]
  );
  return row ? mapOrder(row) : null;
}

export async function findPaidOrdersByEmail(email: string): Promise<OrderRecord[]> {
  const c = await db();
  const normalized = email.trim().toLowerCase();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM orders WHERE LOWER(customer_email) = ? AND payment_status = 'paid' ORDER BY paid_at DESC",
    [normalized]
  );
  return rows.map(mapOrder);
}

export async function listOrders(filters?: {
  search?: string;
  status?: string;
  environment?: EnvironmentMode;
  limit?: number;
}): Promise<OrderRecord[]> {
  const c = await db();
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.environment) {
    conditions.push("environment = ?");
    params.push(filters.environment);
  }
  if (filters?.status && filters.status !== "all") {
    conditions.push("payment_status = ?");
    params.push(filters.status);
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push("(LOWER(order_number) LIKE ? OR LOWER(COALESCE(customer_email, '')) LIKE ?)");
    params.push(q, q);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters?.limit ?? 100, 1), 500);
  const rows = await c.queryAll<Record<string, unknown>>(
    `SELECT * FROM orders ${where} ORDER BY created_at DESC LIMIT ?`,
    [...params, limit]
  );
  return rows.map(mapOrder);
}

export async function listOrdersPaginated(filters?: {
  search?: string;
  status?: string;
  fulfillmentStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  environment?: EnvironmentMode;
  sortBy?: "created_at" | "amount_total" | "order_number" | "payment_status";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}): Promise<{
  orders: EnrichedOrderSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const c = await db();
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.environment) {
    conditions.push("o.environment = ?");
    params.push(filters.environment);
  }
  if (filters?.status && filters.status !== "all") {
    conditions.push("o.payment_status = ?");
    params.push(filters.status);
  }
  if (filters?.fulfillmentStatus && filters.fulfillmentStatus !== "all") {
    conditions.push("o.fulfillment_status = ?");
    params.push(filters.fulfillmentStatus);
  }
  if (filters?.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(filters.dateFrom)) {
    conditions.push("o.created_at >= ?");
    params.push(`${filters.dateFrom}T00:00:00.000Z`);
  }
  if (filters?.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(filters.dateTo)) {
    conditions.push("o.created_at <= ?");
    params.push(`${filters.dateTo}T23:59:59.999Z`);
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toLowerCase()}%`;
    conditions.push("(LOWER(o.order_number) LIKE ? OR LOWER(COALESCE(o.customer_email, '')) LIKE ?)");
    params.push(q, q);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const allowedSort: Record<string, string> = {
    created_at: "o.created_at",
    amount_total: "o.amount_total",
    order_number: "o.order_number",
    payment_status: "o.payment_status",
  };
  const orderCol = allowedSort[filters?.sortBy || "created_at"] || "o.created_at";
  const orderDir = filters?.sortDir === "asc" ? "ASC" : "DESC";

  const pageSize = Math.min(Math.max(Number(filters?.pageSize) || 20, 1), 100);
  const page = Math.max(Number(filters?.page) || 1, 1);

  const countRow = await c.queryOne<{ cnt: number | string }>(
    `SELECT COUNT(*) AS cnt FROM orders o ${where}`,
    params
  );
  const total = Number(countRow?.cnt ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  const rows = await c.queryAll<Record<string, unknown>>(
    `SELECT o.*,
      (SELECT COUNT(*) FROM download_events de WHERE de.order_id = o.id AND de.outcome = 'allowed') AS dl_count,
      (SELECT ed.delivery_status FROM email_deliveries ed WHERE ed.order_id = o.id ORDER BY ed.created_at DESC LIMIT 1) AS latest_email
     FROM orders o
     ${where}
     ORDER BY ${orderCol} ${orderDir}
     LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );

  return {
    orders: rows.map((r) => {
      const base = mapOrder(r);
      return {
        ...base,
        stripeCheckoutSessionId: null,
        stripePaymentIntentId: null,
        stripeCheckoutSessionRedacted: redactStripeId(base.stripeCheckoutSessionId),
        stripePaymentIntentRedacted: redactStripeId(base.stripePaymentIntentId),
        downloadCount: Number(r.dl_count ?? 0),
        latestEmailStatus: r.latest_email ? String(r.latest_email) : null,
      };
    }),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

export async function updateOrderStatus(
  orderId: string,
  update: {
    paymentStatus?: PaymentStatus;
    fulfillmentStatus?: FulfillmentStatus;
    customerEmail?: string | null;
    stripePaymentIntentId?: string | null;
    amountTax?: number;
    amountTotal?: number;
    paidAt?: string | null;
    refundedAt?: string | null;
  }
): Promise<OrderRecord | null> {
  const c = await db();
  const current = await getOrderById(orderId, c);
  if (!current) return null;
  const now = new Date().toISOString();
  await c.execute(
    `UPDATE orders SET
      payment_status = ?, fulfillment_status = ?, customer_email = ?,
      stripe_payment_intent_id = ?, amount_tax = ?, amount_total = ?,
      paid_at = ?, refunded_at = ?, updated_at = ?
    WHERE id = ?`,
    [
      update.paymentStatus ?? current.paymentStatus,
      update.fulfillmentStatus ?? current.fulfillmentStatus,
      update.customerEmail !== undefined
        ? update.customerEmail
          ? update.customerEmail.toLowerCase()
          : null
        : current.customerEmail,
      update.stripePaymentIntentId !== undefined
        ? update.stripePaymentIntentId
        : current.stripePaymentIntentId,
      update.amountTax ?? current.amountTax,
      update.amountTotal ?? current.amountTotal,
      update.paidAt !== undefined ? update.paidAt : current.paidAt,
      update.refundedAt !== undefined ? update.refundedAt : current.refundedAt,
      now,
      orderId,
    ]
  );
  return getOrderById(orderId, c);
}

// --- Entitlements & Downloads ---
export async function countAllowedDownloadsForOrder(orderId: string): Promise<number> {
  const c = await db();
  const row = await c.queryOne<{ cnt: number | string }>(
    "SELECT COUNT(*) AS cnt FROM download_events WHERE order_id = ? AND outcome = 'allowed'",
    [orderId]
  );
  return Number(row?.cnt ?? 0);
}

export async function hasSuccessfulEmailDelivery(
  orderId: string,
  emailType: EmailDeliveryRecord["emailType"]
): Promise<boolean> {
  const c = await db();
  const row = await c.queryOne<{ found: number }>(
    `SELECT 1 AS found FROM email_deliveries
     WHERE order_id = ? AND email_type = ? AND delivery_status IN ('accepted', 'simulated')
     LIMIT 1`,
    [orderId, emailType]
  );
  return Boolean(row?.found);
}

export async function fulfillOrderAtomically(input: {
  orderId: string;
  customerEmail: string | null;
  stripePaymentIntentId: string | null;
  amountTax: number;
  amountTotal: number;
  digitalAssetId: string | null;
  outboxEmails?: Array<{
    idempotencyKey: string;
    emailType: EmailOutboxRecord["emailType"];
    recipient: string;
    subject: string;
    payloadBuilder: (rawToken: string, orderNumber: string) => Record<string, unknown>;
  }>;
}): Promise<{
  order: OrderRecord | null;
  outcome: "fulfilled" | "already_paid" | "terminal_protected" | "missing_asset" | "not_found";
  rawToken: string | null;
}> {
  const c = await db();
  const settings = await getStoreSettings(c);
  const pepper = getEnv().DOWNLOAD_TOKEN_SECRET;
  const nowIso = new Date().toISOString();

  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const row = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM orders WHERE id = ?${lockClause}`,
      [input.orderId]
    );

    if (!row) {
      return { order: null, outcome: "not_found" as const, rawToken: null };
    }

    const current = mapOrder(row);
    if (current.paymentStatus === "refunded" || current.paymentStatus === "disputed") {
      return { order: current, outcome: "terminal_protected" as const, rawToken: null };
    }

    const resolvedEmail = input.customerEmail
      ? input.customerEmail.toLowerCase()
      : current.customerEmail;
    const resolvedPi = input.stripePaymentIntentId ?? current.stripePaymentIntentId;

    // N-4: Check durable out-of-order Stripe payment facts BEFORE granting access.
    if (resolvedPi) {
      const priorFacts = await tx.queryAll<{ outcome: string }>(
        "SELECT outcome FROM stripe_payment_events WHERE stripe_payment_intent_id = ?",
        [resolvedPi]
      );
      const outcomes = new Set(priorFacts.map((f) => String(f.outcome)));
      const priorTerminalStatus: PaymentStatus | null = outcomes.has("full_refund")
        ? "refunded"
        : outcomes.has("dispute_opened") || outcomes.has("dispute_lost")
          ? "disputed"
          : null;

      if (priorTerminalStatus) {
        const revokes = settings.refundRevokesAccess;
        await tx.execute(
          `UPDATE orders SET
            payment_status = ?,
            fulfillment_status = ?,
            customer_email = ?,
            stripe_payment_intent_id = ?,
            amount_tax = ?,
            amount_total = ?,
            paid_at = COALESCE(paid_at, ?),
            refunded_at = CASE WHEN ? = 'refunded' THEN COALESCE(refunded_at, ?) ELSE refunded_at END,
            updated_at = ?
           WHERE id = ?`,
          [
            priorTerminalStatus,
            revokes ? "revoked" : current.fulfillmentStatus,
            resolvedEmail,
            resolvedPi,
            input.amountTax,
            input.amountTotal,
            nowIso,
            priorTerminalStatus,
            nowIso,
            nowIso,
            current.id,
          ]
        );
        if (revokes) {
          await tx.execute(
            "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'",
            [nowIso, current.id]
          );
        }
        const protectedRow = await tx.queryOne<Record<string, unknown>>(
          "SELECT * FROM orders WHERE id = ?",
          [current.id]
        );
        return {
          order: mapOrder(protectedRow!),
          outcome: "terminal_protected" as const,
          rawToken: null,
        };
      }
    }

    const existingActive = await tx.queryOne<{ id: string }>(
      "SELECT id FROM download_entitlements WHERE order_id = ? AND status = 'active' LIMIT 1",
      [current.id]
    );

    const alreadyPaid = current.paymentStatus === "paid";
    const fulfillmentStatus: FulfillmentStatus =
      existingActive || input.digitalAssetId ? "fulfilled" : "unfulfilled";

    await tx.execute(
      `UPDATE orders SET
        payment_status = 'paid',
        fulfillment_status = ?,
        customer_email = ?,
        stripe_payment_intent_id = ?,
        amount_tax = ?,
        amount_total = ?,
        paid_at = COALESCE(paid_at, ?),
        updated_at = ?
       WHERE id = ?`,
      [
        fulfillmentStatus,
        resolvedEmail,
        resolvedPi,
        input.amountTax,
        input.amountTotal,
        nowIso,
        nowIso,
        current.id,
      ]
    );

    let rawToken: string | null = null;
    if (!existingActive && input.digitalAssetId) {
      rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken, pepper);
      const expiresAt = new Date(
        Date.now() + settings.downloadExpiryDays * 24 * 60 * 60 * 1000
      ).toISOString();
      const entId = `ent_${crypto.randomUUID()}`;
      await tx.execute(
        `INSERT INTO download_entitlements (
          id, order_id, digital_asset_id, status, source, access_token_hash,
          expires_at, maximum_downloads, download_count, created_at, revoked_at, last_downloaded_at
        ) VALUES (?, ?, ?, 'active', 'email', ?, ?, ?, 0, ?, NULL, NULL)`,
        [
          entId,
          current.id,
          input.digitalAssetId,
          tokenHash,
          expiresAt,
          settings.maxDownloads,
          nowIso,
        ]
      );

      // Enqueue transactional outbox rows atomically with the entitlement grant
      if (input.outboxEmails && input.outboxEmails.length > 0) {
        for (const item of input.outboxEmails) {
          await enqueueEmailOutbox(
            {
              idempotencyKey: item.idempotencyKey,
              orderId: current.id,
              emailType: item.emailType,
              recipient: item.recipient,
              subject: item.subject,
              payload: item.payloadBuilder(rawToken, current.orderNumber),
            },
            tx
          );
        }
      }
    }

    const updatedRow = await tx.queryOne<Record<string, unknown>>(
      "SELECT * FROM orders WHERE id = ?",
      [current.id]
    );
    const updatedOrder = mapOrder(updatedRow!);

    if (!existingActive && !input.digitalAssetId) {
      return { order: updatedOrder, outcome: "missing_asset" as const, rawToken: null };
    }
    return {
      order: updatedOrder,
      outcome: alreadyPaid && existingActive ? ("already_paid" as const) : ("fulfilled" as const),
      rawToken,
    };
  });
}

export async function issueEntitlementForOrder(input: {
  orderId: string;
  digitalAssetId: string;
  revokeExisting?: boolean;
  expiryMinutes?: number;
  maximumDownloads?: number;
  source?: "email" | "browser" | "recovery" | "admin";
}): Promise<{ entitlement: DownloadEntitlementRecord; rawToken: string }> {
  const c = await db();
  const settings = await getStoreSettings(c);
  const pepper = getEnv().DOWNLOAD_TOKEN_SECRET;
  const rawToken = generateSecureToken(32);
  const tokenHash = hashToken(rawToken, pepper);
  const now = new Date();
  const ttlMs =
    input.expiryMinutes && input.expiryMinutes > 0
      ? input.expiryMinutes * 60 * 1000
      : settings.downloadExpiryDays * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
  const id = `ent_${crypto.randomUUID()}`;
  const source = input.source || "email";
  const maxDownloads = input.maximumDownloads ?? settings.maxDownloads;

  await c.transaction(async (tx) => {
    if (input.revokeExisting) {
      await tx.execute(
        "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'",
        [now.toISOString(), input.orderId]
      );
    }

    await tx.execute(
      `INSERT INTO download_entitlements (
        id, order_id, digital_asset_id, status, source, access_token_hash,
        expires_at, maximum_downloads, download_count, created_at, revoked_at, last_downloaded_at
      ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?, 0, ?, NULL, NULL)`,
      [
        id,
        input.orderId,
        input.digitalAssetId,
        source,
        tokenHash,
        expiresAt,
        maxDownloads,
        now.toISOString(),
      ]
    );
  });

  return {
    entitlement: (await getEntitlementById(id, c))!,
    rawToken,
  };
}

/**
 * Bounded browser-access entitlement issuance for /checkout/status (F-07):
 * - Only allowed within `maxAgeHours` (default 24h) of `paid_at`.
 * - Replaces any prior 'browser' entitlement (never touches long-lived 'email' links).
 * - Caps total 'browser' re-issuances per order (`maxBrowserTokens`, default 5).
 */
export async function issueBrowserEntitlementBounded(input: {
  order: OrderRecord;
  digitalAssetId: string;
  maxAgeHours?: number;
  maxBrowserTokens?: number;
  expiryMinutes?: number;
}): Promise<{ ok: true; rawToken: string; entitlement: DownloadEntitlementRecord } | { ok: false; reason: "window_expired" | "cap_reached" }> {
  const c = await db();
  const now = Date.now();
  const maxAgeMs = (input.maxAgeHours ?? 24) * 60 * 60 * 1000;
  const maxBrowserTokens = input.maxBrowserTokens ?? 5;
  const paidTime = input.order.paidAt ? new Date(input.order.paidAt).getTime() : 0;

  if (!paidTime || now - paidTime > maxAgeMs) {
    return { ok: false, reason: "window_expired" };
  }

  const settings = await getStoreSettings(c);
  const pepper = getEnv().DOWNLOAD_TOKEN_SECRET;
  const rawToken = generateSecureToken(32);
  const tokenHash = hashToken(rawToken, pepper);
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + (input.expiryMinutes ?? 120) * 60 * 1000).toISOString();
  const id = `ent_${crypto.randomUUID()}`;

  return c.transaction(async (tx) => {
    if (tx.dialect === "postgres") {
      await tx.queryOne("SELECT id FROM orders WHERE id = ? FOR UPDATE", [input.order.id]);
    }

    const cntRow = await tx.queryOne<{ cnt: number | string }>(
      "SELECT COUNT(*) AS cnt FROM download_entitlements WHERE order_id = ? AND source = 'browser'",
      [input.order.id]
    );
    const existingCount = Number(cntRow?.cnt ?? 0);
    if (existingCount >= maxBrowserTokens) {
      return { ok: false as const, reason: "cap_reached" as const };
    }

    await tx.execute(
      "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND source = 'browser' AND status = 'active'",
      [nowIso, input.order.id]
    );

    await tx.execute(
      `INSERT INTO download_entitlements (
        id, order_id, digital_asset_id, status, source, access_token_hash,
        expires_at, maximum_downloads, download_count, created_at, revoked_at, last_downloaded_at
      ) VALUES (?, ?, ?, 'active', 'browser', ?, ?, ?, 0, ?, NULL, NULL)`,
      [id, input.order.id, input.digitalAssetId, tokenHash, expiresAt, settings.maxDownloads, nowIso]
    );

    const ent = await getEntitlementById(id, tx);
    return { ok: true as const, rawToken, entitlement: ent! };
  });
}

export type AtomicDownloadReservation =
  | {
      ok: true;
      entitlement: DownloadEntitlementRecord;
      order: OrderRecord;
      product: ProductRecord;
      asset: DigitalAssetRecord;
      eventId: string;
    }
  | {
      ok: false;
      reason: "invalid" | "unpaid" | "revoked" | "expired" | "limit_reached" | "missing_asset";
      message: string;
    };

/**
 * Atomically reserves one download slot inside a single transaction with row-level
 * locking (`FOR UPDATE` on Postgres), closing the TOCTOU download-cap race (F-05).
 * Counter semantics: one unit = one authorized signed-URL reservation / response.
 */
export async function reserveDownloadAtomically(input: {
  rawToken: string;
  ipHash?: string | null;
  userAgent?: string | null;
}): Promise<AtomicDownloadReservation> {
  const trimmed = (input.rawToken || "").trim();
  if (!trimmed || trimmed.length < 16) {
    return { ok: false, reason: "invalid", message: "This download link is invalid." };
  }

  const c = await db();
  const pepper = getEnv().DOWNLOAD_TOKEN_SECRET;
  const tokenHash = hashToken(trimmed, pepper);
  const nowIso = new Date().toISOString();

  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const entRow = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM download_entitlements WHERE access_token_hash = ?${lockClause}`,
      [tokenHash]
    );
    if (!entRow) {
      return {
        ok: false as const,
        reason: "invalid" as const,
        message: "This download link was not found or has been replaced.",
      };
    }

    const entitlement = mapEntitlement(entRow);
    const ordRow = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM orders WHERE id = ?${lockClause}`,
      [entitlement.orderId]
    );
    if (!ordRow) {
      return { ok: false as const, reason: "unpaid" as const, message: "Order not found." };
    }
    const order = mapOrder(ordRow);

    const logDenied = async (outcome: DownloadEventRecord["outcome"]) => {
      await tx.execute(
        `INSERT INTO download_events (id, entitlement_id, order_id, outcome, ip_hash, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          `dl_${crypto.randomUUID()}`,
          entitlement.id,
          order.id,
          outcome,
          input.ipHash ?? null,
          input.userAgent ? input.userAgent.slice(0, 200) : null,
          nowIso,
        ]
      );
    };

    if (order.paymentStatus !== "paid") {
      await logDenied("denied_revoked");
      return { ok: false as const, reason: "unpaid" as const, message: "Payment for this order is not active." };
    }
    if (entitlement.status !== "active") {
      await logDenied("denied_revoked");
      return {
        ok: false as const,
        reason: "revoked" as const,
        message: "This download link has been revoked or replaced by a newer link.",
      };
    }
    if (new Date(entitlement.expiresAt).getTime() <= Date.now()) {
      await logDenied("denied_expired");
      return {
        ok: false as const,
        reason: "expired" as const,
        message: "This download link has expired. You can request a fresh link using your purchase email.",
      };
    }

    const orderDlRow = await tx.queryOne<{ cnt: number | string }>(
      "SELECT COUNT(*) AS cnt FROM download_events WHERE order_id = ? AND outcome = 'allowed'",
      [order.id]
    );
    const orderAllowed = Number(orderDlRow?.cnt ?? 0);
    if (
      entitlement.downloadCount >= entitlement.maximumDownloads ||
      orderAllowed >= entitlement.maximumDownloads
    ) {
      await logDenied("denied_limit");
      return {
        ok: false as const,
        reason: "limit_reached" as const,
        message: "This order has reached its maximum download count. Contact support if you need help.",
      };
    }

    const product = await getProductById(order.productId, tx);
    const settings = await getStoreSettings(tx);
    const assetId =
      settings.replacementAssetBehavior === "latest_version" && product?.digitalAssetId
        ? product.digitalAssetId
        : entitlement.digitalAssetId;
    const asset = await getDigitalAssetById(assetId, tx);
    if (!asset || asset.status !== "ready" || !product) {
      await logDenied("denied_missing_asset");
      return {
        ok: false as const,
        reason: "missing_asset" as const,
        message: "The downloadable file is temporarily unavailable. Please contact support.",
      };
    }

    const eventId = `dl_${crypto.randomUUID()}`;
    await tx.execute(
      "UPDATE download_entitlements SET download_count = download_count + 1, last_downloaded_at = ? WHERE id = ?",
      [nowIso, entitlement.id]
    );
    await tx.execute(
      `INSERT INTO download_events (id, entitlement_id, order_id, outcome, ip_hash, user_agent, created_at)
       VALUES (?, ?, ?, 'allowed', ?, ?, ?)`,
      [
        eventId,
        entitlement.id,
        order.id,
        input.ipHash ?? null,
        input.userAgent ? input.userAgent.slice(0, 200) : null,
        nowIso,
      ]
    );

    return {
      ok: true as const,
      entitlement: {
        ...entitlement,
        downloadCount: entitlement.downloadCount + 1,
        lastDownloadedAt: nowIso,
      },
      order,
      product,
      asset,
      eventId,
    };
  });
}

export async function rollbackDownloadReservation(
  entitlementId: string,
  eventId: string
): Promise<void> {
  const c = await db();
  await c.transaction(async (tx) => {
    await tx.execute(
      "DELETE FROM download_events WHERE id = ? AND outcome = 'allowed'",
      [eventId]
    );
    await tx.execute(
      "UPDATE download_entitlements SET download_count = CASE WHEN download_count > 0 THEN download_count - 1 ELSE 0 END WHERE id = ?",
      [entitlementId]
    );
  });
}

export async function getEntitlementById(
  id: string,
  client?: DbClient
): Promise<DownloadEntitlementRecord | null> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM download_entitlements WHERE id = ?",
    [id]
  );
  return row ? mapEntitlement(row) : null;
}

export async function getEntitlementByRawToken(rawToken: string): Promise<DownloadEntitlementRecord | null> {
  const c = await db();
  const tokenHash = hashToken(rawToken, getEnv().DOWNLOAD_TOKEN_SECRET);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM download_entitlements WHERE access_token_hash = ?",
    [tokenHash]
  );
  return row ? mapEntitlement(row) : null;
}

export async function listEntitlementsForOrder(orderId: string): Promise<DownloadEntitlementRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM download_entitlements WHERE order_id = ? ORDER BY created_at DESC",
    [orderId]
  );
  return rows.map(mapEntitlement);
}

export async function revokeEntitlementsForOrder(orderId: string): Promise<void> {
  const c = await db();
  await c.execute(
    "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'",
    [new Date().toISOString(), orderId]
  );
}

export async function incrementDownloadCount(entitlementId: string): Promise<void> {
  const c = await db();
  await c.execute(
    "UPDATE download_entitlements SET download_count = download_count + 1, last_downloaded_at = ? WHERE id = ?",
    [new Date().toISOString(), entitlementId]
  );
}

export async function recordDownloadEvent(input: {
  entitlementId: string;
  orderId: string;
  outcome: DownloadEventRecord["outcome"];
  ipHash?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  const c = await db();
  const id = `dl_${crypto.randomUUID()}`;
  await c.execute(
    `INSERT INTO download_events (id, entitlement_id, order_id, outcome, ip_hash, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.entitlementId,
      input.orderId,
      input.outcome,
      input.ipHash ?? null,
      input.userAgent ? input.userAgent.slice(0, 200) : null,
      new Date().toISOString(),
    ]
  );
}

export async function listDownloadEventsForOrder(orderId: string): Promise<DownloadEventRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM download_events WHERE order_id = ? ORDER BY created_at DESC LIMIT 50",
    [orderId]
  );
  return rows.map((row) => ({
    id: String(row.id),
    entitlementId: String(row.entitlement_id),
    orderId: String(row.order_id),
    outcome: String(row.outcome) as DownloadEventRecord["outcome"],
    ipHash: row.ip_hash ? String(row.ip_hash) : null,
    userAgent: row.user_agent ? String(row.user_agent) : null,
    createdAt: String(row.created_at),
  }));
}

export async function getDownloadDiagnostics(environment: EnvironmentMode) {
  const c = await db();
  const byOutcomeRows = await c.queryAll<{ outcome: string; cnt: number | string }>(
    `SELECT de.outcome, COUNT(*) AS cnt
     FROM download_events de
     JOIN orders o ON o.id = de.order_id
     WHERE o.environment = ?
     GROUP BY de.outcome`,
    [environment]
  );

  const outcomes: Record<string, number> = {};
  for (const r of byOutcomeRows) outcomes[r.outcome] = Number(r.cnt);

  const paidWithoutRow = await c.queryOne<{ cnt: number | string }>(
    `SELECT COUNT(*) AS cnt FROM orders o
     WHERE o.environment = ? AND o.payment_status = 'paid'
     AND NOT EXISTS (
       SELECT 1 FROM download_events de WHERE de.order_id = o.id AND de.outcome = 'allowed'
     )`,
    [environment]
  );
  const paidWithoutDownload = Number(paidWithoutRow?.cnt ?? 0);

  const events = await c.queryAll<Record<string, unknown>>(
    `SELECT de.id, de.order_id, o.order_number, o.environment, de.outcome, de.created_at,
            da.version AS asset_version
     FROM download_events de
     JOIN orders o ON o.id = de.order_id
     LEFT JOIN download_entitlements ent ON ent.id = de.entitlement_id
     LEFT JOIN digital_assets da ON da.id = ent.digital_asset_id
     WHERE o.environment = ?
     ORDER BY de.created_at DESC
     LIMIT 100`,
    [environment]
  );

  return {
    environment,
    totalAllowed: outcomes.allowed || 0,
    totalDenied: Object.entries(outcomes)
      .filter(([k]) => k !== "allowed")
      .reduce((acc, [, v]) => acc + v, 0),
    byOutcome: outcomes,
    paidWithoutDownload,
    events: events.map((e) => ({
      id: String(e.id),
      orderId: String(e.order_id),
      orderNumber: String(e.order_number),
      environment: String(e.environment),
      assetVersion: e.asset_version ? Number(e.asset_version) : null,
      outcome: String(e.outcome),
      createdAt: String(e.created_at),
    })),
  };
}

// --- Customers (derived from orders — no CRM bloat) ---
export async function listCustomers(filters?: {
  search?: string;
  environment?: EnvironmentMode;
}): Promise<CustomerSummary[]> {
  const c = await db();
  const conditions = ["customer_email IS NOT NULL", "TRIM(customer_email) != ''"];
  const params: Array<string> = [];
  if (filters?.environment) {
    conditions.push("environment = ?");
    params.push(filters.environment);
  }
  if (filters?.search && filters.search.trim()) {
    conditions.push("LOWER(customer_email) LIKE ?");
    params.push(`%${filters.search.trim().toLowerCase()}%`);
  }
  const aggExpr =
    c.dialect === "postgres"
      ? "STRING_AGG(order_number, ',')"
      : "GROUP_CONCAT(order_number, ',')";
  const rows = await c.queryAll<Record<string, unknown>>(
    `SELECT
      LOWER(customer_email) AS email,
      MIN(created_at) AS first_purchase_at,
      MAX(created_at) AS last_purchase_at,
      SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
      COUNT(*) AS total_count,
      SUM(CASE WHEN payment_status = 'paid' THEN amount_total ELSE 0 END) AS total_spent,
      ${aggExpr} AS order_numbers
     FROM orders
     WHERE ${conditions.join(" AND ")}
     GROUP BY LOWER(customer_email)
     ORDER BY last_purchase_at DESC
     LIMIT 100`,
    params
  );

  return rows.map((r) => ({
    email: String(r.email),
    firstPurchaseAt: String(r.first_purchase_at),
    lastPurchaseAt: String(r.last_purchase_at),
    paidOrderCount: Number(r.paid_count ?? 0),
    totalOrderCount: Number(r.total_count ?? 0),
    totalSpentCents: Number(r.total_spent ?? 0),
    orderNumbers: r.order_numbers ? String(r.order_numbers).split(",") : [],
  }));
}

// --- Webhooks ---
export async function getWebhookEvent(eventId: string): Promise<WebhookEventRecord | null> {
  const c = await db();
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM webhook_events WHERE event_id = ?",
    [eventId]
  );
  if (!row) return null;
  return {
    eventId: String(row.event_id),
    provider: "stripe",
    eventType: String(row.event_type),
    processingStatus: String(row.processing_status) as WebhookEventRecord["processingStatus"],
    attemptCount: row.attempt_count ? Number(row.attempt_count) : 1,
    leaseToken: row.lease_token ? String(row.lease_token) : null,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    processedAt: String(row.processed_at),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
  };
}

export async function listRecentWebhookEvents(limit = 20): Promise<WebhookEventRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM webhook_events ORDER BY processed_at DESC LIMIT ?",
    [Math.min(limit, 100)]
  );
  return rows.map((row) => ({
    eventId: String(row.event_id),
    provider: "stripe",
    eventType: String(row.event_type),
    processingStatus: String(row.processing_status) as WebhookEventRecord["processingStatus"],
    attemptCount: row.attempt_count ? Number(row.attempt_count) : 1,
    leaseToken: row.lease_token ? String(row.lease_token) : null,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    processedAt: String(row.processed_at),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
  }));
}

export async function recordWebhookEvent(input: {
  eventId: string;
  eventType: string;
  processingStatus: WebhookEventRecord["processingStatus"];
  failureReason?: string | null;
}): Promise<boolean> {
  const c = await db();
  const nowIso = new Date().toISOString();
  const sql =
    c.dialect === "postgres"
      ? `INSERT INTO webhook_events (event_id, provider, event_type, processing_status, claimed_at, attempt_count, lease_token, lease_expires_at, processed_at, failure_reason)
         VALUES (?, 'stripe', ?, ?, ?, 1, NULL, NULL, ?, ?)
         ON CONFLICT (event_id) DO NOTHING`
      : `INSERT OR IGNORE INTO webhook_events (event_id, provider, event_type, processing_status, claimed_at, attempt_count, lease_token, lease_expires_at, processed_at, failure_reason)
         VALUES (?, 'stripe', ?, ?, ?, 1, NULL, NULL, ?, ?)`;
  const res = await c.execute(sql, [
    input.eventId,
    input.eventType,
    input.processingStatus,
    nowIso,
    nowIso,
    input.failureReason ?? null,
  ]);
  return res.rowCount > 0;
}

export type ClaimWebhookResult =
  | { outcome: "claimed"; leaseToken: string; attemptCount: number }
  | { outcome: "duplicate" }
  | { outcome: "permanent_failed" }
  | { outcome: "in_progress" };

/**
 * Atomically claims a Stripe webhook event with a unique fencing lease token (N-2, N-6):
 * - Inserts new event as 'processing' with fresh lease_token & lease_expires_at.
 * - Reclaims ONLY if prior status is 'failed' OR a 'processing' lease is expired.
 * - Never reclaims 'processed', 'ignored', or 'permanent_failed'.
 * - Only treats unique-constraint errors as 'in_progress'; rethrows all other DB errors.
 */
export async function claimWebhookEvent(input: {
  eventId: string;
  eventType: string;
  staleLeaseMs?: number;
}): Promise<ClaimWebhookResult> {
  const c = await db();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const leaseMs = input.staleLeaseMs ?? 2 * 60_000;
  const leaseExpiresAt = new Date(now + leaseMs).toISOString();
  const staleIso = new Date(now - leaseMs).toISOString();

  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const existing = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM webhook_events WHERE event_id = ?${lockClause}`,
      [input.eventId]
    );

    if (!existing) {
      const leaseToken = crypto.randomUUID();
      try {
        await tx.execute(
          `INSERT INTO webhook_events (
            event_id, provider, event_type, processing_status, claimed_at,
            attempt_count, lease_token, lease_expires_at, processed_at, failure_reason
          ) VALUES (?, 'stripe', ?, 'processing', ?, 1, ?, ?, ?, NULL)`,
          [input.eventId, input.eventType, nowIso, leaseToken, leaseExpiresAt, nowIso]
        );
        return { outcome: "claimed" as const, leaseToken, attemptCount: 1 };
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return { outcome: "in_progress" as const };
        }
        throw err;
      }
    }

    const status = String(existing.processing_status);
    if (status === "processed" || status === "ignored") {
      return { outcome: "duplicate" as const };
    }
    if (status === "permanent_failed") {
      return { outcome: "permanent_failed" as const };
    }

    if (status === "processing") {
      const leaseExp = existing.lease_expires_at ? String(existing.lease_expires_at) : null;
      const claimedAt = existing.claimed_at ? String(existing.claimed_at) : String(existing.processed_at);
      const stillActive = leaseExp ? leaseExp > nowIso : claimedAt > staleIso;
      if (stillActive) {
        return { outcome: "in_progress" as const };
      }
    }

    const leaseToken = crypto.randomUUID();
    const nextAttempt = Number(existing.attempt_count ?? 1) + 1;
    const upd = await tx.execute(
      `UPDATE webhook_events
       SET processing_status = 'processing',
           claimed_at = ?,
           attempt_count = ?,
           lease_token = ?,
           lease_expires_at = ?,
           failure_reason = NULL
       WHERE event_id = ? AND processing_status IN ('failed', 'processing')`,
      [nowIso, nextAttempt, leaseToken, leaseExpiresAt, input.eventId]
    );
    if (upd.rowCount !== 1) {
      return { outcome: "in_progress" as const };
    }
    return { outcome: "claimed" as const, leaseToken, attemptCount: nextAttempt };
  });
}

/**
 * Fenced webhook finalization (N-2): only the current lease owner may transition
 * a 'processing' event to its terminal/retryable outcome.
 */
export async function finalizeWebhookEvent(input: {
  eventId: string;
  leaseToken: string;
  processingStatus: "processed" | "ignored" | "failed" | "permanent_failed";
  failureReason?: string | null;
}): Promise<{ updated: boolean }> {
  const c = await db();
  const res = await c.execute(
    `UPDATE webhook_events
     SET processing_status = ?,
         processed_at = ?,
         failure_reason = ?,
         lease_token = NULL,
         lease_expires_at = NULL
     WHERE event_id = ? AND lease_token = ? AND processing_status = 'processing'`,
    [
      input.processingStatus,
      new Date().toISOString(),
      input.failureReason ? input.failureReason.slice(0, 200) : null,
      input.eventId,
      input.leaseToken,
    ]
  );
  return { updated: res.rowCount === 1 };
}

export async function heartbeatWebhookLease(
  eventId: string,
  leaseToken: string,
  extendMs = 2 * 60_000
): Promise<boolean> {
  const c = await db();
  const newExp = new Date(Date.now() + extendMs).toISOString();
  const res = await c.execute(
    `UPDATE webhook_events
     SET lease_expires_at = ?
     WHERE event_id = ? AND lease_token = ? AND processing_status = 'processing'`,
    [newExp, eventId, leaseToken]
  );
  return res.rowCount === 1;
}

// --- Durable Stripe Payment Facts (N-4) ---
export async function recordStripePaymentEvent(input: {
  eventId: string;
  stripePaymentIntentId: string;
  stripeChargeId?: string | null;
  eventType: string;
  outcome: StripePaymentEventOutcome;
  amountCents?: number | null;
  currency?: string | null;
  rawStatus?: string | null;
}): Promise<boolean> {
  const c = await db();
  const nowIso = new Date().toISOString();
  const sql =
    c.dialect === "postgres"
      ? `INSERT INTO stripe_payment_events (
          event_id, stripe_payment_intent_id, stripe_charge_id, event_type, outcome,
          amount_cents, currency, raw_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (event_id) DO NOTHING`
      : `INSERT OR IGNORE INTO stripe_payment_events (
          event_id, stripe_payment_intent_id, stripe_charge_id, event_type, outcome,
          amount_cents, currency, raw_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const res = await c.execute(sql, [
    input.eventId,
    input.stripePaymentIntentId,
    input.stripeChargeId ?? null,
    input.eventType,
    input.outcome,
    input.amountCents ?? null,
    input.currency ?? null,
    input.rawStatus ?? null,
    nowIso,
  ]);
  return res.rowCount > 0;
}

export async function getStripePaymentEventsForIntent(
  stripePaymentIntentId: string
): Promise<StripePaymentEventRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM stripe_payment_events WHERE stripe_payment_intent_id = ? ORDER BY created_at ASC",
    [stripePaymentIntentId]
  );
  return rows.map((r) => ({
    eventId: String(r.event_id),
    stripePaymentIntentId: String(r.stripe_payment_intent_id),
    stripeChargeId: r.stripe_charge_id ? String(r.stripe_charge_id) : null,
    eventType: String(r.event_type),
    outcome: String(r.outcome) as StripePaymentEventOutcome,
    amountCents: r.amount_cents === null || r.amount_cents === undefined ? null : Number(r.amount_cents),
    currency: r.currency ? String(r.currency) : null,
    rawStatus: r.raw_status ? String(r.raw_status) : null,
    createdAt: String(r.created_at),
  }));
}

// --- Operational Alerts (N-8) ---
export async function createOperationalAlert(input: {
  category: string;
  severity: OperationalAlertRecord["severity"];
  sourceId?: string | null;
  message: string;
  detail?: Record<string, unknown>;
}): Promise<OperationalAlertRecord> {
  const c = await db();
  const id = `alt_${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const detailJson = JSON.stringify(input.detail || {});
  await c.execute(
    `INSERT INTO operational_alerts (id, category, severity, source_id, message, detail_json, acknowledged_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
    [id, input.category, input.severity, input.sourceId ?? null, input.message.slice(0, 400), detailJson, nowIso]
  );
  return {
    id,
    category: input.category,
    severity: input.severity,
    sourceId: input.sourceId ?? null,
    message: input.message.slice(0, 400),
    detailJson,
    acknowledgedAt: null,
    createdAt: nowIso,
  };
}

export async function listOperationalAlerts(limit = 50): Promise<OperationalAlertRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM operational_alerts ORDER BY created_at DESC LIMIT ?",
    [Math.min(limit, 200)]
  );
  return rows.map((r) => ({
    id: String(r.id),
    category: String(r.category),
    severity: String(r.severity) as OperationalAlertRecord["severity"],
    sourceId: r.source_id ? String(r.source_id) : null,
    message: String(r.message),
    detailJson: String(r.detail_json || "{}"),
    acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
    createdAt: String(r.created_at),
  }));
}

export async function acknowledgeOperationalAlert(id: string): Promise<{
  found: boolean;
  alreadyAcknowledged: boolean;
  alert: OperationalAlertRecord | null;
}> {
  const c = await db();
  const nowIso = new Date().toISOString();
  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const row = await tx.queryOne<Record<string, unknown>>(
      `SELECT * FROM operational_alerts WHERE id = ?${lockClause}`,
      [id]
    );
    if (!row) {
      return { found: false, alreadyAcknowledged: false, alert: null };
    }
    const alreadyAcknowledged = Boolean(row.acknowledged_at);
    if (!alreadyAcknowledged) {
      await tx.execute(
        "UPDATE operational_alerts SET acknowledged_at = COALESCE(acknowledged_at, ?) WHERE id = ?",
        [nowIso, id]
      );
    }
    const updated = await tx.queryOne<Record<string, unknown>>(
      "SELECT * FROM operational_alerts WHERE id = ?",
      [id]
    );
    const r = updated || row;
    return {
      found: true,
      alreadyAcknowledged,
      alert: {
        id: String(r.id),
        category: String(r.category),
        severity: String(r.severity) as OperationalAlertRecord["severity"],
        sourceId: r.source_id ? String(r.source_id) : null,
        message: String(r.message),
        detailJson: String(r.detail_json || "{}"),
        acknowledgedAt: r.acknowledged_at ? String(r.acknowledged_at) : null,
        createdAt: String(r.created_at),
      },
    };
  });
}

// --- Transactional Email Outbox ---
export async function enqueueEmailOutbox(
  input: {
    idempotencyKey: string;
    orderId: string | null;
    emailType: EmailOutboxRecord["emailType"];
    recipient: string;
    subject: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  },
  client?: DbClient
): Promise<boolean> {
  const c = await db(client);
  const id = `obx_${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const sql =
    c.dialect === "postgres"
      ? `INSERT INTO email_outbox (
          id, idempotency_key, order_id, email_type, recipient, subject, payload_json,
          status, lease_token, lease_expires_at, attempt_count, max_attempts,
          next_attempt_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, 0, ?, ?, NULL, ?, ?)
        ON CONFLICT (idempotency_key) DO NOTHING`
      : `INSERT OR IGNORE INTO email_outbox (
          id, idempotency_key, order_id, email_type, recipient, subject, payload_json,
          status, lease_token, lease_expires_at, attempt_count, max_attempts,
          next_attempt_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, 0, ?, ?, NULL, ?, ?)`;
  const res = await c.execute(sql, [
    id,
    input.idempotencyKey,
    input.orderId,
    input.emailType,
    input.recipient.toLowerCase(),
    input.subject.slice(0, 200),
    JSON.stringify(input.payload),
    input.maxAttempts ?? 5,
    nowIso,
    nowIso,
    nowIso,
  ]);
  return res.rowCount > 0;
}

function mapEmailOutbox(row: Record<string, unknown>): EmailOutboxRecord {
  return {
    id: String(row.id),
    idempotencyKey: String(row.idempotency_key),
    orderId: row.order_id ? String(row.order_id) : null,
    emailType: String(row.email_type) as EmailOutboxRecord["emailType"],
    recipient: String(row.recipient),
    subject: String(row.subject),
    payloadJson: String(row.payload_json),
    status: String(row.status) as EmailOutboxRecord["status"],
    leaseToken: row.lease_token ? String(row.lease_token) : null,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : null,
    attemptCount: Number(row.attempt_count ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    nextAttemptAt: String(row.next_attempt_at),
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function claimNextEmailOutboxBatch(
  limit = 5,
  leaseMs = 60_000
): Promise<Array<EmailOutboxRecord & { leaseToken: string }>> {
  const c = await db();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const leaseExpiresAt = new Date(now + leaseMs).toISOString();

  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE SKIP LOCKED" : "";
    const candidates = await tx.queryAll<Record<string, unknown>>(
      `SELECT * FROM email_outbox
       WHERE (
         (status IN ('pending', 'failed') AND next_attempt_at <= ?)
         OR (status = 'processing' AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?)
       )
       ORDER BY next_attempt_at ASC
       LIMIT ?${lockClause}`,
      [nowIso, nowIso, Math.min(limit, 25)]
    );

    const claimed: Array<EmailOutboxRecord & { leaseToken: string }> = [];
    for (const row of candidates) {
      const id = String(row.id);
      const leaseToken = crypto.randomUUID();
      const nextAttempt = Number(row.attempt_count ?? 0) + 1;
      const upd = await tx.execute(
        `UPDATE email_outbox
         SET status = 'processing', lease_token = ?, lease_expires_at = ?, attempt_count = ?, updated_at = ?
         WHERE id = ? AND (status IN ('pending', 'failed') OR (status = 'processing' AND lease_expires_at <= ?))`,
        [leaseToken, leaseExpiresAt, nextAttempt, nowIso, id, nowIso]
      );
      if (upd.rowCount === 1) {
        claimed.push({
          ...mapEmailOutbox(row),
          status: "processing",
          leaseToken,
          leaseExpiresAt,
          attemptCount: nextAttempt,
          updatedAt: nowIso,
        });
      }
    }
    return claimed;
  });
}

export async function completeEmailOutboxItem(input: {
  id: string;
  leaseToken: string;
  outcome: "sent" | "failed" | "permanent_failed";
  error?: string | null;
  retryDelayMs?: number;
}): Promise<{ updated: boolean }> {
  const c = await db();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const nextAttemptAt = new Date(now + (input.retryDelayMs ?? 30_000)).toISOString();
  const res = await c.execute(
    `UPDATE email_outbox
     SET status = ?,
         lease_token = NULL,
         lease_expires_at = NULL,
         next_attempt_at = ?,
         last_error = ?,
         updated_at = ?
     WHERE id = ? AND lease_token = ? AND status = 'processing'`,
    [
      input.outcome,
      input.outcome === "failed" ? nextAttemptAt : nowIso,
      input.error ? input.error.slice(0, 300) : null,
      nowIso,
      input.id,
      input.leaseToken,
    ]
  );
  return { updated: res.rowCount === 1 };
}

export async function listEmailOutbox(limit = 50): Promise<EmailOutboxRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT ?",
    [Math.min(limit, 100)]
  );
  return rows.map(mapEmailOutbox);
}

/**
 * Safely requeues a single failed or permanent_failed email outbox item for immediate retry.
 * Never re-arms 'sent' or currently 'processing' rows so duplicates cannot be triggered.
 */
export async function retryEmailOutboxItem(id: string): Promise<{
  outcome: "requeued" | "already_sent" | "in_progress" | "not_found";
}> {
  const c = await db();
  const nowIso = new Date().toISOString();
  return c.transaction(async (tx) => {
    const lockClause = tx.dialect === "postgres" ? " FOR UPDATE" : "";
    const row = await tx.queryOne<Record<string, unknown>>(
      `SELECT id, status FROM email_outbox WHERE id = ?${lockClause}`,
      [id]
    );
    if (!row) return { outcome: "not_found" as const };
    const status = String(row.status);
    if (status === "sent") return { outcome: "already_sent" as const };
    if (status === "processing") return { outcome: "in_progress" as const };
    if (status === "pending") {
      await tx.execute(
        "UPDATE email_outbox SET next_attempt_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'",
        [nowIso, nowIso, id]
      );
      return { outcome: "requeued" as const };
    }

    const upd = await tx.execute(
      `UPDATE email_outbox
       SET status = 'pending',
           lease_token = NULL,
           lease_expires_at = NULL,
           attempt_count = 0,
           last_error = NULL,
           next_attempt_at = ?,
           updated_at = ?
       WHERE id = ? AND status IN ('failed', 'permanent_failed')`,
      [nowIso, nowIso, id]
    );
    return upd.rowCount === 1
      ? { outcome: "requeued" as const }
      : { outcome: "in_progress" as const };
  });
}

// --- Durable Storage Deletion Queue (N-3) ---
export async function isStorageKeyProtected(storageKey: string): Promise<boolean> {
  const c = await db();
  const asset = await c.queryOne<{ id: string }>(
    "SELECT id FROM digital_assets WHERE private_storage_key = ? LIMIT 1",
    [storageKey]
  );
  if (asset) return true;
  const nowIso = new Date().toISOString();
  const activeIntent = await c.queryOne<{ id: string }>(
    `SELECT id FROM upload_intents
     WHERE storage_key = ?
       AND status IN ('pending', 'processing')
       AND expires_at > ?
     LIMIT 1`,
    [storageKey, nowIso]
  );
  return Boolean(activeIntent);
}

export async function enqueueStorageDeletion(input: {
  storageProvider: string;
  storageKey: string;
  reason: string;
}): Promise<StorageDeletionRecord> {
  const c = await db();
  const id = `del_${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  await c.execute(
    `INSERT INTO storage_deletions (id, storage_provider, storage_key, reason, status, attempt_count, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', 0, NULL, ?, ?)`,
    [id, input.storageProvider, input.storageKey, input.reason.slice(0, 200), nowIso, nowIso]
  );
  return {
    id,
    storageProvider: input.storageProvider,
    storageKey: input.storageKey,
    reason: input.reason.slice(0, 200),
    status: "pending",
    attemptCount: 0,
    lastError: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function listPendingStorageDeletions(limit = 50): Promise<StorageDeletionRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM storage_deletions WHERE status IN ('pending', 'failed') ORDER BY created_at ASC LIMIT ?",
    [Math.min(limit, 200)]
  );
  return rows.map((r) => ({
    id: String(r.id),
    storageProvider: String(r.storage_provider),
    storageKey: String(r.storage_key),
    reason: String(r.reason),
    status: String(r.status) as StorageDeletionRecord["status"],
    attemptCount: Number(r.attempt_count ?? 0),
    lastError: r.last_error ? String(r.last_error) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

export async function markStorageDeletionResult(input: {
  id: string;
  status: "completed" | "skipped_registered" | "failed";
  error?: string | null;
}): Promise<void> {
  const c = await db();
  await c.execute(
    `UPDATE storage_deletions
     SET status = ?, attempt_count = attempt_count + 1, last_error = ?, updated_at = ?
     WHERE id = ?`,
    [input.status, input.error ? input.error.slice(0, 200) : null, new Date().toISOString(), input.id]
  );
}

// --- Email Deliveries ---
export async function recordEmailDelivery(input: {
  orderId: string | null;
  emailType: EmailDeliveryRecord["emailType"];
  recipient: string;
  deliveryStatus: EmailDeliveryRecord["deliveryStatus"];
  providerMessageId?: string | null;
  failureReason?: string | null;
}): Promise<EmailDeliveryRecord> {
  const c = await db();
  const id = `eml_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const sentAt =
    input.deliveryStatus === "accepted" || input.deliveryStatus === "simulated" ? now : null;
  await c.execute(
    `INSERT INTO email_deliveries (
      id, order_id, email_type, recipient, delivery_status,
      provider_message_id, attempt_count, sent_at, failure_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [
      id,
      input.orderId,
      input.emailType,
      input.recipient,
      input.deliveryStatus,
      input.providerMessageId ?? null,
      sentAt,
      input.failureReason ?? null,
      now,
    ]
  );

  return {
    id,
    orderId: input.orderId,
    emailType: input.emailType,
    recipient: input.recipient,
    deliveryStatus: input.deliveryStatus,
    providerMessageId: input.providerMessageId ?? null,
    attemptCount: 1,
    sentAt,
    failureReason: input.failureReason ?? null,
    createdAt: now,
  };
}

export async function listEmailDeliveriesForOrder(orderId: string): Promise<EmailDeliveryRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM email_deliveries WHERE order_id = ? ORDER BY created_at DESC LIMIT 50",
    [orderId]
  );
  return rows.map((row) => ({
    id: String(row.id),
    orderId: row.order_id ? String(row.order_id) : null,
    emailType: String(row.email_type) as EmailDeliveryRecord["emailType"],
    recipient: String(row.recipient),
    deliveryStatus: String(row.delivery_status) as EmailDeliveryRecord["deliveryStatus"],
    providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
    attemptCount: Number(row.attempt_count),
    sentAt: row.sent_at ? String(row.sent_at) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    createdAt: String(row.created_at),
  }));
}

export async function getEmailDiagnostics() {
  const c = await db();
  const counts = await c.queryAll<{ email_type: string; delivery_status: string; cnt: number | string }>(
    `SELECT email_type, delivery_status, COUNT(*) AS cnt
     FROM email_deliveries
     GROUP BY email_type, delivery_status`
  );

  const rows = await c.queryAll<Record<string, unknown>>(
    `SELECT ed.*, o.order_number
     FROM email_deliveries ed
     LEFT JOIN orders o ON o.id = ed.order_id
     ORDER BY ed.created_at DESC
     LIMIT 100`
  );

  return {
    counts: counts.map((row) => ({
      emailType: row.email_type,
      deliveryStatus: row.delivery_status,
      count: Number(row.cnt),
    })),
    deliveries: rows.map((row) => ({
      id: String(row.id),
      orderId: row.order_id ? String(row.order_id) : null,
      orderNumber: row.order_number ? String(row.order_number) : null,
      emailType: String(row.email_type),
      recipient: String(row.recipient),
      deliveryStatus: String(row.delivery_status),
      providerMessageId: row.provider_message_id ? String(row.provider_message_id) : null,
      failureReason: row.failure_reason ? String(row.failure_reason) : null,
      createdAt: String(row.created_at),
    })),
  };
}

// --- Settings ---
export async function getStoreSettings(client?: DbClient): Promise<StoreSettingsRecord> {
  const c = await db(client);
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT * FROM store_settings WHERE id = 'default'"
  );
  if (!row) {
    throw new Error("Default store_settings row is missing. Run database migrations.");
  }
  return mapSettings(row);
}

export async function updateStoreSettings(
  patch: Partial<Omit<StoreSettingsRecord, "id" | "updatedAt">>
): Promise<StoreSettingsRecord> {
  const c = await db();
  const current = await getStoreSettings(c);
  const now = new Date().toISOString();
  await c.execute(
    `UPDATE store_settings SET
      business_name = ?, legal_entity = ?, support_email = ?, store_status = ?,
      checkout_enabled = ?, download_expiry_days = ?, max_downloads = ?,
      refund_revokes_access = ?, replacement_asset_behavior = ?,
      announcement_banner = ?, updated_at = ?
    WHERE id = 'default'`,
    [
      patch.businessName ?? current.businessName,
      patch.legalEntity ?? current.legalEntity,
      patch.supportEmail ?? current.supportEmail,
      patch.storeStatus ?? current.storeStatus,
      (patch.checkoutEnabled ?? current.checkoutEnabled) ? 1 : 0,
      patch.downloadExpiryDays ?? current.downloadExpiryDays,
      patch.maxDownloads ?? current.maxDownloads,
      (patch.refundRevokesAccess ?? current.refundRevokesAccess) ? 1 : 0,
      patch.replacementAssetBehavior ?? current.replacementAssetBehavior,
      patch.announcementBanner ?? current.announcementBanner,
      now,
    ]
  );
  return getStoreSettings(c);
}

// --- Admin Audit Logs ---
export async function recordAdminAuditLog(input: {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome: "success" | "failure";
  detail?: string | null;
}): Promise<void> {
  const c = await db();
  const id = `aud_${crypto.randomUUID()}`;
  await c.execute(
    `INSERT INTO admin_audit_logs (id, actor_email, action, target_type, target_id, outcome, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.actorEmail,
      input.action,
      input.targetType,
      input.targetId ?? null,
      input.outcome,
      input.detail ? input.detail.slice(0, 300) : null,
      new Date().toISOString(),
    ]
  );
}

export async function listRecentAuditLogs(limit = 30): Promise<AdminAuditLogRecord[]> {
  const c = await db();
  const rows = await c.queryAll<Record<string, unknown>>(
    "SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?",
    [Math.min(limit, 200)]
  );
  return rows.map((r) => ({
    id: String(r.id),
    actorEmail: String(r.actor_email),
    action: String(r.action),
    targetType: String(r.target_type),
    targetId: r.target_id ? String(r.target_id) : null,
    outcome: String(r.outcome) as "success" | "failure",
    detail: r.detail ? String(r.detail) : null,
    createdAt: String(r.created_at),
  }));
}

// --- Admin Dashboard Metrics & Activity ---
export async function getDashboardMetrics(environment: EnvironmentMode): Promise<DashboardMetrics> {
  const c = await db();
  const agg = await c.queryOne<Record<string, number | string | null>>(
    `SELECT
      COUNT(*) AS total_orders,
      SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_orders,
      SUM(CASE WHEN payment_status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
      SUM(CASE WHEN payment_status IN ('payment_failed', 'expired') THEN 1 ELSE 0 END) AS failed_orders,
      SUM(CASE WHEN payment_status = 'refunded' THEN 1 ELSE 0 END) AS refunded_orders,
      SUM(CASE WHEN payment_status = 'disputed' THEN 1 ELSE 0 END) AS disputed_orders,
      COALESCE(SUM(CASE WHEN payment_status IN ('paid', 'refunded', 'disputed') THEN amount_total ELSE 0 END), 0) AS gross_sales,
      COALESCE(SUM(CASE WHEN payment_status = 'refunded' THEN amount_total ELSE 0 END), 0) AS refund_total,
      COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount_tax ELSE 0 END), 0) AS tax_collected
     FROM orders WHERE environment = ?`,
    [environment]
  );

  const dlRow = await c.queryOne<{ allowed_dl: number | string | null; failed_dl: number | string | null }>(
    `SELECT
      SUM(CASE WHEN de.outcome = 'allowed' THEN 1 ELSE 0 END) AS allowed_dl,
      SUM(CASE WHEN de.outcome != 'allowed' THEN 1 ELSE 0 END) AS failed_dl
     FROM download_events de
     JOIN orders o ON o.id = de.order_id
     WHERE o.environment = ?`,
    [environment]
  );

  const gross = Number(agg?.gross_sales ?? 0);
  const refunds = Number(agg?.refund_total ?? 0);

  return {
    environment,
    totalOrders: Number(agg?.total_orders ?? 0),
    paidOrders: Number(agg?.paid_orders ?? 0),
    pendingOrders: Number(agg?.pending_orders ?? 0),
    failedOrders: Number(agg?.failed_orders ?? 0),
    refundedOrders: Number(agg?.refunded_orders ?? 0),
    disputedOrders: Number(agg?.disputed_orders ?? 0),
    grossSalesCents: gross,
    refundTotalCents: refunds,
    taxCollectedCents: Number(agg?.tax_collected ?? 0),
    netSalesCents: Math.max(0, gross - refunds),
    totalDownloads: Number(dlRow?.allowed_dl ?? 0),
    failedDownloads: Number(dlRow?.failed_dl ?? 0),
    recentOrders: await listOrders({ environment, limit: 8 }),
  };
}

export async function listRecentActivity(environment: EnvironmentMode, limit = 15): Promise<ActivityItem[]> {
  const items: ActivityItem[] = [];
  for (const o of await listOrders({ environment, limit: 8 })) {
    items.push({
      id: `act_ord_${o.id}`,
      category: "order",
      label: `Order ${o.orderNumber}`,
      detail: `Status: ${o.paymentStatus} (${o.environment.toUpperCase()})`,
      outcome:
        o.paymentStatus === "paid"
          ? "success"
          : o.paymentStatus === "pending"
            ? "warning"
            : "error",
      createdAt: o.updatedAt || o.createdAt,
    });
  }
  const dl = (await getDownloadDiagnostics(environment)).events.slice(0, 6);
  for (const e of dl) {
    items.push({
      id: `act_dl_${e.id}`,
      category: "download",
      label: e.outcome === "allowed" ? "PDF downloaded" : "Download blocked",
      detail: `${e.orderNumber} (${e.outcome})`,
      outcome: e.outcome === "allowed" ? "success" : "warning",
      createdAt: e.createdAt,
    });
  }
  for (const a of await listRecentAuditLogs(6)) {
    items.push({
      id: `act_aud_${a.id}`,
      category: "admin",
      label: a.action,
      detail: a.detail || a.targetType,
      outcome: a.outcome === "success" ? "info" : "error",
      createdAt: a.createdAt,
    });
  }
  return items
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, limit);
}

// --- Admin Sessions ---
export async function createAdminSessionRecord(input: {
  tokenHash: string;
  adminEmail: string;
  expiresAt: string;
}): Promise<void> {
  const c = await db();
  const id = `sess_${crypto.randomUUID()}`;
  await c.execute(
    "INSERT INTO admin_sessions (id, token_hash, admin_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    [id, input.tokenHash, input.adminEmail, input.expiresAt, new Date().toISOString()]
  );
}

export async function getAdminSessionByTokenHash(tokenHash: string): Promise<{
  id: string;
  adminEmail: string;
  expiresAt: string;
} | null> {
  const c = await db();
  const row = await c.queryOne<Record<string, unknown>>(
    "SELECT id, admin_email, expires_at FROM admin_sessions WHERE token_hash = ?",
    [tokenHash]
  );
  if (!row) return null;
  return {
    id: String(row.id),
    adminEmail: String(row.admin_email),
    expiresAt: String(row.expires_at),
  };
}

export async function deleteAdminSessionByTokenHash(tokenHash: string): Promise<void> {
  const c = await db();
  await c.execute("DELETE FROM admin_sessions WHERE token_hash = ?", [tokenHash]);
}
