import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { PurchaseButton } from "@/components/PurchaseButton";
import { PreviewGallery } from "@/components/PreviewGallery";
import { AmazonPaperbackLink } from "@/components/AmazonPaperbackLink";
import {
  DIGITAL_CTA_LABEL,
  DIGITAL_EDITION_LABEL,
  DIGITAL_PDF_PAGE_COUNT_LABEL,
  FLAGSHIP_CHARACTERS,
  FLAGSHIP_PREVIEW_OVERRIDES,
  PAPERBACK_EDITION_LABEL,
  PAPERBACK_FORMAT_LABEL,
  PAPERBACK_PAGE_COUNT_LABEL,
  PAPERBACK_PRICE_USD,
  RECOMMENDED_AGE_RANGE,
} from "@/lib/edition-specs";
import { formatBytes, formatDimensionsInches, formatUsd } from "@/lib/money";
import { INITIAL_PRODUCT_ID } from "@/lib/db/schema";
import type { PreviewImageItem, ProductRecord, PublicAssetSummary, StoreSettingsRecord } from "@/lib/types";

interface CharacterMeta {
  name: string;
  role: string;
  bio: string;
  favoriteMission?: string;
  image: string;
  accent?: string;
}

interface StorefrontViewProps {
  product: ProductRecord;
  asset: PublicAssetSummary | null;
  settings: StoreSettingsRecord;
  showTestBanner: boolean;
  catalogProducts?: ProductRecord[];
  blockTestEdition?: boolean;
}

export function StorefrontView({
  product,
  asset,
  settings,
  showTestBanner,
  catalogProducts = [],
  blockTestEdition = false,
}: StorefrontViewProps) {
  const isFlagship = product.id === INITIAL_PRODUCT_ID;
  const category = typeof product.metadata?.category === "string" ? product.metadata.category.trim() : "";
  const priceFormatted = formatUsd(product.priceCents);
  const characters: CharacterMeta[] = isFlagship
    ? FLAGSHIP_CHARACTERS
    : ((product.metadata?.characters as CharacterMeta[] | undefined) || []);
  const previewItems: PreviewImageItem[] = isFlagship
    ? product.previewImages.map((item) => {
        const override = FLAGSHIP_PREVIEW_OVERRIDES[item.src];
        return override ? { ...item, ...override } : item;
      })
    : product.previewImages;
  const dimensionsFormatted = asset
    ? formatDimensionsInches(asset.pageWidthPt, asset.pageHeightPt)
    : null;
  const assetReady = Boolean(asset && asset.status === "ready");
  const canPurchase =
    product.status === "active" &&
    settings.storeStatus === "open" &&
    settings.checkoutEnabled &&
    assetReady &&
    !(blockTestEdition && asset?.isTestEdition);

  const liveCommercialAsset = Boolean(assetReady && asset && !asset.isTestEdition);
  const digitalPageCountLabel = liveCommercialAsset && asset?.pageCount
    ? `${asset.pageCount} pages`
    : isFlagship
      ? DIGITAL_PDF_PAGE_COUNT_LABEL
      : asset?.pageCount
        ? `${asset.pageCount} pages`
        : "page count verified from the attached PDF";
  const digitalFileSizeLabel = assetReady && asset
    ? formatBytes(asset.sizeBytes)
    : "Available once the PDF is attached";
  const flagshipDescription = isFlagship
    ? "Meet brave astronauts, friendly robots, and playful aliens on a printable adventure where every page is a new world waiting to be colored."
    : product.description;
  const digitalCta = `${DIGITAL_CTA_LABEL} — ${priceFormatted}`;

  const faqGroups = [
    {
      title: "About the book",
      items: [
        {
          q: "Who is this book for?",
          a: `${product.title} is recommended for ${RECOMMENDED_AGE_RANGE}. It is a coloring and activity adventure with space scenes, friendly characters, and playful puzzles.`,
        },
        {
          q: "Is this a physical book?",
          a: `This website sells the ${DIGITAL_EDITION_LABEL}: a printable PDF you download after checkout. The ${PAPERBACK_EDITION_LABEL} is a separate physical print copy sold on Amazon. Digital checkout on this website does not ship a physical book.`,
        },
        {
          q: "Can I buy a paperback instead?",
          a: `Yes. Use Buy Paperback on Amazon to purchase the printed ${PAPERBACK_EDITION_LABEL} (${PAPERBACK_PAGE_COUNT_LABEL}, ${PAPERBACK_FORMAT_LABEL}, ${PAPERBACK_PRICE_USD}). Paperback checkout is handled by Amazon and is separate from the PDF checkout on this website.`,
        },
      ],
    },
    {
      title: "Downloading & printing",
      items: [
        {
          q: "What file format will I receive?",
          a: "You will receive a standard PDF of the Digital Edition. It opens in free PDF readers on desktop computers, tablets, and phones.",
        },
        {
          q: "How do I download the book after purchasing?",
          a: "After payment is confirmed by Stripe, you'll receive access to a secure download page and a confirmation email containing your personal download link.",
        },
        {
          q: "Can I print the pages at home?",
          a: "Yes. You can print the printable PDF on a standard home printer using your preferred paper and coloring supplies. Always check your printer preview before printing multiple pages.",
        },
        {
          q: "Can I print only selected pages?",
          a: "Yes. In your PDF reader's print dialog, simply select the specific page numbers you'd like to print.",
        },
        {
          q: "What paper size does it use?",
          a: "The Digital Edition is formatted for US Letter paper (8.5 × 11 inches). Most home printers can print using Actual Size or Fit-to-Page—check your print preview first.",
        },
        {
          q: "Can I download it again?",
          a: `Your secure download link remains active for ${settings.downloadExpiryDays} days and up to ${settings.maxDownloads} downloads. If the link expires or you lose the email, visit Download Recovery with your checkout email. Eligible completed purchases receive a fresh secure access link that starts a new ${settings.downloadExpiryDays}-day window. Downloads already used on the order still count toward the ${settings.maxDownloads}-download limit.`,
        },
        {
          q: "What if I lose my download email?",
          a: `Visit Download Recovery and enter the email address you used at checkout. Eligible completed purchases receive a fresh secure access link. Recovery replaces the previous link and starts a new ${settings.downloadExpiryDays}-day window. Downloads already used on the order still count toward the ${settings.maxDownloads}-download limit. If that limit has already been reached, contact support.`,
        },
      ],
    },
    {
      title: "Licensing & support",
      items: [
        {
          q: "Can I share or resell the PDF?",
          a: "The Digital Download License covers personal and household use only. Reselling, redistributing, or uploading the file to public sharing sites is not permitted. See our License page for the full terms.",
        },
        {
          q: "What is the refund policy?",
          a: "Digital PDF sales are generally final after successful download, except where we help with technical delivery problems, defective files, or duplicate charges, and except where consumer law requires otherwise. Paperback purchases follow Amazon’s policies. Please review the preview pages and Refund Policy before purchasing.",
        },
        {
          q: "How can I contact support?",
          a: `Email us at ${settings.supportEmail} or visit our Support page for troubleshooting tips and download recovery.`,
        },
      ],
    },
  ];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: `${flagshipDescription} Digital PDF: ${digitalPageCountLabel}. ${RECOMMENDED_AGE_RANGE}.`,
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
        testPdfAttached={Boolean(asset?.isTestEdition)}
        ctaHref="#buy"
      />

      <main id="main-content">
        {/* SECTION 1: HERO */}
        <section className="hero" id="buy" aria-labelledby="hero-headline">
          <div className="container hero-grid">
            <div className="hero-copy">
              <span className="hero-badge">✦ AN ADVENTURE BEYOND THE STARS</span>

              <h1 id="hero-headline">
                {isFlagship ? (
                  <>Big imagination starts in outer space.</>
                ) : (
                  <>{product.title}</>
                )}
              </h1>

              <p className="hero-sub">{flagshipDescription}</p>

              <p className="hero-meta-line">
                {priceFormatted} · Printable Digital PDF · {isFlagship ? RECOMMENDED_AGE_RANGE : category || RECOMMENDED_AGE_RANGE}
              </p>

              <div className="hero-actions">
                <PurchaseButton
                  productId={product.id}
                  label={DIGITAL_CTA_LABEL}
                  priceFormatted={priceFormatted}
                  exactLabel={digitalCta}
                  size="lg"
                  disabled={!canPurchase}
                  showRefundNote={false}
                />
                <AmazonPaperbackLink size="lg" />
                <a href="#look-inside" className="btn-glass btn-lg">
                  Preview the Pages ↓
                </a>
              </div>

              <p className="paperback-note">
                Digital PDF delivered after payment. Paperback sold separately on Amazon.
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
                          alt={`${member.name}, ${member.role}`}
                          loading="lazy"
                        />
                      </div>
                      <div className="crew-info">
                        <h3>{member.name}</h3>
                        <p className="crew-role">{member.role}</p>
                        <p className="crew-bio">{member.bio}</p>
                        {member.favoriteMission ? (
                          <p className="crew-mission">
                            <span>Favorite mission:</span> {member.favoriteMission}
                          </p>
                        ) : null}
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
              <h2 id="inside-heading">A Universe Waiting for Color</h2>
              <p className="section-sub">
                Tap a page to take a closer look. These previews are smaller samples; the printable PDF arrives separately after purchase.
              </p>
            </div>

            <PreviewGallery
              items={previewItems}
              productId={product.id}
              priceFormatted={priceFormatted}
              purchaseDisabled={!canPurchase}
            />
          </div>
        </section>

        {/* SECTION 4: STORYTELLING BRIDGE */}
        <section className="section" id="why-explore" aria-labelledby="bridge-heading">
          <div className="container">
            <div className="section-head">
              <span className="section-eyebrow">WHY FAMILIES LOVE IT</span>
              <h2 id="bridge-heading">More than a coloring book. It&apos;s a little universe to explore.</h2>
            </div>
            <div className="story-bridge-grid">
              <article className="benefit-card">
                <div className="benefit-icon" aria-hidden="true">✦</div>
                <div>
                  <h3>Imagination takes flight</h3>
                  <p>Every blank page invites children to invent planets, rockets, and faraway friends.</p>
                </div>
              </article>
              <article className="benefit-card">
                <div className="benefit-icon" aria-hidden="true">★</div>
                <div>
                  <h3>Adventure on every page</h3>
                  <p>Coloring scenes and playful mazes keep curious explorers moving through the story.</p>
                </div>
              </article>
              <article className="benefit-card">
                <div className="benefit-icon" aria-hidden="true">🖍</div>
                <div>
                  <h3>Creative time your way</h3>
                  <p>Print one page or a whole afternoon of coloring, then reprint favorites whenever you like.</p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* SECTION 5: WHAT YOU RECEIVE */}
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
              <h2 id="included-heading">Everything you need for your cosmic adventure</h2>

              <dl className="specs-strip">
                <div className="spec-item">
                  <dt>Format</dt>
                  <dd>Printable Digital PDF</dd>
                </div>
                <div className="spec-item">
                  <dt>Page Count</dt>
                  <dd>{digitalPageCountLabel}</dd>
                </div>
                <div className="spec-item">
                  <dt>Page Size</dt>
                  <dd>{dimensionsFormatted || "Pending verification"}</dd>
                </div>
                <div className="spec-item">
                  <dt>File Size</dt>
                  <dd>{digitalFileSizeLabel}</dd>
                </div>
                <div className="spec-item">
                  <dt>Recommended Age</dt>
                  <dd>{RECOMMENDED_AGE_RANGE}</dd>
                </div>
              </dl>

              <div className="edition-compare" aria-label="Digital Edition and Paperback Edition comparison">
                <article className="edition-card">
                  <h3>{DIGITAL_EDITION_LABEL}</h3>
                  <p className="edition-price">{priceFormatted}</p>
                  <ul>
                    <li>Printable PDF download</li>
                    <li>{DIGITAL_PDF_PAGE_COUNT_LABEL}</li>
                    <li>Instant access after checkout</li>
                    <li>Print at home for personal use</li>
                  </ul>
                </article>
                <article className="edition-card edition-card-paperback">
                  <h3>{PAPERBACK_EDITION_LABEL}</h3>
                  <p className="edition-price">{PAPERBACK_PRICE_USD} on Amazon</p>
                  <ul>
                    <li>Physical print copy</li>
                    <li>{PAPERBACK_PAGE_COUNT_LABEL}</li>
                    <li>{PAPERBACK_FORMAT_LABEL}</li>
                    <li>Sold separately on Amazon</li>
                  </ul>
                </article>
              </div>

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
                    <p>
                      If a link expires or an email is lost, visit Download Recovery with your checkout email.
                      Eligible completed purchases receive a fresh secure access link that starts a new {settings.downloadExpiryDays}-day window. Downloads already used on the order still count toward the {settings.maxDownloads}-download limit.
                    </p>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 6: HOW IT WORKS */}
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

        {/* SECTION 7: FAQ */}
        <section className="section" id="faq" aria-labelledby="faq-heading">
          <div className="container">
            <div className="section-head">
              <span className="section-eyebrow">QUESTIONS &amp; ANSWERS</span>
              <h2 id="faq-heading">Frequently Asked Questions</h2>
            </div>

            <div className="faq-groups">
              {faqGroups.map((group) => (
                <div key={group.title} className="faq-group">
                  <h3 className="faq-group-title">{group.title}</h3>
                  <div className="faq-list">
                    {group.items.map((item) => (
                      <details key={item.q} className="faq-item">
                        <summary>{item.q}</summary>
                        <p>{item.a}</p>
                      </details>
                    ))}
                  </div>
                </div>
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

        {/* SECTION 8: FINAL PURCHASE BANNER */}
        <section className="section" aria-labelledby="final-cta-heading">
          <div className="container">
            <div className="cta-banner">
              <div>
                <h2 id="final-cta-heading">{product.title}</h2>
                <p>
                  Digital PDF delivered after payment. Paperback purchases are handled by Amazon.
                  Digital sales are generally final after successful download (
                  <Link href="/refunds" style={{ color: "var(--cyan)", textDecoration: "underline" }}>
                    Refund Policy
                  </Link>
                  ).
                </p>
              </div>
              <div className="banner-actions">
                <PurchaseButton
                  productId={product.id}
                  label={DIGITAL_CTA_LABEL}
                  priceFormatted={priceFormatted}
                  exactLabel={digitalCta}
                  size="lg"
                  disabled={!canPurchase}
                  showRefundNote={false}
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
