"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatBytes, formatUsd } from "@/lib/money";
import type { DigitalAssetRecord, PreviewImageItem, ProductRecord, ProductStatus } from "@/lib/types";

export type AdminProductItem = ProductRecord & { assets: DigitalAssetRecord[] };

interface AdminProductsManagerProps {
  products: AdminProductItem[];
  selectedProductId: string;
  onSelectProduct: (productId: string) => void;
  onManageAssets: (productId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function readMetaString(metadata: Record<string, unknown> | undefined, key: string): string {
  const val = metadata?.[key];
  return typeof val === "string" ? val : "";
}

function statusBadgeClass(status: ProductStatus): string {
  if (status === "active") return "badge badge-active";
  if (status === "draft") return "badge badge-draft";
  return "badge badge-inactive";
}

export function AdminProductsManager({
  products,
  selectedProductId,
  onSelectProduct,
  onManageAssets,
  onRefresh,
  onNotify,
}: AdminProductsManagerProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ProductStatus>("all");
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [newSubtitle, setNewSubtitle] = useState("Digital Printable Coloring & Activity Book");
  const [newCategory, setNewCategory] = useState("Coloring & Activity");
  const [newAgeRange, setNewAgeRange] = useState("Ages 4–8");
  const [newShortDesc, setNewShortDesc] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPriceDollars, setNewPriceDollars] = useState("6.99");
  const [creating, setCreating] = useState(false);

  // Editor state for selected product
  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || products[0] || null,
    [products, selectedProductId]
  );

  const [editTitle, setEditTitle] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [editSubtitle, setEditSubtitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editAgeRange, setEditAgeRange] = useState("");
  const [editShortDesc, setEditShortDesc] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editPriceDollars, setEditPriceDollars] = useState("6.99");
  const [editStatus, setEditStatus] = useState<ProductStatus>("draft");
  const [editCoverImage, setEditCoverImage] = useState("");
  const [editPreviews, setEditPreviews] = useState<PreviewImageItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState<"cover" | "preview" | null>(null);
  const [previewLabel, setPreviewLabel] = useState("Inside Page");

  // Sync editor fields when selected product changes
  useEffect(() => {
    if (!selectedProduct) return;
    setEditTitle(selectedProduct.title);
    setEditSlug(selectedProduct.slug);
    setEditSubtitle(selectedProduct.subtitle);
    setEditCategory(readMetaString(selectedProduct.metadata, "category"));
    setEditAgeRange(readMetaString(selectedProduct.metadata, "ageRange"));
    setEditShortDesc(readMetaString(selectedProduct.metadata, "shortDescription"));
    setEditDesc(selectedProduct.description);
    setEditPriceDollars((selectedProduct.priceCents / 100).toFixed(2));
    setEditStatus(selectedProduct.status);
    setEditCoverImage(selectedProduct.coverImage);
    setEditPreviews(selectedProduct.previewImages || []);
  }, [selectedProduct]);

  const isDirty = useMemo(() => {
    if (!selectedProduct) return false;
    const origPrice = (selectedProduct.priceCents / 100).toFixed(2);
    return (
      editTitle !== selectedProduct.title ||
      editSlug !== selectedProduct.slug ||
      editSubtitle !== selectedProduct.subtitle ||
      editCategory !== readMetaString(selectedProduct.metadata, "category") ||
      editAgeRange !== readMetaString(selectedProduct.metadata, "ageRange") ||
      editShortDesc !== readMetaString(selectedProduct.metadata, "shortDescription") ||
      editDesc !== selectedProduct.description ||
      editPriceDollars !== origPrice ||
      editStatus !== selectedProduct.status ||
      editCoverImage !== selectedProduct.coverImage ||
      JSON.stringify(editPreviews) !== JSON.stringify(selectedProduct.previewImages || [])
    );
  }, [
    editAgeRange,
    editCategory,
    editCoverImage,
    editDesc,
    editPreviews,
    editPriceDollars,
    editShortDesc,
    editSlug,
    editStatus,
    editSubtitle,
    editTitle,
    selectedProduct,
  ]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (q && !p.title.toLowerCase().includes(q) && !p.slug.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [products, search, statusFilter]);

  const activeAsset = useMemo(() => {
    if (!selectedProduct) return null;
    return selectedProduct.assets.find((a) => a.id === selectedProduct.digitalAssetId) || null;
  }, [selectedProduct]);

  const publishMissing = useMemo(() => {
    const missing: string[] = [];
    if (editTitle.trim().length < 2) missing.push("Title (2+ chars)");
    if (editDesc.trim().length < 10) missing.push("Full description (10+ chars)");
    const cents = Math.round(Number(editPriceDollars) * 100);
    if (!Number.isFinite(cents) || cents < 50) missing.push("Valid price (min $0.50)");
    if (!editCoverImage.trim()) missing.push("Front cover image");
    if (!activeAsset || activeAsset.status !== "ready") missing.push("Verified private PDF");
    return missing;
  }, [activeAsset, editCoverImage, editDesc, editPriceDollars, editTitle]);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    const priceCents = Math.round(Number(newPriceDollars) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 50) {
      onNotify("Enter a valid price of at least $0.50 USD.", true);
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/admin/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          slug: newSlug.trim(),
          subtitle: newSubtitle.trim(),
          category: newCategory.trim(),
          ageRange: newAgeRange.trim(),
          shortDescription: newShortDesc.trim(),
          description: newDesc.trim(),
          priceCents,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        product?: AdminProductItem;
      };
      if (!res.ok || !data.product) {
        onNotify(data.error || "Could not create digital book.", true);
        return;
      }
      onNotify(`Draft "${data.product.title}" created. Upload a cover and PDF before publishing.`);
      setShowCreate(false);
      setNewTitle("");
      setNewSlug("");
      setSlugTouched(false);
      setNewShortDesc("");
      setNewDesc("");
      await onRefresh();
      onSelectProduct(data.product.id);
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProduct) return;

    const priceCents = Math.round(Number(editPriceDollars) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 50) {
      onNotify("Enter a valid price of at least $0.50 USD.", true);
      return;
    }

    if (selectedProduct.status === "active" && editStatus !== "active") {
      if (
        !window.confirm(
          `Unpublish "${selectedProduct.title}"? Customers will no longer be able to purchase it, while historical orders remain intact.`
        )
      ) {
        return;
      }
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/admin/products/${selectedProduct.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(selectedProduct.status === "draft" ? { slug: editSlug.trim() } : {}),
          title: editTitle.trim(),
          subtitle: editSubtitle.trim(),
          category: editCategory.trim(),
          ageRange: editAgeRange.trim(),
          shortDescription: editShortDesc.trim(),
          description: editDesc.trim(),
          priceCents,
          status: editStatus,
          coverImage: editCoverImage.trim(),
          previewImages: editPreviews,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        missing?: string[];
      };
      if (!res.ok) {
        onNotify(data.error || "Could not save product changes.", true);
        return;
      }
      onNotify(`Saved "${editTitle.trim()}".`);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatus(product: AdminProductItem, nextStatus: ProductStatus) {
    if (nextStatus === "inactive" || (product.status === "active" && nextStatus === "draft")) {
      if (
        !window.confirm(
          `Set "${product.title}" to ${nextStatus.toUpperCase()}? It will be hidden from public checkout while all historical orders remain preserved.`
        )
      ) {
        return;
      }
    }
    const res = await fetch(`/api/admin/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      onNotify(data.error || "Could not update product status.", true);
      return;
    }
    onNotify(`"${product.title}" is now ${nextStatus.toUpperCase()}.`);
    await onRefresh();
  }

  async function handleImageUpload(role: "cover" | "preview", file: File | null) {
    if (!file || !selectedProduct) return;
    setUploadingImage(role);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("role", role);
      if (role === "preview") {
        formData.append("label", previewLabel.trim() || "Preview");
      }
      const res = await fetch(`/api/admin/products/${selectedProduct.id}/images`, {
        method: "POST",
        body: formData,
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        url?: string;
        product?: AdminProductItem;
      };
      if (!res.ok || !data.url) {
        onNotify(data.error || "Image upload failed.", true);
        return;
      }
      if (role === "cover") {
        setEditCoverImage(data.url);
        onNotify("Front cover uploaded and saved.");
      } else if (data.product) {
        setEditPreviews(data.product.previewImages || []);
        onNotify("Preview image uploaded and added.");
      }
      await onRefresh();
    } finally {
      setUploadingImage(null);
    }
  }

  function removePreview(index: number) {
    setEditPreviews((prev) => prev.filter((_, idx) => idx !== index));
  }

  function selectWithUnsavedGuard(id: string) {
    if (id === selectedProduct?.id) return;
    if (isDirty && !window.confirm("You have unsaved changes. Switch products and discard them?")) {
      return;
    }
    onSelectProduct(id);
  }

  return (
    <div style={{ display: "grid", gap: "1.4rem" }}>
      <div className="admin-panel-head">
        <div>
          <h1 className="admin-h1">Digital Books &amp; Products</h1>
          <p className="admin-sub">
            Create drafts, upload covers and previews, attach private PDFs, and publish when ready.
          </p>
        </div>
        <button
          type="button"
          className="btn-gold btn-sm"
          onClick={() => setShowCreate((v) => !v)}
        >
          {showCreate ? "Close New Book Form" : "+ New Digital Book"}
        </button>
      </div>

      {/* Create New Digital Book */}
      {showCreate && (
        <form onSubmit={handleCreateProduct} className="admin-detail-card form-stack">
          <h2 className="admin-h2" style={{ margin: 0 }}>
            Create New Digital Book (Starts as Draft)
          </h2>
          <div className="admin-two-col">
            <div className="field">
              <label htmlFor="new-prod-title">Title</label>
              <input
                id="new-prod-title"
                name="newTitle"
                required
                value={newTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewTitle(val);
                  if (!slugTouched) setNewSlug(slugifyTitle(val));
                }}
                placeholder="e.g. Dinosaur Explorers Coloring Book"
              />
            </div>
            <div className="field">
              <label htmlFor="new-prod-slug">URL Slug (lowercase, hyphens)</label>
              <input
                id="new-prod-slug"
                name="newSlug"
                required
                pattern="[-a-z0-9]+"
                value={newSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setNewSlug(e.target.value.toLowerCase());
                }}
                placeholder="dinosaur-explorers"
              />
            </div>
          </div>
          <div className="admin-two-col">
            <div className="field">
              <label htmlFor="new-prod-sub">Subtitle</label>
              <input
                id="new-prod-sub"
                name="newSubtitle"
                value={newSubtitle}
                onChange={(e) => setNewSubtitle(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-prod-price">Selling Price (USD)</label>
              <input
                id="new-prod-price"
                name="newPrice"
                type="number"
                step="0.01"
                min="0.50"
                required
                value={newPriceDollars}
                onChange={(e) => setNewPriceDollars(e.target.value)}
              />
            </div>
          </div>
          <div className="admin-two-col">
            <div className="field">
              <label htmlFor="new-prod-cat">Category</label>
              <input
                id="new-prod-cat"
                name="newCategory"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-prod-age">Age Range</label>
              <input
                id="new-prod-age"
                name="newAgeRange"
                value={newAgeRange}
                onChange={(e) => setNewAgeRange(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="new-prod-short">Short Summary</label>
            <input
              id="new-prod-short"
              name="newShortDesc"
              value={newShortDesc}
              onChange={(e) => setNewShortDesc(e.target.value)}
              placeholder="One-line highlight shown in listings"
            />
          </div>
          <div className="field">
            <label htmlFor="new-prod-desc">Full Description</label>
            <textarea
              id="new-prod-desc"
              name="newDescription"
              rows={3}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Describe what customers receive in the printable PDF…"
            />
          </div>
          <div style={{ display: "flex", gap: "0.6rem" }}>
            <button type="submit" className="btn-gold btn-sm" disabled={creating}>
              {creating ? "Creating Draft…" : "Create Draft Book"}
            </button>
            <button type="button" className="btn-glass btn-sm" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Catalog List */}
      <section style={{ display: "grid", gap: "0.75rem" }}>
        <div className="admin-panel-head">
          <h2 className="admin-h3" style={{ margin: 0 }}>
            Catalog ({filteredProducts.length})
          </h2>
          <div className="admin-filter-row">
            <input
              id="products-search"
              name="productsSearch"
              type="search"
              placeholder="Search title or slug…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search products"
              style={{
                minWidth: "200px",
                padding: "0.45rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255,255,255,0.18)",
                background: "rgba(10,12,34,0.65)",
                color: "inherit",
              }}
            />
            <select
              id="products-status-filter"
              name="productsStatusFilter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | ProductStatus)}
              aria-label="Filter products by status"
              style={{
                padding: "0.45rem 1.8rem 0.45rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255,255,255,0.18)",
                background: "rgba(10,12,34,0.65)",
                color: "inherit",
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Published (Active)</option>
              <option value="draft">Draft</option>
              <option value="inactive">Retired / Inactive</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table" style={{ fontSize: "0.84rem" }}>
            <thead>
              <tr>
                <th>Book</th>
                <th>Price</th>
                <th>PDF Asset</th>
                <th>Status</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="admin-sub">
                    No digital books match the current filter.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const asset = p.assets.find((a) => a.id === p.digitalAssetId) || null;
                  const isSelected = p.id === selectedProduct?.id;
                  return (
                    <tr
                      key={p.id}
                      style={isSelected ? { background: "rgba(255,219,87,0.06)" } : undefined}
                    >
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
                          {p.coverImage ? (
                            <img
                              src={p.coverImage}
                              alt=""
                              style={{
                                width: "36px",
                                height: "48px",
                                objectFit: "cover",
                                borderRadius: "6px",
                                flexShrink: 0,
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                width: "36px",
                                height: "48px",
                                borderRadius: "6px",
                                border: "1px dashed rgba(255,255,255,0.28)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: "0.65rem",
                                color: "var(--text-dim)",
                                flexShrink: 0,
                              }}
                            >
                              No img
                            </div>
                          )}
                          <div>
                            <div style={{ fontWeight: 700 }}>{p.title}</div>
                            <div className="admin-note">
                              /{p.slug}
                              {readMetaString(p.metadata, "ageRange")
                                ? ` • ${readMetaString(p.metadata, "ageRange")}`
                                : ""}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{formatUsd(p.priceCents)}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {asset ? (
                          <span className={`badge ${asset.isTestEdition ? "badge-test" : "badge-ready"}`}>
                            v{asset.version} • {asset.pageCount ?? "?"}p
                          </span>
                        ) : (
                          <span className="badge badge-failed">No PDF</span>
                        )}
                      </td>
                      <td>
                        <span className={statusBadgeClass(p.status)}>{p.status}</span>
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", gap: "0.35rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn-glass btn-sm"
                            onClick={() => selectWithUnsavedGuard(p.id)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn-glass btn-sm"
                            onClick={() => onManageAssets(p.id)}
                          >
                            PDF
                          </button>
                          <Link href={`/products/${p.slug}`} className="btn-glass btn-sm">
                            Preview
                          </Link>
                          {p.status === "active" ? (
                            <button
                              type="button"
                              className="btn-danger"
                              onClick={() => void handleQuickStatus(p, "inactive")}
                            >
                              Unpublish
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-gold btn-sm"
                              onClick={() => void handleQuickStatus(p, "active")}
                            >
                              Publish
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Selected Product Editor */}
      {selectedProduct && (
        <div style={{ display: "grid", gap: "1.2rem" }}>
          <form onSubmit={handleSaveProduct} className="admin-detail-card form-stack">
            <div className="admin-panel-head">
              <div>
                <h2 className="admin-h2" style={{ margin: 0 }}>
                  Editing: {selectedProduct.title}
                </h2>
                <p className="admin-sub">
                  {isDirty ? (
                    <strong style={{ color: "var(--gold)" }}>Unsaved changes</strong>
                  ) : (
                    "All changes saved"
                  )}
                </p>
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-glass btn-sm"
                  onClick={() => onManageAssets(selectedProduct.id)}
                >
                  Manage PDFs
                </button>
                <Link href={`/products/${selectedProduct.slug}`} className="btn-glass btn-sm">
                  Preview Page
                </Link>
              </div>
            </div>

            <div className="admin-two-col">
              <div className="field">
                <label htmlFor="prod-title">Title</label>
                <input
                  id="prod-title"
                  name="title"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="prod-slug">
                  URL Slug {selectedProduct.status !== "draft" ? "(locked after publishing)" : ""}
                </label>
                <input
                  id="prod-slug"
                  name="slug"
                  value={editSlug}
                  onChange={(e) => setEditSlug(e.target.value.toLowerCase())}
                  disabled={selectedProduct.status !== "draft"}
                  pattern="[-a-z0-9]+"
                  required
                />
              </div>
            </div>

            <div className="admin-two-col">
              <div className="field">
                <label htmlFor="prod-sub">Subtitle</label>
                <input
                  id="prod-sub"
                  name="subtitle"
                  value={editSubtitle}
                  onChange={(e) => setEditSubtitle(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="prod-price">Price (USD — applies to new orders)</label>
                <input
                  id="prod-price"
                  name="price"
                  type="number"
                  step="0.01"
                  min="0.50"
                  value={editPriceDollars}
                  onChange={(e) => setEditPriceDollars(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="admin-two-col">
              <div className="field">
                <label htmlFor="prod-cat">Category</label>
                <input
                  id="prod-cat"
                  name="category"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  placeholder="Coloring & Activity"
                />
              </div>
              <div className="field">
                <label htmlFor="prod-age">Age Recommendation</label>
                <input
                  id="prod-age"
                  name="ageRange"
                  value={editAgeRange}
                  onChange={(e) => setEditAgeRange(e.target.value)}
                  placeholder="Ages 4–8"
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="prod-short">Short Summary</label>
              <input
                id="prod-short"
                name="shortDescription"
                value={editShortDesc}
                onChange={(e) => setEditShortDesc(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="prod-desc">Full Description</label>
              <textarea
                id="prod-desc"
                name="description"
                rows={4}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
              />
            </div>

            <div className="admin-two-col">
              <div className="field">
                <label htmlFor="prod-status">Publication Status</label>
                <select
                  id="prod-status"
                  name="status"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as ProductStatus)}
                >
                  <option value="draft">Draft (hidden, not purchasable)</option>
                  <option value="active">Published (live for purchase)</option>
                  <option value="inactive">Retired / Inactive (orders preserved)</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="prod-cover">Front Cover Image Path / URL</label>
                <input
                  id="prod-cover"
                  name="coverImage"
                  value={editCoverImage}
                  onChange={(e) => setEditCoverImage(e.target.value)}
                  placeholder="/api/media/..."
                />
              </div>
            </div>

            {/* Cover Image Uploader */}
            <div style={{ display: "flex", gap: "1rem", alignItems: "center", flexWrap: "wrap" }}>
              {editCoverImage && (
                <img
                  src={editCoverImage}
                  alt="Cover preview"
                  style={{ width: "68px", height: "90px", objectFit: "cover", borderRadius: "8px" }}
                />
              )}
              <div style={{ display: "grid", gap: "0.35rem" }}>
                <label htmlFor="cover-file-upload" style={{ fontSize: "0.86rem", fontWeight: 600 }}>
                  Upload Front Cover (PNG, JPG, WebP — max 5 MB)
                </label>
                <input
                  id="cover-file-upload"
                  name="coverFile"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploadingImage !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    void handleImageUpload("cover", f);
                    e.currentTarget.value = "";
                  }}
                />
                {uploadingImage === "cover" && <span className="admin-note">Uploading cover…</span>}
              </div>
            </div>

            {/* Preview Images Uploader */}
            <div style={{ display: "grid", gap: "0.5rem" }}>
              <label htmlFor="preview-file-upload" style={{ fontSize: "0.86rem", fontWeight: 600 }}>
                Interior Preview Images ({editPreviews.length})
              </label>
              <div style={{ display: "flex", gap: "0.6rem", alignItems: "center", flexWrap: "wrap" }}>
                <input
                  id="preview-label"
                  name="previewLabel"
                  type="text"
                  value={previewLabel}
                  onChange={(e) => setPreviewLabel(e.target.value)}
                  placeholder="Label (e.g. Maze Page)"
                  style={{
                    padding: "0.4rem 0.65rem",
                    borderRadius: "8px",
                    border: "1px solid rgba(255,255,255,0.18)",
                    background: "rgba(10,12,34,0.65)",
                    color: "inherit",
                  }}
                />
                <input
                  id="preview-file-upload"
                  name="previewFile"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploadingImage !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    void handleImageUpload("preview", f);
                    e.currentTarget.value = "";
                  }}
                />
                {uploadingImage === "preview" && <span className="admin-note">Uploading preview…</span>}
              </div>
              {editPreviews.length > 0 && (
                <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "0.35rem" }}>
                  {editPreviews.map((img, idx) => (
                    <div
                      key={`${img.src}-${idx}`}
                      style={{
                        display: "grid",
                        gap: "0.3rem",
                        padding: "0.4rem",
                        borderRadius: "8px",
                        border: "1px solid rgba(255,255,255,0.12)",
                        background: "rgba(10,12,34,0.45)",
                        width: "100px",
                      }}
                    >
                      <img
                        src={img.src}
                        alt={img.label}
                        style={{ width: "100%", height: "76px", objectFit: "cover", borderRadius: "6px" }}
                      />
                      <span className="admin-note" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {img.label}
                      </span>
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ padding: "0.2rem 0.45rem", fontSize: "0.72rem" }}
                        onClick={() => removePreview(idx)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: "0.75rem", alignItems: "center", flexWrap: "wrap" }}>
              <button type="submit" className="btn-gold" disabled={saving}>
                {saving ? "Saving…" : "Save Product"}
              </button>
              {activeAsset && (
                <span className="admin-note">
                  Active PDF: v{activeAsset.version} ({activeAsset.pageCount ?? "?"}p, {formatBytes(activeAsset.sizeBytes)})
                </span>
              )}
            </div>
          </form>

          {/* Publishing Readiness Checklist */}
          <div className="admin-detail-card">
            <h3 className="admin-h3" style={{ marginTop: 0 }}>
              Publishing Readiness — {publishMissing.length === 0 ? "READY TO PUBLISH" : `${publishMissing.length} MISSING`}
            </h3>
            {publishMissing.length === 0 ? (
              <p className="admin-sub">
                All required metadata, cover image, valid price, and verified private PDF are attached.
              </p>
            ) : (
              <ul className="admin-mini-list">
                {publishMissing.map((item) => (
                  <li key={item}>MISSING — {item}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
