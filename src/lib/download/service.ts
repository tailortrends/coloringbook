import {
  countAllowedDownloadsForOrder,
  getDigitalAssetById,
  getEntitlementByRawToken,
  getOrderById,
  getProductById,
  getStoreSettings,
  recordDownloadEvent,
} from "@/lib/db/repository";
import { getPrivateStorage } from "@/lib/storage/private-storage";
import type {
  DigitalAssetRecord,
  DownloadEntitlementRecord,
  OrderRecord,
  ProductRecord,
} from "@/lib/types";

export type DownloadValidationFailure =
  | "invalid"
  | "unpaid"
  | "revoked"
  | "expired"
  | "limit_reached"
  | "missing_asset";

export type DownloadValidationResult =
  | {
      ok: true;
      entitlement: DownloadEntitlementRecord;
      order: OrderRecord;
      product: ProductRecord;
      asset: DigitalAssetRecord;
    }
  | {
      ok: false;
      reason: DownloadValidationFailure;
      message: string;
    };

export async function validateDownloadToken(
  rawToken: string,
  options?: { logDenied?: boolean; ipHash?: string | null; userAgent?: string | null }
): Promise<DownloadValidationResult> {
  const trimmed = (rawToken || "").trim();
  if (!trimmed || trimmed.length < 16) {
    return {
      ok: false,
      reason: "invalid",
      message: "This download link is invalid.",
    };
  }

  const entitlement = await getEntitlementByRawToken(trimmed);
  if (!entitlement) {
    return {
      ok: false,
      reason: "invalid",
      message: "This download link was not found or has been replaced.",
    };
  }

  const order = await getOrderById(entitlement.orderId);
  if (!order || order.paymentStatus !== "paid") {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: entitlement.orderId,
        outcome: "denied_revoked",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "unpaid",
      message: "Payment for this order is not active.",
    };
  }

  if (entitlement.status !== "active") {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: order.id,
        outcome: "denied_revoked",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "revoked",
      message: "This download link has been revoked or replaced by a newer link.",
    };
  }

  if (new Date(entitlement.expiresAt).getTime() <= Date.now()) {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: order.id,
        outcome: "denied_expired",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "expired",
      message: "This download link has expired. You can request a fresh link using your purchase email.",
    };
  }

  const orderAllowedDownloads = await countAllowedDownloadsForOrder(order.id);
  if (
    entitlement.downloadCount >= entitlement.maximumDownloads ||
    orderAllowedDownloads >= entitlement.maximumDownloads
  ) {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: order.id,
        outcome: "denied_limit",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "limit_reached",
      message: "This order has reached its maximum download count. Contact support if you need help.",
    };
  }

  const product = await getProductById(order.productId);
  const settings = await getStoreSettings();
  const assetId =
    settings.replacementAssetBehavior === "latest_version" && product?.digitalAssetId
      ? product.digitalAssetId
      : entitlement.digitalAssetId;

  const asset = await getDigitalAssetById(assetId);
  if (!asset || asset.status !== "ready" || !product) {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: order.id,
        outcome: "denied_missing_asset",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "missing_asset",
      message: "The downloadable file is temporarily unavailable. Please contact support.",
    };
  }

  const storage = getPrivateStorage();
  const exists = await storage.exists(asset.privateStorageKey);
  if (!exists) {
    if (options?.logDenied) {
      await recordDownloadEvent({
        entitlementId: entitlement.id,
        orderId: order.id,
        outcome: "denied_missing_asset",
        ipHash: options.ipHash,
        userAgent: options.userAgent,
      });
    }
    return {
      ok: false,
      reason: "missing_asset",
      message: "The downloadable file could not be located. Please contact support.",
    };
  }

  return {
    ok: true,
    entitlement,
    order,
    product,
    asset,
  };
}
