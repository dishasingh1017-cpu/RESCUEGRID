import { useState } from 'react';
import { api } from '../api';
import type { ResourceItem } from '../types';
import { RESOURCE_STATUS_META, RESOURCE_TYPE_LABEL } from '../ui';

interface ResourcesTabProps {
  resources: ResourceItem[];
  coordinatorName: string;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

export function ResourcesTab({
  resources,
  coordinatorName,
  onRefresh,
  onError,
}: ResourcesTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleStatusChange = async (resId: string, nextStatus: ResourceItem['status']) => {
    setBusyId(resId);
    try {
      await api.updateResourceStatus(resId, nextStatus, coordinatorName);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Status update blocked');
    } finally {
      setBusyId(null);
    }
  };

  const availableCount = resources.filter((r) => r.status === 'AVAILABLE').length;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-2xs">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">District Response Fleet</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Each unit holds at most one active assignment. Maintenance and unavailable units are excluded from matching.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 text-xs font-mono font-semibold">
          {availableCount} / {resources.length} Available
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-semibold">
            <tr>
              <th className="px-4 py-2.5">Unit</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5 text-right">Capacity</th>
              <th className="px-4 py-2.5">Base</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Assignment</th>
              <th className="px-4 py-2.5">Override</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {resources.map((res) => {
              const statusMeta = RESOURCE_STATUS_META[res.status] || RESOURCE_STATUS_META.UNAVAILABLE;
              return (
                <tr key={res.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{res.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{res.id}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{RESOURCE_TYPE_LABEL[res.type]}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-800">
                    {res.capacity}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{res.base_location}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-medium inline-flex items-center gap-1.5 ${statusMeta.badge}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                      {statusMeta.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-700">
                    {res.current_assignment
                      ? `${res.current_assignment.incident_id} (${res.current_assignment.status})`
                      : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={res.status}
                      disabled={
                        busyId === res.id || res.status === 'RESERVED' || res.status === 'DISPATCHED'
                      }
                      onChange={(e) =>
                        handleStatusChange(res.id, e.target.value as ResourceItem['status'])
                      }
                      className="px-2 py-1 border border-slate-300 rounded bg-white text-xs disabled:opacity-50"
                    >
                      <option value="AVAILABLE">Available</option>
                      <option value="MAINTENANCE">Maintenance</option>
                      <option value="UNAVAILABLE">Unavailable</option>
                      {res.status === 'RESERVED' && <option value="RESERVED">Reserved</option>}
                      {res.status === 'DISPATCHED' && <option value="DISPATCHED">Dispatched</option>}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
