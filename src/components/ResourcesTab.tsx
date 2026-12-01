import { useState } from 'react';
import { api } from '../api';
import type { ResourceItem } from '../types';

interface ResourcesTabProps {
  resources: ResourceItem[];
  coordinatorName: string;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

const STATUS_STYLE: Record<string, string> = {
  AVAILABLE: 'text-emerald-700',
  RESERVED: 'text-amber-700',
  DISPATCHED: 'text-blue-700',
  MAINTENANCE: 'text-slate-500',
  UNAVAILABLE: 'text-red-700',
};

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

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">District Response Fleet</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            One resource can hold at most one open assignment (enforced by database constraint). Maintenance/unavailable units are never matched.
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-600">
          {resources.filter((r) => r.status === 'AVAILABLE').length} / {resources.length} AVAILABLE
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
            <tr>
              <th className="px-4 py-2.5">Unit ID</th>
              <th className="px-4 py-2.5">Name</th>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5 text-right">Capacity</th>
              <th className="px-4 py-2.5">Base Location</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Active Assignment</th>
              <th className="px-4 py-2.5">Manual Override</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {resources.map((res) => (
              <tr key={res.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2.5 font-mono text-slate-700">{res.id}</td>
                <td className="px-4 py-2.5 font-semibold text-slate-900">{res.name}</td>
                <td className="px-4 py-2.5 text-slate-700">{res.type.replace('_', ' ')}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">{res.capacity}</td>
                <td className="px-4 py-2.5 text-slate-600">{res.base_location}</td>
                <td className={`px-4 py-2.5 font-mono font-semibold ${STATUS_STYLE[res.status] || ''}`}>
                  {res.status}
                </td>
                <td className="px-4 py-2.5 text-slate-700">
                  {res.current_assignment ? (
                    <span className="font-mono">
                      {res.current_assignment.incident_id} ({res.current_assignment.status})
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  <select
                    value={res.status}
                    disabled={busyId === res.id || res.status === 'RESERVED' || res.status === 'DISPATCHED'}
                    onChange={(e) => handleStatusChange(res.id, e.target.value as ResourceItem['status'])}
                    className="px-2 py-1 border border-slate-300 rounded bg-white text-xs disabled:opacity-50"
                  >
                    <option value="AVAILABLE">AVAILABLE</option>
                    <option value="MAINTENANCE">MAINTENANCE</option>
                    <option value="UNAVAILABLE">UNAVAILABLE</option>
                    {res.status === 'RESERVED' && <option value="RESERVED">RESERVED</option>}
                    {res.status === 'DISPATCHED' && <option value="DISPATCHED">DISPATCHED</option>}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
