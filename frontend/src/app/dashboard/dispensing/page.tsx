'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { createAdminSocket } from '@/lib/socket';
import { formatLocalDateTime } from '@/lib/format';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface DispenseCommandRow {
  id: string;
  messageId: string;
  status: string;
  transport: string;
  sensorConfirmed: boolean;
  collectionConfirmed: boolean;
  failureReason?: string | null;
  createdAt: string;
  completedAt?: string | null;
  device: { deviceCode: string; location: string };
  transaction: {
    transactionRef: string;
    productNameSnapshot: string;
    amountPaise: number;
  };
  events: Array<{
    id: string;
    eventType: string;
    irMovementDetected?: boolean | null;
    irChuteDetected?: boolean | null;
    motorCurrentMa?: number | null;
    detail?: string | null;
    reportedAt: string;
  }>;
}

export default function DispensingHistoryPage() {
  const [commands, setCommands] = useState<DispenseCommandRow[]>([]);

  const load = useCallback(async () => {
    const res = await apiFetch<{ commands: DispenseCommandRow[] }>('/api/dispensing-events');
    setCommands(res.commands);
  }, []);

  useEffect(() => {
    load();
    const socket = createAdminSocket();
    socket.on('dispense:updated', load);
    return () => {
      socket.disconnect();
    };
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <Activity className="h-5 w-5 text-slate-700" />
        <div>
          <h1 className="text-lg font-bold text-slate-900">Dispensing History &amp; Sensor Logs</h1>
          <p className="text-xs text-slate-500">
            Real-time ESP32 motor activation, IR movement, and chute delivery confirmation log.
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {commands.map((cmd) => (
          <div key={cmd.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-sm text-slate-900">
                  {cmd.device.deviceCode}
                </span>
                <span className="mx-2 text-slate-300">•</span>
                <span className="text-xs text-slate-600">{cmd.device.location}</span>
                <span className="mx-2 text-slate-300">•</span>
                <span className="font-mono text-xs text-slate-500">
                  {cmd.transaction.transactionRef}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-mono text-slate-600">
                  {cmd.transport}
                </span>
                <StatusBadge status={cmd.status} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs bg-slate-50 rounded-lg p-3 border border-slate-100">
              <div>
                <span className="text-slate-500 block">Message ID</span>
                <span className="font-mono text-slate-800">{cmd.messageId}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Product</span>
                <span className="font-medium text-slate-800">
                  {cmd.transaction.productNameSnapshot}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">IR Movement / Chute</span>
                <span className="font-medium text-slate-800">
                  {cmd.sensorConfirmed ? 'Movement Verified' : 'Not Verified'} /{' '}
                  {cmd.collectionConfirmed ? 'Chute Confirmed' : 'Collection Not Confirmed'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Completed At</span>
                <span className="text-slate-800">{formatLocalDateTime(cmd.completedAt)}</span>
              </div>
            </div>

            {cmd.events.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500 uppercase">Event Timeline</p>
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {cmd.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <span className="font-mono font-semibold text-slate-800">
                          {ev.eventType}
                        </span>
                        {ev.detail && <span className="ml-2 text-slate-600">— {ev.detail}</span>}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {formatLocalDateTime(ev.reportedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}

        {commands.length === 0 && (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            No dispensing commands recorded yet.
          </div>
        )}
      </div>
    </div>
  );
}
