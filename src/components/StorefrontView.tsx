import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { PurchaseButton } from "@/components/PurchaseButton";
import { PreviewGallery } from "@/components/PreviewGallery";
import { AmazonPaperbackLink } from "@/components/AmazonPaperbackLink";
import {
  DIGITAL_PDF_PAGE_COUNT_LABEL,
  PAPERBACK_FORMAT_LABEL,
  PAPERBACK_PAGE_COUNT_LABEL,
  PAPERBACK_PRICE_USD,
} from "@/lib/edition-specs";
import { formatBytes, formatDimensionsInches, formatUsd } from "@/lib/money";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import type { ProductRecord, PublicAssetSummary, StoreSettingsRecord } from "@/lib/types";

interface CharacterMeta {
  name: string;
  role: string;
  bio: string;
  image: string;
  accent?: string;
}

interface StorefrontViewProps {
  product: ProductRecord;
  asset: PublicAssetSummary | null;
  settings: StoreSettingsRecord;
  showTestBanner: boolean;
  catalogProducts?: ProductRecord[];
}

export function StorefrontView({
  product,
  asset,
  settings,
  showTestBanner,
  catalogProducts = [],
}: StorefrontViewProps) {
  const isFlagship = product.id === INITIAL_PRODUCT_ID;
  const category = typeof product.metadata?.category === "string" ? product.metadata.category.trim() : "";
  const ageRange = typeof product.metadata?.ageRange === "string" ? product.metadata.ageRange.trim() : "";
  const shortDesc = typeof product.metadata?.shortDescription === "string" ? product.metadata.shortDescription.trim() : "";
  const priceFormatted = formatUsd(product.priceCents);
  const characters = (product.metadata?.characters as CharacterMeta[] | undefined) || [];
  const dimensionsFormatted = asset
    ? formatDimensionsInches(asset.pageWidthPt, asset.pageHeightPt)
    : null;
  const assetReady = Boolean(asset && asset.status === "ready");
  const canPurchase =
    product.status === "active" &&
    settings.storeStatus === "open" &&
    settings.checkoutEnabled &&
    assetReady;

  const digitalPageCountLabel = isFlagship
    ? DIGITAL_PDF_PAGE_COUNT_LABEL
    : asset?.pageCount
      ? `${asset.pageCount} pages`
      : "page count verified from the attached PDF";
  const flagshipDescription = isFlagship
    ? `Blast off into a world of astronauts, friendly robots, imaginative planets, and creative space adventures. Download the printable PDF with ${DIGITAL_PDF_PAGE_COUNT_LABEL} and print the pages you love at home.`
    : product.description;

  const faqs = [
    {
      q: "Is this a physical book?",
      a: `This storefront sells a $6.99 instant printable PDF download with ${DIGITAL_PDF_PAGE_COUNT_LABEL}. A paperback edition (${PAPERBACK_PAGE_COUNT_LABEL}, ${PAPERBACK_FORMAT_LABEL}) is sold separately on Amazon for ${PAPERBACK_PRICE_USD}. Digital checkout on this website does not ship a physical book.`,
    },
    {
      q: "What file format will I receive?",
      a: `You will receive a standard PDF file with ${DIGITAL_PDF_PAGE_COUNT_LABEL}. It opens in free PDF readers on desktop computers, tablets, and phones.`,
    },
    {
      q: "How do I download the book after purchasing?",
      a: "After payment is confirmed by Stripe, you'll receive access to a secure download page and a confirmation email containing your personal download link.",
    },
    {
      q: "Can I print the pages at home?",
      a: "Yes. You can print the PDF on a standard home printer using your preferred paper and coloring supplies. Always check your printer preview before printing multiple pages.",
    },
    {
      q: "Can I print only selected pages?",
      a: "Yes. In your PDF reader's print dialog, simply select the specific page numbers you'd like to print.",
    },
    {
      q: "What paper size does it use?",
      a: dimensionsFormatted
        ? `The currently attached PDF measures ${dimensionsFormatted} (${asset?.orientation || "portrait"}). Most home printers can print using Actual Size or Fit-to-Page for US Letter or A4 paper—check your print preview first.`
        : "Exact page dimensions are verified from the active digital PDF file and displayed here once attached.",
    },
    {
      q: "Can I download it again?",
      a: `Your secure download link remains active for ${settings.downloadExpiryDays} days and up to ${settings.maxDownloads} downloads. If you need help after that, use Download Recovery or contact support.`,
    },
    {
      q: "What if I lose my download email?",
      a: "Visit our Download Recovery page and enter the email address you used at checkout. If a completed order exists, we'll send you a fresh secure link.",
    },
    {
      q: "Can I share or resell the PDF?",
      a: "The Digital Download License covers personal and household use only. Reselling, redistributing, or uploading the file to public sharing sites is not permitted. See our License page for the full terms.",
    },
    {
      q: "What is the refund policy?",
      a: "Digital PDF sales are generally final after successful download, except where we help with technical delivery problems, defective files, or duplicate charges, and except where consumer law requires otherwise. Paperback purchases follow Amazon’s policies. Please review the preview pages and Refund Policy before purchasing.",
    },
    {
      q: "Can I buy a paperback instead?",
      a: `Yes. Use Buy Paperback on Amazon to purchase the printed edition (${PAPERBACK_PAGE_COUNT_LABEL}, ${PAPERBACK_FORMAT_LABEL}, ${PAPERBACK_PRICE_USD}). Paperback checkout is handled by Amazon and is separate from the $6.99 PDF Stripe checkout on this website.`,
    },
    {
      q: "How can I contact support?",
      a: `Email us anytime at ${settings.supportEmail} or visit our Support page for troubleshooting tips and download recovery.`,
    },
  ];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: `${flagshipDescription} Digital PDF: ${digitalPageCountLabel}.`,
    image: product.coverImage,
    brand: {
      "@type": "Brand",
      name: settings.businessName,
    },
    offers: {
      "@type": "Offer",
      price: (product.priceCents / 100).toFixed(2),
      priceCurrency: product.currency.toUpperCase(),
      availability: canPurchase
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <SiteHeader
        priceCents={product.priceCents}
        announcement={settings.announcementBanner}
        showTestBanner={showTestBanner}
        ctaHref="#buy"
      />

      <main id="main-content">
        {/* SECTION 1: HERO */}
        <section className="hero" id="buy" aria-labelledby="hero-headline">
          <div className="container hero-grid">
            <div className="hero-copy">
              <span className="hero-badge">✦ PRINTABLE PDF &amp; PAPERBACK COLORING BOOK</span>

              <h1 id="hero-headline">
                {isFlagship ? (
                  <>A Cosmic Adventure <em>Waiting to Be Colored</em></>
                ) : (
                  <>{product.title}</>
                )}
              </h1>

              <p className="hero-sub">{flagshipDescription}</p>

              <div className="price-row">
                <span className="price-tag">
                  {priceFormatted}
                  <span className="price-currency">USD</span>
                </span>
                <span className="price-meta">
                  One-time purchase • Instant PDF download • {DIGITAL_PDF_PAGE_COUNT_LABEL} • Paperback available on Amazon
                  {category ? ` • ${category}` : ""}
                  {ageRange ? ` • ${ageRange}` : ""}
                </span>
              </div>

              <ul className="hero-checks" aria-label="Key highlights">
                <li>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>Print the pages you want at home for personal use</span>
                </li>
                <li>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>
                    {isFlagship
                      ? "Space-themed coloring scenes and activity mazes"
                      : shortDesc || product.subtitle || "Printable digital coloring and activity pages"}
                  </span>
                </li>
                <li>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                  <span>
                    {asset?.isTestEdition
                      ? `Digital PDF: ${digitalPageCountLabel}. Test Edition PDF currently attached — replace with the final PDF before live launch`
                      : `Digital PDF: ${digitalPageCountLabel}${dimensionsFormatted ? ` • ${dimensionsFormatted}` : ""}`}
                  </span>
                </li>
              </ul>

              <div className="hero-actions">
                <PurchaseButton
                  productId={product.id}
                  label="Get the Digital Coloring Book"
                  priceFormatted={priceFormatted}
                  size="lg"
                  disabled={!canPurchase}
                />
                <AmazonPaperbackLink size="lg" />
                <a href="#look-inside" className="btn-glass btn-lg">
                  Preview the Pages ↓
                </a>
              </div>

              <p className="digital-disclosure">
                <span aria-hidden="true">📄</span>
                <span>
                  The $6.99 checkout on this page is a digital PDF download with {DIGITAL_PDF_PAGE_COUNT_LABEL}.
                  No physical product is shipped for PDF orders. The Amazon paperback is a separate
                  {` ${PAPERBACK_PAGE_COUNT_LABEL} ${PAPERBACK_FORMAT_LABEL}`}. Digital
                  sales are generally final after successful download. Please review our{" "}
                  <Link href="/refunds" style={{ color: "var(--cyan)", textDecoration: "underline" }}>
                    Refund Policy
                  </Link>{" "}
                  before purchasing.
                </span>
              </p>
            </div>

            <div className="hero-visual">
              <div className="hero-glow" aria-hidden="true" />
              <span className="sparkle sp-1" aria-hidden="true">✦</span>
              <span className="sparkle sp-2" aria-hidden="true">✦</span>
              <span className="sparkle sp-3" aria-hidden="true">✧</span>
              <span className="sparkle sp-4" aria-hidden="true">✦</span>

              <div className="book-showcase">
                {isFlagship && (
                  <>
                    <img
                      className="hero-cutout cutout-zippy"
                      src="/images/space-explorers/zippy_cutout.png"
                      alt=""
                      aria-hidden="true"
                    />
                    <img
                      className="hero-cutout cutout-beep"
                      src="/images/space-explorers/beep_cutout.png"
                      alt=""
                      aria-hidden="true"
                    />
                  </>
                )}
                <div className="book-3d">
                  {product.coverImage ? (
                    <img
                      src={product.coverImage}
                      alt={`${product.title} cover artwork`}
                      width={1752}
                      height={2336}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "3 / 4",
                        borderRadius: "14px",
                        border: "2px dashed rgba(255,219,87,0.4)",
                        background: "rgba(18,20,56,0.92)",
                        color: "var(--text-muted)",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: "2rem",
                        textAlign: "center",
                        gap: "0.5rem",
                      }}
                    >
                      <strong style={{ color: "var(--gold)", fontSize: "1.1rem" }}>
                        {product.title}
                      </strong>
                      <span style={{ fontSize: "0.86rem" }}>Cover image pending upload</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* TRUST STRIP */}
        <section className="trust-strip" aria-label="Digital edition details">
          <div className="container trust-grid">
            <div className="trust-item">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
              <span>Downloadable PDF Format</span>
            </div>
            <div className="trust-item">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 9V2h12v7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></svg>
              <span>Print Selected Pages at Home</span>
            </div>
            <div className="trust-item">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
              <span>Secure Stripe Checkout</span>
            </div>
            <div className="trust-item">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
              <span>No Shipping Required</span>
            </div>
          </div>
        </section>

        {/* SECTION 2: EXPLORE THE ADVENTURE / MEET THE CREW */}
        {characters.length > 0 && (
          <section className="section" id="meet-crew" aria-labelledby="crew-heading">
            <div className="container">
              <div className="section-head">
                <span className="section-eyebrow">EXPLORE THE ADVENTURE</span>
                <h2 id="crew-heading">Meet Your Cosmic Crew</h2>
                <p className="section-sub">
                  Follow Nova, Beep, and Zippy across rockets, alien landscapes, and space-themed puzzles.
                </p>
              </div>

              <div className="crew-grid">
                {characters.map((member) => {
                  const accentClass =
                    member.accent === "gold"
                      ? "crew-gold"
                      : member.accent === "violet"
                        ? "crew-violet"
                        : "crew-cyan";
                  return (
                    <article key={member.name} className={`crew-card ${accentClass}`}>
                      <div className="crew-avatar">
                        <img
                          src={member.image}
                          alt={`${member.name} — ${member.role}`}
                          loading="lazy"
                        />
                      </div>
                      <div className="crew-info">
                        <h3>{member.name}</h3>
                        <p className="crew-role">{member.role}</p>
                        <p className="crew-bio">{member.bio}</p>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* SECTION 3: LOOK INSIDE */}
        <section className="section inside-section" id="look-inside" aria-labelledby="inside-heading">
          <div className="container">
            <div className="section-head">
              <span className="section-eyebrow">LOOK INSIDE</span>
              <h2 id="inside-heading">Preview Selected Pages</h2>
              <p className="section-sub">
                Select any preview to enlarge it. These are low-resolution preview images—your purchased PDF is delivered separately through a secure download link.
              </p>
            </div>

            <PreviewGallery
              items={product.previewImages}
              productId={product.id}
              priceFormatted={priceFormatted}
              purchaseDisabled={!canPurchase}
            />
          </div>
        </section>

        {/* SECTION 4: WHAT YOU RECEIVE */}
        <section className="section" id="whats-included" aria-labelledby="included-heading">
          <div className="container benefits-layout">
            <div>
              <div className="lifestyle-frame">
                <img
                  src="/images/space-explorers/03_lifestyle_desk_crayons.jpg"
                  alt="Illustrative mockup of printed Space Explorers coloring pages with crayons on a desk"
                  loading="lazy"
                />
              </div>
              <p className="mockup-caption">
                Illustrative representation of printed pages at home. No physical book or crayons are shipped.
              </p>
            </div>

            <div className="benefits-copy">
              <span className="section-eyebrow eyebrow-left">WHAT YOU RECEIVE</span>
              <h2 id="included-heading">Verified Digital Edition</h2>

              <dl className="specs-strip">
                <div className="spec-item">
                  <dt>Format</dt>
                  <dd>PDF Digital Download</dd>
                </div>
                <div className="spec-item">
                  <dt>Page Count</dt>
                  <dd>
                    {digitalPageCountLabel}
                    {asset?.isTestEdition ? " (test PDF attached)" : ""}
                  </dd>
                </div>
                <div className="spec-item">
                  <dt>Page Size</dt>
                  <dd>{dimensionsFormatted || "Pending verification"}</dd>
                </div>
                <div className="spec-item">
                  <dt>File Size</dt>
                  <dd>{asset ? formatBytes(asset.sizeBytes) : "Pending verification"}</dd>
                </div>
              </dl>

              <div className="benefits-grid-2x2">
                <article className="benefit-card">
                  <div className="benefit-icon" aria-hidden="true">✦</div>
                  <div>
                    <h3>Digital PDF Delivery</h3>
                    <p>Download immediately after payment confirmation—no shipping waits or delivery fees.</p>
                  </div>
                </article>
                <article className="benefit-card">
                  <div className="benefit-icon" aria-hidden="true">🖨</div>
                  <div>
                    <h3>Print What You Want</h3>
                    <p>Print the entire file or reprint favorite pages at home for personal household use.</p>
                  </div>
                </article>
                <article className="benefit-card">
                  <div className="benefit-icon" aria-hidden="true">★</div>
                  <div>
                    <h3>Original Crew Artwork</h3>
                    <p>Space scenes, astronauts, robots, alien worlds, and engaging maze activities.</p>
                  </div>
                </article>
                <article className="benefit-card">
                  <div className="benefit-icon" aria-hidden="true">🔒</div>
                  <div>
                    <h3>Private Access &amp; Recovery</h3>
                    <p>Lost your link? Restore access anytime from our recovery page using your checkout email.</p>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: HOW IT WORKS */}
        <section className="section" id="how-it-works" aria-labelledby="how-heading">
          <div className="container">
            <div className="section-head">
              <span className="section-eyebrow">SIMPLE &amp; SECURE</span>
              <h2 id="how-heading">How It Works</h2>
              <p className="section-sub">From checkout to crayons in four quick steps.</p>
            </div>

            <div className="steps-grid">
              <article className="step-card">
                <span className="step-num">1</span>
                <h3>Purchase securely</h3>
                <p>Complete your {priceFormatted} one-time payment on Stripe’s hosted checkout page.</p>
              </article>
              <article className="step-card">
                <span className="step-num">2</span>
                <h3>Get secure access</h3>
                <p>Once payment is confirmed, your personal download link unlocks and arrives by email.</p>
              </article>
              <article className="step-card">
                <span className="step-num">3</span>
                <h3>Download the PDF</h3>
                <p>Save the PDF to your computer, tablet, or phone and open it in any PDF reader.</p>
              </article>
              <article className="step-card">
                <span className="step-num">4</span>
                <h3>Print &amp; enjoy</h3>
                <p>Choose Actual Size or Fit-to-Page in your printer settings and print the pages you love.</p>
              </article>
            </div>
          </div>
        </section>

        {/* SECTION 6: FAQ */}
        <section className="section" id="faq" aria-labelledby="faq-heading">
          <div className="container">
            <div className="section-head">
              <span className="section-eyebrow">QUESTIONS &amp; ANSWERS</span>
              <h2 id="faq-heading">Frequently Asked Questions</h2>
            </div>

            <div className="faq-list">
              {faqs.map((item) => (
                <details key={item.q} className="faq-item">
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {catalogProducts.length > 0 && (
          <section className="section" aria-labelledby="catalog-heading">
            <div className="container">
              <div className="section-head">
                <span className="section-eyebrow">MORE FROM {settings.businessName.toUpperCase()}</span>
                <h2 id="catalog-heading">More Digital Coloring Books</h2>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
                  gap: "1.25rem",
                }}
              >
                {catalogProducts.map((item) => (
                  <Link
                    key={item.id}
                    href={`/products/${item.slug}`}
                    className="card-surface"
                    style={{ display: "grid", gap: "0.75rem", textDecoration: "none", color: "inherit" }}
                  >
                    {item.coverImage ? (
                      <img
                        src={item.coverImage}
                        alt={`${item.title} cover`}
                        style={{ width: "100%", aspectRatio: "3 / 4", objectFit: "cover", borderRadius: "10px" }}
                      />
                    ) : null}
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>{item.title}</div>
                      {item.subtitle && (
                        <div style={{ fontSize: "0.86rem", color: "var(--text-muted)", marginTop: "0.2rem" }}>
                          {item.subtitle}
                        </div>
                      )}
                      <div style={{ marginTop: "0.5rem", fontWeight: 800, color: "var(--gold)" }}>
                        {formatUsd(item.priceCents)} USD
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* SECTION 7: FINAL PURCHASE BANNER */}
        <section className="section" aria-labelledby="final-cta-heading">
          <div className="container">
            <div className="cta-banner">
              <div>
                <h2 id="final-cta-heading">{product.title}</h2>
                <p>
                  {priceFormatted} USD instant PDF download ({DIGITAL_PDF_PAGE_COUNT_LABEL}), or buy the
                  paperback on Amazon ({PAPERBACK_PAGE_COUNT_LABEL}, {PAPERBACK_FORMAT_LABEL}).
                  PDF checkout does not ship a physical product. Digital sales are generally
                  final after successful download (
                  <Link href="/refunds" style={{ color: "var(--cyan)", textDecoration: "underline" }}>
                    Refund Policy
                  </Link>
                  ).
                </p>
              </div>
              <div className="banner-actions">
                <PurchaseButton
                  productId={product.id}
                  label="Get the Digital Coloring Book"
                  priceFormatted={priceFormatted}
                  size="lg"
                  disabled={!canPurchase}
                />
                <AmazonPaperbackLink size="lg" />
                <Link href="/recover" className="btn-glass">
                  Recover a Download
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter supportEmail={settings.supportEmail} />
    </>
  );
}
