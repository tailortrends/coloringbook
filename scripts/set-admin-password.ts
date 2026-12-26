import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { hashPassword } from "@/lib/crypto";

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const out = process.stdout;
    out.write(question);
    const stdin = process.stdin;
    let value = "";

    const onData = (charBuf: Buffer) => {
      const char = charBuf.toString("utf8");
      if (char === "\n" || char === "\r" || char === "\u0004") {
        stdin.removeListener("data", onData);
        if (stdin.isTTY) stdin.setRawMode(false);
        out.write("\n");
        rl.close();
        resolve(value);
      } else if (char === "\u0003") {
        out.write("\nCancelled.\n");
        process.exit(1);
      } else if (char === "\u007f" || char === "\b") {
        if (value.length > 0) value = value.slice(0, -1);
      } else {
        value += char;
      }
    };

    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function main() {
  if (!process.stdin.isTTY) {
    console.error("Run this command in an interactive terminal to enter your password safely.");
    process.exit(1);
  }

  const pw1 = await promptHidden("Enter new admin password (min 10 chars, hidden): ");
  if (pw1.length < 10) {
    console.error("Password must be at least 10 characters long.");
    process.exit(1);
  }
  const pw2 = await promptHidden("Confirm new admin password (hidden): ");
  if (pw1 !== pw2) {
    console.error("Passwords did not match. No changes made.");
    process.exit(1);
  }

  const hash = hashPassword(pw1);
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    console.error(".env.local not found. Copy .env.example to .env.local first.");
    process.exit(1);
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  let found = false;
  const next = lines.map((line) => {
    if (line.startsWith("ADMIN_PASSWORD_HASH=")) {
      found = true;
      return `ADMIN_PASSWORD_HASH=${hash}`;
    }
    return line;
  });
  if (!found) next.push(`ADMIN_PASSWORD_HASH=${hash}`);

  fs.writeFileSync(envPath, next.join("\n"), { mode: 0o600 });
  console.log("Success: ADMIN_PASSWORD_HASH updated in .env.local using scrypt (value not printed).");
  console.log("Restart `npm run dev` to load the updated hash.");
}

main().catch((err) => {
  console.error("Failed to set admin password:", err instanceof Error ? err.message : "unknown");
  process.exit(1);
});
