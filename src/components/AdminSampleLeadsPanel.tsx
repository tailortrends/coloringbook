"use client";

import { useCallback, useEffect, useState } from "react";

interface SampleLead {
  id: string;
  email: string;
  marketingOptIn: boolean;
  source: string;
  utmSource: string;
  utmCampaign: string;
  referrerHost: string;
  createdAt: string;
  lastRequestedAt: string;
}

export function AdminSampleLeadsPanel() {
  const [leads, setLeads] = useState<SampleLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/sample-leads");
      if (!res.ok) {
        setError("Unable to load free sample leads.");
        return;
      }
      const data = (await res.json()) as { leads?: SampleLead[] };
      setLeads(data.leads || []);
    } catch {
      setError("Unable to load free sample leads.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  return (
    <>
      <div className="admin-panel-head">
        <div>
          <h2>Free Sample Leads</h2>
          <p className="admin-sub">
            Emails collected before the free 3-page sample download. Marketing opt-in is unchecked by default.
          </p>
        </div>
        <div className="admin-analytics-actions">
          <button type="button" className="btn-glass btn-sm" onClick={() => void loadLeads()}>
            Refresh
          </button>
          <a href="/api/admin/sample-leads/export" className="btn-gold btn-sm">
            Export CSV
          </a>
        </div>
      </div>

      {loading ? <p className="admin-sub">Loading leads…</p> : null}
      {error ? <p className="checkout-error">{error}</p> : null}

      {!loading && !error && leads.length === 0 ? (
        <p className="admin-sub">No free sample leads yet.</p>
      ) : null}

      {leads.length > 0 ? (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Marketing</th>
                <th>Source</th>
                <th>Campaign</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>{lead.email}</td>
                  <td>{lead.marketingOptIn ? "Opted in" : "No"}</td>
                  <td>{lead.utmSource || lead.referrerHost || lead.source}</td>
                  <td>{lead.utmCampaign || "—"}</td>
                  <td>{new Date(lead.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
