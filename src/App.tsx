import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  ClipboardList,
  Database,
  FileBarChart2,
  GitMerge,
  Layers,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SkipForward,
  SlidersHorizontal,
  Square,
  Truck,
  X,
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
import type {
  AuditLogItem,
  DuplicateCandidateItem,
  GazetteerEntry,
  IncidentItem,
  ModelHealthResponse,
  ReassignmentSuggestionItem,
  ResourceItem,
} from './types';
import {
  FLAG_META,
  INCIDENT_STATUS_BADGE,
  INCIDENT_STATUS_LABEL,
  TIER_META,
} from './ui';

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
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const replayTimerRef = useRef<number | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [demoProgress, setDemoProgress] = useState<{ ingested: number; total: number } | null>(null);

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

  useEffect(() => {
    if (!statusNotice) return;
    const t = window.setTimeout(() => setStatusNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [statusNotice]);

  if (route === '/field') {
    return <FieldView onBackToConsole={() => navigate('/')} />;
  }

  const activeIncidents = incidents.filter((i) => i.status !== 'RESOLVED');
  const activeP1Count = activeIncidents.filter((i) => i.priority_tier === 'P1-CRITICAL').length;
  const unfulfilledP1 = activeIncidents.filter(
    (inc) => inc.priority_tier === 'P1-CRITICAL' && inc.flags.includes('UNFULFILLED_NEED'),
  );
  const freeUnitsCount = resources.filter((r) => r.status === 'AVAILABLE').length;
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
    setDemoMenuOpen(false);
    try {
      const res = await api.seedDemoReports();
      if (res.total_demo_reports !== undefined && res.ingested_demo_reports !== undefined) {
        setDemoProgress({ ingested: res.ingested_demo_reports, total: res.total_demo_reports });
      }
      setStatusNotice(
        `Loaded ${res.reports_ingested} reports · ${res.duplicate_candidates_found} duplicate candidates flagged.`,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load demo reports');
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
      if (res.reports_ingested === 0) {
        setStatusNotice('All 40 demo storm reports have been ingested.');
      } else {
        setStatusNotice(
          `Ingested report ${res.ingested_demo_reports ?? '?'}/${res.total_demo_reports ?? 40}`,
        );
      }
      await refreshAll();
      if (res.last_incident_id) {
        setActiveTab('operations');
        setSelectedIncidentId(res.last_incident_id);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to replay next report');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleReplay = () => {
    if (replaying) {
      if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
      setReplaying(false);
      return;
    }
    setDemoMenuOpen(false);
    setReplaying(true);
    setBannerError(null);
    void handleStepReport();
    replayTimerRef.current = window.setInterval(async () => {
      try {
        const res = await api.replayNextReport();
        if (res.total_demo_reports !== undefined && res.ingested_demo_reports !== undefined) {
          setDemoProgress({ ingested: res.ingested_demo_reports, total: res.total_demo_reports });
        }
        if (res.reports_ingested === 0) {
          if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
          replayTimerRef.current = null;
          setReplaying(false);
          setStatusNotice('Live replay complete — all 40 storm reports ingested.');
          return;
        }
        await refreshAll();
        if (res.last_incident_id) {
          setSelectedIncidentId(res.last_incident_id);
        }
      } catch (err) {
        if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
        replayTimerRef.current = null;
        setReplaying(false);
        setBannerError(err instanceof Error ? err.message : 'Live replay stopped due to error');
      }
    }, 1800);
  };

  const handleRunMatching = async () => {
    setBusyAction('match');
    setBannerError(null);
    try {
      const res = await api.runMatching();
      setStatusNotice(
        `Matched ${res.created_assignments.length} unit(s) · ${res.unfulfilled_incidents.length} unfulfilled · ${res.reassignment_suggestions.length} preemption option(s).`,
      );
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Matching failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = async () => {
    if (replayTimerRef.current) window.clearInterval(replayTimerRef.current);
    replayTimerRef.current = null;
    setReplaying(false);
    setBusyAction('reset');
    setBannerError(null);
    setDemoMenuOpen(false);
    try {
      await api.resetDemo();
      setDemoProgress({ ingested: 0, total: 40 });
      setSelectedIncidentId(null);
      setPickingLocationForId(null);
      setStatusNotice('Demo state reset.');
      await refreshAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickMapLocation = async (lat: number, lng: number) => {
    if (!pickingLocationForId) return;
    const targetId = pickingLocationForId;
    setPickingLocationForId(null);
    try {
      await api.updateIncidentLocation(targetId, {
        lat,
        lng,
        coordinator_name: coordinatorName,
      });
      setStatusNotice(`Pinned coordinates for ${targetId} (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
      await refreshAll();
      setSelectedIncidentId(targetId);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to pin location');
    }
  };

  const navItems: Array<{ key: TabKey; label: string; icon: typeof Layers; badge?: number }> = [
    { key: 'operations', label: 'Dispatch', icon: Layers },
    { key: 'duplicates', label: 'Duplicates', icon: GitMerge, badge: pendingDuplicatesCount },
    { key: 'resources', label: 'Fleet', icon: Truck },
    { key: 'summary', label: 'Briefing', icon: FileBarChart2 },
    { key: 'audit', label: 'Audit Log', icon: ClipboardList },
  ];

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F4F5F7] text-slate-900">
      {/* Top Command Bar */}
      <header className="h-13 shrink-0 bg-[#0B1120] text-slate-100 border-b border-slate-800 px-4 flex items-center justify-between gap-4 z-40">
        <div className="flex items-center gap-4 min-w-0">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('operations');
              navigate('/');
            }}
            className="flex items-center gap-2.5 shrink-0"
          >
            <div className="w-7 h-7 rounded-md bg-red-600 flex items-center justify-center shadow-sm">
              <Radio className="w-4 h-4 text-white" />
            </div>
            <span className="font-semibold tracking-tight text-sm text-white">RescueGrid</span>
          </a>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums pl-3 border-l border-slate-800">
            <span>{activeIncidents.length} active</span>
            <span className="text-slate-600">/</span>
            <span className={activeP1Count > 0 ? 'text-red-400 font-semibold' : 'text-slate-400'}>
              {activeP1Count} P1
            </span>
            <span className="text-slate-600">/</span>
            <span className="text-emerald-400">
              {freeUnitsCount}/{resources.length} units free
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Unfulfilled P1 Alert Pill */}
          {unfulfilledP1.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('operations');
                setSelectedIncidentId(unfulfilledP1[0].id);
              }}
              className="px-2.5 py-1 rounded-md bg-red-600/20 border border-red-500/40 text-red-200 hover:bg-red-600/30 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              title="Click to inspect unfulfilled P1 incident"
            >
              <AlertOctagon className="w-3.5 h-3.5 text-red-400 animate-pulse" />
              <span className="font-mono tabular-nums">{unfulfilledP1.length}</span>
              <span className="hidden sm:inline">P1 awaiting unit</span>
            </button>
          )}

          {/* AI Health Popover Trigger */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setAiMenuOpen((p) => !p);
                setDemoMenuOpen(false);
              }}
              className="px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 inline-flex items-center gap-1.5 transition-colors"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  unavailableModels.length === 0 ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span className="hidden sm:inline">
                {unavailableModels.length === 0
                  ? 'AI Ready'
                  : `AI: ${unavailableModels.length} offline`}
              </span>
            </button>

            {aiMenuOpen && (
              <div className="absolute right-0 mt-2 w-80 bg-white text-slate-900 rounded-lg shadow-xl border border-slate-200 p-3 z-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">AI Service Status</span>
                  <button
                    type="button"
                    onClick={() => void api.getModelHealth(true).then(setModelHealth)}
                    className="text-[11px] font-medium text-blue-600 hover:underline inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Re-probe
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Deterministic rules and manual review handle any offline capability without fabricating outputs.
                </p>
                <div className="divide-y divide-slate-100 max-h-52 overflow-y-auto">
                  {(modelHealth?.models || []).map((m) => (
                    <div key={m.capability} className="py-1.5 flex items-center justify-between text-[11px]">
                      <div>
                        <div className="font-medium text-slate-800 capitalize">{m.capability}</div>
                        <div className="font-mono text-[10px] text-slate-400">{m.model}</div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded font-medium ${
                          m.available ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {m.available ? 'Online' : 'Offline'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Demo / Simulation Controls Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setDemoMenuOpen((p) => !p);
                setAiMenuOpen(false);
              }}
              className={`px-2.5 py-1.5 rounded-md border text-xs inline-flex items-center gap-1.5 transition-colors ${
                replaying
                  ? 'bg-blue-600 border-blue-500 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700/80 text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{replaying ? 'Replaying...' : 'Demo'}</span>
              {demoProgress && demoProgress.ingested > 0 && (
                <span className="font-mono text-[10px] text-slate-400">
                  {demoProgress.ingested}/{demoProgress.total}
                </span>
              )}
            </button>

            {demoMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 bg-white text-slate-900 rounded-lg shadow-xl border border-slate-200 p-2 z-50 space-y-1">
                <div className="px-2 py-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  Storm Simulation
                </div>
                <button
                  type="button"
                  disabled={busyAction === 'step' || replaying}
                  onClick={() => void handleStepReport()}
                  className="w-full px-2.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 rounded-md flex items-center gap-2 disabled:opacity-50"
                >
                  <SkipForward className="w-3.5 h-3.5 text-blue-600" />
                  <span>{busyAction === 'step' ? 'Stepping...' : 'Step +1 Report'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleReplay}
                  className="w-full px-2.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 rounded-md flex items-center gap-2"
                >
                  {replaying ? (
                    <Square className="w-3.5 h-3.5 text-red-600" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  <span>{replaying ? 'Stop Live Replay' : 'Replay Reports Live'}</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'seed'}
                  onClick={() => void handleLoad40()}
                  className="w-full px-2.5 py-2 text-left text-xs font-medium text-slate-800 hover:bg-slate-100 rounded-md flex items-center gap-2 disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5 text-slate-600" />
                  <span>{busyAction === 'seed' ? 'Loading 40...' : 'Load All 40 Reports'}</span>
                </button>
                <div className="border-t border-slate-100 my-1" />
                <button
                  type="button"
                  disabled={busyAction === 'reset'}
                  onClick={() => void handleReset()}
                  className="w-full px-2.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 rounded-md flex items-center gap-2 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Demo State</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setInjectOpen(true)}
            className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Report</span>
          </button>

          <button
            type="button"
            disabled={busyAction === 'match'}
            onClick={() => void handleRunMatching()}
            className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{busyAction === 'match' ? 'Matching...' : 'Match Units'}</span>
          </button>
        </div>
      </header>

      {/* Main Shell: Left Navigation Rail + Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Rail */}
        <aside className="w-14 md:w-44 shrink-0 bg-[#0F172A] text-slate-300 border-r border-slate-800 flex flex-col justify-between py-3 px-2">
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-slate-800 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'
                  }`}
                  title={item.label}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-400' : ''}`} />
                    <span className="hidden md:inline truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="hidden md:inline-flex px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-blue-600 text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-slate-800">
            <a
              href="/field"
              onClick={(e) => {
                e.preventDefault();
                navigate('/field');
              }}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs font-medium text-emerald-400 hover:bg-slate-800/60 transition-colors"
              title="Open Field Team Terminal"
            >
              <Activity className="w-4 h-4 shrink-0" />
              <span className="hidden md:inline truncate">Field Terminal</span>
            </a>
          </div>
        </aside>

        {/* Workspace Content */}
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col">
          {activeTab === 'operations' ? (
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 overflow-y-auto lg:overflow-hidden">
              {/* Left: Incident Triage Queue */}
              <section className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[380px] lg:min-h-0 overflow-hidden shadow-2xs">
                <div className="p-3 border-b border-slate-200 space-y-2.5 shrink-0">
                  <div className="flex items-center justify-between">
                    <h1 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                      Incident Queue
                    </h1>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {filteredIncidents.length} of {incidents.length}
                    </span>
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search ward, ID, keyword..."
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:border-blue-500 transition-colors"
                    />
                  </div>

                  <div className="grid grid-cols-4 gap-1 p-0.5 bg-slate-100 rounded-md text-[11px]">
                    {(
                      [
                        ['ALL', 'All'],
                        ['P1-CRITICAL', 'P1'],
                        ['UNFULFILLED', 'No Unit'],
                        ['UNCLEAR', 'Unlocated'],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setTierFilter(val)}
                        className={`py-1 rounded font-medium transition-all ${
                          tierFilter === val
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                  {filteredIncidents.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
                      <div className="text-xs text-slate-500">
                        {incidents.length === 0
                          ? 'No active incidents. Load demo storm reports or inject a report.'
                          : 'No incidents match your current filter.'}
                      </div>
                      {incidents.length === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleLoad40()}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium"
                        >
                          Load 40 Demo Reports
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredIncidents.map((inc) => {
                      const tier = TIER_META[inc.priority_tier] || TIER_META['P4-LOW'];
                      const isResolved = inc.status === 'RESOLVED';
                      const isSelected = inc.id === selectedIncidentId;

                      return (
                        <button
                          key={inc.id}
                          type="button"
                          onClick={() => setSelectedIncidentId(inc.id)}
                          className={`relative w-full text-left pl-4 pr-3 py-3 transition-colors ${
                            isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50/90'
                          } ${isResolved ? 'opacity-65' : ''}`}
                        >
                          {/* Left Priority Accent */}
                          <span
                            className={`absolute left-0 top-0 bottom-0 w-1 ${
                              isResolved ? 'bg-slate-300' : tier.bar
                            }`}
                          />

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${tier.badge}`}>
                                {tier.short}
                              </span>
                              <span className="text-[11px] font-medium text-slate-600 truncate">
                                {inc.ward || 'Unlocated'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${INCIDENT_STATUS_BADGE[inc.status]}`}
                              >
                                {INCIDENT_STATUS_LABEL[inc.status]}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                                {inc.priority_score}
                              </span>
                            </div>
                          </div>

                          <p className="mt-1.5 text-xs font-medium text-slate-900 line-clamp-2 leading-snug">
                            {inc.summary}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="font-mono text-slate-500">
                              {inc.affected_count_known ? `${inc.affected_count} ppl` : 'Count?'}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600 capitalize">
                              {inc.needs.map((n) => n.replace('_', ' ')).join(', ') || 'Needs review'}
                            </span>

                            {inc.flags
                              .filter((f) => f !== 'COUNT_UNKNOWN')
                              .map((flag) => {
                                const meta = FLAG_META[flag];
                                if (!meta) return null;
                                return (
                                  <span
                                    key={flag}
                                    title={meta.hint}
                                    className={`px-1.5 py-0.5 rounded font-medium ${meta.tone}`}
                                  >
                                    {meta.label}
                                  </span>
                                );
                              })}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Center: Tactical Map */}
              <section className="lg:col-span-4 xl:col-span-5 min-h-[380px] lg:min-h-0">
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

              {/* Right: Incident Inspector */}
              <section className="lg:col-span-4 xl:col-span-4 min-h-[420px] lg:min-h-0">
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
          ) : (
            <div className="flex-1 overflow-y-auto p-5">
              <div className="max-w-6xl mx-auto">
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
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Floating Toasts (No layout shift!) */}
      {(bannerError || statusNotice) && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {bannerError && (
            <div className="bg-red-950 text-red-100 border border-red-800 rounded-lg px-3.5 py-2.5 shadow-lg text-xs flex items-start justify-between gap-3">
              <span>{bannerError}</span>
              <button
                type="button"
                onClick={() => setBannerError(null)}
                className="text-red-300 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {statusNotice && (
            <div className="bg-slate-900 text-slate-100 border border-slate-700 rounded-lg px-3.5 py-2.5 shadow-lg text-xs flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                {statusNotice}
              </span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <InjectReportModal
        open={injectOpen}
        onClose={() => setInjectOpen(false)}
        onCreated={async (newId, desc) => {
          await refreshAll();
          if (newId) {
            setActiveTab('operations');
            setSelectedIncidentId(newId);
            setStatusNotice(desc || `Created incident ${newId}`);
          }
        }}
        onError={setBannerError}
      />
    </div>
  );
}
