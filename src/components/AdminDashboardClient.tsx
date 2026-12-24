"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatBytes, formatDimensionsInches, formatUsd } from "@/lib/money";
import type {
  ActivityItem,
  CustomerSummary,
  DashboardMetrics,
  DigitalAssetRecord,
  DownloadEventRecord,
  EmailDeliveryRecord,
  EnrichedOrderSummary,
  EnvironmentMode,
  HealthCheckItem,
  ProductRecord,
  StoreSettingsRecord,
} from "@/lib/types";

type AdminProduct = ProductRecord & { assets: DigitalAssetRecord[] };

interface OrderDetailResponse {
  order: EnrichedOrderSummary;
  productTitle: string;
  downloadsUsed: number;
  downloadsRemaining: number;
  maxDownloads: number;
  entitlements: Array<{
    id: string;
    status: string;
    expiresAt: string;
    maximumDownloads: number;
    downloadCount: number;
    assetVersion: number | null;
    assetFilename: string | null;
    assetIsTest: boolean;
  }>;
  downloadEvents: DownloadEventRecord[];
  emailDeliveries: EmailDeliveryRecord[];
  recentWebhookEvents: Array<{
    eventId: string;
    eventType: string;
    processingStatus: string;
    processedAt: string;
  }>;
}

interface DownloadDiagnosticsResponse {
  totalAllowed: number;
  totalDenied: number;
  paidWithoutDownload: number;
  byOutcome: Record<string, number>;
  events: Array<{
    id: string;
    orderId: string;
    orderNumber: string;
    assetVersion: number | null;
    outcome: string;
    createdAt: string;
  }>;
}

interface EmailDiagnosticsResponse {
  provider: string;
  emailFrom: string;
  supportEmail: string;
  resendReady: boolean;
  counts: Array<{ emailType: string; deliveryStatus: string; count: number }>;
  deliveries: Array<{
    id: string;
    orderNumber: string | null;
    emailType: string;
    recipient: string;
    deliveryStatus: string;
    failureReason: string | null;
    createdAt: string;
  }>;
}

interface HealthResponse {
  checks: HealthCheckItem[];
  summary: {
    localReady: boolean;
    sandboxReady: boolean;
    productReady: boolean;
    emailReady: boolean;
    productionReady: boolean;
  };
}

type AdminTab =
  | "overview"
  | "orders"
  | "customers"
  | "downloads"
  | "assets"
  | "products"
  | "emails"
  | "health"
  | "settings";

const HEALTH_CATEGORY_LABELS: Record<HealthCheckItem["category"], string> = {
  local: "Local Development Readiness",
  stripe_sandbox: "Stripe Sandbox Readiness",
  digital_product: "Digital Product & Storage Readiness",
  email: "Email Readiness",
  production_infra: "Production Infrastructure Blockers",
  legal_owner: "Legal & Owner Review Items",
};

const HEALTH_BADGE_MAP: Record<HealthCheckItem["status"], { cls: string; label: string }> = {
  configured: { cls: "badge-ready", label: "Configured" },
  connected: { cls: "badge-ready", label: "Connected" },
  test_mode: { cls: "badge-test", label: "Test mode" },
  missing: { cls: "badge-failed", label: "Missing" },
  invalid: { cls: "badge-failed", label: "Invalid" },
  placeholder: { cls: "badge-failed", label: "Placeholder" },
  unreachable: { cls: "badge-failed", label: "Unreachable" },
  requires_owner_action: { cls: "badge-pending", label: "Requires owner action" },
  not_tested: { cls: "badge-pending", label: "Not tested" },
};

function orderStatusBadge(status: string): string {
  if (status === "paid" || status === "fulfilled") return "badge-paid";
  if (status === "pending" || status === "unfulfilled") return "badge-pending";
  return "badge-failed";
}

export function AdminDashboardClient() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [loginEmail, setLoginEmail] = useState("tailormadecoloringbook@gmail.com");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  const [tab, setTab] = useState<AdminTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [envFilter, setEnvFilter] = useState<EnvironmentMode>("test");
  const [envLabel, setEnvLabel] = useState("LOCAL DEVELOPMENT");
  const [stripeMode, setStripeMode] = useState("unconfigured");
  const [emailProvider, setEmailProvider] = useState("local");
  const [dbDialect, setDbDialect] = useState("sqlite");
  const [dbPersistent, setDbPersistent] = useState(true);
  const [storageProvider, setStorageProvider] = useState("local");
  const [storagePersistent, setStoragePersistent] = useState(true);
  const [maxUploadMb, setMaxUploadMb] = useState(150);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [recentActivity, setRecentActivity] = useState<ActivityItem[]>([]);
  const [products, setProducts] = useState<AdminProduct[]>([]);

  const [orders, setOrders] = useState<EnrichedOrderSummary[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersTotalPages, setOrdersTotalPages] = useState(1);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [orderFulfillmentFilter, setOrderFulfillmentFilter] = useState("all");
  const [orderDateFrom, setOrderDateFrom] = useState("");
  const [orderDateTo, setOrderDateTo] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<OrderDetailResponse | null>(null);

  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [downloadsData, setDownloadsData] = useState<DownloadDiagnosticsResponse | null>(null);
  const [emailsData, setEmailsData] = useState<EmailDiagnosticsResponse | null>(null);
  const [healthData, setHealthData] = useState<HealthResponse | null>(null);
  const [settings, setSettings] = useState<StoreSettingsRecord | null>(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Product editor state
  const [editTitle, setEditTitle] = useState("");
  const [editSubtitle, setEditSubtitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPriceDollars, setEditPriceDollars] = useState("6.99");
  const [editStatus, setEditStatus] = useState<"active" | "inactive" | "draft">("active");
  const [editCoverImage, setEditCoverImage] = useState("");

  // Asset upload state (candidate by default, with real XHR progress/cancel/retry)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploadIsTest, setUploadIsTest] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState("");
  const [uploadError, setUploadError] = useState<{
    message: string;
    code?: string;
    diagnosticId?: string;
    retryable?: boolean;
  } | null>(null);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const notify = (msg: string, isError = false) => {
    if (isError) {
      setErrorMsg(msg);
      setStatusMsg(null);
    } else {
      setStatusMsg(msg);
      setErrorMsg(null);
    }
  };

  const loadDashboard = useCallback(async (envMode: EnvironmentMode) => {
    const res = await fetch(`/api/admin/dashboard?env=${envMode}`, { cache: "no-store" });
    if (res.status === 401) {
      setAuthenticated(false);
      return;
    }
    if (!res.ok) return;
    const data = (await res.json()) as {
      envLabel?: string;
      stripeMode: string;
      emailProvider: string;
      dbDialect?: string;
      dbPersistent?: boolean;
      storageProvider?: string;
      storagePersistent?: boolean;
      maxUploadMb?: number;
      metrics: DashboardMetrics;
      products: AdminProduct[];
      recentActivity: ActivityItem[];
    };
    if (data.envLabel) setEnvLabel(data.envLabel);
    setStripeMode(data.stripeMode);
    setEmailProvider(data.emailProvider);
    if (data.dbDialect) setDbDialect(data.dbDialect);
    if (typeof data.dbPersistent === "boolean") setDbPersistent(data.dbPersistent);
    if (data.storageProvider) setStorageProvider(data.storageProvider);
    if (typeof data.storagePersistent === "boolean") setStoragePersistent(data.storagePersistent);
    if (data.maxUploadMb) setMaxUploadMb(data.maxUploadMb);
    setMetrics(data.metrics);
    setProducts(data.products);
    setRecentActivity(data.recentActivity || []);
    if (data.products[0]) {
      const p = data.products[0];
      setEditTitle(p.title);
      setEditSubtitle(p.subtitle);
      setEditDescription(p.description);
      setEditPriceDollars((p.priceCents / 100).toFixed(2));
      setEditStatus(p.status);
      setEditCoverImage(p.coverImage);
    }
  }, []);

  const loadOrders = useCallback(async (pageOverride?: number) => {
    const params = new URLSearchParams({
      env: envFilter,
      page: String(pageOverride ?? ordersPage),
      pageSize: "10",
    });
    if (orderStatusFilter !== "all") params.set("status", orderStatusFilter);
    if (orderFulfillmentFilter !== "all") params.set("fulfillmentStatus", orderFulfillmentFilter);
    if (orderDateFrom) params.set("dateFrom", orderDateFrom);
    if (orderDateTo) params.set("dateTo", orderDateTo);
    if (orderSearch.trim()) params.set("search", orderSearch.trim());

    const res = await fetch(`/api/admin/orders?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as {
      orders: EnrichedOrderSummary[];
      total: number;
      page: number;
      totalPages: number;
    };
    setOrders(data.orders);
    setOrdersTotal(data.total);
    setOrdersPage(data.page);
    setOrdersTotalPages(data.totalPages);
  }, [envFilter, orderDateFrom, orderDateTo, orderFulfillmentFilter, orderSearch, orderStatusFilter, ordersPage]);

  const loadCustomers = useCallback(async () => {
    const params = new URLSearchParams({ env: envFilter });
    if (customerSearch.trim()) params.set("search", customerSearch.trim());
    const res = await fetch(`/api/admin/customers?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { customers: CustomerSummary[] };
    setCustomers(data.customers);
  }, [customerSearch, envFilter]);

  const loadDownloads = useCallback(async () => {
    const res = await fetch(`/api/admin/downloads?env=${envFilter}`, { cache: "no-store" });
    if (!res.ok) return;
    setDownloadsData((await res.json()) as DownloadDiagnosticsResponse);
  }, [envFilter]);

  const loadEmails = useCallback(async () => {
    const res = await fetch("/api/admin/emails", { cache: "no-store" });
    if (!res.ok) return;
    setEmailsData((await res.json()) as EmailDiagnosticsResponse);
  }, []);

  const loadHealth = useCallback(async () => {
    const res = await fetch("/api/admin/health", { cache: "no-store" });
    if (!res.ok) return;
    setHealthData((await res.json()) as HealthResponse);
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await fetch("/api/admin/settings", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { settings: StoreSettingsRecord };
    setSettings(data.settings);
  }, []);

  useEffect(() => {
    async function check() {
      try {
        const res = await fetch("/api/admin/me", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { email: string };
          setAuthenticated(true);
          setAdminEmail(data.email);
        }
      } finally {
        setAuthChecked(true);
      }
    }
    void check();
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    void loadDashboard(envFilter);
    void loadOrders(1);
    void loadCustomers();
    void loadDownloads();
    void loadEmails();
    void loadHealth();
    void loadSettings();
  }, [authenticated, envFilter, loadCustomers, loadDashboard, loadDownloads, loadEmails, loadHealth, loadOrders, loadSettings]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginLoading(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { email?: string; error?: string };
      if (!res.ok) {
        setLoginError(data.error || "Sign-in failed.");
        return;
      }
      setAuthenticated(true);
      setAdminEmail(data.email || loginEmail);
      setLoginPassword("");
    } catch {
      setLoginError("Network error while signing in.");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/admin/logout", { method: "POST" });
    setAuthenticated(false);
    setSelectedOrder(null);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    const product = products[0];
    if (!product) return;
    const parsedPrice = Math.round(Number(editPriceDollars) * 100);
    if (!Number.isInteger(parsedPrice) || parsedPrice < 50) {
      notify("Enter a valid price (minimum $0.50).", true);
      return;
    }
    const res = await fetch(`/api/admin/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: editTitle,
        subtitle: editSubtitle,
        description: editDescription,
        priceCents: parsedPrice,
        status: editStatus,
        coverImage: editCoverImage,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      notify(data.error || "Failed to save product.", true);
      return;
    }
    notify("Product updated. Historical orders remain unchanged.");
    await loadDashboard(envFilter);
    await loadHealth();
  }

  function handleFileChosen(file: File | null) {
    setUploadError(null);
    setUploadProgress(null);
    setUploadStage("");
    setSelectedFile(file);
  }

  function handleCancelUpload() {
    uploadXhrRef.current?.abort();
    uploadXhrRef.current = null;
    setUploading(false);
    setUploadProgress(null);
    setUploadStage("");
    setUploadError({
      message: "Upload cancelled. Your current active book was not changed.",
      code: "UPLOAD_CANCELLED",
      retryable: true,
    });
  }

  async function handleUploadCandidate(e?: React.FormEvent) {
    e?.preventDefault();
    const product = products[0];
    if (!product) return;
    if (!selectedFile) {
      setUploadError({
        message: "Please select or drop a PDF file first.",
        code: "MISSING_FILE",
      });
      return;
    }

    setUploadError(null);
    setUploading(true);
    setUploadProgress(0);
    setUploadStage("Checking upload target...");

    try {
      // Step 1: Request upload strategy (direct presigned S3/R2 PUT or local proxy)
      const planRes = await fetch(`/api/admin/products/${product.id}/assets/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: selectedFile.name,
          contentType: selectedFile.type || "application/pdf",
          sizeBytes: selectedFile.size,
        }),
      });
      const planData = (await planRes.json().catch(() => ({}))) as {
        mode?: "direct" | "proxy";
        intentId?: string;
        uploadUrl?: string;
        storageKey?: string;
        sanitizedFilename?: string;
        error?: string;
        code?: string;
        diagnosticId?: string;
      };
      if (!planRes.ok) {
        setUploadError({
          message: planData.error || "Upload preflight check failed.",
          code: planData.code,
          diagnosticId: planData.diagnosticId,
          retryable: planRes.status >= 500,
        });
        setUploading(false);
        return;
      }

      if (planData.mode === "direct" && planData.uploadUrl && planData.storageKey) {
        setUploadStage("Uploading directly to private storage...");
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          uploadXhrRef.current = xhr;
          xhr.open("PUT", planData.uploadUrl!);
          xhr.setRequestHeader("Content-Type", "application/pdf");
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(`Private storage rejected upload (HTTP ${xhr.status}).`));
          };
          xhr.onerror = () => reject(new Error("Network interruption during direct storage upload."));
          xhr.onabort = () => reject(new Error("ABORTED"));
          xhr.send(selectedFile);
        });

        setUploadStage("Verifying PDF structure and SHA-256 checksum...");
        const completeRes = await fetch(`/api/admin/products/${product.id}/assets/complete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            intentId: planData.intentId,
            storageKey: planData.storageKey,
            originalFilename: planData.sanitizedFilename || selectedFile.name,
            isTestEdition: uploadIsTest,
            activateNow: false,
          }),
        });
        const completeData = (await completeRes.json().catch(() => ({}))) as {
          asset?: DigitalAssetRecord;
          error?: string;
          code?: string;
          diagnosticId?: string;
        };
        if (!completeRes.ok || !completeData.asset) {
          setUploadError({
            message: completeData.error || "PDF verification failed after upload.",
            code: completeData.code,
            diagnosticId: completeData.diagnosticId,
            retryable: completeRes.status >= 500,
          });
          return;
        }
        notify(
          `Uploaded candidate v${completeData.asset.version} privately (${completeData.asset.pageCount} pages, ${formatBytes(completeData.asset.sizeBytes)}). Review and activate explicitly when ready.`
        );
      } else {
        setUploadStage("Uploading PDF to server for validation...");
        const fd = new FormData();
        fd.set("file", selectedFile);
        fd.set("isTestEdition", String(uploadIsTest));
        fd.set("activateNow", "false");

        const result = await new Promise<{
          ok: boolean;
          status: number;
          data: {
            asset?: DigitalAssetRecord;
            error?: string;
            code?: string;
            diagnosticId?: string;
            retryable?: boolean;
          };
        }>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          uploadXhrRef.current = xhr;
          xhr.open("POST", `/api/admin/products/${product.id}/assets`);
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              const pct = Math.round((ev.loaded / ev.total) * 100);
              setUploadProgress(pct);
              if (pct >= 100) setUploadStage("Validating PDF structure, pages, and checksum...");
            }
          };
          xhr.onload = () => {
            let parsed = {};
            try {
              parsed = JSON.parse(xhr.responseText || "{}");
            } catch {
              parsed = {
                error:
                  xhr.status === 413
                    ? "The upload exceeds the hosting payload limit. Your current active book was not changed."
                    : `Unexpected server response (HTTP ${xhr.status}).`,
              };
            }
            resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data: parsed });
          };
          xhr.onerror = () => reject(new Error("Network error while uploading PDF."));
          xhr.onabort = () => reject(new Error("ABORTED"));
          xhr.send(fd);
        });

        if (!result.ok || !result.data.asset) {
          setUploadError({
            message:
              result.data.error ||
              "Upload failed. Your current active book was not changed.",
            code: result.data.code,
            diagnosticId: result.data.diagnosticId,
            retryable: result.data.retryable ?? result.status >= 500,
          });
          return;
        }
        notify(
          `Uploaded candidate v${result.data.asset.version} privately (${result.data.asset.pageCount} pages, ${formatBytes(result.data.asset.sizeBytes)}). Review and explicitly activate when ready.`
        );
      }

      setSelectedFile(null);
      setUploadProgress(null);
      setUploadStage("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadDashboard(envFilter);
      await loadHealth();
    } catch (err: unknown) {
      if (err instanceof Error && err.message === "ABORTED") return;
      setUploadError({
        message:
          err instanceof Error
            ? `${err.message} Your current active book was not changed.`
            : "Upload interrupted. Your current active book was not changed.",
        code: "NETWORK_ERROR",
        retryable: true,
      });
    } finally {
      uploadXhrRef.current = null;
      setUploading(false);
    }
  }

  async function handleActivateAsset(asset: DigitalAssetRecord) {
    if (
      !window.confirm(
        `Activate v${asset.version} (${asset.originalFilename}) as the customer download file? Existing orders follow your replacement asset setting.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/admin/assets/${asset.id}/activate`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      notify(data.error || "Could not activate asset.", true);
      return;
    }
    notify(`Activated v${asset.version} (${asset.originalFilename}).`);
    await loadDashboard(envFilter);
    await loadHealth();
  }

  async function handleDeleteAsset(asset: DigitalAssetRecord) {
    if (
      !window.confirm(
        `Permanently delete inactive candidate v${asset.version} (${asset.originalFilename}) from private storage?`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/admin/assets/${asset.id}`, { method: "DELETE" });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      notify(data.error || "Could not delete asset.", true);
      return;
    }
    notify(`Deleted inactive asset v${asset.version}.`);
    await loadDashboard(envFilter);
    await loadHealth();
  }

  async function openOrderDetail(orderId: string) {
    const res = await fetch(`/api/admin/orders/${orderId}`, { cache: "no-store" });
    if (!res.ok) {
      notify("Could not load order details.", true);
      return;
    }
    setSelectedOrder((await res.json()) as OrderDetailResponse);
  }

  async function handleReconcileOrder(orderId: string) {
    const res = await fetch(`/api/admin/orders/${orderId}/reconcile`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      outcome?: string;
      message?: string;
    };
    if (!res.ok) {
      notify(data.error || "Stripe reconciliation failed.", true);
      return;
    }
    notify(`Reconciliation result: ${data.outcome} — ${data.message}`);
    await openOrderDetail(orderId);
    await loadOrders();
    await loadDashboard(envFilter);
  }

  async function handleResendEmail(orderId: string) {
    if (
      !window.confirm(
        "Issue a fresh download link and resend the confirmation email? Previous links for this order will be revoked."
      )
    ) {
      return;
    }
    const res = await fetch(`/api/admin/orders/${orderId}/resend`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      delivery?: EmailDeliveryRecord;
    };
    if (!res.ok) {
      notify(data.error || "Failed to resend email.", true);
      return;
    }
    notify(`Email dispatch status: ${data.delivery?.deliveryStatus || "queued"}.`);
    await openOrderDetail(orderId);
    await loadEmails();
  }

  async function handleReissueAccess(orderId: string) {
    if (
      !window.confirm(
        "Generate a new secure download link? Any previous active link for this order will be revoked."
      )
    ) {
      return;
    }
    const res = await fetch(`/api/admin/orders/${orderId}/reissue-access`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      downloadPageUrl?: string;
    };
    if (!res.ok) {
      notify(data.error || "Failed to reissue access.", true);
      return;
    }
    notify("New download link issued. Previous active links were revoked.");
    await openOrderDetail(orderId);
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    const res = await fetch("/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        businessName: settings.businessName,
        legalEntity: settings.legalEntity,
        supportEmail: settings.supportEmail,
        storeStatus: settings.storeStatus,
        checkoutEnabled: settings.checkoutEnabled,
        downloadExpiryDays: Number(settings.downloadExpiryDays),
        maxDownloads: Number(settings.maxDownloads),
        refundRevokesAccess: settings.refundRevokesAccess,
        replacementAssetBehavior: settings.replacementAssetBehavior,
        announcementBanner: settings.announcementBanner,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      settings?: StoreSettingsRecord;
    };
    if (!res.ok || !data.settings) {
      notify(data.error || "Failed to save settings.", true);
      return;
    }
    setSettings(data.settings);
    notify("Store settings saved.");
    await loadHealth();
  }

  if (!authChecked) {
    return (
      <main id="main-content" className="page-shell">
        <div className="container narrow card-surface" style={{ textAlign: "center" }}>
          <p>Checking admin session...</p>
        </div>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main id="main-content" className="page-shell">
        <div className="container" style={{ maxWidth: 460 }}>
          <div className="card-surface">
            <span className="section-eyebrow eyebrow-left">PROTECTED ADMIN ACCESS</span>
            <h1 style={{ fontFamily: "var(--font-display)", color: "var(--gold)", marginBottom: "0.4rem" }}>
              TailorMade Admin
            </h1>
            <p style={{ color: "var(--text-muted)", fontSize: "0.9rem", marginBottom: "1.4rem" }}>
              Sign in with your server-configured owner credentials to manage orders, private PDFs,
              and storefront settings.
            </p>
            <form onSubmit={handleLogin} className="form-stack">
              <div className="field">
                <label htmlFor="admin-email">Email</label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="admin-password">Password</label>
                <input
                  id="admin-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                />
              </div>
              {loginError && (
                <p className="checkout-error" role="alert">
                  {loginError}
                </p>
              )}
              <button type="submit" className="btn-gold" disabled={loginLoading}>
                {loginLoading ? "Signing in..." : "Sign In"}
              </button>
            </form>
            <p style={{ marginTop: "1.1rem", fontSize: "0.82rem", color: "var(--text-dim)" }}>
              <Link href="/" style={{ color: "var(--cyan)" }}>← Back to storefront</Link>
            </p>
          </div>
        </div>
      </main>
    );
  }

  const primaryProduct = products[0];
  const activeAsset =
    primaryProduct?.assets.find((a) => a.id === primaryProduct.digitalAssetId) || null;

  const navItems: Array<[AdminTab, string]> = [
    ["overview", "Overview"],
    ["orders", "Orders"],
    ["customers", "Customers"],
    ["downloads", "Downloads"],
    ["assets", "Digital Assets"],
    ["products", "Product"],
    ["emails", "Emails"],
    ["health", "System Health"],
    ["settings", "Settings"],
  ];

  const groupedHealth = healthData
    ? (Object.keys(HEALTH_CATEGORY_LABELS) as HealthCheckItem["category"][]).map((cat) => ({
        category: cat,
        label: HEALTH_CATEGORY_LABELS[cat],
        items: healthData.checks.filter((c) => c.category === cat),
      }))
    : [];

  return (
    <>
      <div className="top-banner top-banner-test" role="status">
        <strong>{envLabel}</strong> • DB:{" "}
        <strong>{dbDialect.toUpperCase()} ({dbPersistent ? "Persistent" : "Ephemeral"})</strong> • Stripe:{" "}
        <strong>{stripeMode.toUpperCase()}</strong> • Storage:{" "}
        <strong>{storageProvider.toUpperCase()} ({storagePersistent ? "Persistent" : "Ephemeral"})</strong> • Email:{" "}
        <strong>{emailProvider.toUpperCase()}</strong>
      </div>

      <header className="site-nav">
        <div className="nav-inner admin-top-inner">
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
            <button
              type="button"
              className="btn-glass btn-sm admin-mobile-toggle"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-controls="admin-nav-sidebar"
            >
              {mobileMenuOpen ? "Close" : "Menu"}
            </button>
            <span className="brand">
              <span className="brand-mark" aria-hidden="true">✦</span>
              <span className="brand-title">TailorMade Admin</span>
            </span>
          </div>

          <div className="admin-top-actions">
            <select
              aria-label="Filter environment mode"
              value={envFilter}
              onChange={(e) => setEnvFilter(e.target.value as EnvironmentMode)}
              className="admin-env-select"
            >
              <option value="test">Test Orders</option>
              <option value="live">Live Orders</option>
            </select>
            <Link href="/" className="btn-glass btn-sm">
              Storefront
            </Link>
            <button type="button" className="btn-danger" onClick={handleLogout}>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="page-shell">
        <div className="container">
          {statusMsg && (
            <p
              className="card-surface"
              style={{
                padding: "0.75rem 1rem",
                marginBottom: "1rem",
                borderColor: "rgba(73,227,168,0.5)",
                color: "#74f0be",
              }}
              role="status"
            >
              {statusMsg}
            </p>
          )}
          {errorMsg && (
            <p
              className="checkout-error"
              style={{ maxWidth: "none", marginBottom: "1rem" }}
              role="alert"
            >
              {errorMsg}
            </p>
          )}

          <div className="admin-shell">
            <aside
              id="admin-nav-sidebar"
              className={`admin-sidebar ${mobileMenuOpen ? "is-open" : ""}`}
              aria-label="Admin sections"
            >
              {navItems.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`admin-nav-btn ${tab === key ? "is-active" : ""}`}
                  onClick={() => {
                    setTab(key);
                    setMobileMenuOpen(false);
                  }}
                >
                  {label}
                </button>
              ))}
              <p className="admin-actor-note">Signed in as {adminEmail}</p>
            </aside>

            <section className="card-surface admin-main-panel">
              {tab === "overview" && metrics && (
                <>
                  <div className="admin-panel-head">
                    <div>
                      <h1 className="admin-h1">
                        Store Overview ({metrics.environment.toUpperCase()})
                      </h1>
                      <p className="admin-sub">
                        Live database figures only. Test and live revenue are never combined.
                      </p>
                    </div>
                    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span className={`badge ${activeAsset && !activeAsset.isTestEdition ? "badge-ready" : "badge-pending"}`}>
                        {activeAsset
                          ? activeAsset.isTestEdition
                            ? "Test PDF Attached"
                            : "Final PDF Ready"
                          : "No Active PDF"}
                      </span>
                      <span className={`badge ${healthData?.summary.emailReady ? "badge-ready" : "badge-test"}`}>
                        {healthData?.summary.emailReady ? "Email Ready" : "Email Simulated"}
                      </span>
                    </div>
                  </div>

                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div className="kpi-label">Gross Sales ({metrics.environment})</div>
                      <div className="kpi-value">{formatUsd(metrics.grossSalesCents)}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Paid Orders</div>
                      <div className="kpi-value">{metrics.paidOrders}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Pending Orders</div>
                      <div className="kpi-value">{metrics.pendingOrders}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Failed / Expired</div>
                      <div className="kpi-value">{metrics.failedOrders}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Successful Downloads</div>
                      <div className="kpi-value">{metrics.totalDownloads}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Denied Downloads</div>
                      <div className="kpi-value">{metrics.failedDownloads}</div>
                    </div>
                  </div>
                  <p className="admin-note">
                    Gross sales are not net profit. Stripe processing fees are not deducted here.
                  </p>

                  <div>
                    <h2 className="admin-h2">Recent Orders</h2>
                    {metrics.recentOrders.length === 0 ? (
                      <p className="admin-sub">No {metrics.environment} orders recorded yet.</p>
                    ) : (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Order</th>
                              <th>Customer</th>
                              <th>Amount</th>
                              <th>Status</th>
                              <th>Created</th>
                            </tr>
                          </thead>
                          <tbody>
                            {metrics.recentOrders.map((o) => (
                              <tr key={o.id}>
                                <td>
                                  <button
                                    type="button"
                                    className="admin-link-btn"
                                    onClick={() => {
                                      setTab("orders");
                                      void openOrderDetail(o.id);
                                    }}
                                  >
                                    {o.orderNumber}
                                  </button>
                                </td>
                                <td>{o.customerEmail || "—"}</td>
                                <td>{formatUsd(o.amountTotal)}</td>
                                <td>
                                  <span className={`badge ${orderStatusBadge(o.paymentStatus)}`}>
                                    {o.paymentStatus}
                                  </span>
                                </td>
                                <td>{new Date(o.createdAt).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div>
                    <h2 className="admin-h2">Recent System Activity</h2>
                    {recentActivity.length === 0 ? (
                      <p className="admin-sub">No activity recorded yet.</p>
                    ) : (
                      <ul className="admin-activity-list">
                        {recentActivity.map((item) => (
                          <li key={item.id}>
                            <div>
                              <strong>{item.label}</strong>{" "}
                              <span className="admin-sub">— {item.detail}</span>
                            </div>
                            <span className="admin-time">
                              {new Date(item.createdAt).toLocaleString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              {tab === "orders" && (
                <div style={{ display: "grid", gap: "1.1rem" }}>
                  <div className="admin-panel-head">
                    <h1 className="admin-h1">Orders ({ordersTotal})</h1>
                    <button type="button" className="btn-glass btn-sm" onClick={() => loadOrders()}>
                      Refresh
                    </button>
                  </div>

                  <div className="admin-filter-row">
                    <input
                      type="search"
                      placeholder="Search order # or email"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      className="admin-input"
                    />
                    <select
                      aria-label="Filter payment status"
                      value={orderStatusFilter}
                      onChange={(e) => setOrderStatusFilter(e.target.value)}
                      className="admin-input"
                    >
                      <option value="all">All Payment</option>
                      <option value="paid">Paid</option>
                      <option value="pending">Pending</option>
                      <option value="payment_failed">Failed</option>
                      <option value="expired">Expired</option>
                      <option value="refunded">Refunded</option>
                      <option value="disputed">Disputed</option>
                    </select>
                    <select
                      aria-label="Filter fulfillment status"
                      value={orderFulfillmentFilter}
                      onChange={(e) => setOrderFulfillmentFilter(e.target.value)}
                      className="admin-input"
                    >
                      <option value="all">All Fulfillment</option>
                      <option value="fulfilled">Fulfilled</option>
                      <option value="unfulfilled">Unfulfilled</option>
                      <option value="revoked">Revoked</option>
                    </select>
                    <input
                      type="date"
                      aria-label="Filter from date"
                      value={orderDateFrom}
                      onChange={(e) => setOrderDateFrom(e.target.value)}
                      className="admin-input"
                    />
                    <input
                      type="date"
                      aria-label="Filter to date"
                      value={orderDateTo}
                      onChange={(e) => setOrderDateTo(e.target.value)}
                      className="admin-input"
                    />
                    <button
                      type="button"
                      className="btn-gold btn-sm"
                      onClick={() => loadOrders(1)}
                    >
                      Apply
                    </button>
                  </div>

                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Order #</th>
                          <th>Email</th>
                          <th>Amount</th>
                          <th>Payment</th>
                          <th>Fulfillment</th>
                          <th>Downloads</th>
                          <th>Email</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orders.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="admin-sub">
                              No matching orders found.
                            </td>
                          </tr>
                        ) : (
                          orders.map((o) => (
                            <tr key={o.id}>
                              <td>{o.orderNumber}</td>
                              <td>{o.customerEmail || "—"}</td>
                              <td>{formatUsd(o.amountTotal)}</td>
                              <td>
                                <span className={`badge ${orderStatusBadge(o.paymentStatus)}`}>
                                  {o.paymentStatus}
                                </span>
                              </td>
                              <td>{o.fulfillmentStatus}</td>
                              <td>{o.downloadCount}</td>
                              <td>{o.latestEmailStatus || "—"}</td>
                              <td>
                                <button
                                  type="button"
                                  className="btn-glass btn-sm"
                                  onClick={() => openOrderDetail(o.id)}
                                >
                                  Details
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="admin-pagination">
                    <button
                      type="button"
                      className="btn-glass btn-sm"
                      disabled={ordersPage <= 1}
                      onClick={() => loadOrders(ordersPage - 1)}
                    >
                      Previous
                    </button>
                    <span className="admin-sub">
                      Page {ordersPage} of {ordersTotalPages}
                    </span>
                    <button
                      type="button"
                      className="btn-glass btn-sm"
                      disabled={ordersPage >= ordersTotalPages}
                      onClick={() => loadOrders(ordersPage + 1)}
                    >
                      Next
                    </button>
                  </div>

                  {selectedOrder && (
                    <div className="admin-detail-card">
                      <div className="admin-panel-head">
                        <div>
                          <h2 className="admin-h2" style={{ margin: 0 }}>
                            Order {selectedOrder.order.orderNumber}
                          </h2>
                          <p className="admin-sub">
                            Environment: {selectedOrder.order.environment.toUpperCase()} • Created:{" "}
                            {new Date(selectedOrder.order.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => setSelectedOrder(null)}
                        >
                          Close
                        </button>
                      </div>

                      <dl className="specs-strip">
                        <div className="spec-item">
                          <dt>Customer</dt>
                          <dd>{selectedOrder.order.customerEmail || "—"}</dd>
                        </div>
                        <div className="spec-item">
                          <dt>Amount</dt>
                          <dd>
                            {formatUsd(selectedOrder.order.amountTotal)}{" "}
                            {selectedOrder.order.currency.toUpperCase()}
                          </dd>
                        </div>
                        <div className="spec-item">
                          <dt>Stripe Session</dt>
                          <dd style={{ fontFamily: "monospace", fontSize: "0.82rem" }}>
                            {selectedOrder.order.stripeCheckoutSessionRedacted || "—"}
                          </dd>
                        </div>
                        <div className="spec-item">
                          <dt>Payment Intent</dt>
                          <dd style={{ fontFamily: "monospace", fontSize: "0.82rem" }}>
                            {selectedOrder.order.stripePaymentIntentRedacted || "—"}
                          </dd>
                        </div>
                      </dl>

                      <p className="admin-sub">
                        Status: <strong>{selectedOrder.order.paymentStatus}</strong> • Fulfillment:{" "}
                        <strong>{selectedOrder.order.fulfillmentStatus}</strong> • Downloads used:{" "}
                        <strong>
                          {selectedOrder.downloadsUsed} / {selectedOrder.maxDownloads}
                        </strong>{" "}
                        ({selectedOrder.downloadsRemaining} remaining)
                      </p>

                      <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                        {selectedOrder.order.paymentStatus === "pending" && (
                          <button
                            type="button"
                            className="btn-gold btn-sm"
                            onClick={() => handleReconcileOrder(selectedOrder.order.id)}
                          >
                            Refresh Payment from Stripe
                          </button>
                        )}
                        {selectedOrder.order.paymentStatus === "paid" && (
                          <>
                            <button
                              type="button"
                              className="btn-gold btn-sm"
                              onClick={() => handleResendEmail(selectedOrder.order.id)}
                            >
                              Resend Confirmation Email
                            </button>
                            <button
                              type="button"
                              className="btn-glass btn-sm"
                              onClick={() => handleReissueAccess(selectedOrder.order.id)}
                            >
                              Reissue Access Link
                            </button>
                          </>
                        )}
                      </div>

                      <div className="admin-sub-grid">
                        <div>
                          <h3 className="admin-h3">Downloads ({selectedOrder.downloadEvents.length})</h3>
                          {selectedOrder.downloadEvents.length === 0 ? (
                            <p className="admin-sub">No downloads yet.</p>
                          ) : (
                            <ul className="admin-mini-list">
                              {selectedOrder.downloadEvents.slice(0, 8).map((d) => (
                                <li key={d.id}>
                                  {d.outcome} • {new Date(d.createdAt).toLocaleString()}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <h3 className="admin-h3">Emails ({selectedOrder.emailDeliveries.length})</h3>
                          {selectedOrder.emailDeliveries.length === 0 ? (
                            <p className="admin-sub">No emails logged.</p>
                          ) : (
                            <ul className="admin-mini-list">
                              {selectedOrder.emailDeliveries.slice(0, 8).map((m) => (
                                <li key={m.id}>
                                  {m.emailType} — <strong>{m.deliveryStatus}</strong>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "customers" && (
                <div style={{ display: "grid", gap: "1.1rem" }}>
                  <div className="admin-panel-head">
                    <h1 className="admin-h1">Customers ({envFilter.toUpperCase()})</h1>
                    <button type="button" className="btn-glass btn-sm" onClick={loadCustomers}>
                      Refresh
                    </button>
                  </div>
                  <div className="admin-filter-row">
                    <input
                      type="search"
                      placeholder="Search by customer email"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      className="admin-input"
                    />
                    <button type="button" className="btn-gold btn-sm" onClick={loadCustomers}>
                      Search
                    </button>
                  </div>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Email</th>
                          <th>Paid Orders</th>
                          <th>Total Spent</th>
                          <th>First Seen</th>
                          <th>Latest Order</th>
                          <th>Order Refs</th>
                        </tr>
                      </thead>
                      <tbody>
                        {customers.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="admin-sub">
                              No customers recorded for this environment yet.
                            </td>
                          </tr>
                        ) : (
                          customers.map((c) => (
                            <tr key={c.email}>
                              <td>{c.email}</td>
                              <td>
                                {c.paidOrderCount} / {c.totalOrderCount}
                              </td>
                              <td>{formatUsd(c.totalSpentCents)}</td>
                              <td>{new Date(c.firstPurchaseAt).toLocaleDateString()}</td>
                              <td>{new Date(c.lastPurchaseAt).toLocaleDateString()}</td>
                              <td style={{ fontSize: "0.78rem" }}>{c.orderNumbers.join(", ")}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "downloads" && downloadsData && (
                <div style={{ display: "grid", gap: "1.2rem" }}>
                  <div className="admin-panel-head">
                    <h1 className="admin-h1">Downloads ({envFilter.toUpperCase()})</h1>
                    <button type="button" className="btn-glass btn-sm" onClick={loadDownloads}>
                      Refresh
                    </button>
                  </div>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div className="kpi-label">Allowed Downloads</div>
                      <div className="kpi-value">{downloadsData.totalAllowed}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Denied Attempts</div>
                      <div className="kpi-value">{downloadsData.totalDenied}</div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Paid Without Download</div>
                      <div className="kpi-value">{downloadsData.paidWithoutDownload}</div>
                    </div>
                  </div>
                  <p className="admin-note">
                    Raw IP addresses, full download tokens, and signed URLs are never stored or displayed.
                  </p>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Order #</th>
                          <th>Asset Version</th>
                          <th>Outcome</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {downloadsData.events.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="admin-sub">
                              No download events recorded yet.
                            </td>
                          </tr>
                        ) : (
                          downloadsData.events.map((e) => (
                            <tr key={e.id}>
                              <td>{e.orderNumber}</td>
                              <td>{e.assetVersion ? `v${e.assetVersion}` : "—"}</td>
                              <td>
                                <span className={`badge ${e.outcome === "allowed" ? "badge-paid" : "badge-failed"}`}>
                                  {e.outcome}
                                </span>
                              </td>
                              <td>{new Date(e.createdAt).toLocaleString()}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "assets" && primaryProduct && (
                <div style={{ display: "grid", gap: "1.3rem" }}>
                  <h1 className="admin-h1">Digital Assets</h1>

                  {activeAsset ? (
                    <div className="admin-detail-card">
                      <div className="admin-panel-head">
                        <div>
                          <span className={`badge ${activeAsset.isTestEdition ? "badge-pending" : "badge-ready"}`}>
                            {activeAsset.isTestEdition ? "ACTIVE — TEST EDITION PLACEHOLDER" : "ACTIVE FINAL PDF"}
                          </span>
                          <h2 className="admin-h2" style={{ marginTop: "0.4rem" }}>
                            v{activeAsset.version} — {activeAsset.originalFilename}
                          </h2>
                        </div>
                        <a
                          href={`/api/admin/assets/${activeAsset.id}/download`}
                          className="btn-glass btn-sm"
                        >
                          Download Copy
                        </a>
                      </div>
                      <dl className="specs-strip">
                        <div className="spec-item">
                          <dt>Pages</dt>
                          <dd>{activeAsset.pageCount ?? "Unknown"}</dd>
                        </div>
                        <div className="spec-item">
                          <dt>Dimensions</dt>
                          <dd>
                            {formatDimensionsInches(activeAsset.pageWidthPt, activeAsset.pageHeightPt) || "—"} ({activeAsset.orientation || "—"})
                          </dd>
                        </div>
                        <div className="spec-item">
                          <dt>File Size</dt>
                          <dd>{formatBytes(activeAsset.sizeBytes)}</dd>
                        </div>
                        <div className="spec-item">
                          <dt>SHA-256</dt>
                          <dd style={{ fontFamily: "monospace", fontSize: "0.78rem" }}>
                            {activeAsset.checksum.slice(0, 18)}…
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ) : (
                    <p className="checkout-error" style={{ maxWidth: "none" }}>
                      No active digital asset attached. Upload and activate a PDF before enabling sales.
                    </p>
                  )}

                  <form onSubmit={handleUploadCandidate} className="admin-detail-card form-stack">
                    <div className="admin-panel-head">
                      <div>
                        <h2 className="admin-h2" style={{ margin: 0 }}>
                          Upload Candidate PDF (Safe — Does Not Overwrite Active)
                        </h2>
                        <p className="admin-sub">
                          Storage: <strong>{storageProvider.toUpperCase()}</strong> ({storagePersistent ? "persistent" : "ephemeral preview"}) • Max size: <strong>{maxUploadMb} MB</strong>
                        </p>
                      </div>
                    </div>

                    <div
                      className={`upload-dropzone ${dragActive ? "is-drag" : ""}`}
                      onDragOver={(ev) => {
                        ev.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(ev) => {
                        ev.preventDefault();
                        setDragActive(false);
                        const dropped = ev.dataTransfer.files?.[0] || null;
                        handleFileChosen(dropped);
                      }}
                      onClick={() => !uploading && fileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(ev) => {
                        if ((ev.key === "Enter" || ev.key === " ") && !uploading) {
                          ev.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      aria-label="Drop a PDF file here or click to choose a file"
                    >
                      <input
                        ref={fileInputRef}
                        id="pdf-file"
                        name="pdfFile"
                        type="file"
                        accept="application/pdf,.pdf"
                        hidden
                        onChange={(ev) => handleFileChosen(ev.target.files?.[0] || null)}
                      />
                      {selectedFile ? (
                        <div>
                          <strong style={{ color: "var(--gold)" }}>{selectedFile.name}</strong>
                          <p className="admin-sub">
                            {formatBytes(selectedFile.size)} • {selectedFile.type || "application/pdf"} — click to change
                          </p>
                        </div>
                      ) : (
                        <div>
                          <strong style={{ color: "#fff" }}>Drag &amp; drop your PDF here, or click to select</strong>
                          <p className="admin-sub">Validated server-side (%PDF-, parser, encryption, SHA-256). Stored privately outside /public.</p>
                        </div>
                      )}
                    </div>

                    <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.88rem", color: "var(--text-muted)" }}>
                      <input
                        type="checkbox"
                        checked={uploadIsTest}
                        onChange={(e) => setUploadIsTest(e.target.checked)}
                        disabled={uploading}
                      />
                      Mark this upload as a TEST EDITION (uncheck only for the verified final customer PDF)
                    </label>

                    {uploading && (
                      <div className="upload-progress-wrap" role="status" aria-live="polite">
                        <div className="upload-progress-bar">
                          <div
                            className="upload-progress-fill"
                            style={{ width: `${uploadProgress ?? 15}%` }}
                          />
                        </div>
                        <p className="admin-sub">
                          {uploadStage} {uploadProgress !== null ? `(${uploadProgress}%)` : ""}
                        </p>
                      </div>
                    )}

                    {uploadError && (
                      <div className="checkout-error" style={{ maxWidth: "none" }} role="alert">
                        <strong>{uploadError.code ? `${uploadError.code}: ` : ""}</strong>
                        {uploadError.message}
                        {uploadError.diagnosticId && (
                          <div className="admin-note" style={{ marginTop: "0.3rem" }}>
                            Diagnostic ref: <code>{uploadError.diagnosticId}</code>
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
                      <button type="submit" className="btn-gold btn-sm" disabled={uploading || !selectedFile}>
                        {uploading ? "Uploading..." : uploadError?.retryable ? "Retry Upload" : "Upload Candidate PDF"}
                      </button>
                      {uploading && (
                        <button type="button" className="btn-danger" onClick={handleCancelUpload}>
                          Cancel Upload
                        </button>
                      )}
                    </div>
                  </form>

                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Version</th>
                          <th>Filename</th>
                          <th>Specs</th>
                          <th>SHA-256</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {primaryProduct.assets.map((a) => {
                          const isActive = a.id === primaryProduct.digitalAssetId;
                          return (
                            <tr key={a.id}>
                              <td>
                                v{a.version}{" "}
                                {isActive && <span className="badge badge-active">Active</span>}
                              </td>
                              <td>{a.originalFilename}</td>
                              <td>
                                {a.pageCount ?? "?"}p • {formatBytes(a.sizeBytes)}
                              </td>
                              <td style={{ fontFamily: "monospace", fontSize: "0.78rem" }}>
                                {a.checksum.slice(0, 14)}…
                              </td>
                              <td>
                                <span className={`badge ${a.isTestEdition ? "badge-test" : "badge-ready"}`}>
                                  {a.isTestEdition ? "Test PDF" : "Ready"}
                                </span>
                              </td>
                              <td style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                                <a
                                  href={`/api/admin/assets/${a.id}/download`}
                                  className="btn-glass btn-sm"
                                >
                                  Download
                                </a>
                                {!isActive && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn-gold btn-sm"
                                      onClick={() => handleActivateAsset(a)}
                                    >
                                      Activate
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-danger"
                                      onClick={() => handleDeleteAsset(a)}
                                    >
                                      Delete
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "products" && primaryProduct && (
                <div style={{ display: "grid", gap: "1.4rem" }}>
                  <form onSubmit={handleSaveProduct} className="form-stack">
                    <div className="admin-panel-head">
                      <h1 className="admin-h1">Product Configuration</h1>
                      <Link href={`/products/${primaryProduct.slug}`} className="btn-glass btn-sm">
                        Preview Public Page
                      </Link>
                    </div>
                    <div className="field">
                      <label htmlFor="prod-title">Title</label>
                      <input id="prod-title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
                    </div>
                    <div className="field">
                      <label htmlFor="prod-sub">Subtitle</label>
                      <input id="prod-sub" value={editSubtitle} onChange={(e) => setEditSubtitle(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor="prod-desc">Description</label>
                      <textarea id="prod-desc" rows={4} value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
                    </div>
                    <div className="admin-two-col">
                      <div className="field">
                        <label htmlFor="prod-price">Price (USD — future orders only)</label>
                        <input
                          id="prod-price"
                          type="number"
                          step="0.01"
                          min="0.50"
                          value={editPriceDollars}
                          onChange={(e) => setEditPriceDollars(e.target.value)}
                          required
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="prod-status">Status</label>
                        <select
                          id="prod-status"
                          value={editStatus}
                          onChange={(e) => setEditStatus(e.target.value as "active" | "inactive" | "draft")}
                        >
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                          <option value="draft">Draft</option>
                        </select>
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="prod-cover">Cover Image Path</label>
                      <input id="prod-cover" value={editCoverImage} onChange={(e) => setEditCoverImage(e.target.value)} required />
                    </div>
                    <div>
                      <button type="submit" className="btn-gold">Save Product</button>
                    </div>
                  </form>

                  <div className="admin-detail-card">
                    <h2 className="admin-h2" style={{ marginTop: 0 }}>Product Readiness Checklist</h2>
                    <ul className="admin-mini-list">
                      <li>{editTitle ? "PASS" : "MISSING"} — Product name configured</li>
                      <li>{Number(editPriceDollars) >= 0.5 ? "PASS" : "MISSING"} — Price configured (${editPriceDollars} USD)</li>
                      <li>{editDescription.length > 20 ? "PASS" : "MISSING"} — Description configured</li>
                      <li>{activeAsset ? "PASS" : "MISSING"} — Digital asset attached</li>
                      <li>
                        {activeAsset && !activeAsset.isTestEdition ? "PASS" : "PENDING OWNER"} — Active asset is final (not test placeholder)
                      </li>
                      <li>{healthData?.summary.sandboxReady ? "PASS" : "CHECK"} — Private storage &amp; Stripe Sandbox checkout available</li>
                      <li>{healthData?.summary.emailReady ? "PASS" : "SIMULATED"} — Confirmation email provider ready</li>
                    </ul>
                  </div>
                </div>
              )}

              {tab === "emails" && emailsData && (
                <div style={{ display: "grid", gap: "1.2rem" }}>
                  <div className="admin-panel-head">
                    <h1 className="admin-h1">Emails &amp; Recovery</h1>
                    <button type="button" className="btn-glass btn-sm" onClick={loadEmails}>
                      Refresh
                    </button>
                  </div>
                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div className="kpi-label">Provider</div>
                      <div className="kpi-value" style={{ fontSize: "1.25rem" }}>
                        {emailsData.provider.toUpperCase()}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Delivery Mode</div>
                      <div className="kpi-value" style={{ fontSize: "1.05rem" }}>
                        {emailsData.resendReady ? "Resend Live API" : "Local Outbox (Simulated)"}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Simulated / Logged</div>
                      <div className="kpi-value">
                        {emailsData.counts
                          .filter((c) => c.deliveryStatus === "simulated")
                          .reduce((acc, c) => acc + c.count, 0)}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Failed</div>
                      <div className="kpi-value">
                        {emailsData.counts
                          .filter((c) => c.deliveryStatus === "failed")
                          .reduce((acc, c) => acc + c.count, 0)}
                      </div>
                    </div>
                  </div>
                  <p className="admin-note">
                    Simulated emails written to <code>.local-outbox/</code> are NOT delivered to customer inboxes. Configure Resend + SPF/DKIM/DMARC DNS before live launch.
                  </p>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Order</th>
                          <th>Recipient</th>
                          <th>Status</th>
                          <th>Error</th>
                          <th>Created</th>
                        </tr>
                      </thead>
                      <tbody>
                        {emailsData.deliveries.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="admin-sub">
                              No email records logged yet.
                            </td>
                          </tr>
                        ) : (
                          emailsData.deliveries.map((m) => (
                            <tr key={m.id}>
                              <td>{m.emailType}</td>
                              <td>{m.orderNumber || "—"}</td>
                              <td>{m.recipient}</td>
                              <td>
                                <span className={`badge ${m.deliveryStatus === "failed" ? "badge-failed" : m.deliveryStatus === "accepted" ? "badge-paid" : "badge-test"}`}>
                                  {m.deliveryStatus}
                                </span>
                              </td>
                              <td>{m.failureReason || "—"}</td>
                              <td>{new Date(m.createdAt).toLocaleString()}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "health" && healthData && (
                <div style={{ display: "grid", gap: "1.3rem" }}>
                  <div className="admin-panel-head">
                    <h1 className="admin-h1">System Health &amp; Readiness</h1>
                    <button type="button" className="btn-glass btn-sm" onClick={loadHealth}>
                      Re-check
                    </button>
                  </div>

                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <div className="kpi-label">Local Dev</div>
                      <div className="kpi-value" style={{ fontSize: "1.1rem" }}>
                        {healthData.summary.localReady ? "Ready" : "Action Needed"}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Stripe Sandbox</div>
                      <div className="kpi-value" style={{ fontSize: "1.1rem" }}>
                        {healthData.summary.sandboxReady ? "Ready" : "Incomplete"}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Final Product PDF</div>
                      <div className="kpi-value" style={{ fontSize: "1.1rem" }}>
                        {healthData.summary.productReady ? "Ready" : "Missing Final"}
                      </div>
                    </div>
                    <div className="kpi-card">
                      <div className="kpi-label">Production Launch</div>
                      <div className="kpi-value" style={{ fontSize: "1.1rem" }}>
                        Not Ready
                      </div>
                    </div>
                  </div>

                  {groupedHealth.map((group) => (
                    <div key={group.category} className="admin-detail-card">
                      <h2 className="admin-h2" style={{ marginTop: 0 }}>
                        {group.label}
                      </h2>
                      <div className="table-wrap">
                        <table className="data-table">
                          <tbody>
                            {group.items.map((item) => {
                              const badge = HEALTH_BADGE_MAP[item.status];
                              return (
                                <tr key={item.key}>
                                  <td style={{ fontWeight: 700, color: "#fff", width: "28%" }}>
                                    {item.label}
                                  </td>
                                  <td style={{ width: "22%" }}>
                                    <span className={`badge ${badge.cls}`}>{badge.label}</span>
                                  </td>
                                  <td className="admin-sub">{item.detail}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === "settings" && settings && (
                <form onSubmit={handleSaveSettings} className="form-stack">
                  <h1 className="admin-h1">Store Settings</h1>
                  <p className="admin-sub">
                    Sensitive keys and secrets are never editable in the browser and remain in server environment variables.
                  </p>
                  <div className="admin-two-col">
                    <div className="field">
                      <label htmlFor="set-brand">Business Display Name</label>
                      <input id="set-brand" value={settings.businessName} onChange={(e) => setSettings({ ...settings, businessName: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="set-entity">Legal Entity</label>
                      <input id="set-entity" value={settings.legalEntity} onChange={(e) => setSettings({ ...settings, legalEntity: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="set-email">Support Email</label>
                      <input id="set-email" type="email" value={settings.supportEmail} onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="set-status">Store Status</label>
                      <select id="set-status" value={settings.storeStatus} onChange={(e) => setSettings({ ...settings, storeStatus: e.target.value as "open" | "maintenance" })}>
                        <option value="open">Open</option>
                        <option value="maintenance">Maintenance Mode</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="set-days">Download Expiry (days)</label>
                      <input id="set-days" type="number" min={1} max={3650} value={settings.downloadExpiryDays} onChange={(e) => setSettings({ ...settings, downloadExpiryDays: Number(e.target.value) })} />
                    </div>
                    <div className="field">
                      <label htmlFor="set-max">Max Downloads per Order</label>
                      <input id="set-max" type="number" min={1} max={500} value={settings.maxDownloads} onChange={(e) => setSettings({ ...settings, maxDownloads: Number(e.target.value) })} />
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="set-banner">Announcement Banner (optional)</label>
                    <input id="set-banner" value={settings.announcementBanner} onChange={(e) => setSettings({ ...settings, announcementBanner: e.target.value })} placeholder="Leave blank to hide" />
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.9rem", color: "var(--text-muted)" }}>
                    <input type="checkbox" checked={settings.checkoutEnabled} onChange={(e) => setSettings({ ...settings, checkoutEnabled: e.target.checked })} />
                    Checkout enabled
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.9rem", color: "var(--text-muted)" }}>
                    <input type="checkbox" checked={settings.refundRevokesAccess} onChange={(e) => setSettings({ ...settings, refundRevokesAccess: e.target.checked })} />
                    Automatically revoke download links when an order is refunded
                  </label>
                  <div>
                    <button type="submit" className="btn-gold">Save Settings</button>
                  </div>
                </form>
              )}
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
