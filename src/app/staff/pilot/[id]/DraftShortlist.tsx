'use client';

/**
 * Draft shortlist editor for one pilot request. Two server actions only: mark the request
 * in progress, and save a draft list of public directory homes. No note field, no
 * availability input, and nothing here sends an email or contacts a home.
 */
import { useState } from 'react';

type DraftHome = { homeId: string; name: string; address: string };
type Hit = DraftHome & { availability: string };

const MAX = 10;
const STATUS_LABEL: Record<string, string> = { SUBMITTED: 'New', MATCHING: 'In progress', SHORTLIST_READY: 'Shortlist sent' };

export default function DraftShortlist({ id, initialStatus, initialDraft, canEdit }: { id: string; initialStatus: string; initialDraft: DraftHome[]; canEdit: boolean }) {
  const [status, setStatus] = useState(initialStatus);
  const [draft, setDraft] = useState<DraftHome[]>(initialDraft);
  const [editable, setEditable] = useState(canEdit);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const patch = async (body: Record<string, unknown>, okText: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/staff/pilot/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Could not save');
      setStatus(data.request.status);
      setDraft(data.request.draft);
      setEditable(data.request.canEdit);
      setDirty(false);
      setMessage({ kind: 'ok', text: okText });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/staff/pilot/homes?q=${encodeURIComponent(q.trim())}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      setHits(Array.isArray(data.homes) ? data.homes : []);
      if (!res.ok) setMessage({ kind: 'error', text: 'Search failed' });
    } finally {
      setBusy(false);
    }
  };

  const add = (h: Hit) => {
    if (draft.some((d) => d.homeId === h.homeId) || draft.length >= MAX) return;
    setDraft([...draft, { homeId: h.homeId, name: h.name, address: h.address }]);
    setDirty(true);
  };
  const remove = (homeId: string) => {
    setDraft(draft.filter((d) => d.homeId !== homeId));
    setDirty(true);
  };

  return (
    <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm" data-testid="staff-draft">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-neutral-900">Draft shortlist</h2>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-800" data-testid="staff-status">{STATUS_LABEL[status] ?? status}</span>
      </div>
      <p className="mt-2 text-sm text-neutral-700">
        A draft is for an admin to review. Saving it does not send anything to the planner or to any home.
      </p>

      {status === 'SUBMITTED' && editable && (
        <button type="button" disabled={busy} onClick={() => patch({ action: 'matching' }, 'Marked as in progress.')} data-testid="staff-mark-matching"
          className="mt-4 inline-flex min-h-[44px] items-center rounded-lg border border-primary-600 px-4 font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50">
          Mark as in progress
        </button>
      )}

      {draft.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-neutral-300 p-3 text-sm text-neutral-700" data-testid="staff-draft-empty">No homes in the draft yet.</p>
      ) : (
        <ol className="mt-4 space-y-2" data-testid="staff-draft-list">
          {draft.map((h, i) => (
            <li key={h.homeId} className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 p-3">
              <div className="min-w-0">
                <p className="font-semibold text-neutral-900">{i + 1}. {h.name}</p>
                <p className="text-sm text-neutral-700">{h.address}</p>
              </div>
              {editable && (
                <button type="button" onClick={() => remove(h.homeId)} aria-label={`Remove ${h.name}`} className="min-h-[44px] shrink-0 px-2 text-sm font-semibold text-red-700 underline">Remove</button>
              )}
            </li>
          ))}
        </ol>
      )}

      {editable ? (
        <>
          <form onSubmit={search} className="mt-6 flex flex-wrap gap-2" role="search">
            <label htmlFor="staff-home-search" className="sr-only">Search the directory by home name or city</label>
            <input id="staff-home-search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} placeholder="Home name or city"
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 text-neutral-900" />
            <button type="submit" disabled={busy || q.trim().length < 2} className="min-h-[44px] rounded-lg bg-neutral-800 px-4 font-semibold text-white disabled:opacity-50">Search</button>
          </form>
          {hits.length > 0 && (
            <ul className="mt-3 space-y-2" data-testid="staff-home-hits">
              {hits.map((h) => {
                const inDraft = draft.some((d) => d.homeId === h.homeId);
                return (
                  <li key={h.homeId} className="flex items-start justify-between gap-3 rounded-lg border border-neutral-200 p-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-neutral-900">{h.name}</p>
                      <p className="text-sm text-neutral-700">{h.address}</p>
                      <p className="text-xs text-neutral-600">{h.availability}</p>
                    </div>
                    <button type="button" disabled={inDraft || draft.length >= MAX} onClick={() => add(h)} aria-label={`Add ${h.name} to the draft`}
                      className="min-h-[44px] shrink-0 rounded-lg border border-neutral-300 px-3 text-sm font-semibold text-neutral-900 disabled:opacity-50">
                      {inDraft ? 'Added' : 'Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" disabled={busy || !dirty} onClick={() => patch({ action: 'save_draft', homeIds: draft.map((d) => d.homeId) }, 'Draft saved. An admin will review it.')} data-testid="staff-save-draft"
            className="mt-6 inline-flex min-h-[44px] items-center rounded-lg bg-primary-600 px-5 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
            Save draft
          </button>
        </>
      ) : (
        <p className="mt-4 text-sm text-neutral-700" data-testid="staff-readonly">This request has moved on and can no longer be changed here.</p>
      )}

      <p aria-live="polite" className={`mt-3 text-sm ${message?.kind === 'error' ? 'text-red-700' : 'text-green-800'}`} data-testid="staff-message">{message?.text ?? ''}</p>
    </section>
  );
}
