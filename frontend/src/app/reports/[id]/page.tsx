'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { api, Report } from '@/lib/api';

export default function ReportDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const [report, setReport] = useState<Report | null>(null);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getReport(id).then((d) => {
      setReport(d.report);
      setTitle(d.report.title);
      setSummary(d.report.summary);
      setBody(d.report.bodyMarkdown);
    });
  }, [id]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { report: updated } = await api.updateReport(id, {
        title,
        summary,
        bodyMarkdown: body,
      });
      setReport(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  async function regenerate() {
    setBusy(true);
    setError('');
    try {
      const { report: updated } = await api.updateReport(id, { regenerateAi: true });
      setReport(updated);
      setTitle(updated.title);
      setSummary(updated.summary);
      setBody(updated.bodyMarkdown);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regenerate failed');
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    try {
      const blob = await api.downloadReportPdf(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `report-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF failed');
    }
  }

  if (!report) {
    return (
      <AppShell>
        <p className="text-slate-500">Loading…</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Link href="/reports" className="text-sm text-brand-700">
        ← Reports
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3 mt-1 mb-6">
        <div>
          <h1 className="text-2xl font-bold">{report.title}</h1>
          <p className="text-sm text-slate-500">
            Version {report.currentVersion} · {report.status}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setEditing(!editing)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
          >
            {editing ? 'Cancel edit' : 'Edit'}
          </button>
          <button
            onClick={regenerate}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
          >
            Regenerate AI
          </button>
          <button
            onClick={downloadPdf}
            className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm"
          >
            Download PDF
          </button>
        </div>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}

      {editing ? (
        <form onSubmit={save} className="space-y-4 max-w-3xl">
          <label className="block text-sm">
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm">
            Summary
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm">
            Body (Markdown)
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={18}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium"
          >
            {busy ? 'Saving…' : 'Save new version'}
          </button>
        </form>
      ) : (
        <div className="max-w-3xl space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">
              Summary
            </h2>
            <p className="text-slate-800">{report.summary}</p>
          </div>
          {report.aiInsights && (
            <div className="rounded-xl border border-brand-100 bg-brand-50 p-5">
              <h2 className="text-sm font-semibold text-brand-800 uppercase tracking-wide mb-2">
                AI insights
              </h2>
              <p className="text-slate-800 whitespace-pre-wrap">{report.aiInsights}</p>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white p-5 prose prose-sm max-w-none">
            <pre className="whitespace-pre-wrap font-sans text-sm text-slate-800">
              {report.bodyMarkdown}
            </pre>
          </div>
          {report.versions && report.versions.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold mb-2">Version history</h2>
              <ul className="text-sm space-y-1 text-slate-600">
                {[...report.versions].reverse().map((v) => (
                  <li key={v.version}>
                    v{v.version} · {v.generatedBy} ·{' '}
                    {new Date(v.createdAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
