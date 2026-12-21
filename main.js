(() => {
  const STORAGE_KEY = "space_explorers_cms_v1";

  const DEFAULT_CONTENT = {
    amazonUrl: "https://www.amazon.com/dp/B0HWPW788N",
    navCta: "Buy on Amazon",
    heroBadge: "★ AGES 4+ • JUMBO COLORING & ACTIVITY BOOK ★",
    heroLine1: "Little Artists.",
    heroLine2: "Big Adventures.",
    heroSubtitle:
      "Screen-free fun packed with 80+ coloring book pages, plus a few fun mazes and puzzles for ages 4+.",
    check1: "80+ coloring book pages with a few mazes & puzzles",
    check2: "Single-sided printing to help prevent bleed-through",
    check3: "Crayon- & colored-pencil-friendly paper — great screen-free travel gift",
    heroPrimaryCta: "Buy on Amazon",
    heroImage: "public/images/space-explorers/02_cover_upgraded.jpg",

    crewHeading: "Meet Your Cosmic Crew!",
    crew0Name: "NOVA",
    crew0Role: "The Brave Astronaut",
    crew0Bio: "Always curious & ready to explore!",
    crew0Image: "public/images/space-explorers/crew_nova.jpg",
    crew1Name: "BEEP",
    crew1Role: "The Friendly Robot",
    crew1Bio: "Problem-solver with a heart of gold!",
    crew1Image: "public/images/space-explorers/crew_beep.jpg",
    crew2Name: "ZIPPY",
    crew2Role: "The Playful Alien",
    crew2Bio: "Brings fun & mischief from outer space!",
    crew2Image: "public/images/space-explorers/crew_zippy.jpg",

    insideHeading: "Look Inside the Adventure!",
    insideSubtitle:
      "80+ coloring book pages with a few fun mazes and cosmic puzzles — click any page to zoom in.",
    inside0Label: "Space Missions",
    inside0Title: "Space Missions Coloring Page",
    inside0Caption:
      "Bold, kid-friendly coloring pages featuring Nova and Beep preparing for rocket launch.",
    inside0Image: "public/images/space-explorers/inside_space_missions.jpg",
    inside1Label: "Fun Mazes",
    inside1Title: "Spaceship Engineering Maze",
    inside1Caption:
      "A few engaging spaceship mazes and puzzles sprinkled in for screen-free problem solving.",
    inside1Image: "public/images/space-explorers/inside_space_mazes.jpg",
    inside2Label: "Alien Worlds",
    inside2Title: "Alien Worlds Coloring Page",
    inside2Caption:
      "Whimsical alien planets, glowing mushrooms, and cosmic creatures ready for crayons and colored pencils.",
    inside2Image: "public/images/space-explorers/inside_alien_worlds.jpg",

    lifestylePrimaryImage: "public/images/space-explorers/03_lifestyle_desk_crayons.jpg",

    benefitsHeading: "Made for Little Space Explorers",
    benefit0Title: "80+ Coloring & Activity Pages",
    benefit0Body:
      "80+ coloring book pages with a few fun mazes and puzzles tailored for ages 4+.",
    benefit1Title: "Single-Sided Printing",
    benefit1Body:
      "Every illustration is printed single-sided to help prevent bleed-through.",
    benefit2Title: "Crayon & Pencil Friendly",
    benefit2Body:
      "Clean white pages made for crayons and colored pencils—ideal for little hands.",
    benefit3Title: "Screen-Free Travel Gift",
    benefit3Body:
      "A jumbo take-along book that keeps kids happily engaged on road trips and quiet time.",

    bannerTitle: "Ready for a Cosmic Adventure?",
    bannerSubtitle:
      "Get 80+ coloring book pages with mazes and puzzles on Amazon today.",
    bannerCta: "Buy on Amazon",
  };

  function loadState() {
    let saved = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") saved = parsed;
      }
    } catch {
      saved = {};
    }
    const configUrl = String(window.BOOK_CONFIG?.amazonUrl || "").trim();
    const state = { ...DEFAULT_CONTENT, ...saved };
    if (!state.amazonUrl && configUrl) state.amazonUrl = configUrl;
    return state;
  }

  let state = loadState();
  let currentLightboxIndex = 0;
  let currentSampleIndex = 0;
  let isAdminMode = new URLSearchParams(window.location.search).get("admin") === "1";
  let lastFocusedElement = null;
  let activeDialog = null;

  const backgroundRegions = [
    document.querySelector("header.site-nav"),
    document.getElementById("landing-page"),
    document.querySelector("footer.site-footer"),
  ].filter(Boolean);

  function getFocusableElements(container) {
    return Array.from(
      container.querySelectorAll(
        'a[href]:not([disabled]), button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => !el.hidden && el.offsetParent !== null);
  }

  function openDialog(dialogEl, initialFocusEl) {
    if (!dialogEl) return;
    if (!activeDialog) {
      lastFocusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    activeDialog = dialogEl;
    dialogEl.hidden = false;
    document.body.style.overflow = "hidden";
    backgroundRegions.forEach((region) => {
      region.inert = true;
    });
    const target = initialFocusEl || getFocusableElements(dialogEl)[0];
    target?.focus();
  }

  function closeDialog(dialogEl) {
    if (!dialogEl) return;
    dialogEl.hidden = true;
    const anyOpen = [lightboxModal, sampleModal, adminDrawer].some((el) => el && !el.hidden);
    if (!anyOpen) {
      activeDialog = null;
      document.body.style.overflow = "";
      backgroundRegions.forEach((region) => {
        region.inert = false;
      });
      if (lastFocusedElement && typeof lastFocusedElement.focus === "function") {
        lastFocusedElement.focus();
      }
      lastFocusedElement = null;
    }
  }

  function buildAmazonUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return null;
    try {
      const target = new URL(trimmed);
      if (target.protocol !== "https:") return null;
      const isAmazon = /(^|\.)amazon\.[a-z.]+$/i.test(target.hostname) || /^amzn\.to$/i.test(target.hostname);
      if (!isAmazon) return null;

      // Preserve incoming UTM & Amazon Attribution query params (excluding admin)
      const incoming = new URLSearchParams(window.location.search);
      incoming.forEach((value, key) => {
        if (key.toLowerCase() === "admin") return;
        if (!target.searchParams.has(key)) {
          target.searchParams.set(key, value);
        }
      });
      return target.href;
    } catch {
      return null;
    }
  }

  function getGalleryItems() {
    return [
      {
        label: state.inside0Label,
        title: state.inside0Title,
        caption: state.inside0Caption,
        image: state.inside0Image,
      },
      {
        label: state.inside1Label,
        title: state.inside1Title,
        caption: state.inside1Caption,
        image: state.inside1Image,
      },
      {
        label: state.inside2Label,
        title: state.inside2Title,
        caption: state.inside2Caption,
        image: state.inside2Image,
      },
    ];
  }

  function setBuyNotes(showPreview) {
    document.querySelectorAll("[data-buy-note]").forEach((el) => {
      if (!showPreview) {
        el.textContent = "";
        return;
      }
      if (isAdminMode) {
        el.innerHTML =
          'Preview mode — add your Amazon URL in <code>config.js</code> or the <button type="button" data-trigger-admin>Admin Editor</button>.';
        const trigger = el.querySelector("[data-trigger-admin]");
        trigger?.addEventListener("click", openAdmin);
      } else {
        el.textContent = "Amazon link coming soon.";
      }
    });
  }

  function applyContent() {
    // Text bindings
    document.querySelectorAll("[data-cms]").forEach((el) => {
      const key = el.dataset.cms;
      if (key in state && typeof state[key] === "string") {
        el.textContent = state[key];
      }
    });

    // Image bindings
    document.querySelectorAll("[data-cms-src]").forEach((img) => {
      const key = img.dataset.cmsSrc;
      if (key in state && state[key]) {
        img.src = state[key];
      }
    });

    // Sample preview image
    updateSamplePreview();

    // Amazon buy links
    const amazonHref = buildAmazonUrl(state.amazonUrl);
    document.querySelectorAll("[data-buy]").forEach((link) => {
      link.setAttribute("rel", "noopener noreferrer");
      if (amazonHref) {
        link.setAttribute("href", amazonHref);
        link.setAttribute("target", "_blank");
        link.removeAttribute("aria-disabled");
        link.dataset.ready = "true";
      } else {
        link.setAttribute("href", "#amazon-preview");
        link.removeAttribute("target");
        link.setAttribute("aria-disabled", "true");
        link.dataset.ready = "false";
      }
    });

    if (amazonHref) setBuyNotes(false);
  }

  function getSampleItems() {
    return [
      { title: state.inside0Title, image: state.inside0Image },
      { title: state.inside1Title, image: state.inside1Image },
    ];
  }

  function updateSamplePreview() {
    const items = getSampleItems();
    const item = items[currentSampleIndex] || items[0];
    const img = document.getElementById("sample-preview-img");
    if (img && item) {
      img.src = item.image;
      img.alt = item.title;
    }
    document.querySelectorAll("[data-sample-index]").forEach((btn) => {
      const active = Number(btn.dataset.sampleIndex) === currentSampleIndex;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }

  // Smooth scrolling
  document.querySelectorAll("[data-jump]").forEach((el) => {
    el.addEventListener("click", (event) => {
      const id = el.dataset.jump;
      const dest = document.getElementById(id);
      if (!dest) return;
      event.preventDefault();
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      dest.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    });
  });

  // Buy click handler (preview fallback when URL isn't configured)
  document.querySelectorAll("[data-buy]").forEach((link) => {
    link.addEventListener("click", (event) => {
      const amazonHref = buildAmazonUrl(state.amazonUrl);
      if (amazonHref) {
        link.setAttribute("href", amazonHref);
        return;
      }
      event.preventDefault();
      setBuyNotes(true);
    });
  });

  // Lightbox
  const lightboxModal = document.getElementById("lightbox-modal");
  function renderLightbox() {
    const items = getGalleryItems();
    const idx = ((currentLightboxIndex % items.length) + items.length) % items.length;
    currentLightboxIndex = idx;
    const item = items[idx];
    const img = document.getElementById("lightbox-img");
    const title = document.getElementById("lightbox-title");
    const desc = document.getElementById("lightbox-desc");
    const counter = document.getElementById("lightbox-counter");
    if (img) {
      img.src = item.image;
      img.alt = item.title;
    }
    if (title) title.textContent = item.title;
    if (desc) desc.textContent = item.caption;
    if (counter) counter.textContent = `${idx + 1} / ${items.length}`;
  }

  function openLightbox(index) {
    currentLightboxIndex = index;
    renderLightbox();
    openDialog(lightboxModal, document.getElementById("lightbox-next"));
  }

  document.querySelectorAll("[data-lightbox-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openLightbox(Number(btn.dataset.lightboxIndex) || 0);
    });
  });
  document.getElementById("lightbox-prev")?.addEventListener("click", () => {
    currentLightboxIndex -= 1;
    renderLightbox();
  });
  document.getElementById("lightbox-next")?.addEventListener("click", () => {
    currentLightboxIndex += 1;
    renderLightbox();
  });

  // Free Printable Sample Modal
  const sampleModal = document.getElementById("sample-modal");
  document.getElementById("open-sample-btn")?.addEventListener("click", () => {
    updateSamplePreview();
    openDialog(sampleModal, sampleModal?.querySelector("[data-close-modal]"));
  });
  document.querySelectorAll("[data-sample-index]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentSampleIndex = Number(btn.dataset.sampleIndex) || 0;
      updateSamplePreview();
    });
  });
  document.getElementById("print-sample-btn")?.addEventListener("click", () => {
    const items = getSampleItems();
    const item = items[currentSampleIndex] || items[0];
    if (!item) return;
    const absoluteImg = new URL(item.image, window.location.href).href;
    const win = window.open("", "_blank", "noopener,noreferrer");
    if (!win) return;
    win.document.write(
      `<!doctype html><html><head><title>${item.title} — Space Explorers Sample</title>` +
        `<style>body{margin:0;display:grid;place-items:center;min-height:100vh;font-family:Arial,sans-serif;background:#fff;}` +
        `.sheet{max-width:760px;padding:18px;text-align:center;}img{max-width:100%;max-height:85vh;object-fit:contain;}` +
        `p{margin:8px 0 0;font-size:12px;color:#444;}@media print{button{display:none;}}</style></head>` +
        `<body><div class="sheet"><img src="${absoluteImg}" alt="${item.title}">` +
        `<p>Sample page from <strong>Space Explorers: The Great Cosmic Adventure</strong> (Ages 4+ • 80+ Pages) by Tailor Trends</p>` +
        `<p><button onclick="window.print()">Print Page</button></p></div>` +
        `<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));<\/script></body></html>`
    );
    win.document.close();
  });

  // Modal closing
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.closeModal);
      if (target) closeDialog(target);
    });
  });
  [lightboxModal, sampleModal].forEach((modal) => {
    modal?.addEventListener("click", (event) => {
      if (event.target === modal) closeDialog(modal);
    });
  });

  // Admin Editor Drawer
  const adminDrawer = document.getElementById("admin-drawer");
  const adminBackdrop = document.getElementById("admin-backdrop");
  const adminForm = document.getElementById("admin-form");
  const adminStatus = document.getElementById("admin-status");

  function setAdminStatus(msg) {
    if (adminStatus) adminStatus.textContent = msg;
  }

  function populateAdminForm() {
    if (!adminForm) return;
    Object.keys(DEFAULT_CONTENT).forEach((key) => {
      const field = adminForm.elements.namedItem(key);
      if (field) field.value = state[key] ?? "";
    });
  }

  function openAdmin() {
    isAdminMode = true;
    populateAdminForm();
    setAdminStatus("");
    if (adminBackdrop) adminBackdrop.hidden = false;
    openDialog(adminDrawer, document.getElementById("close-admin-btn"));
  }

  function closeAdmin() {
    if (adminBackdrop) adminBackdrop.hidden = true;
    closeDialog(adminDrawer);
  }

  document.getElementById("open-admin-btn")?.addEventListener("click", openAdmin);
  document.getElementById("close-admin-btn")?.addEventListener("click", closeAdmin);
  adminBackdrop?.addEventListener("click", closeAdmin);

  document.getElementById("admin-save-btn")?.addEventListener("click", () => {
    if (!adminForm) return;
    const next = { ...state };
    Object.keys(DEFAULT_CONTENT).forEach((key) => {
      const field = adminForm.elements.namedItem(key);
      if (field) next[key] = field.value.trim();
    });
    state = next;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      setAdminStatus("Saved to localStorage and applied live.");
    } catch {
      setAdminStatus("Applied live (localStorage unavailable).");
    }
    applyContent();
  });

  document.getElementById("admin-export-btn")?.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "space-explorers-config.json";
    a.click();
    URL.revokeObjectURL(url);
    setAdminStatus("Exported space-explorers-config.json.");
  });

  document.getElementById("admin-import-input")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || "{}"));
        if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON");
        state = { ...DEFAULT_CONTENT, ...parsed };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        populateAdminForm();
        applyContent();
        setAdminStatus("Imported JSON and updated the page.");
      } catch {
        setAdminStatus("Could not import file — invalid JSON format.");
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  });

  document.getElementById("admin-reset-btn")?.addEventListener("click", () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    const configUrl = String(window.BOOK_CONFIG?.amazonUrl || "").trim();
    state = { ...DEFAULT_CONTENT, amazonUrl: configUrl };
    populateAdminForm();
    applyContent();
    setAdminStatus("Reset all fields to defaults.");
  });

  // Keyboard shortcuts & focus trap
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && activeDialog && !activeDialog.hidden) {
      const focusable = getFocusableElements(activeDialog);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (document.activeElement === first || !activeDialog.contains(document.activeElement)) {
          event.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !activeDialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key === "Escape") {
      if (lightboxModal && !lightboxModal.hidden) closeDialog(lightboxModal);
      if (sampleModal && !sampleModal.hidden) closeDialog(sampleModal);
      if (adminDrawer && !adminDrawer.hidden) closeAdmin();
    }
    if (lightboxModal && !lightboxModal.hidden) {
      if (event.key === "ArrowLeft") {
        currentLightboxIndex -= 1;
        renderLightbox();
      } else if (event.key === "ArrowRight") {
        currentLightboxIndex += 1;
        renderLightbox();
      }
    }
  });

  // Initial render
  applyContent();

  // Auto-open Admin Editor when ?admin=1
  if (isAdminMode) {
    openAdmin();
  }
})();
