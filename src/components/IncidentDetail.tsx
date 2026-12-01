import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crosshair,
  FileAudio,
  Image as ImageIcon,
  MapPin,
  Undo2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  GazetteerEntry,
  IncidentItem,
  ReassignmentSuggestionItem,
  ReportItem,
} from '../types';
import { SpeechPlayer } from './SpeechPlayer';

function VoiceReportAudio({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [speed, setSpeed] = useState<number>(1.0);

  const changeSpeed = (rate: number) => {
    setSpeed(rate);
    if (audioRef.current) {
      audioRef.current.playbackRate = rate;
    }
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
          className="w-full h-9"
          src={src}
        />
      </div>
      <div className="flex items-center justify-end gap-1 text-[11px] font-mono text-slate-600">
        <span>Audio speed:</span>
        {[0.85, 1.0, 1.25].map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => changeSpeed(r)}
            className={`px-1.5 py-0.5 rounded border ${
              speed === r
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {r === 1.0 ? '1x' : `${r}x`}
          </button>
        ))}
      </div>
    </div>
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
    <form onSubmit={handleSubmit} className="mt-3 p-3 bg-amber-50/70 border border-amber-200 rounded-md space-y-2.5 text-xs">
      <div className="font-semibold text-amber-900">
        Manual Fallback Entry ({report.channel === 'voice' ? 'Audio Transcription Unavailable' : 'Manual Review Required'})
      </div>
      {report.channel === 'voice' && (
        <div>
          <label className="block text-slate-700 mb-1">Transcript / Spoken Content</label>
          <textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={2}
            placeholder="Type what you hear in the audio recording..."
            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
          />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-slate-700 mb-1">Ward (Gazetteer)</label>
          <select
            value={ward}
            onChange={(e) => setWard(e.target.value)}
            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
          >
            <option value="">Leave unclear</option>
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
            placeholder="Unknown"
            className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-xs"
          />
        </div>
      </div>
      <div>
        <span className="block text-slate-700 mb-1">Needs</span>
        <div className="flex flex-wrap gap-1.5">
          {['rescue', 'drinking_water', 'medical', 'food', 'shelter', 'evacuation'].map((nd) => (
            <button
              key={nd}
              type="button"
              onClick={() => toggleNeed(nd)}
              className={`px-2 py-1 rounded border text-[11px] whitespace-nowrap ${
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
      <div className="flex items-center justify-between gap-2 pt-1">
        <label className="inline-flex items-center gap-1.5 text-slate-800">
          <input
            type="checkbox"
            checked={lifeThreat}
            onChange={(e) => setLifeThreat(e.target.checked)}
          />
          <span>Confirmed Life Threat (P1)</span>
        </label>
        <button
          type="submit"
          disabled={busy}
          className="px-3 py-1.5 bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {busy ? 'Saving...' : 'Save Annotation'}
        </button>
      </div>
      <div>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional visual/coordinator observation note..."
          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
        />
      </div>
    </form>
  );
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
  const [selectedGazId, setSelectedGazId] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [brokenImgs, setBrokenImgs] = useState<Record<string, boolean>>({});

  if (!incident) {
    return (
      <div className="h-full bg-white border border-slate-200 rounded-lg flex items-center justify-center p-8 text-center">
        <div className="max-w-xs space-y-2">
          <div className="text-sm font-semibold text-slate-900">Select an Incident</div>
          <p className="text-xs text-slate-500">
            Choose any incident from the priority queue or map to inspect source reports, evidence quotes, priority scoring, and dispatch recommendations.
          </p>
        </div>
      </div>
    );
  }

  const relatedSuggestions = suggestions.filter(
    (s) => s.target_incident_id === incident.id && s.status === 'PENDING',
  );

  const handleAssignGazetteer = async () => {
    const entry = gazetteer.find((g) => g.id === selectedGazId);
    if (!entry) return;
    setBusyId('loc');
    try {
      await api.updateIncidentLocation(incident.id, {
        lat: entry.lat,
        lng: entry.lng,
        ward: entry.ward,
        landmark: entry.name,
        location_text: entry.name,
        coordinator_name: coordinatorName,
      });
      setSelectedGazId('');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update location');
    } finally {
      setBusyId(null);
    }
  };

  const handleAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusyId(key);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span
              className={`font-mono font-bold ${
                incident.priority_tier === 'P1-CRITICAL'
                  ? 'text-red-700'
                  : incident.priority_tier === 'P2-HIGH'
                    ? 'text-amber-700'
                    : 'text-slate-800'
              }`}
            >
              {incident.priority_tier}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-mono tabular-nums text-slate-700">Score {incident.priority_score}</span>
            <span className="text-slate-400">·</span>
            <span className="font-mono text-slate-500 truncate">{incident.id}</span>
          </div>
          {incident.status !== 'RESOLVED' && (
            <button
              type="button"
              disabled={busyId === 'resolve'}
              onClick={() => handleAction('resolve', () => api.resolveIncident(incident.id, coordinatorName))}
              className="px-2.5 py-1 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              Mark Resolved
            </button>
          )}
        </div>
        <h2 className="mt-1.5 text-sm font-semibold text-slate-900 leading-snug">{incident.summary}</h2>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          <span>{incident.ward || 'Ward unknown'}</span>
          <span aria-hidden="true">·</span>
          <span>{incident.location_text || 'No location text'}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {incident.affected_count_known ? `${incident.affected_count} affected` : 'Count unknown'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{incident.status}</span>
        </div>
        {incident.flags.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-mono">
            {incident.flags.map((flag) => (
              <span
                key={flag}
                className={
                  flag === 'UNFULFILLED_NEED'
                    ? 'text-red-700 font-semibold'
                    : flag === 'LOCATION_UNCLEAR' || flag === 'NEEDS_MANUAL_REVIEW'
                      ? 'text-amber-700 font-semibold'
                      : 'text-slate-600'
                }
              >
                [{flag}]
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Plain-English Next Action Strip */}
      {incident.status !== 'RESOLVED' && (
        <div className="px-4 py-2 bg-blue-50/70 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          {incident.location_confidence === 'UNCLEAR' ? (
            <>
              <span className="text-slate-800">
                <strong className="text-amber-800">Held off map:</strong> Assign a gazetteer landmark or click on the map below so units can be matched.
              </span>
              <button
                type="button"
                onClick={() => onStartMapPick(incident.id)}
                className="px-2.5 py-1 bg-white border border-blue-300 text-blue-800 rounded font-medium hover:bg-blue-100 whitespace-nowrap shrink-0"
              >
                Pick on Map
              </button>
            </>
          ) : incident.flags.includes('DUPLICATE_PENDING') && onOpenDuplicates ? (
            <>
              <span className="text-slate-800">
                <strong className="text-blue-800">Possible duplicate:</strong> Compare with matching report before dispatching separately.
              </span>
              <button
                type="button"
                onClick={onOpenDuplicates}
                className="px-2.5 py-1 bg-white border border-blue-300 text-blue-800 rounded font-medium hover:bg-blue-100 whitespace-nowrap shrink-0"
              >
                Compare Duplicate
              </button>
            </>
          ) : incident.assignments.some((a) => a.status === 'RECOMMENDED') ? (
            <span className="text-slate-800">
              <strong className="text-blue-800">Awaiting your approval:</strong> Review the recommended unit below and click <strong>Approve &amp; Dispatch</strong>.
            </span>
          ) : incident.assignments.some((a) => a.status === 'APPROVED') && onOpenFieldView ? (
            <>
              <span className="text-slate-800">
                <strong className="text-emerald-800">Unit dispatched:</strong> Field team can now view instructions &amp; audio briefing.
              </span>
              <button
                type="button"
                onClick={onOpenFieldView}
                className="px-2.5 py-1 bg-white border border-emerald-300 text-emerald-800 rounded font-medium hover:bg-emerald-50 whitespace-nowrap shrink-0"
              >
                Open Field View
              </button>
            </>
          ) : onRunMatching ? (
            <>
              <span className="text-slate-800">
                <strong className="text-slate-900">Ready for unit matching:</strong> Location verified — match an available boat, tanker, or medical team.
              </span>
              <button
                type="button"
                disabled={busyId === 'match-inline'}
                onClick={() => handleAction('match-inline', onRunMatching)}
                className="px-2.5 py-1 bg-slate-900 text-white rounded font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {busyId === 'match-inline' ? 'Matching...' : 'Match Resources'}
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
        {/* Unfulfilled Need Alert inside detail */}
        {incident.unfulfilled_reason && (
          <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-900">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>UNFULFILLED RESOURCE NEED</span>
            </div>
            <p className="mt-1 text-red-800">
              {incident.unfulfilled_reason}. Incident remains pinned at top — not silently queued.
            </p>
          </div>
        )}

        {/* Preemption Reassignment Suggestions */}
        {relatedSuggestions.map((sug) => (
          <div key={sug.id} className="p-4 bg-amber-50/90 text-xs space-y-2">
            <div className="font-semibold text-amber-900">Coordinator Preemption Suggestion</div>
            <p className="text-amber-800 leading-relaxed">{sug.trade_off_summary}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyId === sug.id}
                onClick={() => handleAction(sug.id, () => api.approveReassignment(sug.id, coordinatorName))}
                className="px-3 py-1.5 bg-slate-900 text-white rounded hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Approve Reassignment
              </button>
              <button
                type="button"
                disabled={busyId === sug.id}
                onClick={() => handleAction(sug.id, () => api.rejectReassignment(sug.id, coordinatorName))}
                className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                Keep Current Allocation
              </button>
            </div>
          </div>
        ))}

        {/* Location Verification Controls if UNCLEAR or editable */}
        <div className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">Location Verification</span>
            <span className="text-[11px] font-mono text-slate-500">
              {incident.location_confidence}
              {incident.lat !== null && incident.lng !== null
                ? ` (${incident.lat.toFixed(4)}, ${incident.lng.toFixed(4)})`
                : ' (unplotted)'}
            </span>
          </div>
          {incident.location_confidence === 'UNCLEAR' && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <select
                  value={selectedGazId}
                  onChange={(e) => setSelectedGazId(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="">Assign from district gazetteer...</option>
                  {gazetteer.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.ward})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedGazId || busyId === 'loc'}
                  onClick={handleAssignGazetteer}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <MapPin className="w-3.5 h-3.5 inline mr-1" />
                  Set
                </button>
              </div>
              <button
                type="button"
                onClick={() => onStartMapPick(incident.id)}
                className="w-full py-1.5 px-3 text-xs font-medium border border-slate-300 rounded bg-slate-50 hover:bg-slate-100 text-slate-800 flex items-center justify-center gap-1.5"
              >
                <Crosshair className="w-3.5 h-3.5" />
                Pick Exact Coordinates on Map
              </button>
            </div>
          )}
        </div>

        {/* Dispatch Recommendations & Assignments */}
        <div className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">Dispatch Recommendations &amp; Assignments</span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {incident.assignments.length} record(s)
            </span>
          </div>
          {incident.assignments.length === 0 ? (
            <p className="text-xs text-slate-500">
              No active resource assignment yet. Run &ldquo;Match Resources&rdquo; to allocate available units.
            </p>
          ) : (
            <div className="space-y-2.5">
              {incident.assignments.map((asg) => (
                <div key={asg.id} className="p-3 border border-slate-200 rounded-md bg-slate-50/60 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      {asg.resource_name || asg.resource_id}
                    </span>
                    <span
                      className={`font-mono font-semibold ${
                        asg.status === 'APPROVED'
                          ? 'text-emerald-700'
                          : asg.status === 'RECOMMENDED'
                            ? 'text-blue-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {asg.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{asg.rationale}</p>
                  {asg.assumptions.length > 0 && (
                    <div className="text-[11px] text-amber-800 space-y-0.5">
                      {asg.assumptions.map((a, idx) => (
                        <div key={idx}>Caveat: {a}</div>
                      ))}
                    </div>
                  )}
                  {asg.status === 'RECOMMENDED' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === asg.id}
                        onClick={() =>
                          handleAction(asg.id, () => api.approveAssignment(asg.id, coordinatorName, true))
                        }
                        className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve &amp; Dispatch
                      </button>
                      <button
                        type="button"
                        disabled={busyId === asg.id}
                        onClick={() => handleAction(asg.id, () => api.rejectAssignment(asg.id, coordinatorName))}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                  {asg.status === 'APPROVED' && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-200/80 text-xs">
                      <div className="text-[11px] text-slate-500 font-mono">
                        Approved by {asg.approved_by}
                        {asg.dispatched_at ? ' · Dispatched' : ''}
                      </div>
                      {asg.briefing_script && (
                        <div className="text-[11px] text-slate-700 bg-white p-2 border border-slate-200 rounded">
                          <span className="font-semibold text-slate-900">Briefing Script: </span>
                          {asg.briefing_script}
                        </div>
                      )}
                      {asg.briefing_audio_url ? (
                        <audio controls preload="metadata" className="w-full h-9" src={asg.briefing_audio_url} />
                      ) : asg.briefing_script ? (
                        <SpeechPlayer
                          text={asg.briefing_script}
                          label="Listen to Briefing"
                          note="Browser speech readout (Nexus TTS offline)"
                          compact
                        />
                      ) : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Deterministic Priority Breakdown */}
        <div className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">Deterministic Priority Breakdown</span>
            <span className="font-mono tabular-nums font-bold text-slate-900">
              Total {incident.priority_score} pts
            </span>
          </div>
          <div className="border border-slate-200 rounded overflow-hidden">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-200">
                {(incident.priority_breakdown?.components || []).map((c, idx) => (
                  <tr key={idx} className="bg-white">
                    <td className="px-3 py-1.5 text-slate-700">{c.label}</td>
                    <td className="px-3 py-1.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      +{c.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Source Reports & Multimodal Evidence */}
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">
              Source Reports ({incident.reports.length})
            </span>
            <span className="text-[11px] text-slate-500">
              Needs: {(incident.needs || []).join(', ') || 'none'}
            </span>
          </div>
          {incident.reports.map((rep) => (
            <div key={rep.id} className="p-3 border border-slate-200 rounded-md space-y-2 text-xs">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-mono font-semibold text-slate-700">
                  {rep.id} · {rep.channel.toUpperCase()}
                </span>
                <span>
                  {rep.source_name || 'Unknown'}
                  {rep.source_contact ? ` (${rep.source_contact})` : ''}
                </span>
              </div>
              {rep.raw_text && <p className="text-slate-800 leading-relaxed">{rep.raw_text}</p>}

              {rep.channel === 'image' && rep.media_url && (
                <div className="space-y-1.5">
                  {!brokenImgs[rep.id] ? (
                    <img
                      src={rep.media_url}
                      alt={`Flood report ${rep.id}`}
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenImgs((prev) => ({ ...prev, [rep.id]: true }))}
                      className="w-full max-h-48 object-cover rounded border border-slate-200"
                    />
                  ) : (
                    <div className="h-32 rounded border border-slate-200 bg-slate-100 flex flex-col items-center justify-center text-slate-500 gap-1">
                      <ImageIcon className="w-5 h-5" />
                      <span>Image unavailable ({rep.media_url})</span>
                    </div>
                  )}
                  {rep.vision_observations && (
                    <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono text-slate-700">
                      Vision: {String((rep.vision_observations as Record<string, unknown>).scene_description || 'unknown')}
                    </div>
                  )}
                </div>
              )}

              {rep.channel === 'voice' && (
                <div className="space-y-2">
                  {rep.media_url && <VoiceReportAudio src={rep.media_url} />}
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs text-slate-800 space-y-2">
                    <div>
                      <span className="font-semibold text-slate-600">Transcript: </span>
                      {rep.transcript || <span className="italic text-amber-700">No transcript available yet.</span>}
                    </div>
                    {rep.transcript && (
                      <SpeechPlayer text={rep.transcript} label="Read Transcript Aloud" compact />
                    )}
                  </div>
                </div>
              )}

              {(rep.status === 'NEEDS_MANUAL_REVIEW' ||
                incident.flags.includes('TRANSCRIPTION_UNAVAILABLE') ||
                incident.flags.includes('VISION_UNAVAILABLE')) && (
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

          {/* Verbatim Evidence Quotes */}
          {incident.urgency_evidence.length > 0 && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-900">Verbatim Evidence Quotes</div>
              <ul className="space-y-1 text-xs text-slate-700">
                {incident.urgency_evidence.slice(0, 6).map((ev, idx) => (
                  <li key={idx} className="text-[11px] bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200/80">
                    <span className="font-mono text-slate-500">{ev.field}:</span> &ldquo;{ev.quote}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Unmerge History */}
          {incident.merge_history.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">Merged Reports History</div>
              {incident.merge_history.map((mh) => (
                <div
                  key={mh.candidate_id}
                  className="flex items-center justify-between gap-2 text-xs p-2 bg-slate-50 border border-slate-200 rounded"
                >
                  <span className="font-mono text-slate-600 truncate">Merged {mh.secondary_id}</span>
                  <button
                    type="button"
                    disabled={busyId === mh.secondary_id}
                    onClick={() =>
                      handleAction(mh.secondary_id, () =>
                        api.unmergeIncident(incident.id, mh.secondary_id, coordinatorName),
                      )
                    }
                    className="px-2 py-1 text-[11px] border border-slate-300 bg-white rounded hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Undo2 className="w-3 h-3" />
                    Unmerge
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
