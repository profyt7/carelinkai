'use client';

/**
 * /admin/pilot — the planner pilot's pause switch (ADMIN only; the admin layout
 * and /api/admin/pilot/pause both enforce it). Default is paused. Every change
 * is written to the audit log with the admin's user id.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

const API = '/api/admin/pilot/pause';

export default function AdminPilotPage() {
  const [paused, setPaused] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(API, { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok || typeof j.paused !== 'boolean') throw new Error(j?.error || 'Could not read the setting');
      setPaused(j.paused);
    } catch (e: any) {
      setError(e?.message || 'Could not read the setting');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(next: boolean) {
    if (!next && !window.confirm('Open the public request form at /request? Anyone with the link will be able to send a request.')) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused: next }) });
      const j = await res.json();
      if (!res.ok || typeof j.paused !== 'boolean') throw new Error(j?.error || 'Could not save the setting');
      setPaused(j.paused);
    } catch (e: any) {
      setError(e?.message || 'Could not save the setting');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl p-6" data-testid="admin-pilot-page">
      <h1 className="text-2xl font-bold text-neutral-900">Planner pilot</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Controls the public request form at <code>/request</code>. While paused, the form is not shown and the server refuses every submit.
      </p>

      <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        {paused === null && !error ? (
          <Loader2 className="h-5 w-5 animate-spin text-neutral-500" aria-label="Loading" />
        ) : paused !== null ? (
          <>
            <p className="text-sm font-medium text-neutral-700">Request form</p>
            <p className={`mt-1 text-xl font-semibold ${paused ? 'text-amber-700' : 'text-green-700'}`} data-testid="admin-pilot-state">
              {paused ? 'Paused' : 'Open'}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => change(!paused)}
              data-testid="admin-pilot-toggle"
              className={`mt-4 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${paused ? 'bg-green-700 hover:bg-green-800' : 'bg-amber-700 hover:bg-amber-800'}`}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {paused ? 'Open the form' : 'Pause the form'}
            </button>
            <p className="mt-4 text-xs text-neutral-500">
              Each change is recorded in the audit log under your account. The weekly limit still applies while the form is open.
            </p>
          </>
        ) : null}
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
