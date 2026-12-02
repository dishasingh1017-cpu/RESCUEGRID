import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Crosshair,
  FileAudio,
  GitMerge,
  Image as ImageIcon,
  MapPin,
  MessageSquareText,
  ShieldAlert,
  Undo2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  GazetteerEntry,
  IncidentItem,
  ReassignmentSuggestionItem,
  ReportItem,
} from '../types';
import {
  INCIDENT_STATUS_BADGE,
  INCIDENT_STATUS_LABEL,
  LOCATION_CONFIDENCE_LABEL,
  RESOURCE_TYPE_LABEL,
  TIER_META,
  formatShortTime,
} from '../ui';
import { SpeechPlayer } from './SpeechPlayer';

function VoiceReportAudio({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [speed, setSpeed] = useState<number>(1.0);

  const changeSpeed = (rate: number) => {
    setSpeed(rate);
    if (audioRef.current) audioRef.current.playbackRate = rate;
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <FileAudio className="w-4 h-4 text-slate-500 shrink-0" />
        <audio
          ref={audioRef}
          controls
          preload="metadata"
          onLoadedMetadata={() => {
            if (audioRef.current) audioRef.current.playbackRate = speed;
          }}
          className="w-full h-8"
          src={src}
        />
      </div>
      <div className="flex items-center justify-end gap-1 text-[11px] font-mono text-slate-500">
        <span>Speed:</span>
        {[0.85, 1.0, 1.25].map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => changeSpeed(r)}
            className={`px-1.5 py-0.5 rounded border ${
              speed === r
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {r === 1.0 ? '1x' : `${r}x`}
          </button>
        ))}
      </div>
    </div>
  );
}

function ManualReviewForm({
  report,
  gazetteer,
  coordinatorName,
  onSaved,
  onError,
}: {
  report: ReportItem;
  gazetteer: GazetteerEntry[];
  coordinatorName: string;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [ward, setWard] = useState('');
  const [count, setCount] = useState('');
  const [transcript, setTranscript] = useState(report.transcript || '');
  const [needs, setNeeds] = useState<string[]>(['rescue']);
  const [lifeThreat, setLifeThreat] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const uniqueWards = Array.from(new Set(gazetteer.map((g) => g.ward)));

  const toggleNeed = (nd: string) => {
    setNeeds((prev) => (prev.includes(nd) ? prev.filter((x) => x !== nd) : [...prev, nd]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.submitManualReview(report.id, {
        ward: ward || undefined,
        affected_count: count ? Number(count) : undefined,
        needs,
        life_threat: lifeThreat,
        transcript: transcript.trim() || undefined,
        notes: notes.trim() || undefined,
        coordinator_name: coordinatorName,
      });
      await onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Manual review failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-2.5 p-3 bg-amber-50/70 border border-amber-200 rounded-md space-y-2.5 text-xs"
    >
      <div className="font-semibold text-amber-900">
        Manual Fallback Entry ({report.channel === 'voice' ? 'Audio Transcription' : 'Review Required'})
      </div>
      {report.channel === 'voice' && (
        <div>
          <label className="block text-slate-700 mb-1">Transcript</label>
          <textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={2}
            placeholder="Transcribe spoken report..."
            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
          />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-slate-700 mb-1">Ward</label>
          <select
            value={ward}
            onChange={(e) => setWard(e.target.value)}
            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
          >
            <option value="">Select ward...</option>
            {uniqueWards.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-slate-700 mb-1">Affected Count</label>
          <input
            type="number"
            min={0}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            placeholder="e.g. 12"
            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
          />
        </div>
      </div>
      <div>
        <span className="block text-slate-700 mb-1">Needs</span>
        <div className="flex flex-wrap gap-1.5">
          {['rescue', 'water', 'medical', 'food', 'shelter'].map((nd) => (
            <button
              key={nd}
              type="button"
              onClick={() => toggleNeed(nd)}
              className={`px-2 py-0.5 rounded border text-[11px] capitalize ${
                needs.includes(nd)
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {nd}
            </button>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2 text-slate-800">
        <input
          type="checkbox"
          checked={lifeThreat}
          onChange={(e) => setLifeThreat(e.target.checked)}
        />
        <span>Immediate life threat (locks P1)</span>
      </label>
      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Optional coordinator notes..."
        className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
      />
      <button
        type="submit"
        disabled={busy}
        className="w-full py-1.5 bg-slate-900 text-white font-medium rounded hover:bg-slate-800 disabled:opacity-50"
      >
        {busy ? 'Saving...' : 'Save & Re-Score'}
      </button>
    </form>
  );
}

interface IncidentDetailProps {
  incident: IncidentItem | null;
  gazetteer: GazetteerEntry[];
  suggestions: ReassignmentSuggestionItem[];
  coordinatorName: string;
  onStartMapPick: (incidentId: string) => void;
  onRunMatching?: () => Promise<void>;
  onOpenDuplicates?: () => void;
  onOpenFieldView?: () => void;
  onRefresh: () => Promise<void>;
  onError: (msg: string) => void;
}

export function IncidentDetail({
  incident,
  gazetteer,
  suggestions,
  coordinatorName,
  onStartMapPick,
  onRunMatching,
  onOpenDuplicates,
  onOpenFieldView,
  onRefresh,
  onError,
}: IncidentDetailProps) {
  const [tab, setTab] = useState<'dispatch' | 'location' | 'reports'>('dispatch');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [selectedGazetteerId, setSelectedGazetteerId] = useState('');

  if (!incident) {
    return (
      <div className="h-full bg-white border border-slate-200 rounded-lg flex flex-col items-center justify-center p-8 text-center shadow-2xs">
        <ShieldAlert className="w-8 h-8 text-slate-300 mb-2" />
        <p className="text-xs font-medium text-slate-600">Select an incident from the queue or map</p>
      </div>
    );
  }

  const tier = TIER_META[incident.priority_tier] || TIER_META['P4-LOW'];
  const relatedSuggestions = suggestions.filter(
    (s) => s.target_incident_id === incident.id && s.status === 'PENDING',
  );

  const runAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusyKey(key);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignGazetteer = async () => {
    const entry = gazetteer.find((g) => g.id === selectedGazetteerId);
    if (!entry) return;
    await runAction('gaz', () =>
      api.updateIncidentLocation(incident.id, {
        lat: entry.lat,
        lng: entry.lng,
        ward: entry.ward,
        landmark: entry.name,
        location_text: `${entry.name} (${entry.ward})`,
        coordinator_name: coordinatorName,
      }),
    );
    setSelectedGazetteerId('');
  };

  return (
    <div className="h-full bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden shadow-2xs">
      {/* Inspector Header */}
      <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${tier.badge}`}>
              {tier.short} · {incident.priority_score}
            </span>
            <span className="font-mono text-xs font-semibold text-slate-900 truncate">
              {incident.id}
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-medium ${INCIDENT_STATUS_BADGE[incident.status]}`}
            >
              {INCIDENT_STATUS_LABEL[incident.status]}
            </span>
          </div>

          {incident.status !== 'RESOLVED' && (
            <button
              type="button"
              disabled={busyKey === 'resolve'}
              onClick={() =>
                void runAction('resolve', () =>
                  api.resolveIncident(incident.id, coordinatorName, 'Resolved by coordinator'),
                )
              }
              className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 transition-colors disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Resolve
            </button>
          )}
        </div>

        <p className="text-xs font-medium text-slate-900 leading-relaxed">{incident.summary}</p>

        {/* Inspector Sub-Tabs */}
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-slate-100 rounded-md text-[11px]">
          <button
            type="button"
            onClick={() => setTab('dispatch')}
            className={`py-1 rounded font-medium transition-all ${
              tab === 'dispatch' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dispatch
          </button>
          <button
            type="button"
            onClick={() => setTab('location')}
            className={`py-1 rounded font-medium transition-all ${
              tab === 'location' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Location & Score
          </button>
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`py-1 rounded font-medium transition-all ${
              tab === 'reports' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Reports ({incident.reports.length})
          </button>
        </div>
      </div>

      {/* Inspector Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        {tab === 'dispatch' && (
          <>
            {/* Key Facts Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200/70">
                <div className="text-[10px] font-medium text-slate-500 uppercase">Location</div>
                <div className="mt-0.5 font-medium text-slate-900 truncate">
                  {incident.ward || incident.location_text || 'Unlocated'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {LOCATION_CONFIDENCE_LABEL[incident.location_confidence]}
                </div>
              </div>
              <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200/70">
                <div className="text-[10px] font-medium text-slate-500 uppercase">Affected</div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900">
                  {incident.affected_count_known ? `${incident.affected_count} people` : 'Unknown'}
                </div>
                <div className="text-[10px] text-slate-500 capitalize truncate">
                  {incident.needs.map((n) => n.replace('_', ' ')).join(', ') || 'Needs review'}
                </div>
              </div>
            </div>

            {(incident.life_threat || incident.hazard_indicators.length > 0) && (
              <div className="flex flex-wrap gap-1.5">
                {incident.life_threat && (
                  <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20 text-[11px] font-medium">
                    Life-Threat Locked (P1)
                  </span>
                )}
                {incident.hazard_indicators.map((hz) => (
                  <span
                    key={hz}
                    className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 text-[11px] capitalize"
                  >
                    {hz.replace('_', ' ')}
                  </span>
                ))}
              </div>
            )}

            {/* Duplicate Warning */}
            {incident.flags.includes('DUPLICATE_PENDING') && onOpenDuplicates && (
              <div className="p-2.5 rounded-md bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-2 text-xs">
                <span className="text-indigo-900 font-medium inline-flex items-center gap-1.5">
                  <GitMerge className="w-3.5 h-3.5" />
                  Possible duplicate flagged
                </span>
                <button
                  type="button"
                  onClick={onOpenDuplicates}
                  className="px-2 py-1 rounded bg-indigo-600 text-white text-[11px] font-medium hover:bg-indigo-500"
                >
                  Review
                </button>
              </div>
            )}

            {/* Unlocated Prompt */}
            {incident.location_confidence === 'UNCLEAR' && incident.status !== 'RESOLVED' && (
              <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-xs">
                <span className="text-amber-900 font-medium">Needs coordinates before unit matching</span>
                <button
                  type="button"
                  onClick={() => onStartMapPick(incident.id)}
                  className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 inline-flex items-center gap-1 shrink-0"
                >
                  <Crosshair className="w-3 h-3" />
                  Pin on Map
                </button>
              </div>
            )}

            {/* Assignments */}
            {incident.assignments.length > 0 ? (
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Unit Assignments
                </div>
                {incident.assignments.map((asg) => (
                  <div
                    key={asg.id}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50/60 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">
                          {asg.resource_name || asg.resource_id}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {asg.resource_type ? RESOURCE_TYPE_LABEL[asg.resource_type] : 'Unit'} · Cap{' '}
                          {asg.resource_capacity ?? '—'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold ${
                          asg.status === 'APPROVED'
                            ? 'bg-blue-50 text-blue-700'
                            : asg.status === 'RECOMMENDED'
                              ? 'bg-amber-50 text-amber-800'
                              : asg.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {asg.status}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-700 leading-relaxed">{asg.rationale}</p>

                    {asg.status === 'RECOMMENDED' && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busyKey === `app-${asg.id}`}
                          onClick={() =>
                            void runAction(`app-${asg.id}`, () =>
                              api.approveAssignment(asg.id, coordinatorName, true),
                            )
                          }
                          className="flex-1 py-1.5 px-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium inline-flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve & Dispatch
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `rej-${asg.id}`}
                          onClick={() =>
                            void runAction(`rej-${asg.id}`, () =>
                              api.rejectAssignment(asg.id, coordinatorName),
                            )
                          }
                          className="py-1.5 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    )}

                    {asg.status === 'APPROVED' && (
                      <div className="space-y-2 pt-1">
                        {asg.briefing_script && (
                          <div className="p-2 rounded bg-white border border-slate-200 text-[11px] text-slate-700 space-y-1.5">
                            <div className="font-semibold text-slate-900">Field Briefing</div>
                            <p className="leading-relaxed">{asg.briefing_script}</p>
                            {asg.briefing_audio_url ? (
                              <audio controls className="w-full h-8" src={asg.briefing_audio_url} />
                            ) : (
                              <SpeechPlayer text={asg.briefing_script} compact label="Read Briefing" />
                            )}
                          </div>
                        )}
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            disabled={busyKey === `comp-${asg.id}`}
                            onClick={() =>
                              void runAction(`comp-${asg.id}`, () =>
                                api.completeAssignment(asg.id, coordinatorName),
                              )
                            }
                            className="flex-1 py-1.5 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
                          >
                            Mark Mission Complete
                          </button>
                          {onOpenFieldView && (
                            <button
                              type="button"
                              onClick={onOpenFieldView}
                              className="py-1.5 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium"
                            >
                              Field View
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3.5 rounded-lg border border-dashed border-slate-300 bg-slate-50/50 text-center space-y-2">
                {incident.flags.includes('UNFULFILLED_NEED') ? (
                  <>
                    <div className="text-xs font-semibold text-red-700 flex items-center justify-center gap-1.5">
                      <AlertTriangle className="w-4 h-4" />
                      No free matching unit available
                    </div>
                    {incident.unfulfilled_reason && (
                      <p className="text-[11px] text-slate-600">{incident.unfulfilled_reason}</p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-600">No unit assigned yet.</p>
                )}
                {onRunMatching && incident.status !== 'RESOLVED' && (
                  <button
                    type="button"
                    onClick={() => void onRunMatching()}
                    className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Match Units
                  </button>
                )}
              </div>
            )}

            {/* Preemption Suggestions */}
            {relatedSuggestions.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-amber-800 uppercase tracking-wider">
                  Reassignment Option
                </div>
                {relatedSuggestions.map((sug) => (
                  <div
                    key={sug.id}
                    className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2 text-xs"
                  >
                    <p className="text-amber-950 leading-relaxed">{sug.trade_off_summary}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyKey === `sug-app-${sug.id}`}
                        onClick={() =>
                          void runAction(`sug-app-${sug.id}`, () =>
                            api.approveReassignment(sug.id, coordinatorName),
                          )
                        }
                        className="flex-1 py-1.5 rounded bg-amber-700 hover:bg-amber-600 text-white font-medium disabled:opacity-50"
                      >
                        Approve Preemption
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `sug-rej-${sug.id}`}
                        onClick={() =>
                          void runAction(`sug-rej-${sug.id}`, () =>
                            api.rejectReassignment(sug.id, coordinatorName),
                          )
                        }
                        className="px-3 py-1.5 rounded border border-amber-300 bg-white text-amber-900 font-medium"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'location' && (
          <>
            {/* Location & Pinning */}
            <div className="p-3 rounded-lg border border-slate-200 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">Coordinates & Gazetteer</span>
                <button
                  type="button"
                  onClick={() => onStartMapPick(incident.id)}
                  className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  <MapPin className="w-3 h-3" />
                  Pin on Map
                </button>
              </div>
              <div className="text-[11px] font-mono text-slate-600">
                {incident.lat !== null && incident.lng !== null
                  ? `${incident.lat.toFixed(5)}, ${incident.lng.toFixed(5)} (${incident.location_confidence})`
                  : 'No coordinates assigned'}
              </div>
              <div className="flex gap-1.5">
                <select
                  value={selectedGazetteerId}
                  onChange={(e) => setSelectedGazetteerId(e.target.value)}
                  className="flex-1 px-2 py-1.5 border border-slate-300 rounded text-xs bg-white"
                >
                  <option value="">Select known landmark...</option>
                  {gazetteer.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.ward})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedGazetteerId || busyKey === 'gaz'}
                  onClick={() => void handleAssignGazetteer()}
                  className="px-2.5 py-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium disabled:opacity-50"
                >
                  Apply
                </button>
              </div>
            </div>

            {/* Priority Score Breakdown */}
            <div className="p-3 rounded-lg border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">Priority Breakdown</span>
                <span className="font-mono font-bold text-slate-900">
                  {incident.priority_breakdown.total_score} pts
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {incident.priority_breakdown.components.map((comp, idx) => (
                  <div key={`${comp.rule}-${idx}`} className="py-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-slate-700">{comp.label}</span>
                    <span className="font-mono font-semibold text-slate-900">+{comp.points}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Merge History */}
            {incident.merge_history.length > 0 && (
              <div className="p-3 rounded-lg border border-slate-200 space-y-2 text-xs">
                <div className="font-semibold text-slate-900">Merged Incidents</div>
                {incident.merge_history.map((m) => (
                  <div
                    key={m.candidate_id}
                    className="flex items-center justify-between text-[11px] bg-slate-50 px-2.5 py-1.5 rounded"
                  >
                    <span className="font-mono text-slate-700">
                      {m.secondary_id} · {formatShortTime(m.merged_at)}
                    </span>
                    <button
                      type="button"
                      disabled={busyKey === `unmerge-${m.secondary_id}`}
                      onClick={() =>
                        void runAction(`unmerge-${m.secondary_id}`, () =>
                          api.unmergeIncident(incident.id, m.secondary_id, coordinatorName),
                        )
                      }
                      className="text-blue-700 hover:underline inline-flex items-center gap-1 font-medium"
                    >
                      <Undo2 className="w-3 h-3" />
                      Unmerge
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'reports' && (
          <div className="space-y-3">
            {incident.reports.map((rep) => (
              <div key={rep.id} className="p-3 rounded-lg border border-slate-200 space-y-2 text-xs">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 capitalize">
                    {rep.channel === 'image' ? (
                      <ImageIcon className="w-3.5 h-3.5 text-blue-600" />
                    ) : rep.channel === 'voice' ? (
                      <FileAudio className="w-3.5 h-3.5 text-indigo-600" />
                    ) : (
                      <MessageSquareText className="w-3.5 h-3.5 text-slate-600" />
                    )}
                    {rep.channel} · {rep.source_name || 'Field report'}
                  </span>
                  <span className="font-mono">{formatShortTime(rep.received_at)}</span>
                </div>

                {rep.raw_text && <p className="text-slate-800 leading-relaxed">{rep.raw_text}</p>}

                {rep.media_url && rep.channel === 'image' && (
                  <img
                    src={rep.media_url}
                    alt="Field report"
                    className="w-full max-h-44 object-cover rounded border border-slate-200"
                  />
                )}

                {rep.media_url && rep.channel === 'voice' && <VoiceReportAudio src={rep.media_url} />}

                {rep.transcript && (
                  <div className="p-2 rounded bg-slate-50 border border-slate-200/70 text-[11px] text-slate-700">
                    <span className="font-semibold text-slate-900">Transcript: </span>
                    {rep.transcript}
                  </div>
                )}

                {rep.status === 'NEEDS_MANUAL_REVIEW' && (
                  <ManualReviewForm
                    report={rep}
                    gazetteer={gazetteer}
                    coordinatorName={coordinatorName}
                    onSaved={onRefresh}
                    onError={onError}
                  />
                )}
              </div>
            ))}

            {incident.urgency_evidence.length > 0 && (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                <div className="font-semibold text-slate-900">Extracted Evidence</div>
                {incident.urgency_evidence.map((ev, i) => (
                  <div key={i} className="text-[11px] text-slate-700">
                    <span className="font-mono text-slate-500">{ev.field}:</span> &ldquo;{ev.quote}&rdquo;
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
