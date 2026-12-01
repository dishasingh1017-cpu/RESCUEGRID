import { useEffect, useState } from 'react';
import { RefreshCw, Volume2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api';
import type { SummaryResponse } from '../types';
import { SpeechPlayer } from './SpeechPlayer';

const RESOURCE_LABEL: Record<string, string> = {
  boat: 'Rescue Boats',
  water_tanker: 'Water Tankers',
  medical_team: 'Medical Teams',
};

interface TrendTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
  }>;
}

function TrendTooltip({ active, label, payload }: TrendTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const total = payload.reduce((sum, item) => sum + (Number(item.value) || 0), 0);
  return (
    <div className="bg-white border border-slate-200 rounded-md px-3 py-2 shadow-sm text-xs space-y-1">
      <div className="font-mono font-semibold text-slate-900 border-b border-slate-100 pb-1">
        {label} UTC
      </div>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span
              className="w-2 h-2 rounded-xs inline-block"
              style={{ backgroundColor: entry.color }}
            />
            {entry.name}
          </span>
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {entry.value ?? 0}
          </span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 text-slate-600">
        <span>Hour total</span>
        <span className="font-mono tabular-nums font-bold text-slate-900">{total}</span>
      </div>
    </div>
  );
}

export function SummaryTab({ onError }: { onError: (msg: string) => void }) {
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [mode, setMode] = useState<'situation' | 'handover'>('situation');
  const [loading, setLoading] = useState(false);

  const loadSummary = async (handover: boolean, withAudio: boolean) => {
    setLoading(true);
    setMode(handover ? 'handover' : 'situation');
    try {
      const data = await api.getSummary(handover, withAudio);
      setSummary(data);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to generate summary');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSummary(false, false);
  }, []);

  const trends = summary?.metrics.trends_24h || [];
  const totals24h = trends.reduce(
    (acc, row) => ({
      P1: acc.P1 + row.P1,
      P2: acc.P2 + row.P2,
      P3: acc.P3 + row.P3,
      total: acc.total + row.total,
    }),
    { P1: 0, P2: 0, P3: 0, total: 0 },
  );

  return (
    <div className="space-y-4">
      {/* Header Bar with Segmented Mode Switch & Actions */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Situation Summary &amp; Shift Handover
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Priority distribution, 24-hour incoming report volume, fleet readiness, and spoken briefings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadSummary(false, false)}
              className={`px-3 py-1.5 rounded font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === 'situation'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Current Situation
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadSummary(true, false)}
              className={`px-3 py-1.5 rounded font-medium whitespace-nowrap shrink-0 transition-colors ${
                mode === 'handover'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Shift Handover
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSummary(mode === 'handover', false)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSummary(mode === 'handover', true)}
            className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Audio Briefing
          </button>
        </div>
      </div>

      {!summary && loading && (
        <div className="bg-white border border-slate-200 rounded-lg p-8 space-y-3 animate-pulse">
          <div className="h-4 w-48 bg-slate-200 rounded" />
          <div className="h-44 w-full bg-slate-100 rounded" />
        </div>
      )}

      {summary && (
        <>
          {/* Single-Elevation Unified 4-Column Metric Strip */}
          <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200">
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-mono font-semibold text-red-700">P1-CRITICAL</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.metrics.tiers['P1-CRITICAL'] || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Life-threat active incidents</div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-mono font-semibold text-amber-700">P2-HIGH</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.metrics.tiers['P2-HIGH'] || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Urgent rescue &amp; water</div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-mono font-semibold text-blue-700">P3-MEDIUM</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {summary.metrics.tiers['P3-MEDIUM'] || 0}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Standard priority response</div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-mono font-semibold text-slate-600">P4-LOW · RESOLVED</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {summary.metrics.tiers['P4-LOW'] || 0}
                </span>
                <span className="text-xs font-mono tabular-nums text-emerald-700 font-semibold">
                  · {summary.metrics.resolved_incidents} resolved
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Low priority &amp; closed</div>
            </div>
          </div>

          {/* Situation Trends Chart (Recharts) */}
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Situation Trends</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Incoming P1, P2, and P3 reports per hour ·{' '}
                  <span className="font-mono">{summary.metrics.trends_window_label || 'Last 24 hours'}</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div className="flex items-center gap-3 text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
                    P1 ({totals24h.P1})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
                    P2 ({totals24h.P2})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
                    P3 ({totals24h.P3})
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {totals24h.total} reports (24h)
                </span>
              </div>
            </div>

            <div className="relative h-[240px] w-full">
              {totals24h.total === 0 ? (
                <div className="h-full border border-dashed border-slate-200 rounded-md bg-slate-50/60 flex flex-col items-center justify-center text-center px-6">
                  <div className="text-xs font-semibold text-slate-800">
                    No incoming reports in the 24-hour window yet
                  </div>
                  <p className="text-xs text-slate-500 mt-1 max-w-md">
                    Use <strong>Step +1 Report</strong>, <strong>Load 40 Demo Reports</strong>, or{' '}
                    <strong>Inject New Report</strong> in Operations to visualize hourly P1, P2, and P3 intake.
                  </p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={trends}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                    barCategoryGap="24%"
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis
                      dataKey="hour"
                      tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                      tickLine={false}
                      axisLine={{ stroke: '#CBD5E1' }}
                      interval={2}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono, monospace' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip content={<TrendTooltip />} cursor={{ fill: 'rgba(241, 245, 249, 0.7)' }} />
                    <Bar dataKey="P1" name="P1 Critical" stackId="tier" fill="#DC2626" />
                    <Bar dataKey="P2" name="P2 High" stackId="tier" fill="#D97706" />
                    <Bar dataKey="P3" name="P3 Medium" stackId="tier" fill="#2563EB" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          {/* Briefing & Operations Status Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left: Situation / Handover Narrative & Audio */}
            <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 text-xs">
                  <span className="font-semibold text-slate-900">
                    {summary.mode === 'handover'
                      ? 'Shift Handover Briefing'
                      : 'Operational Situation Narrative'}
                  </span>
                  <span className="font-mono text-slate-500">
                    {summary.ai_generated
                      ? `AI: ${summary.model_summary || 'claude-haiku-5-5'}`
                      : 'Deterministic summary'}
                  </span>
                </div>
                <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                  {summary.narrative}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100">
                {summary.audio_url ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-mono text-slate-500">
                      Synthesized Audio Briefing ({summary.model_tts || 'polly-standard'})
                    </div>
                    <audio controls preload="metadata" className="w-full h-9" src={summary.audio_url} />
                  </div>
                ) : (
                  <SpeechPlayer
                    text={summary.narrative}
                    label="Listen to Summary"
                    note={`Click "Audio Briefing" above to generate downloadable ${summary.model_tts || 'polly-standard'} audio.`}
                    compact
                  />
                )}
              </div>
            </section>

            {/* Right: Bottlenecks & Fleet Readiness */}
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900 pb-2 border-b border-slate-100">
                  Operational Bottlenecks
                </h3>
                <div className="divide-y divide-slate-100">
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-600">Unfulfilled Needs</span>
                    <span className="font-mono tabular-nums font-semibold text-red-700">
                      {summary.metrics.unfulfilled_count}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-600">Unclear Locations</span>
                    <span className="font-mono tabular-nums font-semibold text-amber-700">
                      {summary.metrics.unlocated_count}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-600">Pending Duplicates</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {summary.metrics.pending_duplicates}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-600">Recommended (Awaiting Approval)</span>
                    <span className="font-mono tabular-nums font-semibold text-blue-700">
                      {summary.metrics.recommended_assignments}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-600">Approved &amp; Dispatched</span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-700">
                      {summary.metrics.approved_dispatched}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <h3 className="font-semibold text-slate-900 pb-2 border-b border-slate-100">
                  Fleet Readiness
                </h3>
                <div className="space-y-2.5">
                  {Object.entries(summary.metrics.resources || {}).map(([rtype, stats]) => {
                    const pct = stats.total > 0 ? Math.round((stats.available / stats.total) * 100) : 0;
                    return (
                      <div key={rtype} className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-700 font-medium">
                            {RESOURCE_LABEL[rtype] || rtype}
                          </span>
                          <span className="font-mono tabular-nums text-slate-700">
                            <strong className="text-slate-900">{stats.available}</strong>/{stats.total} free
                            {stats.dispatched > 0 ? ` · ${stats.dispatched} active` : ''}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
