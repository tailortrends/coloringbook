"use client";

import { useMemo, useState } from "react";
import type { EmailOutboxRecord, OperationalAlertRecord } from "@/lib/types";

export interface EmailOperationsData {
  provider: string;
  emailFrom: string;
  supportEmail: string;
  resendReady: boolean;
  outboxSummary: {
    pending: number;
    processing: number;
    sent: number;
    failed: number;
    permanentFailed: number;
  };
  unacknowledgedAlertCount: number;
  outbox: EmailOutboxRecord[];
  alerts: OperationalAlertRecord[];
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

interface AdminEmailsOperationsProps {
  data: EmailOperationsData | null;
  onRefresh: () => Promise<void>;
}

function outboxBadgeClass(status: EmailOutboxRecord["status"]): string {
  if (status === "sent") return "badge badge-accepted";
  if (status === "failed" || status === "permanent_failed") return "badge badge-failed";
  return "badge badge-pending";
}

function alertBadgeClass(severity: OperationalAlertRecord["severity"]): string {
  if (severity === "critical" || severity === "high") return "badge badge-failed";
  if (severity === "warning") return "badge badge-pending";
  return "badge badge-active";
}

function formatTs(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function AdminEmailsOperations({ data, onRefresh }: AdminEmailsOperationsProps) {
  const [outboxFilter, setOutboxFilter] = useState<string>("all");
  const [outboxSearch, setOutboxSearch] = useState<string>("");
  const [alertFilter, setAlertFilter] = useState<string>("unacknowledged");
  const [deliveryFilter, setDeliveryFilter] = useState<string>("all");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  const filteredOutbox = useMemo(() => {
    const items = data?.outbox || [];
    const q = outboxSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (outboxFilter !== "all" && item.status !== outboxFilter) return false;
      if (q && !item.recipient.toLowerCase().includes(q) && !item.emailType.toLowerCase().includes(q) && !item.subject.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data?.outbox, outboxFilter, outboxSearch]);

  const filteredAlerts = useMemo(() => {
    const items = data?.alerts || [];
    return items.filter((a) => {
      if (alertFilter === "unacknowledged") return !a.acknowledgedAt;
      if (alertFilter === "all") return true;
      return a.severity === alertFilter;
    });
  }, [data?.alerts, alertFilter]);

  const filteredDeliveries = useMemo(() => {
    const items = data?.deliveries || [];
    return items.filter((m) => deliveryFilter === "all" || m.deliveryStatus === deliveryFilter);
  }, [data?.deliveries, deliveryFilter]);

  async function runDrain() {
    setBusyAction("drain");
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "drain" }),
      });
      const payload = (await res.json()) as {
        error?: string;
        result?: { claimed: number; sent: number; retried: number; permanentFailed: number; leaseLost: number };
      };
      if (!res.ok) {
        setFeedback({ kind: "error", message: payload.error || "Could not process email outbox." });
        return;
      }
      const r = payload.result;
      setFeedback({
        kind: r && r.permanentFailed > 0 ? "error" : "success",
        message: r
          ? `Queue drained: ${r.claimed} claimed, ${r.sent} sent, ${r.retried} scheduled for retry, ${r.permanentFailed} permanently failed.`
          : "Queue drained.",
      });
      await onRefresh();
    } catch {
      setFeedback({ kind: "error", message: "Network error while draining the email outbox." });
    } finally {
      setBusyAction(null);
    }
  }

  async function runRetry(outboxId: string) {
    setBusyAction(`retry:${outboxId}`);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry", outboxId }),
      });
      const payload = (await res.json()) as {
        error?: string;
        idempotent?: boolean;
        outcome?: string;
        result?: { sent: number; retried: number; permanentFailed: number };
      };
      if (!res.ok) {
        setFeedback({ kind: "error", message: payload.error || "Retry request failed." });
        return;
      }
      if (payload.idempotent && payload.outcome === "already_sent") {
        setFeedback({ kind: "success", message: "This email was already sent — no duplicate was dispatched." });
      } else {
        const r = payload.result;
        setFeedback({
          kind: r && r.permanentFailed > 0 ? "error" : "success",
          message: r
            ? `Retry processed: ${r.sent} sent, ${r.retried} scheduled for retry, ${r.permanentFailed} permanently failed.`
            : "Email requeued for delivery.",
        });
      }
      await onRefresh();
    } catch {
      setFeedback({ kind: "error", message: "Network error while retrying email." });
    } finally {
      setBusyAction(null);
    }
  }

  async function runAcknowledge(alertId: string) {
    setBusyAction(`ack:${alertId}`);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/emails", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge_alert", alertId }),
      });
      const payload = (await res.json()) as { error?: string; idempotent?: boolean };
      if (!res.ok) {
        setFeedback({ kind: "error", message: payload.error || "Could not acknowledge alert." });
        return;
      }
      setFeedback({
        kind: "success",
        message: payload.idempotent ? "Alert was already acknowledged." : "Alert acknowledged and logged.",
      });
      await onRefresh();
    } catch {
      setFeedback({ kind: "error", message: "Network error while acknowledging alert." });
    } finally {
      setBusyAction(null);
    }
  }

  if (!data) {
    return (
      <div style={{ display: "grid", gap: "1rem" }}>
        <div className="admin-panel-head">
          <h1 className="admin-h1">Emails &amp; Operations</h1>
        </div>
        <p className="admin-sub">Loading email outbox, delivery logs, and operational alerts…</p>
      </div>
    );
  }

  const actionableOutbox =
    data.outboxSummary.pending + data.outboxSummary.failed + data.outboxSummary.permanentFailed;

  return (
    <div style={{ display: "grid", gap: "1.4rem" }}>
      <div className="admin-panel-head">
        <div>
          <h1 className="admin-h1">Emails &amp; Operations</h1>
          <p className="admin-sub">
            From: {data.emailFrom} &bull; Support: {data.supportEmail}
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-gold btn-sm"
            disabled={busyAction !== null}
            onClick={runDrain}
          >
            {busyAction === "drain" ? "Draining…" : "Drain Due Queue"}
          </button>
          <button
            type="button"
            className="btn-glass btn-sm"
            disabled={busyAction !== null}
            onClick={() => void onRefresh()}
          >
            Refresh
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          style={{
            padding: "0.75rem 1rem",
            borderRadius: "10px",
            border: feedback.kind === "error" ? "1px solid #f07b92" : "1px solid #59d999",
            background: feedback.kind === "error" ? "rgba(240,123,146,0.12)" : "rgba(89,217,153,0.12)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <span>{feedback.message}</span>
          <button type="button" className="btn-glass btn-sm" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Provider</div>
          <div className="kpi-value" style={{ fontSize: "1.2rem" }}>
            {data.provider.toUpperCase()}
          </div>
          <div className="admin-note">{data.resendReady ? "Resend Live API" : "Local Simulated"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Outbox Queue</div>
          <div className="kpi-value">{actionableOutbox}</div>
          <div className="admin-note">
            {data.outboxSummary.pending} pending &bull; {data.outboxSummary.failed} failed &bull; {data.outboxSummary.permanentFailed} permanent
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Outbox Sent</div>
          <div className="kpi-value">{data.outboxSummary.sent}</div>
          <div className="admin-note">{data.outboxSummary.processing} processing</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Open Alerts</div>
          <div className="kpi-value">{data.unacknowledgedAlertCount}</div>
          <div className="admin-note">{data.alerts.length} total recorded</div>
        </div>
      </div>

      {!data.resendReady && (
        <p className="admin-note">
          Simulated emails written to <code>.local-outbox/</code> are NOT delivered to customer inboxes. Configure Resend + SPF/DKIM/DMARC DNS before live launch.
        </p>
      )}

      {/* Email Outbox Queue */}
      <section style={{ display: "grid", gap: "0.75rem" }}>
        <div className="admin-panel-head">
          <h2 className="admin-h3" style={{ margin: 0 }}>
            Email Outbox ({filteredOutbox.length})
          </h2>
          <div className="admin-filter-row">
            <input
              id="outbox-search"
              name="outboxSearch"
              type="search"
              placeholder="Search recipient or type…"
              value={outboxSearch}
              onChange={(e) => setOutboxSearch(e.target.value)}
              aria-label="Filter email outbox"
              style={{
                minWidth: "220px",
                padding: "0.45rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255,255,255,0.18)",
                background: "rgba(10,12,34,0.65)",
                color: "inherit",
              }}
            />
            <select
              id="outbox-status-filter"
              name="outboxStatusFilter"
              value={outboxFilter}
              onChange={(e) => setOutboxFilter(e.target.value)}
              aria-label="Filter outbox by status"
              style={{
                padding: "0.45rem 1.8rem 0.45rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255,255,255,0.18)",
                background: "rgba(10,12,34,0.65)",
                color: "inherit",
              }}
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="failed">Failed (retryable)</option>
              <option value="permanent_failed">Permanent failed</option>
              <option value="sent">Sent</option>
            </select>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table" style={{ fontSize: "0.82rem" }}>
            <thead>
              <tr>
                <th style={{ padding: "0.6rem 0.65rem" }}>Email</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Status</th>
                <th style={{ padding: "0.6rem 0.55rem", whiteSpace: "nowrap" }}>Tries</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Next / Updated</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Error</th>
                <th style={{ padding: "0.6rem 0.65rem", textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredOutbox.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-sub">
                    No email outbox entries match the current filter.
                  </td>
                </tr>
              ) : (
                filteredOutbox.map((item) => {
                  const canRetry = item.status === "failed" || item.status === "permanent_failed";
                  const isBusy = busyAction === `retry:${item.id}`;
                  return (
                    <tr key={item.id}>
                      <td style={{ padding: "0.6rem 0.65rem", overflowWrap: "anywhere" }}>
                        <div style={{ fontWeight: 600 }}>{item.recipient}</div>
                        <div className="admin-note" title={item.idempotencyKey}>
                          {item.emailType} &bull; {item.subject}
                        </div>
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>
                        <span className={outboxBadgeClass(item.status)}>{item.status}</span>
                      </td>
                      <td style={{ padding: "0.6rem 0.55rem", whiteSpace: "nowrap" }}>
                        {item.attemptCount}/{item.maxAttempts}
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>
                        <div className="admin-note">N: {formatTs(item.nextAttemptAt)}</div>
                        <div className="admin-note">U: {formatTs(item.updatedAt)}</div>
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", maxWidth: "180px", overflowWrap: "anywhere" }}>
                        {item.lastError || "—"}
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", textAlign: "right", whiteSpace: "nowrap" }}>
                        {canRetry ? (
                          <button
                            type="button"
                            className="btn-glass btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => void runRetry(item.id)}
                          >
                            {isBusy ? "Retrying…" : "Retry"}
                          </button>
                        ) : (
                          <span className="admin-note">{item.status === "sent" ? "Complete" : "—"}</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Operational Alerts (Stripe Webhook / Payment / Dispute) */}
      <section style={{ display: "grid", gap: "0.75rem" }}>
        <div className="admin-panel-head">
          <h2 className="admin-h3" style={{ margin: 0 }}>
            Operational Alerts ({filteredAlerts.length})
          </h2>
          <div className="admin-filter-row">
            <select
              id="alerts-severity-filter"
              name="alertsSeverityFilter"
              value={alertFilter}
              onChange={(e) => setAlertFilter(e.target.value)}
              aria-label="Filter operational alerts"
              style={{
                padding: "0.45rem 1.8rem 0.45rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid rgba(255,255,255,0.18)",
                background: "rgba(10,12,34,0.65)",
                color: "inherit",
              }}
            >
              <option value="unacknowledged">Unacknowledged</option>
              <option value="all">All alerts</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="warning">Warning</option>
            </select>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table" style={{ fontSize: "0.82rem" }}>
            <thead>
              <tr>
                <th style={{ padding: "0.6rem 0.65rem" }}>Severity</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Category &amp; Source</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Message</th>
                <th style={{ padding: "0.6rem 0.65rem" }}>Created</th>
                <th style={{ padding: "0.6rem 0.65rem", textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredAlerts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="admin-sub">
                    {alertFilter === "unacknowledged"
                      ? "No unacknowledged operational alerts."
                      : "No operational alerts match the current filter."}
                  </td>
                </tr>
              ) : (
                filteredAlerts.map((alert) => {
                  const isBusy = busyAction === `ack:${alert.id}`;
                  return (
                    <tr key={alert.id}>
                      <td style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>
                        <span className={alertBadgeClass(alert.severity)}>{alert.severity}</span>
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", overflowWrap: "anywhere" }}>
                        <div style={{ fontWeight: 600 }}>{alert.category}</div>
                        <div className="admin-note">
                          <code style={{ fontSize: "0.75rem" }}>{alert.sourceId || "—"}</code>
                        </div>
                      </td>
                      <td style={{ padding: "0.6rem 0.65rem", overflowWrap: "anywhere" }}>{alert.message}</td>
                      <td style={{ padding: "0.6rem 0.65rem", whiteSpace: "nowrap" }}>{formatTs(alert.createdAt)}</td>
                      <td style={{ padding: "0.6rem 0.65rem", textAlign: "right", whiteSpace: "nowrap" }}>
                        {alert.acknowledgedAt ? (
                          <span className="admin-note">Ack {formatTs(alert.acknowledgedAt)}</span>
                        ) : (
                          <button
                            type="button"
                            className="btn-glass btn-sm"
                            disabled={busyAction !== null}
                            onClick={() => void runAcknowledge(alert.id)}
                          >
                            {isBusy ? "Saving…" : "Acknowledge"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Delivery Log History */}
      <section style={{ display: "grid", gap: "0.75rem" }}>
        <div className="admin-panel-head">
          <h2 className="admin-h3" style={{ margin: 0 }}>
            Delivery History ({filteredDeliveries.length})
          </h2>
          <select
            id="delivery-status-filter"
            name="deliveryStatusFilter"
            value={deliveryFilter}
            onChange={(e) => setDeliveryFilter(e.target.value)}
            aria-label="Filter delivery history by status"
            style={{
              padding: "0.45rem 1.8rem 0.45rem 0.75rem",
              borderRadius: "8px",
              border: "1px solid rgba(255,255,255,0.18)",
              background: "rgba(10,12,34,0.65)",
              color: "inherit",
            }}
          >
            <option value="all">All statuses</option>
            <option value="accepted">Accepted</option>
            <option value="simulated">Simulated</option>
            <option value="failed">Failed</option>
            <option value="queued">Queued</option>
          </select>
        </div>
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
              {filteredDeliveries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-sub">
                    No email delivery records match the current filter.
                  </td>
                </tr>
              ) : (
                filteredDeliveries.map((m) => (
                  <tr key={m.id}>
                    <td>{m.emailType}</td>
                    <td>{m.orderNumber || "—"}</td>
                    <td>{m.recipient}</td>
                    <td>
                      <span
                        className={`badge ${
                          m.deliveryStatus === "failed"
                            ? "badge-failed"
                            : m.deliveryStatus === "accepted"
                              ? "badge-paid"
                              : "badge-test"
                        }`}
                      >
                        {m.deliveryStatus}
                      </span>
                    </td>
                    <td>{m.failureReason || "—"}</td>
                    <td>{formatTs(m.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
