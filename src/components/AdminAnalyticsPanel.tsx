"use client";

import { useCallback, useEffect, useState } from "react";

interface AnalyticsCountRow {
  label: string;
  count: number;
}

interface AnalyticsActivityItem {
  id: string;
  eventType: string;
  path: string;
  sourceLabel: string;
  utmCampaign: string;
  createdAt: string;
}

interface AdminAnalyticsResponse {
  liveVisitors: number;
  visitsToday: number;
  visitsLast7Days: number;
  visitsLast30Days: number;
  digitalCheckoutClicksToday: number;
  amazonClicksToday: number;
  digitalCheckoutClicksLast7Days: number;
  amazonClicksLast7Days: number;
  topSources: AnalyticsCountRow[];
  topCampaigns: AnalyticsCountRow[];
  recentActivity: AnalyticsActivityItem[];
  generatedAt: string;
  gaMeasurementId: string;
  gaAdminUrl: string;
}

function eventLabel(eventType: string): string {
  if (eventType === "digital_checkout_click") return "PDF checkout click";
  if (eventType === "amazon_paperback_click") return "Amazon paperback click";
  return "Page view";
}

export function AdminAnalyticsPanel() {
  const [data, setData] = useState<AdminAnalyticsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/analytics", { cache: "no-store" });
      if (!res.ok) {
        setError("Unable to load live analytics right now.");
        return;
      }
      setData((await res.json()) as AdminAnalyticsResponse);
      setError(null);
    } catch {
      setError("Unable to load live analytics right now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <section className="admin-analytics" aria-labelledby="admin-analytics-heading">
      <div className="admin-panel-head">
        <div>
          <h2 id="admin-analytics-heading" className="admin-h2">
            Live Traffic &amp; Campaign Analytics
          </h2>
          <p className="admin-sub">
            First-party storefront visits and CTA clicks for the current social campaign. Counts refresh
            automatically. Today uses UTC.
          </p>
        </div>
        <div className="admin-analytics-actions">
          <button type="button" className="btn-glass btn-sm" onClick={() => void load()}>
            Refresh live data
          </button>
          <a
            className="btn-gold btn-sm"
            href={
              data?.gaAdminUrl ||
              "https://analytics.google.com/analytics/web/#/a421955168p571650621/reports/intelligenthome"
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Open Google Analytics ({data?.gaMeasurementId || "G-V8TF7F33F4"})
          </a>
        </div>
      </div>

      {loading && !data ? <p className="admin-sub">Loading live campaign data…</p> : null}
      {error ? <p className="checkout-error">{error}</p> : null}

      {data ? (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Live visitors (30 min)</div>
              <div className="kpi-value">{data.liveVisitors}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Visits today</div>
              <div className="kpi-value">{data.visitsToday}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Visits last 7 days</div>
              <div className="kpi-value">{data.visitsLast7Days}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Visits last 30 days</div>
              <div className="kpi-value">{data.visitsLast30Days}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">PDF checkout clicks today</div>
              <div className="kpi-value">{data.digitalCheckoutClicksToday}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Amazon clicks today</div>
              <div className="kpi-value">{data.amazonClicksToday}</div>
            </div>
          </div>

          <p className="admin-note">
            Last 7 days: {data.digitalCheckoutClicksLast7Days} digital PDF checkout clicks vs{" "}
            {data.amazonClicksLast7Days} Amazon paperback clicks.
          </p>

          <div className="admin-two-col">
            <div className="admin-detail-card">
              <h3 className="admin-h3">Top referral sources (7 days)</h3>
              {data.topSources.length === 0 ? (
                <p className="admin-sub">No storefront visits recorded yet.</p>
              ) : (
                <ul className="admin-mini-list">
                  {data.topSources.map((row) => (
                    <li key={row.label}>
                      <span>{row.label}</span>
                      <strong>{row.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="admin-detail-card">
              <h3 className="admin-h3">Top UTM campaigns (7 days)</h3>
              {data.topCampaigns.length === 0 ? (
                <p className="admin-sub">No UTM campaign visits recorded yet.</p>
              ) : (
                <ul className="admin-mini-list">
                  {data.topCampaigns.map((row) => (
                    <li key={row.label}>
                      <span>{row.label}</span>
                      <strong>{row.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div>
            <h3 className="admin-h3">Recent live activity</h3>
            {data.recentActivity.length === 0 ? (
              <p className="admin-sub">Waiting for the first tracked visit or CTA click.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Event</th>
                      <th>Source</th>
                      <th>Page</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentActivity.map((item) => (
                      <tr key={item.id}>
                        <td>{new Date(item.createdAt).toLocaleString()}</td>
                        <td>{eventLabel(item.eventType)}</td>
                        <td>
                          {item.sourceLabel}
                          {item.utmCampaign ? ` · ${item.utmCampaign}` : ""}
                        </td>
                        <td>{item.path}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="admin-note">Last updated {new Date(data.generatedAt).toLocaleTimeString()}.</p>
        </>
      ) : null}
    </section>
  );
}
