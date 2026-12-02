import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, MapPin, Radio, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { AssignmentItem, ResourceItem } from '../types';
import { RESOURCE_TYPE_LABEL, TIER_META } from '../ui';
import { SpeechPlayer } from './SpeechPlayer';

export function FieldView({ onBackToConsole }: { onBackToConsole: () => void }) {
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [assignments, setAssignments] = useState<AssignmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [resList, asgList] = await Promise.all([
        api.getResources(),
        api.getAssignments({ status: 'APPROVED' }),
      ]);
      setResources(resList);
      setAssignments(asgList);
      setSelectedTeamId((prev) => {
        if (prev && resList.some((r) => r.id === prev)) return prev;
        return asgList[0]?.resource_id || resList[0]?.id || '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load field assignments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedResource = resources.find((r) => r.id === selectedTeamId) || null;
  const teamAssignments = assignments.filter((a) => a.resource_id === selectedTeamId);

  const handleComplete = async (asgId: string) => {
    setBusyId(asgId);
    try {
      await api.completeAssignment(asgId, selectedResource?.name || 'Field Team');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to complete assignment');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-slate-900">
      <header className="sticky top-0 z-30 bg-[#0B1120] text-white border-b border-slate-800 px-4 h-14 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToConsole}
          className="min-h-[44px] px-2 -ml-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Console
        </button>

        <div className="inline-flex items-center gap-2 text-sm font-semibold">
          <Radio className="w-4 h-4 text-emerald-400" />
          Field Terminal
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-300 hover:text-white"
          aria-label="Refresh assignments"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{error}</div>
        )}

        {/* Team Selector */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h1 className="text-sm font-semibold text-slate-900">Active Response Unit</h1>
              <p className="text-xs text-slate-500">
                Displays only coordinator-approved dispatches for your unit.
              </p>
            </div>
            {selectedResource && (
              <span className="text-xs font-mono text-slate-600">
                {RESOURCE_TYPE_LABEL[selectedResource.type]} · Cap {selectedResource.capacity}
              </span>
            )}
          </div>

          <select
            value={selectedTeamId}
            onChange={(e) => setSelectedTeamId(e.target.value)}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-sm font-medium"
          >
            {resources.map((r) => {
              const count = assignments.filter((a) => a.resource_id === r.id).length;
              return (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.base_location}) {count > 0 ? `— ${count} active` : ''}
                </option>
              );
            })}
          </select>
        </section>

        {/* Active Missions */}
        {teamAssignments.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500 shadow-2xs">
            No approved missions currently assigned to {selectedResource?.name || 'this unit'}.
          </div>
        ) : (
          <div className="space-y-4">
            {teamAssignments.map((asg) => {
              const tier = asg.incident_tier
                ? TIER_META[asg.incident_tier] || TIER_META['P4-LOW']
                : TIER_META['P4-LOW'];
              return (
                <article
                  key={asg.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs"
                >
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-xs font-mono font-semibold ${tier.badge}`}>
                        {tier.short}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {asg.incident_id}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-slate-500">
                      {asg.incident_affected_count ? `${asg.incident_affected_count} people` : 'Count unknown'}
                    </span>
                  </div>

                  <div className="p-4 space-y-4 text-sm">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <MapPin className="w-3.5 h-3.5 text-blue-600" />
                        <span>{asg.incident_location || 'Location pending'}</span>
                        {asg.incident_lat !== null && asg.incident_lng !== null && (
                          <span className="font-mono text-[11px] text-slate-400">
                            ({asg.incident_lat.toFixed(4)}, {asg.incident_lng.toFixed(4)})
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-slate-900 leading-relaxed">
                        {asg.incident_summary}
                      </p>
                    </div>

                    {(asg.incident_needs.length > 0 || asg.incident_hazards.length > 0) && (
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {asg.incident_needs.map((n) => (
                          <span key={n} className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 capitalize">
                            Need: {n.replace('_', ' ')}
                          </span>
                        ))}
                        {asg.incident_hazards.map((h) => (
                          <span key={h} className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 capitalize">
                            Hazard: {h.replace('_', ' ')}
                          </span>
                        ))}
                      </div>
                    )}

                    {asg.briefing_script && (
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs">
                        <div className="font-semibold text-slate-900">Dispatch Briefing</div>
                        <p className="text-slate-700 leading-relaxed">{asg.briefing_script}</p>
                        {asg.briefing_audio_url ? (
                          <audio controls className="w-full h-10" src={asg.briefing_audio_url} />
                        ) : (
                          <SpeechPlayer text={asg.briefing_script} label="Play Briefing Audio" />
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={busyId === asg.id}
                      onClick={() => void handleComplete(asg.id)}
                      className="w-full min-h-[44px] py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {busyId === asg.id ? 'Completing...' : 'Mark Mission Complete'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
