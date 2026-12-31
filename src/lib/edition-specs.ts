export const BRAND_NAME = "TailorMade Coloring Book";
export const LEGAL_ENTITY = "Tailor Trends LLC";
export const SUPPORT_EMAIL = "tailormadecoloringbook@gmail.com";
export const FLAGSHIP_TITLE = "Space Explorers: The Great Cosmic Adventure";
export const FLAGSHIP_SHORT_NAME = "Space Explorers";
export const RECOMMENDED_AGE_RANGE = "Ages 4–6";

export const DIGITAL_EDITION_LABEL = "Digital Edition";
export const PAPERBACK_EDITION_LABEL = "Paperback Edition";
export const DIGITAL_CTA_LABEL = "Get the Digital Edition";
export const DIGITAL_CTA_WITH_PRICE = "Get the Digital Edition — $6.99";
export const HEADER_DIGITAL_CTA_DESKTOP = "Digital Edition — $6.99";
export const HEADER_DIGITAL_CTA_MOBILE = "Get PDF · $6.99";
export const PAPERBACK_CTA_LABEL = "Buy Paperback on Amazon ↗";

export const DIGITAL_PDF_PRINTABLE_PAGES_LABEL = "40+";
export const DIGITAL_PDF_TOTAL_PAGES = 44;
export const DIGITAL_PDF_PAGE_COUNT_LABEL = "40+ printable pages (44 pages total)";

export const PAPERBACK_TOTAL_PAGES = 84;
export const PAPERBACK_PAGE_COUNT_LABEL = "84 pages total";
export const PAPERBACK_PRICE_USD = "$9.99";
export const PAPERBACK_FORMAT_LABEL = "single-sided print edition";

export const FREE_SAMPLE_PDF_FILENAME = "Space_Explorers_Free_Sample.pdf";
export const FREE_SAMPLE_PAGE_COUNT = 3;
export const FREE_SAMPLE_DOWNLOAD_LABEL = "Download free sample (3 pages, PDF)";
export const FREE_SAMPLE_SUBMIT_LABEL = "Send me the free pages";
export const FREE_SAMPLE_SECTION_ID = "free-sample";
export const FREE_SAMPLE_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;

export const FLAGSHIP_CHARACTERS = [
  {
    name: "Nova",
    role: "The Fearless Explorer",
    bio: "Nova leads every launch with courage, curiosity, and a sketchbook full of new worlds.",
    favoriteMission: "Discovering new worlds.",
    image: "/images/space-explorers/crew_nova.jpg",
    accent: "cyan" as const,
  },
  {
    name: "Beep",
    role: "The Brilliant Little Robot",
    bio: "Beep turns tricky space puzzles into joyful discoveries and never leaves a maze unfinished.",
    favoriteMission: "Solving cosmic mazes.",
    image: "/images/space-explorers/crew_beep.jpg",
    accent: "gold" as const,
  },
  {
    name: "Zippy",
    role: "The Playful Alien",
    bio: "Zippy brings giggles, surprise, and colorful mischief to every planet the crew visits.",
    favoriteMission: "Finding the fun in everything.",
    image: "/images/space-explorers/crew_zippy.jpg",
    accent: "violet" as const,
  },
];

export const FLAGSHIP_PREVIEW_OVERRIDES: Record<
  string,
  { label: string; title: string; caption: string }
> = {
  "/images/space-explorers/inside_space_missions.jpg": {
    label: "Blast Off! — Space Missions",
    title: "Blast Off! — Space Missions",
    caption: "Nova and Beep prepare for launch in this low-resolution preview of a coloring page.",
  },
  "/images/space-explorers/inside_space_mazes.jpg": {
    label: "Find Your Way — Spaceship Maze",
    title: "Find Your Way — Spaceship Maze",
    caption: "A low-resolution preview of a maze activity from the book.",
  },
  "/images/space-explorers/inside_alien_worlds.jpg": {
    label: "Beyond the Stars — Alien Worlds",
    title: "Beyond the Stars — Alien Worlds",
    caption: "Nova, Beep, and Zippy explore a whimsical alien world in this low-resolution preview.",
  },
};
