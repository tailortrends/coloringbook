export type ProductStatus = "active" | "inactive" | "draft";
export type PaymentStatus =
  | "pending"
  | "paid"
  | "payment_failed"
  | "expired"
  | "refunded"
  | "disputed";
export type FulfillmentStatus = "unfulfilled" | "fulfilled" | "revoked";
export type EnvironmentMode = "test" | "live";

export interface PreviewImageItem {
  src: string;
  label: string;
  title: string;
  caption: string;
  alt: string;
  fit?: "cover" | "contain";
  accent?: "cyan" | "gold" | "violet";
}

export interface ProductRecord {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  priceCents: number;
  currency: string;
  status: ProductStatus;
  productType: "one_time";
  deliveryType: "digital_download";
  coverImage: string;
  galleryImages: string[];
  previewImages: PreviewImageItem[];
  digitalAssetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface DigitalAssetRecord {
  id: string;
  productId: string;
  version: number;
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
  isTestEdition: boolean;
  status: "ready" | "archived" | "failed";
  uploadedAt: string;
  updatedAt: string;
}

export interface PublicAssetSummary {
  id: string;
  version: number;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  pageWidthPt: number | null;
  pageHeightPt: number | null;
  orientation: "portrait" | "landscape" | "square" | null;
  isTestEdition: boolean;
  status: "ready" | "archived" | "failed";
}

export interface UploadIntentRecord {
  id: string;
  productId: string;
  storageProvider: string;
  storageKey: string;
  originalFilename: string;
  expectedSizeBytes: number;
  status: "pending" | "processing" | "completed" | "failed" | "expired";
  createdByEmail: string;
  diagnosticId: string;
  failureReason: string | null;
  assetId: string | null;
  leaseToken?: string | null;
  leaseExpiresAt?: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  productId: string;
  customerEmail: string | null;
  amountSubtotal: number;
  amountTax: number;
  amountTotal: number;
  currency: string;
  buyerCountry: string | null;
  paymentProvider: "stripe";
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  environment: EnvironmentMode;
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  updatedAt: string;
}

export interface DownloadEntitlementRecord {
  id: string;
  orderId: string;
  digitalAssetId: string;
  status: "active" | "revoked" | "expired";
  source?: "email" | "browser" | "recovery" | "admin";
  accessTokenHash: string;
  expiresAt: string;
  maximumDownloads: number;
  downloadCount: number;
  createdAt: string;
  revokedAt: string | null;
  lastDownloadedAt: string | null;
}

export interface DownloadEventRecord {
  id: string;
  entitlementId: string;
  orderId: string;
  outcome: "allowed" | "denied_invalid" | "denied_expired" | "denied_limit" | "denied_revoked" | "denied_missing_asset";
  ipHash: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface WebhookEventRecord {
  eventId: string;
  provider: "stripe";
  eventType: string;
  processingStatus: "processing" | "processed" | "ignored" | "failed" | "permanent_failed";
  attemptCount?: number;
  leaseToken?: string | null;
  leaseExpiresAt?: string | null;
  processedAt: string;
  failureReason: string | null;
}

export type StripePaymentEventOutcome =
  | "full_refund"
  | "partial_refund"
  | "dispute_opened"
  | "dispute_won"
  | "dispute_lost"
  | "dispute_closed";

export interface StripePaymentEventRecord {
  eventId: string;
  stripePaymentIntentId: string;
  stripeChargeId: string | null;
  eventType: string;
  outcome: StripePaymentEventOutcome;
  amountCents: number | null;
  currency: string | null;
  rawStatus: string | null;
  createdAt: string;
}

export interface EmailOutboxRecord {
  id: string;
  idempotencyKey: string;
  orderId: string | null;
  emailType: "purchase_confirmation" | "download_recovery" | "owner_notification" | "free_sample";
  recipient: string;
  subject: string;
  payloadJson: string;
  status: "pending" | "processing" | "sent" | "failed" | "permanent_failed";
  leaseToken: string | null;
  leaseExpiresAt: string | null;
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OperationalAlertRecord {
  id: string;
  category: string;
  severity: "info" | "warning" | "high" | "critical";
  sourceId: string | null;
  message: string;
  detailJson: string;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface StorageDeletionRecord {
  id: string;
  storageProvider: string;
  storageKey: string;
  reason: string;
  status: "pending" | "completed" | "skipped_registered" | "failed";
  attemptCount: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailDeliveryRecord {
  id: string;
  orderId: string | null;
  emailType: "purchase_confirmation" | "download_recovery" | "owner_notification" | "free_sample";
  recipient: string;
  deliveryStatus: "queued" | "accepted" | "simulated" | "failed";
  providerMessageId: string | null;
  attemptCount: number;
  sentAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface StoreSettingsRecord {
  id: string;
  businessName: string;
  legalEntity: string;
  supportEmail: string;
  storeStatus: "open" | "maintenance";
  checkoutEnabled: boolean;
  downloadExpiryDays: number;
  maxDownloads: number;
  refundRevokesAccess: boolean;
  replacementAssetBehavior: "original_version" | "latest_version";
  announcementBanner: string;
  updatedAt: string;
}

export interface DashboardMetrics {
  environment: EnvironmentMode;
  totalOrders: number;
  paidOrders: number;
  pendingOrders: number;
  failedOrders: number;
  refundedOrders: number;
  disputedOrders: number;
  grossSalesCents: number;
  refundTotalCents: number;
  taxCollectedCents: number;
  netSalesCents: number;
  totalDownloads: number;
  failedDownloads: number;
  recentOrders: OrderRecord[];
}

export interface AdminAuditLogRecord {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  outcome: "success" | "failure";
  detail: string | null;
  createdAt: string;
}

export interface EnrichedOrderSummary extends OrderRecord {
  stripeCheckoutSessionRedacted: string | null;
  stripePaymentIntentRedacted: string | null;
  downloadCount: number;
  latestEmailStatus: string | null;
}

export interface CustomerSummary {
  email: string;
  firstPurchaseAt: string;
  lastPurchaseAt: string;
  paidOrderCount: number;
  totalOrderCount: number;
  orderNumbers: string[];
  totalSpentCents: number;
}

export interface ActivityItem {
  id: string;
  category: "order" | "download" | "email" | "asset" | "admin";
  label: string;
  detail: string;
  outcome: "info" | "success" | "warning" | "error";
  createdAt: string;
}

export type HealthStatus =
  | "configured"
  | "connected"
  | "test_mode"
  | "missing"
  | "invalid"
  | "placeholder"
  | "unreachable"
  | "requires_owner_action"
  | "not_tested";

export interface HealthCheckItem {
  key: string;
  label: string;
  category:
    | "local"
    | "stripe_sandbox"
    | "digital_product"
    | "email"
    | "production_infra"
    | "legal_owner";
  status: HealthStatus;
  detail: string;
}
