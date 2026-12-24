import crypto from "node:crypto";
import { getDb } from "@/lib/db/schema";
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
  EnrichedOrderSummary,
  EnvironmentMode,
  FulfillmentStatus,
  OrderRecord,
  PaymentStatus,
  PreviewImageItem,
  ProductRecord,
  ProductStatus,
  PublicAssetSummary,
  StoreSettingsRecord,
  WebhookEventRecord,
} from "@/lib/types";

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

// --- Products ---
export function listProducts(): ProductRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM products ORDER BY created_at ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapProduct);
}

export function getProductById(id: string): ProductRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM products WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapProduct(row) : null;
}

export function getProductBySlug(slug: string): ProductRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM products WHERE slug = ?")
    .get(slug) as Record<string, unknown> | undefined;
  return row ? mapProduct(row) : null;
}

export function createProduct(input: {
  id?: string;
  slug: string;
  title: string;
  subtitle?: string;
  description?: string;
  priceCents: number;
  status?: ProductStatus;
  coverImage: string;
}): ProductRecord {
  const now = new Date().toISOString();
  const id = input.id || `prod_${crypto.randomUUID()}`;
  getDb()
    .prepare(
      `INSERT INTO products (
        id, slug, title, subtitle, description, price_cents, currency, status,
        product_type, delivery_type, cover_image, gallery_images_json, preview_images_json,
        digital_asset_id, metadata_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'usd', ?, 'one_time', 'digital_download', ?, '[]', '[]', NULL, '{}', ?, ?)`
    )
    .run(
      id,
      input.slug,
      input.title,
      input.subtitle ?? "",
      input.description ?? "",
      input.priceCents,
      input.status ?? "draft",
      input.coverImage,
      now,
      now
    );
  return getProductById(id)!;
}

export function updateProduct(
  id: string,
  patch: Partial<{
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
): ProductRecord | null {
  const current = getProductById(id);
  if (!current) return null;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE products SET
        title = ?, subtitle = ?, description = ?, price_cents = ?, status = ?,
        cover_image = ?, gallery_images_json = ?, preview_images_json = ?,
        digital_asset_id = ?, metadata_json = ?, updated_at = ?
      WHERE id = ?`
    )
    .run(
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
      id
    );
  return getProductById(id);
}

// --- Digital Assets ---
export function listDigitalAssetsForProduct(productId: string): DigitalAssetRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM digital_assets WHERE product_id = ? ORDER BY version DESC")
    .all(productId) as Array<Record<string, unknown>>;
  return rows.map(mapAsset);
}

export function getDigitalAssetById(id: string): DigitalAssetRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM digital_assets WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapAsset(row) : null;
}

export function getActiveDigitalAssetForProduct(productId: string): DigitalAssetRecord | null {
  const product = getProductById(productId);
  if (!product?.digitalAssetId) return null;
  const asset = getDigitalAssetById(product.digitalAssetId);
  if (!asset || asset.status !== "ready") return null;
  return asset;
}

export function createDigitalAsset(input: {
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
}): DigitalAssetRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const maxRow = db
    .prepare("SELECT COALESCE(MAX(version), 0) AS max_ver FROM digital_assets WHERE product_id = ?")
    .get(input.productId) as { max_ver: number };
  const version = Number(maxRow?.max_ver ?? 0) + 1;
  const id = `asset_${crypto.randomUUID()}`;

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO digital_assets (
        id, product_id, version, original_filename, storage_provider, private_storage_key,
        mime_type, size_bytes, checksum, page_count, page_width_pt, page_height_pt,
        orientation, is_test_edition, status, uploaded_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`
    ).run(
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
      now
    );

    if (input.setActive !== false) {
      db.prepare("UPDATE products SET digital_asset_id = ?, updated_at = ? WHERE id = ?").run(
        id,
        now,
        input.productId
      );
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return getDigitalAssetById(id)!;
}

export function activateDigitalAsset(productId: string, assetId: string): DigitalAssetRecord | null {
  const db = getDb();
  const asset = getDigitalAssetById(assetId);
  if (!asset || asset.productId !== productId || asset.status !== "ready") return null;
  const now = new Date().toISOString();
  db.prepare("UPDATE products SET digital_asset_id = ?, updated_at = ? WHERE id = ?").run(
    asset.id,
    now,
    productId
  );
  return getDigitalAssetById(asset.id);
}

export function countEntitlementsReferencingAsset(assetId: string): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS cnt FROM download_entitlements WHERE digital_asset_id = ?")
    .get(assetId) as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function deleteDigitalAssetRecord(assetId: string): DigitalAssetRecord | null {
  const asset = getDigitalAssetById(assetId);
  if (!asset) return null;
  getDb().prepare("DELETE FROM digital_assets WHERE id = ?").run(assetId);
  return asset;
}

// --- Orders ---
export function createPendingOrder(input: {
  productId: string;
  amountSubtotal: number;
  amountTax?: number;
  currency?: string;
  stripeCheckoutSessionId?: string | null;
  environment: EnvironmentMode;
  customerEmail?: string | null;
}): OrderRecord {
  const now = new Date().toISOString();
  const id = `ord_${crypto.randomUUID()}`;
  const orderNumber = generateOrderNumber();
  const tax = input.amountTax ?? 0;
  const total = input.amountSubtotal + tax;

  getDb()
    .prepare(
      `INSERT INTO orders (
        id, order_number, product_id, customer_email, amount_subtotal, amount_tax,
        amount_total, currency, payment_provider, payment_status, fulfillment_status,
        stripe_checkout_session_id, stripe_payment_intent_id, environment,
        created_at, paid_at, refunded_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'stripe', 'pending', 'unfulfilled', ?, NULL, ?, ?, NULL, NULL, ?)`
    )
    .run(
      id,
      orderNumber,
      input.productId,
      input.customerEmail ? input.customerEmail.toLowerCase() : null,
      input.amountSubtotal,
      tax,
      total,
      (input.currency || "usd").toLowerCase(),
      input.stripeCheckoutSessionId ?? null,
      input.environment,
      now,
      now
    );

  return getOrderById(id)!;
}

export function attachStripeSessionToOrder(orderId: string, sessionId: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare("UPDATE orders SET stripe_checkout_session_id = ?, updated_at = ? WHERE id = ?")
    .run(sessionId, now, orderId);
}

export function getOrderById(id: string): OrderRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM orders WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapOrder(row) : null;
}

export function getOrderBySessionId(sessionId: string): OrderRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM orders WHERE stripe_checkout_session_id = ?")
    .get(sessionId) as Record<string, unknown> | undefined;
  return row ? mapOrder(row) : null;
}

export function getOrderByPaymentIntentId(paymentIntentId: string): OrderRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM orders WHERE stripe_payment_intent_id = ?")
    .get(paymentIntentId) as Record<string, unknown> | undefined;
  return row ? mapOrder(row) : null;
}

export function findPaidOrdersByEmail(email: string): OrderRecord[] {
  const normalized = email.trim().toLowerCase();
  const rows = getDb()
    .prepare(
      "SELECT * FROM orders WHERE LOWER(customer_email) = ? AND payment_status = 'paid' ORDER BY paid_at DESC"
    )
    .all(normalized) as Array<Record<string, unknown>>;
  return rows.map(mapOrder);
}

export function listOrders(filters?: {
  search?: string;
  status?: string;
  environment?: EnvironmentMode;
  limit?: number;
}): OrderRecord[] {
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
  const rows = getDb()
    .prepare(`SELECT * FROM orders ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Array<Record<string, unknown>>;
  return rows.map(mapOrder);
}

export function listOrdersPaginated(filters?: {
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
}): {
  orders: EnrichedOrderSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const db = getDb();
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

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM orders o ${where}`)
    .get(...params) as { cnt: number };
  const total = Number(countRow?.cnt ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT o.*,
        (SELECT COUNT(*) FROM download_events de WHERE de.order_id = o.id AND de.outcome = 'allowed') AS dl_count,
        (SELECT ed.delivery_status FROM email_deliveries ed WHERE ed.order_id = o.id ORDER BY ed.created_at DESC LIMIT 1) AS latest_email
       FROM orders o
       ${where}
       ORDER BY ${orderCol} ${orderDir}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Array<Record<string, unknown>>;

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

export function updateOrderStatus(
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
): OrderRecord | null {
  const current = getOrderById(orderId);
  if (!current) return null;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE orders SET
        payment_status = ?, fulfillment_status = ?, customer_email = ?,
        stripe_payment_intent_id = ?, amount_tax = ?, amount_total = ?,
        paid_at = ?, refunded_at = ?, updated_at = ?
      WHERE id = ?`
    )
    .run(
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
      orderId
    );
  return getOrderById(orderId);
}

// --- Entitlements & Downloads ---
export function countAllowedDownloadsForOrder(orderId: string): number {
  const row = getDb()
    .prepare(
      "SELECT COUNT(*) AS cnt FROM download_events WHERE order_id = ? AND outcome = 'allowed'"
    )
    .get(orderId) as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

export function hasSuccessfulEmailDelivery(
  orderId: string,
  emailType: EmailDeliveryRecord["emailType"]
): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 AS found FROM email_deliveries
       WHERE order_id = ? AND email_type = ? AND delivery_status IN ('accepted', 'simulated')
       LIMIT 1`
    )
    .get(orderId, emailType) as { found: number } | undefined;
  return Boolean(row?.found);
}

export function fulfillOrderAtomically(input: {
  orderId: string;
  customerEmail: string | null;
  stripePaymentIntentId: string | null;
  amountTax: number;
  amountTotal: number;
  digitalAssetId: string | null;
}): {
  order: OrderRecord | null;
  outcome: "fulfilled" | "already_paid" | "terminal_protected" | "missing_asset" | "not_found";
  rawToken: string | null;
} {
  const db = getDb();
  const settings = getStoreSettings();
  const pepper = getEnv().DOWNLOAD_TOKEN_SECRET;
  const nowIso = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare("SELECT * FROM orders WHERE id = ?")
      .get(input.orderId) as Record<string, unknown> | undefined;

    if (!row) {
      db.exec("COMMIT");
      return { order: null, outcome: "not_found", rawToken: null };
    }

    const current = mapOrder(row);
    if (current.paymentStatus === "refunded" || current.paymentStatus === "disputed") {
      db.exec("COMMIT");
      return { order: current, outcome: "terminal_protected", rawToken: null };
    }

    const existingActive = db
      .prepare(
        "SELECT id FROM download_entitlements WHERE order_id = ? AND status = 'active' LIMIT 1"
      )
      .get(current.id) as { id: string } | undefined;

    const alreadyPaid = current.paymentStatus === "paid";
    const resolvedEmail = input.customerEmail
      ? input.customerEmail.toLowerCase()
      : current.customerEmail;
    const resolvedPi = input.stripePaymentIntentId ?? current.stripePaymentIntentId;
    const fulfillmentStatus: FulfillmentStatus =
      existingActive || input.digitalAssetId ? "fulfilled" : "unfulfilled";

    db.prepare(
      `UPDATE orders SET
        payment_status = 'paid',
        fulfillment_status = ?,
        customer_email = ?,
        stripe_payment_intent_id = ?,
        amount_tax = ?,
        amount_total = ?,
        paid_at = COALESCE(paid_at, ?),
        updated_at = ?
       WHERE id = ?`
    ).run(
      fulfillmentStatus,
      resolvedEmail,
      resolvedPi,
      input.amountTax,
      input.amountTotal,
      nowIso,
      nowIso,
      current.id
    );

    let rawToken: string | null = null;
    if (!existingActive && input.digitalAssetId) {
      rawToken = generateSecureToken(32);
      const tokenHash = hashToken(rawToken, pepper);
      const expiresAt = new Date(
        Date.now() + settings.downloadExpiryDays * 24 * 60 * 60 * 1000
      ).toISOString();
      const entId = `ent_${crypto.randomUUID()}`;
      db.prepare(
        `INSERT INTO download_entitlements (
          id, order_id, digital_asset_id, status, access_token_hash,
          expires_at, maximum_downloads, download_count, created_at, revoked_at, last_downloaded_at
        ) VALUES (?, ?, ?, 'active', ?, ?, ?, 0, ?, NULL, NULL)`
      ).run(
        entId,
        current.id,
        input.digitalAssetId,
        tokenHash,
        expiresAt,
        settings.maxDownloads,
        nowIso
      );
    }

    const updatedRow = db
      .prepare("SELECT * FROM orders WHERE id = ?")
      .get(current.id) as Record<string, unknown>;
    db.exec("COMMIT");

    if (!existingActive && !input.digitalAssetId) {
      return { order: mapOrder(updatedRow), outcome: "missing_asset", rawToken: null };
    }
    return {
      order: mapOrder(updatedRow),
      outcome: alreadyPaid && existingActive ? "already_paid" : "fulfilled",
      rawToken,
    };
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}

export function issueEntitlementForOrder(input: {
  orderId: string;
  digitalAssetId: string;
  revokeExisting?: boolean;
  expiryMinutes?: number;
}): { entitlement: DownloadEntitlementRecord; rawToken: string } {
  const db = getDb();
  const settings = getStoreSettings();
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

  db.exec("BEGIN IMMEDIATE");
  try {
    if (input.revokeExisting) {
      db.prepare(
        "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'"
      ).run(now.toISOString(), input.orderId);
    }

    db.prepare(
      `INSERT INTO download_entitlements (
        id, order_id, digital_asset_id, status, access_token_hash,
        expires_at, maximum_downloads, download_count, created_at, revoked_at, last_downloaded_at
      ) VALUES (?, ?, ?, 'active', ?, ?, ?, 0, ?, NULL, NULL)`
    ).run(
      id,
      input.orderId,
      input.digitalAssetId,
      tokenHash,
      expiresAt,
      settings.maxDownloads,
      now.toISOString()
    );
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return {
    entitlement: getEntitlementById(id)!,
    rawToken,
  };
}

export function getEntitlementById(id: string): DownloadEntitlementRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM download_entitlements WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapEntitlement(row) : null;
}

export function getEntitlementByRawToken(rawToken: string): DownloadEntitlementRecord | null {
  const tokenHash = hashToken(rawToken, getEnv().DOWNLOAD_TOKEN_SECRET);
  const row = getDb()
    .prepare("SELECT * FROM download_entitlements WHERE access_token_hash = ?")
    .get(tokenHash) as Record<string, unknown> | undefined;
  return row ? mapEntitlement(row) : null;
}

export function listEntitlementsForOrder(orderId: string): DownloadEntitlementRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM download_entitlements WHERE order_id = ? ORDER BY created_at DESC")
    .all(orderId) as Array<Record<string, unknown>>;
  return rows.map(mapEntitlement);
}

export function revokeEntitlementsForOrder(orderId: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      "UPDATE download_entitlements SET status = 'revoked', revoked_at = ? WHERE order_id = ? AND status = 'active'"
    )
    .run(now, orderId);
}

export function incrementDownloadCount(entitlementId: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      "UPDATE download_entitlements SET download_count = download_count + 1, last_downloaded_at = ? WHERE id = ?"
    )
    .run(now, entitlementId);
}

export function recordDownloadEvent(input: {
  entitlementId: string;
  orderId: string;
  outcome: DownloadEventRecord["outcome"];
  ipHash?: string | null;
  userAgent?: string | null;
}): void {
  const id = `dl_${crypto.randomUUID()}`;
  getDb()
    .prepare(
      `INSERT INTO download_events (id, entitlement_id, order_id, outcome, ip_hash, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.entitlementId,
      input.orderId,
      input.outcome,
      input.ipHash ?? null,
      input.userAgent ? input.userAgent.slice(0, 200) : null,
      new Date().toISOString()
    );
}

export function listDownloadEventsForOrder(orderId: string): DownloadEventRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM download_events WHERE order_id = ? ORDER BY created_at DESC LIMIT 50")
    .all(orderId) as Array<Record<string, unknown>>;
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

export function getDownloadDiagnostics(environment: EnvironmentMode) {
  const db = getDb();
  const byOutcomeRows = db
    .prepare(
      `SELECT de.outcome, COUNT(*) AS cnt
       FROM download_events de
       JOIN orders o ON o.id = de.order_id
       WHERE o.environment = ?
       GROUP BY de.outcome`
    )
    .all(environment) as Array<{ outcome: string; cnt: number }>;

  const outcomes: Record<string, number> = {};
  for (const r of byOutcomeRows) outcomes[r.outcome] = Number(r.cnt);

  const paidWithoutDownload = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM orders o
           WHERE o.environment = ? AND o.payment_status = 'paid'
           AND NOT EXISTS (
             SELECT 1 FROM download_events de WHERE de.order_id = o.id AND de.outcome = 'allowed'
           )`
        )
        .get(environment) as { cnt: number }
    )?.cnt ?? 0
  );

  const events = db
    .prepare(
      `SELECT de.id, de.order_id, o.order_number, o.environment, de.outcome, de.created_at,
              da.version AS asset_version
       FROM download_events de
       JOIN orders o ON o.id = de.order_id
       LEFT JOIN download_entitlements ent ON ent.id = de.entitlement_id
       LEFT JOIN digital_assets da ON da.id = ent.digital_asset_id
       WHERE o.environment = ?
       ORDER BY de.created_at DESC
       LIMIT 100`
    )
    .all(environment) as Array<Record<string, unknown>>;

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
export function listCustomers(filters?: {
  search?: string;
  environment?: EnvironmentMode;
}): CustomerSummary[] {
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
  const rows = getDb()
    .prepare(
      `SELECT
        LOWER(customer_email) AS email,
        MIN(created_at) AS first_purchase_at,
        MAX(created_at) AS last_purchase_at,
        SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END) AS paid_count,
        COUNT(*) AS total_count,
        SUM(CASE WHEN payment_status = 'paid' THEN amount_total ELSE 0 END) AS total_spent,
        GROUP_CONCAT(order_number, ',') AS order_numbers
       FROM orders
       WHERE ${conditions.join(" AND ")}
       GROUP BY LOWER(customer_email)
       ORDER BY last_purchase_at DESC
       LIMIT 100`
    )
    .all(...params) as Array<Record<string, unknown>>;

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
export function getWebhookEvent(eventId: string): WebhookEventRecord | null {
  const row = getDb()
    .prepare("SELECT * FROM webhook_events WHERE event_id = ?")
    .get(eventId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    eventId: String(row.event_id),
    provider: "stripe",
    eventType: String(row.event_type),
    processingStatus: String(row.processing_status) as WebhookEventRecord["processingStatus"],
    processedAt: String(row.processed_at),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
  };
}

export function listRecentWebhookEvents(limit = 20): WebhookEventRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM webhook_events ORDER BY processed_at DESC LIMIT ?")
    .all(Math.min(limit, 100)) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    eventId: String(row.event_id),
    provider: "stripe",
    eventType: String(row.event_type),
    processingStatus: String(row.processing_status) as WebhookEventRecord["processingStatus"],
    processedAt: String(row.processed_at),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
  }));
}

export function recordWebhookEvent(input: {
  eventId: string;
  eventType: string;
  processingStatus: WebhookEventRecord["processingStatus"];
  failureReason?: string | null;
}): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO webhook_events (event_id, provider, event_type, processing_status, processed_at, failure_reason)
       VALUES (?, 'stripe', ?, ?, ?, ?)`
    )
    .run(
      input.eventId,
      input.eventType,
      input.processingStatus,
      new Date().toISOString(),
      input.failureReason ?? null
    );
}

// --- Email Deliveries ---
export function recordEmailDelivery(input: {
  orderId: string | null;
  emailType: EmailDeliveryRecord["emailType"];
  recipient: string;
  deliveryStatus: EmailDeliveryRecord["deliveryStatus"];
  providerMessageId?: string | null;
  failureReason?: string | null;
}): EmailDeliveryRecord {
  const id = `eml_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const sentAt =
    input.deliveryStatus === "accepted" || input.deliveryStatus === "simulated" ? now : null;
  getDb()
    .prepare(
      `INSERT INTO email_deliveries (
        id, order_id, email_type, recipient, delivery_status,
        provider_message_id, attempt_count, sent_at, failure_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      id,
      input.orderId,
      input.emailType,
      input.recipient,
      input.deliveryStatus,
      input.providerMessageId ?? null,
      sentAt,
      input.failureReason ?? null,
      now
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

export function listEmailDeliveriesForOrder(orderId: string): EmailDeliveryRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM email_deliveries WHERE order_id = ? ORDER BY created_at DESC LIMIT 50")
    .all(orderId) as Array<Record<string, unknown>>;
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

export function getEmailDiagnostics() {
  const db = getDb();
  const counts = db
    .prepare(
      `SELECT email_type, delivery_status, COUNT(*) AS cnt
       FROM email_deliveries
       GROUP BY email_type, delivery_status`
    )
    .all() as Array<{ email_type: string; delivery_status: string; cnt: number }>;

  const rows = db
    .prepare(
      `SELECT ed.*, o.order_number
       FROM email_deliveries ed
       LEFT JOIN orders o ON o.id = ed.order_id
       ORDER BY ed.created_at DESC
       LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;

  return {
    counts: counts.map((c) => ({
      emailType: c.email_type,
      deliveryStatus: c.delivery_status,
      count: Number(c.cnt),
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
export function getStoreSettings(): StoreSettingsRecord {
  const row = getDb()
    .prepare("SELECT * FROM store_settings WHERE id = 'default'")
    .get() as Record<string, unknown>;
  return mapSettings(row);
}

export function updateStoreSettings(
  patch: Partial<Omit<StoreSettingsRecord, "id" | "updatedAt">>
): StoreSettingsRecord {
  const current = getStoreSettings();
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE store_settings SET
        business_name = ?, legal_entity = ?, support_email = ?, store_status = ?,
        checkout_enabled = ?, download_expiry_days = ?, max_downloads = ?,
        refund_revokes_access = ?, replacement_asset_behavior = ?,
        announcement_banner = ?, updated_at = ?
      WHERE id = 'default'`
    )
    .run(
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
      now
    );
  return getStoreSettings();
}

// --- Admin Audit Logs ---
export function recordAdminAuditLog(input: {
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome: "success" | "failure";
  detail?: string | null;
}): void {
  const id = `aud_${crypto.randomUUID()}`;
  getDb()
    .prepare(
      `INSERT INTO admin_audit_logs (id, actor_email, action, target_type, target_id, outcome, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.actorEmail,
      input.action,
      input.targetType,
      input.targetId ?? null,
      input.outcome,
      input.detail ? input.detail.slice(0, 300) : null,
      new Date().toISOString()
    );
}

export function listRecentAuditLogs(limit = 30): AdminAuditLogRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?")
    .all(Math.min(limit, 200)) as Array<Record<string, unknown>>;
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
export function getDashboardMetrics(environment: EnvironmentMode): DashboardMetrics {
  const db = getDb();
  const agg = db
    .prepare(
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
       FROM orders WHERE environment = ?`
    )
    .get(environment) as Record<string, number | null>;

  const dlRow = db
    .prepare(
      `SELECT
        SUM(CASE WHEN de.outcome = 'allowed' THEN 1 ELSE 0 END) AS allowed_dl,
        SUM(CASE WHEN de.outcome != 'allowed' THEN 1 ELSE 0 END) AS failed_dl
       FROM download_events de
       JOIN orders o ON o.id = de.order_id
       WHERE o.environment = ?`
    )
    .get(environment) as { allowed_dl: number | null; failed_dl: number | null };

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
    recentOrders: listOrders({ environment, limit: 8 }),
  };
}

export function listRecentActivity(environment: EnvironmentMode, limit = 15): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const o of listOrders({ environment, limit: 8 })) {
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
  const dl = getDownloadDiagnostics(environment).events.slice(0, 6);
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
  for (const a of listRecentAuditLogs(6)) {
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
export function createAdminSessionRecord(input: {
  tokenHash: string;
  adminEmail: string;
  expiresAt: string;
}): void {
  const id = `sess_${crypto.randomUUID()}`;
  getDb()
    .prepare(
      "INSERT INTO admin_sessions (id, token_hash, admin_email, expires_at, created_at) VALUES (?, ?, ?, ?, ?)"
    )
    .run(id, input.tokenHash, input.adminEmail, input.expiresAt, new Date().toISOString());
}

export function getAdminSessionByTokenHash(tokenHash: string): {
  id: string;
  adminEmail: string;
  expiresAt: string;
} | null {
  const row = getDb()
    .prepare("SELECT id, admin_email, expires_at FROM admin_sessions WHERE token_hash = ?")
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    adminEmail: String(row.admin_email),
    expiresAt: String(row.expires_at),
  };
}

export function deleteAdminSessionByTokenHash(tokenHash: string): void {
  getDb().prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(tokenHash);
}
