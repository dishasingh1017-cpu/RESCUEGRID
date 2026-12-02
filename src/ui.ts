import type { IncidentItem, LocationConfidence, PriorityTier, ResourceItem } from './types';

export const TIER_META: Record<
  PriorityTier,
  {
    short: string;
    label: string;
    badge: string;
    bar: string;
    dot: string;
    hex: string;
  }
> = {
  'P1-CRITICAL': {
    short: 'P1',
    label: 'Critical',
    badge: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    bar: 'bg-red-600',
    dot: 'bg-red-600',
    hex: '#DC2626',
  },
  'P2-HIGH': {
    short: 'P2',
    label: 'High',
    badge: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20',
    bar: 'bg-amber-500',
    dot: 'bg-amber-500',
    hex: '#D97706',
  },
  'P3-MEDIUM': {
    short: 'P3',
    label: 'Medium',
    badge: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    bar: 'bg-blue-600',
    dot: 'bg-blue-600',
    hex: '#2563EB',
  },
  'P4-LOW': {
    short: 'P4',
    label: 'Low',
    badge: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20',
    bar: 'bg-slate-400',
    dot: 'bg-slate-400',
    hex: '#64748B',
  },
};

export const INCIDENT_STATUS_LABEL: Record<IncidentItem['status'], string> = {
  NEW: 'New',
  CONFIRMED: 'Confirmed',
  DISPATCH_RECOMMENDED: 'Unit matched',
  DISPATCHED: 'Dispatched',
  RESOLVED: 'Resolved',
};

export const INCIDENT_STATUS_BADGE: Record<IncidentItem['status'], string> = {
  NEW: 'bg-slate-100 text-slate-700',
  CONFIRMED: 'bg-slate-100 text-slate-700',
  DISPATCH_RECOMMENDED: 'bg-indigo-50 text-indigo-700',
  DISPATCHED: 'bg-blue-50 text-blue-700',
  RESOLVED: 'bg-emerald-50 text-emerald-700',
};

export const FLAG_META: Record<string, { label: string; tone: string; hint: string }> = {
  UNFULFILLED_NEED: {
    label: 'No unit free',
    tone: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    hint: 'No matching unit is currently available',
  },
  LOCATION_UNCLEAR: {
    label: 'Needs pin',
    tone: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20',
    hint: 'Location is vague — assign a gazetteer match or pin on map',
  },
  COUNT_UNKNOWN: {
    label: 'Count unknown',
    tone: 'bg-slate-100 text-slate-600',
    hint: 'Affected headcount not yet confirmed',
  },
  DUPLICATE_PENDING: {
    label: 'Possible duplicate',
    tone: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20',
    hint: 'Review side-by-side in Duplicates',
  },
  NEEDS_MANUAL_REVIEW: {
    label: 'Manual review',
    tone: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20',
    hint: 'Requires coordinator verification',
  },
};

export const RESOURCE_TYPE_LABEL: Record<ResourceItem['type'], string> = {
  boat: 'Rescue Boat',
  water_tanker: 'Water Tanker',
  medical_team: 'Medical Team',
};

export const RESOURCE_STATUS_META: Record<
  ResourceItem['status'],
  { label: string; badge: string; dot: string }
> = {
  AVAILABLE: {
    label: 'Available',
    badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20',
    dot: 'bg-emerald-500',
  },
  RESERVED: {
    label: 'Reserved',
    badge: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/20',
    dot: 'bg-amber-500',
  },
  DISPATCHED: {
    label: 'Dispatched',
    badge: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    dot: 'bg-blue-600',
  },
  MAINTENANCE: {
    label: 'Maintenance',
    badge: 'bg-slate-100 text-slate-600',
    dot: 'bg-slate-400',
  },
  UNAVAILABLE: {
    label: 'Unavailable',
    badge: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    dot: 'bg-red-500',
  },
};

export const LOCATION_CONFIDENCE_LABEL: Record<LocationConfidence, string> = {
  EXACT: 'Exact pin',
  APPROXIMATE: 'Approximate area',
  UNCLEAR: 'Unlocated',
};

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
