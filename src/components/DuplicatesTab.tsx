import { useState } from 'react';
import { Check, GitMerge, X } from 'lucide-react';
import { api } from '../api';
import type { DuplicateCandidateItem } from '../types';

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
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg px-5 py-3.5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Duplicate Candidates Review</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Stage A rules + semantic similarity flag likely duplicates. Incidents are never auto-merged without coordinator confirmation.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setFilter('PENDING')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
              filter === 'PENDING' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
              filter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All ({candidates.length})
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-xs text-slate-500">
          {filter === 'PENDING'
            ? 'No pending duplicate candidates remaining.'
            : 'No duplicate candidates detected yet. Load or inject reports first.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((cand) => {
            const a = cand.incident_a_detail;
            const b = cand.incident_b_detail;
            return (
              <div key={cand.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs">
                  <div className="flex items-center gap-2">
                    <GitMerge className="w-4 h-4 text-slate-600" />
                    <span className="font-mono font-semibold text-slate-900">{cand.id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono tabular-nums text-slate-700">
                      Rule {(cand.rule_score * 100).toFixed(0)}%
                    </span>
                    {cand.semantic_score !== null && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono tabular-nums text-slate-700">
                          Semantic {(cand.semantic_score * 100).toFixed(0)}%
                        </span>
                      </>
                    )}
                    <span className="text-slate-400">·</span>
                    <span className="font-mono font-semibold text-slate-700">{cand.status}</span>
                  </div>
                  {cand.status === 'PENDING' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === cand.id}
                        onClick={() => decide(cand.id, 'confirm')}
                        className="px-3 py-1.5 bg-slate-900 text-white rounded hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Confirm Merge
                      </button>
                      <button
                        type="button"
                        disabled={busyId === cand.id}
                        onClick={() => decide(cand.id, 'reject')}
                        className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject (Distinct)
                      </button>
                    </div>
                  )}
                </div>

                {/* Side-by-side comparison */}
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-200">
                  {[a, b].map((inc, idx) => (
                    <div key={idx} className="p-4 space-y-2 text-xs">
                      {!inc ? (
                        <div className="text-slate-400 italic">Incident record unavailable</div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-slate-900">
                              {idx === 0 ? 'Incident A' : 'Incident B'} · {inc.id}
                            </span>
                            <span
                              className={`font-mono font-semibold ${
                                inc.priority_tier === 'P1-CRITICAL' ? 'text-red-700' : 'text-slate-700'
                              }`}
                            >
                              {inc.priority_tier} ({inc.priority_score})
                            </span>
                          </div>
                          <p className="text-slate-800 leading-relaxed">{inc.summary}</p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600">
                            <span>{inc.ward || 'Ward unclear'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{inc.location_text || 'No location'}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {inc.affected_count_known ? `${inc.affected_count} people` : 'Count unknown'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Needs: {inc.needs.join(', ') || 'none'}</span>
                          </div>
                          {inc.reports[0] && (
                            <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700">
                              &ldquo;{inc.reports[0].raw_text || inc.reports[0].transcript || 'Media report'}&rdquo;
                              <span className="text-slate-500"> — {inc.reports[0].source_name || 'Reporter'}</span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>

                {/* Reasons & AI Judgement */}
                <div className="px-4 py-2.5 bg-slate-50/60 border-t border-slate-200 text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-semibold text-slate-900">Match Reasons:</span>
                  <span>{cand.reasons.join(' · ')}</span>
                  {cand.llm_reasoning && (
                    <span className="text-slate-600">· AI Judge: {cand.llm_reasoning}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
