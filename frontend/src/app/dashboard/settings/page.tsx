'use client';

import React, { useEffect, useState } from 'react';
import { Save, Settings, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatLocalDateTime } from '@/lib/format';

interface SettingItem {
  key: string;
  value: string;
  description?: string | null;
}

interface AuditLogRow {
  id: string;
  actorEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  createdAt: string;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ settings: SettingItem[]; auditLogs: AuditLogRow[] }>('/api/settings')
      .then((res) => {
        setSettings(res.settings);
        setAuditLogs(res.auditLogs);
      })
      .catch(() => {});
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSavedMsg(null);
    await apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        settings: settings.map((s) => ({ key: s.key, value: s.value })),
      }),
    });
    setSavedMsg('Settings saved successfully.');
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Settings className="h-5 w-5 text-slate-700" />
        <div>
          <h1 className="text-lg font-bold text-slate-900">Platform Settings &amp; Audit Trail</h1>
          <p className="text-xs text-slate-500">
            Configure gateway mode, telemetry thresholds, and inspect immutable security audit logs.
          </p>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 max-w-3xl"
      >
        {settings.map((s, idx) => (
          <div key={s.key} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <p className="font-mono text-xs font-semibold text-slate-800">{s.key}</p>
              {s.description && <p className="text-[11px] text-slate-500">{s.description}</p>}
            </div>
            <input
              value={s.value}
              onChange={(e) => {
                const copy = [...settings];
                copy[idx] = { ...s, value: e.target.value };
                setSettings(copy);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        ))}

        {savedMsg && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-700">
            {savedMsg}
          </p>
        )}

        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white"
        >
          <Save className="h-3.5 w-3.5" /> Save Configuration
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-slate-700" />
          <h2 className="text-sm font-semibold text-slate-900">Security &amp; Operations Audit Log</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2.5 text-slate-500">
                    {formatLocalDateTime(log.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-slate-800">{log.actorEmail || 'System'}</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                    {log.action}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {log.entityType} {log.entityId ? `(${log.entityId.slice(0, 10)}...)` : ''}
                  </td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    No audit entries yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
