import { useState } from 'react';
import { Check, GitMerge, X } from 'lucide-react';
import { api } from '../api';
import type { DuplicateCandidateItem } from '../types';
import { TIER_META } from '../ui';

interface DuplicatesTabProps {
  candidates: DuplicateCandidateItem[];
  coordinatorName: string;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

export function DuplicatesTab({
  candidates,
  coordinatorName,
  onRefresh,
  onError,
}: DuplicatesTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');

  const visible = filter === 'PENDING' ? candidates.filter((c) => c.status === 'PENDING') : candidates;
  const pendingCount = candidates.filter((c) => c.status === 'PENDING').length;

  const decide = async (id: string, action: 'confirm' | 'reject') => {
    setBusyId(id);
    try {
      if (action === 'confirm') {
        await api.confirmDuplicate(id, coordinatorName);
      } else {
        await api.rejectDuplicate(id, coordinatorName);
      }
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Decision failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg px-5 py-4 shadow-2xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Duplicate Review Queue</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Compare flagged incident pairs side by side. Incidents are never merged without coordinator confirmation.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
          <button
            type="button"
            onClick={() => setFilter('PENDING')}
            className={`px-3 py-1 rounded font-medium ${
              filter === 'PENDING' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={`px-3 py-1 rounded font-medium ${
              filter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({candidates.length})
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500 shadow-2xs">
          {filter === 'PENDING'
            ? 'No pending duplicate candidates remaining.'
            : 'No duplicate candidates detected yet.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((cand) => {
            const a = cand.incident_a_detail;
            const b = cand.incident_b_detail;
            const rulePct = Math.round(cand.rule_score * 100);
            const semPct = cand.semantic_score !== null ? Math.round(cand.semantic_score * 100) : null;

            return (
              <div
                key={cand.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-2xs"
              >
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <GitMerge className="w-4 h-4 text-slate-500" />
                    <span className="font-mono font-semibold text-slate-900">{cand.id}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-200/70 text-slate-700 font-mono text-[11px]">
                      Rule {rulePct}%{semPct !== null ? ` · Semantic ${semPct}%` : ''}
                    </span>
                  </div>

                  {cand.status === 'PENDING' ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === cand.id}
                        onClick={() => void decide(cand.id, 'confirm')}
                        className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Confirm Merge
                      </button>
                      <button
                        type="button"
                        disabled={busyId === cand.id}
                        onClick={() => void decide(cand.id, 'reject')}
                        className="px-3 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        Not Duplicate
                      </button>
                    </div>
                  ) : (
                    <span className="font-mono text-[11px] font-medium text-slate-600">
                      {cand.status === 'CONFIRMED_DUPLICATE' ? 'Merged' : 'Rejected'}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                  {[a, b].map((inc, idx) => {
                    if (!inc) {
                      return (
                        <div key={idx} className="p-4 text-xs text-slate-400">
                          Incident details unavailable
                        </div>
                      );
                    }
                    const tier = TIER_META[inc.priority_tier] || TIER_META['P4-LOW'];
                    return (
                      <div key={inc.id} className="p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">{inc.id}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${tier.badge}`}>
                            {tier.short} · {inc.priority_score}
                          </span>
                        </div>
                        <p className="text-slate-800 leading-relaxed">{inc.summary}</p>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
                          <span>Ward: {inc.ward || 'Unlocated'}</span>
                          <span>Count: {inc.affected_count_known ? inc.affected_count : 'Unknown'}</span>
                          <span className="capitalize">Needs: {inc.needs.join(', ') || '—'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {(cand.reasons.length > 0 || cand.llm_reasoning) && (
                  <div className="px-4 py-2.5 bg-slate-50/60 border-t border-slate-200 text-[11px] text-slate-600 flex flex-wrap gap-2">
                    {cand.reasons.map((r, i) => (
                      <span key={i} className="px-2 py-0.5 rounded bg-white border border-slate-200">
                        {r}
                      </span>
                    ))}
                    {cand.llm_reasoning && <span className="text-slate-700">{cand.llm_reasoning}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
