import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, FileAudio, MapPin, RefreshCw } from 'lucide-react';
import { api } from '../api';
import type { AssignmentItem, ResourceItem } from '../types';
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
        const firstActive = asgList[0]?.resource_id;
        return firstActive || resList[0]?.id || '';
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
  // Field view shows ONLY coordinator-approved assignments for the selected resource team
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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Compact mobile top bar (<= 56px) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 h-14 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToConsole}
          className="min-h-[44px] px-2 -ml-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          Console
        </button>
        <div className="text-sm font-display font-bold truncate">RescueGrid Field</div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:text-slate-900"
          aria-label="Refresh assignments"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-5 space-y-5">
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">{error}</div>
        )}

        {/* Team selector */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h1 className="text-base font-bold text-slate-900">Field Team Dispatch Terminal</h1>
              <p className="text-xs text-slate-600">
                Displays only coordinator-approved assignments and verified audio briefings.
              </p>
            </div>
            {selectedResource && (
              <div className="text-xs font-mono text-slate-700">
                {selectedResource.status} · Cap {selectedResource.capacity}
              </div>
            )}
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Select Response Unit
            <select
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              className="mt-1.5 w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-medium"
            >
              {resources.map((r) => {
                const count = assignments.filter((a) => a.resource_id === r.id).length;
                return (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.type.replace('_', ' ')}) — {count > 0 ? `${count} ACTIVE` : r.status}
                  </option>
                );
              })}
            </select>
          </label>
        </section>

        {/* Active Approved Assignments */}
        {teamAssignments.length === 0 ? (
          <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
            <div className="text-sm font-semibold text-slate-900">No Confirmed Assignment for {selectedResource?.name || 'This Unit'}</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Field teams only receive assignments after a coordinator clicks <strong>Approve &amp; Dispatch</strong> in the Control Room. Stand by at{' '}
              {selectedResource?.base_location || 'base'} or switch to an active unit below.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {assignments.length > 0 &&
                Array.from(new Set(assignments.map((a) => a.resource_id))).map((rid) => {
                  const unit = resources.find((r) => r.id === rid);
                  return (
                    <button
                      key={rid}
                      type="button"
                      onClick={() => setSelectedTeamId(rid)}
                      className="px-3 py-1.5 text-xs font-medium bg-blue-50 border border-blue-200 text-blue-800 rounded-lg hover:bg-blue-100"
                    >
                      Switch to Active: {unit?.name || rid}
                    </button>
                  );
                })}
              <button
                type="button"
                onClick={onBackToConsole}
                className="px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                Back to Control Room
              </button>
            </div>
          </section>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {teamAssignments.map((asg) => (
              <article
                key={asg.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`font-mono font-bold ${
                        asg.incident_tier === 'P1-CRITICAL' ? 'text-red-700' : 'text-amber-700'
                      }`}
                    >
                      {asg.incident_tier}
                    </span>
                    <span className="font-mono text-emerald-700 font-semibold">APPROVED DISPATCH</span>
                  </div>

                  <div>
                    <h2 className="text-lg font-bold text-slate-900 leading-snug">
                      {asg.incident_location || 'Verified Incident Site'}
                    </h2>
                    <p className="text-sm text-slate-700 mt-1 leading-relaxed">{asg.incident_summary}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                    <div>
                      <div className="text-slate-500">Coordinates</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        {asg.incident_lat !== null && asg.incident_lng !== null
                          ? `${asg.incident_lat.toFixed(4)}, ${asg.incident_lng.toFixed(4)}`
                          : 'See control room'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">People Affected</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {asg.incident_affected_count ?? 'Unknown'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Needs</div>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {asg.incident_needs.join(', ') || 'General'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Hazards</div>
                      <div className="font-medium text-red-800 mt-0.5">
                        {asg.incident_hazards.join(', ') || 'None noted'}
                      </div>
                    </div>
                  </div>

                  {/* Radio Briefing Script & Audio Player */}
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <FileAudio className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>Field Audio Briefing</span>
                    </div>
                    {asg.briefing_script && (
                      <p className="text-xs text-slate-700 leading-relaxed">{asg.briefing_script}</p>
                    )}
                    {asg.briefing_audio_url ? (
                      <audio controls preload="metadata" className="w-full" src={asg.briefing_audio_url} />
                    ) : asg.briefing_script ? (
                      <SpeechPlayer
                        text={asg.briefing_script}
                        label="Listen to Spoken Briefing"
                        note="Browser speech readout (Nexus TTS offline) — adjusts speed for radio clarity."
                      />
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        Audio synthesis unavailable (Nexus TTS offline) — read briefing script above.
                      </div>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500 font-mono">
                    Approved by {asg.approved_by}
                    {asg.dispatched_at ? ` · Dispatched ${new Date(asg.dispatched_at).toLocaleTimeString()}` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busyId === asg.id}
                  onClick={() => void handleComplete(asg.id)}
                  className="w-full min-h-[48px] px-4 py-3 bg-slate-900 text-white text-sm font-semibold rounded-xl hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {busyId === asg.id ? 'Updating...' : 'Mark Assignment Completed'}
                </button>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
