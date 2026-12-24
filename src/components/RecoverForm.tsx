"use client";

import { useState } from "react";

export function RecoverForm() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setResult(null);
    try {
      const response = await fetch("/api/download/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await response.json()) as { message?: string; error?: string };
      if (!response.ok) {
        setResult({ ok: false, message: data.error || "Please try again shortly." });
      } else {
        setResult({
          ok: true,
          message:
            data.message ||
            "If a completed purchase matches that email address, we've sent a new secure download link.",
        });
        setEmail("");
      }
    } catch {
      setResult({ ok: false, message: "Network error. Please try again." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="form-stack">
      <div className="field">
        <label htmlFor="recover-email">Purchase email address</label>
        <input
          id="recover-email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
      </div>
      <button type="submit" className="btn-gold" disabled={loading}>
        {loading ? "Sending..." : "Send New Download Link"}
      </button>
      {result && (
        <p
          role="status"
          aria-live="polite"
          style={{
            fontSize: "0.9rem",
            color: result.ok ? "var(--emerald)" : "var(--danger)",
            fontWeight: 600,
          }}
        >
          {result.message}
        </p>
      )}
    </form>
  );
}
