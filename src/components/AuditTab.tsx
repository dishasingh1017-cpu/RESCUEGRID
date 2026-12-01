import type { AuditLogItem } from '../types';

export function AuditTab({ entries }: { entries: AuditLogItem[] }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Immutable Control-Room Audit Log</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Every state change, AI inference call (model, purpose, SHA-256 input hash), and coordinator approval is recorded.
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500">{entries.length} events</span>
      </div>
      <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
            <tr>
              <th className="px-4 py-2.5">Timestamp</th>
              <th className="px-4 py-2.5">Actor</th>
              <th className="px-4 py-2.5">Action</th>
              <th className="px-4 py-2.5">Entity</th>
              <th className="px-4 py-2.5">Model / Hash</th>
              <th className="px-4 py-2.5">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {entries.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                  {row.timestamp ? new Date(row.timestamp).toLocaleTimeString() : '—'}
                </td>
                <td className="px-4 py-2 font-medium text-slate-800 whitespace-nowrap">{row.actor}</td>
                <td className="px-4 py-2 font-mono text-[11px] text-slate-900 whitespace-nowrap">
                  {row.action_type}
                </td>
                <td className="px-4 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                  {row.entity_type} {row.entity_id ? `(${row.entity_id})` : ''}
                </td>
                <td className="px-4 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                  {row.model ? `${row.model} · ${(row.input_hash || '').slice(0, 8)}` : '—'}
                </td>
                <td className="px-4 py-2 text-slate-700 max-w-md">{row.output_summary || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
