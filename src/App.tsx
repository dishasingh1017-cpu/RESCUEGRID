import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Database,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Square,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { AuditTab } from './components/AuditTab';
import { DuplicatesTab } from './components/DuplicatesTab';
import { FieldView } from './components/FieldView';
import { IncidentDetail } from './components/IncidentDetail';
import { IncidentMap } from './components/IncidentMap';
import { InjectReportModal } from './components/InjectReportModal';
import { ResourcesTab } from './components/ResourcesTab';
import { SummaryTab } from './components/SummaryTab';
import { WorkflowGuide, type ActivityEvent } from './components/WorkflowGuide';
import type {
  AuditLogItem,
  DuplicateCandidateItem,
  GazetteerEntry,
  IncidentItem,
  ModelHealthResponse,
  ReassignmentSuggestionItem,
  ResourceItem,
} from './types';

type TabKey = 'operations' | 'duplicates' | 'resources' | 'summary' | 'audit';

export default function App() {
  const [route, setRoute] = useState<string>(() => window.location.pathname);
  const [activeTab, setActiveTab] = useState<TabKey>('operations');

  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateCandidateItem[]>([]);
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [suggestions, setSuggestions] = useState<ReassignmentSuggestionItem[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogItem[]>([]);
  const [gazetteer, setGazetteer] = useState<GazetteerEntry[]>([]);
  const [modelHealth, setModelHealth] = useState<ModelHealthResponse | null>(null);

  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<'ALL' | 'P1-CRITICAL' | 'UNCLEAR' | 'UNFULFILLED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [coordinatorName] = useState('Coordinator');

  const [pickingLocationForId, setPickingLocationForId] = useState<string | null>(null);
  const [injectOpen, setInjectOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const replayTimerRef = useRef<number | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [demoProgress, setDemoProgress] = useState<{ ingested: number; total: number } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showModelDetails, setShowModelDetails] = useState(false);
  const [lastEvent, setLastEvent] = useState<ActivityEvent | null>(null);

  const pushEvent = (headline: string, detail: string, incidentId?: string | null) => {
    setLastEvent({
      id: `${Date.now()}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      headline,
      detail,
      incidentId,
    });
  };

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setRoute(path);
  };

  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [incList, dupList, resList, sugList, audList] = await Promise.all([
        api.getIncidents(),
        api.getDuplicates(),
        api.getResources(),
        api.getReassignmentSuggestions(),
        api.getAuditLog(),
      ]);
      setIncidents(incList);
      setDuplicates(dupList);
      setResources(resList);
      setSuggestions(sugList);
      setAuditEntries(audList);
      setSelectedIncidentId((prev) => {
        if (prev && incList.some((i) => i.id === prev)) return prev;
        return incList[0]?.id || null;
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load operations data');
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    void api.getGazetteer().then(setGazetteer).catch(() => {});
    void api.getModelHealth().then(setModelHealth).catch(() => {});
  }, [refreshAll]);

  useEffect(() => {
    return () => {
      if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    };
  }, []);

  if (route === '/field') {
    return <FieldView onBackToConsole={() => navigate('/')} />;
  }

  const unfulfilledP1 = incidents.filter(
    (inc) =>
      inc.status !== 'RESOLVED' &&
      inc.priority_tier === 'P1-CRITICAL' &&
      inc.flags.includes('UNFULFILLED_NEED'),
  );

  const unavailableModels = (modelHealth?.models || []).filter((m) => !m.available);
  const pendingDuplicatesCount = duplicates.filter((d) => d.status === 'PENDING').length;

  const filteredIncidents = incidents.filter((inc) => {
    if (tierFilter === 'P1-CRITICAL' && inc.priority_tier !== 'P1-CRITICAL') return false;
    if (tierFilter === 'UNCLEAR' && inc.location_confidence !== 'UNCLEAR') return false;
    if (tierFilter === 'UNFULFILLED' && !inc.flags.includes('UNFULFILLED_NEED')) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${inc.id} ${inc.summary} ${inc.ward || ''} ${inc.location_text || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const selectedIncident = incidents.find((i) => i.id === selectedIncidentId) || null;

  const handleLoad40 = async () => {
    setBusyAction('seed');
    setBannerError(null);
    try {
      const res = await api.seedDemoReports();
      if (res.total_demo_reports !== undefined && res.ingested_demo_reports !== undefined) {
        setDemoProgress({ ingested: res.ingested_demo_reports, total: res.total_demo_reports });
      }
      const msg = `Ingested ${res.reports_ingested} reports · ${res.duplicate_candidates_found} duplicate candidates flagged.`;
      setStatusNotice(msg);
      pushEvent(`Loaded ${res.reports_ingested} storm reports`, msg, res.last_incident_id || null);
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Seed failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStepReport = async () => {
    setBusyAction('step');
    setBannerError(null);
    try {
      const res = await api.replayNextReport();
      if (res.total_demo_reports !== undefined && res.ingested_demo_reports !== undefined) {
        setDemoProgress({ ingested: res.ingested_demo_reports, total: res.total_demo_reports });
      }
      await refreshAll();
      if (res.reports_ingested === 0) {
        setStatusNotice('All 40 storm feed reports have already been ingested.');
        pushEvent('Storm feed complete', 'All 40 demo reports ingested.');
      } else {
        setActiveTab('operations');
        if (res.last_incident_id) {
          setSelectedIncidentId(res.last_incident_id);
        }
        const progressText =
          res.total_demo_reports && res.ingested_demo_reports
            ? `Report ${res.ingested_demo_reports}/${res.total_demo_reports}`
            : 'Next report';
        const msg = `${progressText} processed -> ${res.last_incident_id || 'incident updated'}${res.duplicate_candidates_found > 0 ? ` (${res.duplicate_candidates_found} duplicate check)` : ''}.`;
        setStatusNotice(msg);
        pushEvent(`${progressText} arrived`, msg, res.last_incident_id || null);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Step report failed');
    } finally {
      setBusyAction(null);
    }
  };

  const stopReplay = () => {
    if (replayTimerRef.current) {
      window.clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setReplaying(false);
  };

  const handleToggleReplay = () => {
    if (replaying) {
      stopReplay();
      return;
    }
    setReplaying(true);
    const step = async () => {
      try {
        const res = await api.replayNextReport();
        if (res.total_demo_reports !== undefined && res.ingested_demo_reports !== undefined) {
          setDemoProgress({ ingested: res.ingested_demo_reports, total: res.total_demo_reports });
        }
        await refreshAll();
        if (res.reports_ingested === 0) {
          stopReplay();
          setStatusNotice('Live feed replay complete: all 40 reports ingested.');
          pushEvent('Live replay complete', 'All 40 storm reports ingested.');
        } else if (res.last_incident_id) {
          setSelectedIncidentId(res.last_incident_id);
          pushEvent(
            `Live report ${res.ingested_demo_reports || '?'}/${res.total_demo_reports || 40} ingested`,
            `Updated ${res.last_incident_id}`,
            res.last_incident_id,
          );
        }
      } catch (err) {
        stopReplay();
        setBannerError(err instanceof Error ? err.message : 'Replay failed');
      }
    };
    void step();
    replayTimerRef.current = window.setInterval(() => void step(), 1800);
  };

  const handleReset = async () => {
    stopReplay();
    setBusyAction('reset');
    setBannerError(null);
    try {
      await api.resetDemo();
      setSelectedIncidentId(null);
      setTierFilter('ALL');
      setSearchQuery('');
      setDemoProgress(null);
      setLastEvent(null);
      setStatusNotice('Demo database reset to clean initial fleet state.');
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunMatching = async () => {
    setBusyAction('match');
    setBannerError(null);
    try {
      const res = await api.runMatching();
      const msg = `Resource matching finished: ${res.created_assignments.length} recommendation(s) created, ${res.unlocated_skipped.length} unlocated held, ${res.unfulfilled_incidents.length} unfulfilled alert(s).`;
      setStatusNotice(msg);
      pushEvent(
        `Matched ${res.created_assignments.length} unit(s)`,
        msg,
        selectedIncidentId,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Matching failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickMapLocation = async (lat: number, lng: number) => {
    if (!pickingLocationForId) return;
    const pickedId = pickingLocationForId;
    try {
      await api.updateIncidentLocation(pickedId, {
        lat,
        lng,
        location_text: `Coordinator Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        coordinator_name: coordinatorName,
      });
      setPickingLocationForId(null);
      pushEvent(
        `Verified map pin for ${pickedId}`,
        `Coordinates locked at ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        pickedId,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Location pick failed');
    }
  };

  const handleFocusNextUnlocated = () => {
    const next = incidents.find(
      (i) => i.status !== 'RESOLVED' && (i.location_confidence === 'UNCLEAR' || i.lat === null || i.lng === null),
    );
    setActiveTab('operations');
    if (next) {
      setTierFilter('UNCLEAR');
      setSelectedIncidentId(next.id);
      setStatusNotice(`Selected unlocated incident ${next.id}. Assign a Gazetteer landmark or click on the map.`);
    }
  };

  const handleFocusNextRecommended = () => {
    const next = incidents.find(
      (i) => i.status !== 'RESOLVED' && i.assignments.some((a) => a.status === 'RECOMMENDED'),
    );
    setActiveTab('operations');
    setTierFilter('ALL');
    if (next) {
      setSelectedIncidentId(next.id);
      setStatusNotice(`Review dispatch rationale for ${next.id} on the right and click Approve & Dispatch.`);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Global Red Alert Strip — always visible when any P1 unfulfilled incident exists */}
      {unfulfilledP1.length > 0 && (
        <div
          role="alert"
          data-testid="unfulfilled-p1-alert"
          className="sticky top-0 z-40 bg-red-700 text-white px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs shadow-sm"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertOctagon className="w-4 h-4 shrink-0" />
            <span>
              CRITICAL UNFULFILLED P1 ALERT ({unfulfilledP1.length}):
            </span>
            <div className="flex flex-wrap items-center gap-2 font-normal">
              {unfulfilledP1.slice(0, 3).map((inc) => (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => {
                    setActiveTab('operations');
                    setSelectedIncidentId(inc.id);
                  }}
                  className="underline decoration-white/60 hover:decoration-white font-mono text-left"
                >
                  {inc.id} ({inc.ward || inc.location_text || 'Unclear location'}: {inc.unfulfilled_reason})
                </button>
              ))}
            </div>
          </div>
          <span className="font-mono text-[11px] text-red-100 whitespace-nowrap shrink-0">
            NO SILENT QUEUE · COORDINATOR ACTION REQUIRED
          </span>
        </div>
      )}

      {/* Top Bar Contract: Zone 1 Brand — Zone 2 Nav Links — Zone 3 Primary Action */}
      <header className="bg-white border-b border-slate-200 px-6 h-14 flex items-center justify-between gap-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('operations');
            navigate('/');
          }}
          className="text-lg font-display font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          RescueGrid
        </a>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 overflow-x-auto">
          {(
            [
              ['operations', 'Operations'],
              ['duplicates', `Duplicates (${pendingDuplicatesCount})`],
              ['resources', 'Resources'],
              ['summary', 'Summary'],
              ['audit', 'Audit Log'],
            ] as Array<[TabKey, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === key
                  ? 'text-slate-900 border-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
          <a
            href="/field"
            onClick={(e) => {
              e.preventDefault();
              navigate('/field');
            }}
            className="py-1 text-blue-700 hover:underline whitespace-nowrap shrink-0"
          >
            Field View
          </a>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={busyAction === 'match'}
            onClick={() => void handleRunMatching()}
            className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Zap className="w-3.5 h-3.5" />
            {busyAction === 'match' ? 'Matching...' : 'Match Resources'}
          </button>
        </div>
      </header>

      {/* Model Capability Degradation Banner (if any Nexus AI model is unavailable/unconfigured) */}
      {unavailableModels.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 text-xs text-amber-950 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong className="font-semibold">
                  {unavailableModels.length} optional AI service{unavailableModels.length > 1 ? 's are' : ' is'} offline:
                </strong>{' '}
                Deterministic rules, gazetteer lookup, and manual photo/voice review forms handle those steps safely — no AI output is faked.
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowModelDetails((prev) => !prev)}
                className="text-xs font-medium text-amber-900 underline whitespace-nowrap"
              >
                {showModelDetails ? 'Hide Model Details' : `Model Details (${unavailableModels.length}/8)`}
              </button>
              <button
                type="button"
                onClick={() => void api.getModelHealth(true).then(setModelHealth)}
                className="text-xs font-medium text-amber-900 underline whitespace-nowrap"
              >
                Re-probe Models
              </button>
            </div>
          </div>
          {showModelDetails && (
            <div className="pl-6 text-[11px] font-mono text-amber-900">
              Unavailable: {unavailableModels.map((m) => `${m.capability} (${m.model})`).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Workspace Simulation Toolbar & Interactive Workflow Guide (Operations Console) */}
      {activeTab === 'operations' && (
        <>
      <div className="bg-white border-b border-slate-200 px-6 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyAction === 'step' || replaying}
            onClick={() => void handleStepReport()}
            className="px-3 py-1.5 text-xs font-semibold bg-blue-50 border border-blue-300 hover:bg-blue-100 text-blue-900 rounded inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <SkipForward className="w-3.5 h-3.5" />
            {busyAction === 'step' ? 'Stepping...' : 'Step +1 Report'}
          </button>
          <button
            type="button"
            onClick={handleToggleReplay}
            className={`px-3 py-1.5 text-xs font-medium rounded inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border ${
              replaying
                ? 'bg-blue-700 border-blue-700 text-white'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
            }`}
          >
            {replaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {replaying ? 'Stop Live Replay' : 'Replay Reports Live'}
          </button>
          <button
            type="button"
            disabled={busyAction === 'seed'}
            onClick={() => void handleLoad40()}
            className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-900 rounded inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Database className="w-3.5 h-3.5" />
            {busyAction === 'seed' ? 'Loading 40...' : 'Load 40 Demo Reports'}
          </button>
          <button
            type="button"
            onClick={() => setInjectOpen(true)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Inject New Report
          </button>
          <button
            type="button"
            disabled={busyAction === 'reset'}
            onClick={() => void handleReset()}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Demo
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600 font-mono tabular-nums">
          <span>{incidents.filter((i) => i.status !== 'RESOLVED').length} active incidents</span>
          <span aria-hidden="true">·</span>
          <span className="text-red-700 font-semibold">
            {incidents.filter((i) => i.status !== 'RESOLVED' && i.priority_tier === 'P1-CRITICAL').length} P1
          </span>
          <span aria-hidden="true">·</span>
          <span>{resources.filter((r) => r.status === 'AVAILABLE').length}/{resources.length} units free</span>
        </div>
      </div>

      {/* Interactive 5-Step Workflow Guide & Live Activity Explainer */}
      <WorkflowGuide
        incidents={incidents}
        duplicates={duplicates}
        resources={resources}
        demoProgress={demoProgress}
        busyAction={busyAction}
        replaying={replaying}
        guideOpen={guideOpen}
        onToggleGuide={() => setGuideOpen((prev) => !prev)}
        lastEvent={lastEvent}
        onStepReport={() => void handleStepReport()}
        onToggleReplay={handleToggleReplay}
        onOpenInject={() => setInjectOpen(true)}
        onFocusNextUnlocated={handleFocusNextUnlocated}
        onOpenDuplicates={() => setActiveTab('duplicates')}
        onRunMatching={() => void handleRunMatching()}
        onFocusNextRecommended={handleFocusNextRecommended}
        onSelectIncident={(id) => {
          setActiveTab('operations');
          setSelectedIncidentId(id);
        }}
        onOpenFieldView={() => navigate('/field')}
      />
        </>
      )}

      {bannerError && (
        <div className="mx-6 mt-3 px-4 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-800 flex items-center justify-between">
          <span>{bannerError}</span>
          <button type="button" onClick={() => setBannerError(null)} className="underline ml-3">
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="mx-6 mt-3 px-4 py-2 bg-slate-100 border border-slate-200 rounded text-xs text-slate-800 flex items-center justify-between">
          <span>{statusNotice}</span>
          <button type="button" onClick={() => setStatusNotice(null)} className="underline ml-3">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 p-5 max-w-[1600px] w-full mx-auto">
        {activeTab === 'operations' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:h-[calc(100vh-215px)] min-h-[560px]">
            {/* Left: Priority Incident Queue */}
            <section className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
              <div className="p-3 border-b border-slate-200 space-y-2 bg-slate-50/70">
                <div className="flex items-center justify-between">
                  <h1 className="text-xs font-semibold text-slate-900">Priority Incident Queue</h1>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {filteredIncidents.length} shown
                  </span>
                </div>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by ward, ID, keyword..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded text-[11px]">
                  {(
                    [
                      ['ALL', 'All'],
                      ['P1-CRITICAL', 'P1'],
                      ['UNFULFILLED', 'Unfulfilled'],
                      ['UNCLEAR', 'Unlocated'],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTierFilter(val)}
                      className={`flex-1 py-1 rounded font-medium whitespace-nowrap ${
                        tierFilter === val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
                {filteredIncidents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                    <p>No incidents in queue yet.</p>
                    <button
                      type="button"
                      onClick={() => void handleLoad40()}
                      className="px-3 py-1.5 bg-slate-900 text-white rounded text-xs"
                    >
                      Load 40 Demo Reports
                    </button>
                  </div>
                ) : (
                  filteredIncidents.map((inc) => {
                    const isP1 = inc.priority_tier === 'P1-CRITICAL' && inc.status !== 'RESOLVED';
                    const isUnfulfilled = inc.flags.includes('UNFULFILLED_NEED');
                    const isSelected = inc.id === selectedIncidentId;

                    return (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => setSelectedIncidentId(inc.id)}
                        className={`w-full text-left px-3.5 py-3 transition-colors ${
                          isSelected
                            ? 'bg-blue-50/70'
                            : isP1
                              ? 'bg-red-50/45 hover:bg-red-50/80'
                              : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`font-mono font-bold ${
                                isP1
                                  ? 'text-red-700'
                                  : inc.priority_tier === 'P2-HIGH'
                                    ? 'text-amber-700'
                                    : 'text-slate-700'
                              }`}
                            >
                              {inc.priority_tier}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="font-mono text-slate-500 truncate">{inc.ward || 'No ward'}</span>
                          </div>
                          <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                            {inc.priority_score}
                          </span>
                        </div>

                        <div className="mt-1 text-xs font-medium text-slate-900 line-clamp-2 leading-snug">
                          {inc.summary}
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                          <span className="font-mono tabular-nums">
                            {inc.affected_count_known ? `${inc.affected_count} ppl` : 'Count?'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{inc.needs.join(', ') || 'review'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{inc.status}</span>
                        </div>

                        {inc.flags.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-x-2 text-[10px] font-mono">
                            {isUnfulfilled && (
                              <span className="text-red-700 font-bold" title="No free matching unit available yet">
                                UNFULFILLED_NEED · needs unit
                              </span>
                            )}
                            {inc.flags.includes('LOCATION_UNCLEAR') && (
                              <span className="text-amber-700 font-semibold" title="Verify landmark or pick on map">
                                LOCATION_UNCLEAR · pin needed
                              </span>
                            )}
                            {inc.flags.includes('COUNT_UNKNOWN') && (
                              <span className="text-slate-500">COUNT_UNKNOWN</span>
                            )}
                            {inc.flags.includes('DUPLICATE_PENDING') && (
                              <span className="text-blue-700 font-semibold" title="Compare in Duplicates tab">
                                DUPLICATE_PENDING · compare
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* Center: Leaflet Map + Unlocated Incidents Side Tray */}
            <section className="lg:col-span-4 xl:col-span-5 h-full min-h-[420px]">
              <IncidentMap
                incidents={incidents}
                resources={resources}
                selectedIncidentId={selectedIncidentId}
                onSelectIncident={setSelectedIncidentId}
                pickingLocationForId={pickingLocationForId}
                onPickLocation={(lat, lng) => void handlePickMapLocation(lat, lng)}
                onStartMapPick={(id) => setPickingLocationForId(id)}
                onCancelPick={() => setPickingLocationForId(null)}
              />
            </section>

            {/* Right: Incident Detail + Dispatch Recommendation */}
            <section className="lg:col-span-4 xl:col-span-4 h-full min-h-[420px]">
              <IncidentDetail
                incident={selectedIncident}
                gazetteer={gazetteer}
                suggestions={suggestions}
                coordinatorName={coordinatorName}
                onStartMapPick={(id) => setPickingLocationForId(id)}
                onRunMatching={handleRunMatching}
                onOpenDuplicates={() => setActiveTab('duplicates')}
                onOpenFieldView={() => navigate('/field')}
                onRefresh={refreshAll}
                onError={setBannerError}
              />
            </section>
          </div>
        )}

        {activeTab === 'duplicates' && (
          <DuplicatesTab
            candidates={duplicates}
            coordinatorName={coordinatorName}
            onRefresh={refreshAll}
            onError={setBannerError}
          />
        )}

        {activeTab === 'resources' && (
          <ResourcesTab
            resources={resources}
            coordinatorName={coordinatorName}
            onRefresh={refreshAll}
            onError={setBannerError}
          />
        )}

        {activeTab === 'summary' && <SummaryTab onError={setBannerError} />}

        {activeTab === 'audit' && <AuditTab entries={auditEntries} />}
      </main>

      <InjectReportModal
        open={injectOpen}
        onClose={() => setInjectOpen(false)}
        onCreated={async (newId, desc) => {
          await refreshAll();
          if (newId) {
            setActiveTab('operations');
            setSelectedIncidentId(newId);
            pushEvent(desc || `Report created ${newId}`, `Selected ${newId} in control room`, newId);
          }
        }}
        onError={setBannerError}
      />
    </div>
  );
}
