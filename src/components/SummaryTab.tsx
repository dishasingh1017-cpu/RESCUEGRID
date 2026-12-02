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
import { RESOURCE_TYPE_LABEL } from '../ui';
import { SpeechPlayer } from './SpeechPlayer';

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
    <div className="bg-white border border-slate-200 rounded-md px-3 py-2 shadow-md text-xs space-y-1">
      <div className="font-mono font-semibold text-slate-900 border-b border-slate-100 pb-1">
        {label} UTC
      </div>
      {payload.map((entry) => (
        <div key={entry.name} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-700">
            <span className="w-2 h-2 rounded-xs inline-block" style={{ backgroundColor: entry.color }} />
            {entry.name}
          </span>
          <span className="font-mono tabular-nums font-semibold text-slate-900">
            {entry.value ?? 0}
          </span>
        </div>
      ))}
      <div className="flex items-center justify-between gap-4 pt-1 border-t border-slate-100 text-slate-600">
        <span>Total</span>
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

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4 shadow-2xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Control-Room Briefing</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live operational metrics, shift handover narrative, and 24-hour intake trend.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadSummary(false, false)}
              className={`px-3 py-1 rounded font-medium ${
                mode === 'situation' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Situation
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadSummary(true, false)}
              className={`px-3 py-1 rounded font-medium ${
                mode === 'handover' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Shift Handover
            </button>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSummary(mode === 'handover', true)}
            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Generate Audio
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSummary(mode === 'handover', false)}
            className="p-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-600"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {summary && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: 'Active', value: summary.metrics.active_incidents, tone: 'text-slate-900' },
              { label: 'P1 Critical', value: summary.metrics.tiers['P1-CRITICAL'] || 0, tone: 'text-red-600' },
              { label: 'Unfulfilled', value: summary.metrics.unfulfilled_count, tone: 'text-amber-700' },
              { label: 'Unlocated', value: summary.metrics.unlocated_count, tone: 'text-amber-700' },
              { label: 'Dispatched', value: summary.metrics.approved_dispatched, tone: 'text-blue-600' },
              { label: 'Resolved', value: summary.metrics.resolved_incidents, tone: 'text-emerald-600' },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="bg-white border border-slate-200 rounded-lg px-4 py-3 shadow-2xs"
              >
                <div className="text-[11px] font-medium text-slate-500">{kpi.label}</div>
                <div className={`mt-1 text-2xl font-mono font-bold tabular-nums ${kpi.tone}`}>
                  {kpi.value}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Narrative Briefing */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {mode === 'handover' ? 'Shift Handover Brief' : 'Situation Narrative'}
                </h3>
                <span className="text-[11px] font-mono text-slate-400">
                  {summary.ai_generated ? summary.model_summary || 'AI Summary' : 'Deterministic'}
                </span>
              </div>

              <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                {summary.narrative}
              </p>

              <div className="pt-2 border-t border-slate-100">
                {summary.audio_available && summary.audio_url ? (
                  <audio controls className="w-full h-9" src={summary.audio_url} />
                ) : (
                  <SpeechPlayer text={summary.narrative} label="Play Briefing Audio" />
                )}
              </div>
            </div>

            {/* Fleet Utilization */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-2xs">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Fleet Availability
              </h3>
              <div className="space-y-3">
                {Object.entries(summary.metrics.resources).map(([type, counts]) => {
                  const pct = counts.total > 0 ? Math.round((counts.available / counts.total) * 100) : 0;
                  return (
                    <div key={type} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-slate-800">
                          {RESOURCE_TYPE_LABEL[type as keyof typeof RESOURCE_TYPE_LABEL] || type}
                        </span>
                        <span className="font-mono text-slate-600">
                          {counts.available} free / {counts.total} total
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 24h Trend Chart */}
          {trends.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Incident Intake Trend
                </h3>
                {summary.metrics.trends_window_label && (
                  <span className="text-[11px] font-mono text-slate-400">
                    {summary.metrics.trends_window_label}
                  </span>
                )}
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="hour" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip content={<TrendTooltip />} />
                    <Bar dataKey="P1" stackId="a" fill="#DC2626" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="P2" stackId="a" fill="#D97706" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="P3" stackId="a" fill="#2563EB" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
