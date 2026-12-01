import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Play,
  Radio,
  ShieldCheck,
  SkipForward,
  Zap,
} from 'lucide-react';
import type { DuplicateCandidateItem, IncidentItem, ResourceItem } from '../types';

export interface ActivityEvent {
  id: string;
  timestamp: string;
  headline: string;
  detail: string;
  incidentId?: string | null;
}

interface WorkflowGuideProps {
  incidents: IncidentItem[];
  duplicates: DuplicateCandidateItem[];
  resources: ResourceItem[];
  demoProgress: { ingested: number; total: number } | null;
  busyAction: string | null;
  replaying: boolean;
  guideOpen: boolean;
  onToggleGuide: () => void;
  lastEvent: ActivityEvent | null;
  onStepReport: () => void;
  onToggleReplay: () => void;
  onOpenInject: () => void;
  onFocusNextUnlocated: () => void;
  onOpenDuplicates: () => void;
  onRunMatching: () => void;
  onFocusNextRecommended: () => void;
  onSelectIncident: (id: string) => void;
  onOpenFieldView: () => void;
}

export function WorkflowGuide({
  incidents,
  duplicates,
  resources,
  demoProgress,
  busyAction,
  replaying,
  guideOpen,
  onToggleGuide,
  lastEvent,
  onStepReport,
  onToggleReplay,
  onOpenInject,
  onFocusNextUnlocated,
  onOpenDuplicates,
  onRunMatching,
  onFocusNextRecommended,
  onSelectIncident,
  onOpenFieldView,
}: WorkflowGuideProps) {
  const activeIncidents = incidents.filter((i) => i.status !== 'RESOLVED');
  const unlocatedIncidents = activeIncidents.filter(
    (i) => i.location_confidence === 'UNCLEAR' || i.lat === null || i.lng === null,
  );
  const pendingDuplicates = duplicates.filter((d) => d.status === 'PENDING');
  const waitingForMatch = activeIncidents.filter(
    (i) =>
      i.location_confidence !== 'UNCLEAR' &&
      i.lat !== null &&
      i.lng !== null &&
      i.assignments.filter((a) => a.status === 'RECOMMENDED' || a.status === 'APPROVED').length === 0,
  );
  const recommendedAssignmentsCount = activeIncidents.reduce(
    (acc, inc) => acc + inc.assignments.filter((a) => a.status === 'RECOMMENDED').length,
    0,
  );
  const approvedAssignmentsCount = activeIncidents.reduce(
    (acc, inc) => acc + inc.assignments.filter((a) => a.status === 'APPROVED').length,
    0,
  );
  const availableResourcesCount = resources.filter((r) => r.status === 'AVAILABLE').length;

  // Determine the most useful interactive next step from live state
  let currentStage = 1;
  let statusSummary =
    'Start by bringing reports into the control room: step through the storm feed one report at a time, or submit a sample text, flood photo, or voice call.';
  let nextActionLabel = 'Step +1 Report';
  let onNextAction = onStepReport;

  if (recommendedAssignmentsCount > 0) {
    currentStage = 4;
    statusSummary = `${recommendedAssignmentsCount} unit assignment${recommendedAssignmentsCount > 1 ? 's' : ''} recommended. Coordinator approval is required before any field team is dispatched.`;
    nextActionLabel = 'Review Pending Dispatch';
    onNextAction = onFocusNextRecommended;
  } else if (waitingForMatch.length > 0 && availableResourcesCount > 0) {
    currentStage = 3;
    statusSummary = `${waitingForMatch.length} verified incident${waitingForMatch.length > 1 ? 's' : ''} need units and ${availableResourcesCount} fleet unit${availableResourcesCount > 1 ? 's are' : ' is'} free. Run matching to generate dispatch plans.`;
    nextActionLabel = busyAction === 'match' ? 'Matching...' : 'Match Resources Now';
    onNextAction = onRunMatching;
  } else if (unlocatedIncidents.length > 0) {
    currentStage = 2;
    statusSummary = `${unlocatedIncidents.length} incident${unlocatedIncidents.length > 1 ? 's lack' : ' lacks'} verified coordinates and ${unlocatedIncidents.length > 1 ? 'are' : 'is'} held in the Unlocated Tray (never guessed on the map).`;
    nextActionLabel = 'Pin Next Unlocated';
    onNextAction = onFocusNextUnlocated;
  } else if (pendingDuplicates.length > 0) {
    currentStage = 2;
    statusSummary = `${pendingDuplicates.length} possible duplicate report pair${pendingDuplicates.length > 1 ? 's' : ''} detected. Compare side-by-side before merging.`;
    nextActionLabel = 'Review Duplicates';
    onNextAction = onOpenDuplicates;
  } else if (activeIncidents.length <= 1 && (!demoProgress || demoProgress.ingested < demoProgress.total)) {
    currentStage = 1;
    statusSummary =
      'Only the baseline drill dispatch is loaded. Click "Step +1 Report" to watch multimodal reports arrive live, or try a sample Photo / Voice report.';
    nextActionLabel = busyAction === 'step' ? 'Ingesting...' : 'Step +1 Report';
    onNextAction = onStepReport;
  } else if (approvedAssignmentsCount > 0) {
    currentStage = 5;
    statusSummary = `${approvedAssignmentsCount} approved dispatch${approvedAssignmentsCount > 1 ? 'es are' : ' is'} active with field units. Open Field View to see team instructions and spoken briefings.`;
    nextActionLabel = 'Open Field View';
    onNextAction = onOpenFieldView;
  }

  const steps = [
    {
      num: 1,
      title: 'Receive Reports',
      metric:
        demoProgress && demoProgress.total > 0
          ? `${demoProgress.ingested}/${demoProgress.total} feed`
          : `${activeIncidents.length} active`,
      onClick: onOpenInject,
      hint: 'Text, photo & voice intake',
    },
    {
      num: 2,
      title: 'Pin & Deduplicate',
      metric: `${unlocatedIncidents.length} unlocated · ${pendingDuplicates.length} dup`,
      onClick: unlocatedIncidents.length > 0 ? onFocusNextUnlocated : onOpenDuplicates,
      hint: 'Verify unclear sites & merges',
    },
    {
      num: 3,
      title: 'Match Units',
      metric: `${waitingForMatch.length} waiting · ${availableResourcesCount} free`,
      onClick: onRunMatching,
      hint: 'Assign nearest boat/tanker/med',
    },
    {
      num: 4,
      title: 'Approve Dispatch',
      metric: `${recommendedAssignmentsCount} pending`,
      onClick: onFocusNextRecommended,
      hint: 'Human-in-the-loop safety gate',
    },
    {
      num: 5,
      title: 'Field Briefing',
      metric: `${approvedAssignmentsCount} active`,
      onClick: onOpenFieldView,
      hint: 'Team assignments & audio',
    },
  ];

  return (
    <section
      aria-label="Interactive Operations Workflow"
      className="bg-slate-50/70 border-b border-slate-200 px-6 py-2 space-y-2"
    >
      {/* Single Compact Row: 5-Stage Pipeline + Next Action + How It Works */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto flex-1">
          {steps.map((step, index) => {
            const isCurrent = step.num === currentStage;
            const isPast = step.num < currentStage;
            return (
              <div key={step.num} className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={step.onClick}
                  title={step.hint}
                  className={`px-2.5 py-1 rounded border text-left transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? 'bg-slate-900 text-white border-slate-900'
                      : isPast
                        ? 'bg-emerald-50 text-slate-900 border-emerald-200 hover:bg-emerald-100/80'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded text-[10px] font-mono font-bold inline-flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? 'bg-white text-slate-900'
                        : isPast
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isPast ? <CheckCircle2 className="w-3 h-3" /> : step.num}
                  </span>
                  <span className="text-[11px] font-semibold">{step.title}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums ${
                      isCurrent ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {step.metric}
                  </span>
                </button>
                {index < steps.length - 1 && (
                  <ArrowRight className="w-3 h-3 text-slate-300 shrink-0 hidden md:block" />
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={onNextAction}
            className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>Next: {nextActionLabel}</span>
            <ArrowRight className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onToggleGuide}
            aria-expanded={guideOpen}
            className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 bg-white text-slate-800 rounded hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <HelpCircle className="w-3 h-3 text-blue-700" />
            <span>How It Works</span>
            {guideOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Crisp 1-line Contextual Status & Latest Event */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
        <Radio className="w-3.5 h-3.5 text-blue-700 shrink-0" />
        <span className="text-slate-700">{statusSummary}</span>
        {lastEvent && (
          <span className="text-slate-500">
            · <strong className="text-slate-800">Latest ({lastEvent.timestamp}):</strong> {lastEvent.headline}
            {lastEvent.incidentId && (
              <button
                type="button"
                onClick={() => onSelectIncident(lastEvent.incidentId!)}
                className="ml-1.5 text-blue-700 font-mono underline hover:text-blue-900"
              >
                Inspect {lastEvent.incidentId}
              </button>
            )}
          </span>
        )}
      </div>

      {/* Expandable Interactive Walkthrough Panel */}
      {guideOpen && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="space-y-1.5">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <SkipForward className="w-3.5 h-3.5 text-blue-700" />
              <span>1. Try Live Report Intake</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Incoming WhatsApp/SMS texts, flood photos, and voice calls are normalized into structured incident
              records and scored deterministically.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={busyAction === 'step'}
                onClick={onStepReport}
                className="px-2.5 py-1 bg-white border border-slate-300 rounded font-medium text-slate-800 hover:bg-slate-100"
              >
                Step +1 Report
              </button>
              <button
                type="button"
                onClick={onToggleReplay}
                className="px-2.5 py-1 bg-white border border-slate-300 rounded font-medium text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1"
              >
                <Play className="w-3 h-3" />
                {replaying ? 'Pause Stream' : 'Auto-Stream'}
              </button>
              <button
                type="button"
                onClick={onOpenInject}
                className="px-2.5 py-1 bg-white border border-slate-300 rounded font-medium text-slate-800 hover:bg-slate-100"
              >
                Try Sample Photo / Voice
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              <span>2. Why Things Are Flagged</span>
            </div>
            <ul className="text-slate-600 space-y-1 leading-relaxed">
              <li>
                <span className="font-mono font-semibold text-red-700">P1-CRITICAL</span>: Life threats lock at the
                top (+100 base) and raise a sticky red alert if no unit can cover them.
              </li>
              <li>
                <span className="font-mono font-semibold text-amber-700">LOCATION_UNCLEAR</span>: Coordinates are never
                guessed — verify via the District Gazetteer or click on the map.
              </li>
              <li>
                <span className="font-mono font-semibold text-blue-700">DUPLICATE_PENDING</span>: Likely duplicates wait
                in the Duplicates tab for human confirmation before merging.
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-slate-800" />
              <span>3. Human-Approved Dispatch</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              <strong>Match Resources</strong> pairs verified incidents to free boats, water tankers, and medical teams
              without double-booking. Dispatches remain <span className="font-mono">RECOMMENDED</span> until a
              coordinator clicks <strong>Approve &amp; Dispatch</strong>, sending them to <strong>Field View</strong>.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={onRunMatching}
                className="px-2.5 py-1 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
              >
                Match Resources
              </button>
              <button
                type="button"
                onClick={onOpenFieldView}
                className="px-2.5 py-1 bg-white border border-slate-300 rounded font-medium text-blue-700 hover:bg-blue-50"
              >
                Open Field View
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
