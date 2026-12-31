import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));
import {
  FREE_SAMPLE_DOWNLOAD_LABEL,
  FREE_SAMPLE_PAGE_COUNT,
  FREE_SAMPLE_PDF_FILENAME,
  FREE_SAMPLE_SUBMIT_LABEL,
} from "@/lib/edition-specs";
import { closeDbForTests, getDb } from "@/lib/db/schema";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { POST as signupPost } from "@/app/api/sample/signup/route";
import { GET as downloadGet } from "@/app/api/sample/download/[token]/route";
import { GET as adminLeadsGet } from "@/app/api/admin/sample-leads/route";
import { GET as adminExportGet } from "@/app/api/admin/sample-leads/export/route";
import { listFreeSampleLeads } from "@/lib/db/free-sample-leads";
import nextConfig from "../next.config";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tmcb-sample-"));
const dbFile = path.join(tmpRoot, "sample.sqlite");

beforeEach(() => {
  closeDbForTests();
  if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  process.env.APP_ENV = "test";
  process.env.DATABASE_URL = "";
  process.env.SQLITE_DB_PATH = dbFile;
  process.env.PRIVATE_STORAGE_PROVIDER = "local";
  process.env.DOWNLOAD_TOKEN_SECRET = "test-download-secret-1234567890";
  process.env.ADMIN_SESSION_SECRET = "test-admin-secret-1234567890";
  process.env.EMAIL_PROVIDER = "local";
  process.env.PUBLIC_APP_URL = "http://localhost:3000";
  resetRateLimitsForTests();
  getDb(dbFile);
});

afterAll(() => {
  closeDbForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Space Explorers free sample download", () => {
  it("keeps the 3-page sample PDF out of the public folder", async () => {
    const privatePath = path.resolve(process.cwd(), "assets/samples", FREE_SAMPLE_PDF_FILENAME);
    const publicPath = path.resolve(process.cwd(), "public/samples", FREE_SAMPLE_PDF_FILENAME);
    expect(fs.existsSync(privatePath)).toBe(true);
    expect(fs.existsSync(publicPath)).toBe(false);
    const buf = fs.readFileSync(privatePath);
    expect(buf.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    const doc = await PDFDocument.load(buf);
    expect(doc.getPageCount()).toBe(FREE_SAMPLE_PAGE_COUNT);
    expect(FREE_SAMPLE_DOWNLOAD_LABEL).toBe("Download free sample (3 pages, PDF)");
    expect(FREE_SAMPLE_SUBMIT_LABEL).toBe("Send me the free pages");
  });

  it("collects an email before revealing a tokenized download", async () => {
    const storefront = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/StorefrontView.tsx"),
      "utf8"
    );
    const form = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/FreeSampleSignupForm.tsx"),
      "utf8"
    );
    expect(storefront).toContain("FreeSampleSignupForm");
    expect(storefront).not.toContain("No email or purchase required");
    expect(storefront).not.toContain("No email is required");
    expect(form).toContain("FREE_SAMPLE_SUBMIT_LABEL");
    expect(form).toContain("Email me new coloring pages and offers from TailorMade Coloring Book.");
    expect(form).toContain('trackGaEvent("free_sample_signup"');
    expect(form).toContain('trackGaEvent("free_sample_download"');
    expect(form).toContain("companyWebsite");
  });

  it("saves a lead, re-reveals on resubmit, and serves the PDF only with a valid token", async () => {
    const first = await signupPost(
      new Request("http://localhost:3000/api/sample/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
        body: JSON.stringify({
          email: "Parent@Example.com",
          marketingOptIn: false,
          utmSource: "x",
          utmCampaign: "sample-launch",
        }),
      })
    );
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { downloadUrl?: string };
    expect(firstBody.downloadUrl).toMatch(/^\/api\/sample\/download\//);

    const leads = await listFreeSampleLeads();
    expect(leads).toHaveLength(1);
    expect(leads[0]?.email).toBe("parent@example.com");
    expect(leads[0]?.marketingOptIn).toBe(false);
    expect(leads[0]?.utmSource).toBe("x");

    const second = await signupPost(
      new Request("http://localhost:3000/api/sample/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "parent@example.com", marketingOptIn: true }),
      })
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { downloadUrl?: string };
    expect(secondBody.downloadUrl).toBeTruthy();
    const updated = await listFreeSampleLeads();
    expect(updated).toHaveLength(1);
    expect(updated[0]?.marketingOptIn).toBe(true);

    const token = firstBody.downloadUrl!.split("/").pop()!;
    const download = await downloadGet(new Request(`http://localhost:3000${firstBody.downloadUrl}`), {
      params: Promise.resolve({ token }),
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Type")).toBe("application/pdf");
    expect(download.headers.get("Content-Disposition")).toContain(FREE_SAMPLE_PDF_FILENAME);
    const pdf = Buffer.from(await download.arrayBuffer());
    expect(pdf.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    const denied = await downloadGet(new Request("http://localhost:3000/api/sample/download/not-a-token"), {
      params: Promise.resolve({ token: "not-a-token" }),
    });
    expect(denied.status).toBe(404);
  });

  it("rejects invalid emails and honeypot submissions", async () => {
    const invalid = await signupPost(
      new Request("http://localhost:3000/api/sample/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "not-an-email" }),
      })
    );
    expect(invalid.status).toBe(400);

    const honeypot = await signupPost(
      new Request("http://localhost:3000/api/sample/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bot@example.com", companyWebsite: "https://spam.test" }),
      })
    );
    expect(honeypot.status).toBe(400);
    expect(await listFreeSampleLeads()).toHaveLength(0);
  });

  it("protects admin lead reads and CSV export", async () => {
    const list = await adminLeadsGet(new Request("http://localhost:3000/api/admin/sample-leads"));
    const csv = await adminExportGet(new Request("http://localhost:3000/api/admin/sample-leads/export"));
    expect(list.status).toBe(401);
    expect(csv.status).toBe(401);
  });

  it("no longer publishes the sample as a public static file", async () => {
    const groups = await nextConfig.headers!();
    expect(groups.find((g) => g.source === "/samples/:path*")).toBeUndefined();
    const toml = fs.readFileSync(path.resolve(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).not.toContain('for = "/samples/*"');
    expect(nextConfig.outputFileTracingIncludes?.["/api/sample/download/[token]"]).toContain(
      "./assets/samples/Space_Explorers_Free_Sample.pdf"
    );
  });
});
