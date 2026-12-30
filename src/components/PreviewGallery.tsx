"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PreviewImageItem } from "@/lib/types";
import { PurchaseButton } from "@/components/PurchaseButton";
import { AmazonPaperbackLink } from "@/components/AmazonPaperbackLink";
import { DIGITAL_CTA_LABEL } from "@/lib/edition-specs";

interface PreviewGalleryProps {
  items: PreviewImageItem[];
  productId: string;
  priceFormatted: string;
  purchaseDisabled?: boolean;
  currency?: string;
  country?: string;
  unitAmount?: number;
}

export function PreviewGallery({
  items,
  productId,
  priceFormatted,
  purchaseDisabled = false,
  currency,
  country,
  unitAmount,
}: PreviewGalleryProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeIndex === null) return;
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setActiveIndex(null);
      } else if (e.key === "ArrowLeft") {
        setActiveIndex((prev) =>
          prev === null ? null : (prev - 1 + items.length) % items.length
        );
      } else if (e.key === "ArrowRight") {
        setActiveIndex((prev) => (prev === null ? null : (prev + 1) % items.length));
      }
    }

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeIndex, items.length]);

  const activeItem = activeIndex !== null ? items[activeIndex] : null;

  return (
    <>
      <div className="gallery-grid" role="list">
        {items.map((item, idx) => {
          const cardAccent =
            item.accent === "gold"
              ? "card-gold"
              : item.accent === "violet"
                ? "card-violet"
                : "card-cyan";
          return (
            <button
              key={item.src}
              type="button"
              className={`gallery-card ${cardAccent}`}
              onClick={() => setActiveIndex(idx)}
              role="listitem"
              aria-label={`Enlarge preview: ${item.title}`}
            >
              <div
                className={`gallery-frame ${item.fit === "contain" ? "gallery-frame-contain" : ""}`}
              >
                <img src={item.src} alt={item.alt} loading="lazy" />
                <span className="preview-watermark" aria-hidden="true">Preview</span>
                <span className="zoom-chip" aria-hidden="true">Zoom ⤢</span>
              </div>
              <span className="gallery-pill">{item.label}</span>
            </button>
          );
        })}
      </div>

      {activeItem && activeIndex !== null && typeof document !== "undefined"
        ? createPortal(
            <div
              className="modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="lightbox-title"
              aria-describedby="lightbox-desc"
              onClick={(e) => {
                if (e.target === e.currentTarget) setActiveIndex(null);
              }}
            >
              <div className="modal-panel">
                <button
                  ref={closeBtnRef}
                  type="button"
                  className="modal-close"
                  onClick={() => setActiveIndex(null)}
                  aria-label="Close preview lightbox"
                >
                  ×
                </button>

                <div className="lightbox-stage">
                  <button
                    type="button"
                    className="lightbox-nav prev"
                    onClick={() => setActiveIndex((activeIndex - 1 + items.length) % items.length)}
                    aria-label="Previous preview page"
                  >
                    ‹
                  </button>
                  <img src={activeItem.src} alt={activeItem.alt} />
                  <button
                    type="button"
                    className="lightbox-nav next"
                    onClick={() => setActiveIndex((activeIndex + 1) % items.length)}
                    aria-label="Next preview page"
                  >
                    ›
                  </button>
                </div>

                <div className="lightbox-caption">
                  <div>
                    <span className="lightbox-counter">
                      {activeIndex + 1} / {items.length} • LOW-RES PREVIEW
                    </span>
                    <h3 id="lightbox-title">{activeItem.title}</h3>
                    <p id="lightbox-desc">{activeItem.caption}</p>
                  </div>
                  <div className="hero-actions">
                    <PurchaseButton
                      productId={productId}
                      label={DIGITAL_CTA_LABEL}
                      priceFormatted={priceFormatted}
                      exactLabel={`${DIGITAL_CTA_LABEL} — ${priceFormatted}`}
                      size="sm"
                      disabled={purchaseDisabled}
                      showRefundNote={false}
                      currency={currency}
                      country={country}
                      unitAmount={unitAmount}
                    />
                    <AmazonPaperbackLink size="sm" />
                  </div>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
