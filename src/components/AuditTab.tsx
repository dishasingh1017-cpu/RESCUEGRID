import { useState } from 'react';
import { Search } from 'lucide-react';
import type { AuditLogItem } from '../types';

export function AuditTab({ entries }: { entries: AuditLogItem[] }) {
  const [query, setQuery] = useState('');

  const filtered = query.trim()
    ? entries.filter((row) => {
        const q = query.toLowerCase();
        return `${row.actor} ${row.action_type} ${row.entity_type} ${row.entity_id || ''} ${row.output_summary || ''}`
          .toLowerCase()
          .includes(q);
      })
    : entries;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-2xs">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Control-Room Audit Log</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Immutable record of coordinator actions, dispatches, and AI inference calls.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter events..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500"
            />
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {filtered.length} events
          </span>
        </div>
      </div>

      <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[10px] font-semibold sticky top-0">
            <tr>
              <th className="px-4 py-2.5">Time</th>
              <th className="px-4 py-2.5">Actor</th>
              <th className="px-4 py-2.5">Action</th>
              <th className="px-4 py-2.5">Target</th>
              <th className="px-4 py-2.5">Model / Hash</th>
              <th className="px-4 py-2.5">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                  {row.timestamp ? new Date(row.timestamp).toLocaleTimeString() : '—'}
                </td>
                <td className="px-4 py-2.5 font-medium text-slate-800 whitespace-nowrap">{row.actor}</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-slate-900 whitespace-nowrap">
                  {row.action_type}
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                  {row.entity_type} {row.entity_id ? `(${row.entity_id})` : ''}
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                  {row.model ? `${row.model} · ${(row.input_hash || '').slice(0, 8)}` : '—'}
                </td>
                <td className="px-4 py-2.5 text-slate-700 max-w-md">{row.output_summary || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
