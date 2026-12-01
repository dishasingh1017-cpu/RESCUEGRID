import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { MapPinOff } from 'lucide-react';
import type { IncidentItem, ResourceItem } from '../types';

interface IncidentMapProps {
  incidents: IncidentItem[];
  resources: ResourceItem[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  pickingLocationForId: string | null;
  onPickLocation: (lat: number, lng: number) => void;
  onStartMapPick?: (id: string) => void;
  onCancelPick: () => void;
}

const TIER_COLOR: Record<string, string> = {
  'P1-CRITICAL': '#DC2626',
  'P2-HIGH': '#D97706',
  'P3-MEDIUM': '#2563EB',
  'P4-LOW': '#64748B',
};

const RESOURCE_COLOR: Record<string, string> = {
  AVAILABLE: '#16A34A',
  RESERVED: '#D97706',
  DISPATCHED: '#1D4ED8',
  UNAVAILABLE: '#64748B',
  MAINTENANCE: '#64748B',
};

const RESOURCE_SYMBOL: Record<string, string> = {
  boat: 'B',
  water_tanker: 'W',
  medical_team: 'M',
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function IncidentMap({
  incidents,
  resources,
  selectedIncidentId,
  onSelectIncident,
  pickingLocationForId,
  onPickLocation,
  onStartMapPick,
  onCancelPick,
}: IncidentMapProps) {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const pickingRef = useRef<string | null>(pickingLocationForId);
  const onPickRef = useRef(onPickLocation);

  pickingRef.current = pickingLocationForId;
  onPickRef.current = onPickLocation;

  const locatedIncidents = incidents.filter(
    (inc) => inc.lat !== null && inc.lng !== null && inc.location_confidence !== 'UNCLEAR',
  );
  const unlocatedIncidents = incidents.filter(
    (inc) => (inc.lat === null || inc.lng === null || inc.location_confidence === 'UNCLEAR') && inc.status !== 'RESOLVED',
  );

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    const map = L.map(mapElRef.current, {
      center: [12.966, 77.588],
      zoom: 12,
      zoomControl: true,
    });

    // Standard OpenStreetMap tiles (no API key watermark)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (pickingRef.current) {
        onPickRef.current(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
      }
    });

    mapRef.current = map;
    layersRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layersRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    group.clearLayers();

    // Plot ONLY incidents with verified gazetteer or coordinator coordinates (never guessed pins)
    for (const inc of locatedIncidents) {
      if (inc.lat === null || inc.lng === null) continue;
      const isSelected = inc.id === selectedIncidentId;
      const color = inc.status === 'RESOLVED' ? '#94A3B8' : TIER_COLOR[inc.priority_tier] || '#64748B';
      const hasUnfulfilled = inc.flags.includes('UNFULFILLED_NEED');

      const marker = L.circleMarker([inc.lat, inc.lng], {
        radius: isSelected ? 11 : inc.priority_tier === 'P1-CRITICAL' ? 9 : 7,
        color: isSelected ? '#0F172A' : hasUnfulfilled ? '#991B1B' : '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: inc.status === 'RESOLVED' ? 0.45 : 0.9,
      });

      const safeTitle = escapeHtml(`${inc.priority_tier} · ${inc.ward || inc.location_text || inc.id}`);
      const safeSummary = escapeHtml(inc.summary.slice(0, 110));
      marker.bindPopup(
        `<div style="min-width:200px;font-family:DM Sans,sans-serif;">
          <div style="font-weight:700;font-size:12px;color:${color};margin-bottom:4px;">${safeTitle}</div>
          <div style="font-size:12px;color:#0F172A;margin-bottom:4px;">${safeSummary}</div>
          <div style="font-size:11px;color:#475569;">Score ${inc.priority_score} · ${escapeHtml(inc.status)}</div>
        </div>`,
      );
      marker.on('click', () => onSelectIncident(inc.id));
      marker.addTo(group);
    }

    // Plot resources
    for (const res of resources) {
      const bg = RESOURCE_COLOR[res.status] || '#64748B';
      const sym = RESOURCE_SYMBOL[res.type] || 'R';
      const icon = L.divIcon({
        className: 'rescuegrid-res-marker',
        html: `<div style="width:22px;height:22px;background:${bg};color:#fff;border:2px solid #fff;border-radius:4px;font-family:JetBrains Mono,monospace;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(15,23,42,0.35);">${sym}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker([res.lat, res.lng], { icon });
      const assignedIncId = res.current_assignment?.incident_id || null;
      marker.bindPopup(
        `<div style="font-family:DM Sans,sans-serif;font-size:12px;">
          <div style="font-weight:700;">${escapeHtml(res.name)}</div>
          <div style="color:#475569;">${escapeHtml(res.type.replace('_', ' '))} · cap ${res.capacity} · ${escapeHtml(res.status)}</div>
          <div style="color:#64748B;font-size:11px;">Base: ${escapeHtml(res.base_location)}</div>
          ${assignedIncId ? `<div style="color:#1D4ED8;font-size:11px;margin-top:3px;">Assigned to ${escapeHtml(assignedIncId)}</div>` : ''}
        </div>`,
      );
      if (assignedIncId) {
        marker.on('click', () => onSelectIncident(assignedIncId));
      }
      marker.addTo(group);
    }

    // Center on selected incident if located
    if (selectedIncidentId) {
      const sel = locatedIncidents.find((i) => i.id === selectedIncidentId);
      if (sel && sel.lat !== null && sel.lng !== null) {
        map.panTo([sel.lat, sel.lng], { animate: true });
      }
    }
  }, [locatedIncidents, resources, selectedIncidentId, onSelectIncident]);

  return (
    <div className="flex flex-col h-full bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center gap-3 text-xs text-slate-600">
          <span className="font-semibold text-slate-900">District Operations Map</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{locatedIncidents.length} plotted</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{resources.length} units</span>
        </div>
        <div className="flex items-center gap-2.5 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1" title="P1 Critical Life Threat">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" /> P1
          </span>
          <span className="inline-flex items-center gap-1" title="P2 High Priority">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> P2
          </span>
          <span className="inline-flex items-center gap-1" title="P3 Medium Priority">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" /> P3
          </span>
          <span className="inline-flex items-center gap-1" title="B: Boat, W: Water Tanker, M: Medical Team">
            <span className="w-3 h-3 rounded bg-emerald-600 text-white text-[9px] font-mono font-bold inline-flex items-center justify-center">
              B
            </span>
            <span>Boat/W/M</span>
          </span>
        </div>
      </div>

      {pickingLocationForId && (
        <div className="flex items-center justify-between gap-3 px-4 py-2 bg-blue-50 border-b border-blue-200 text-xs text-blue-900">
          <span>
            Click anywhere on the map to assign verified coordinates to{' '}
            <span className="font-mono font-semibold">{pickingLocationForId}</span>
          </span>
          <button
            type="button"
            onClick={onCancelPick}
            className="px-2.5 py-1 bg-white border border-blue-300 rounded text-blue-800 hover:bg-blue-100 whitespace-nowrap shrink-0"
          >
            Cancel Pick
          </button>
        </div>
      )}

      <div className="relative flex-1 min-h-[320px] bg-slate-100">
        <div ref={mapElRef} className={`w-full h-full ${pickingLocationForId ? 'cursor-crosshair' : ''}`} />
      </div>

      {/* Unlocated incidents tray (never plot guessed coordinates on map) */}
      <div className="border-t border-slate-200 bg-slate-50/80 max-h-48 overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200/80">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <MapPinOff className="w-3.5 h-3.5 text-amber-600" />
            <span>Unlocated Incidents Tray</span>
            <span className="font-mono tabular-nums text-slate-500">({unlocatedIncidents.length})</span>
          </div>
          <span className="text-[11px] text-slate-500">
            Coordinates never guessed · coordinator verification required before dispatch
          </span>
        </div>
        {unlocatedIncidents.length === 0 ? (
          <div className="px-4 py-3 text-xs text-slate-500">All active incidents have verified locations.</div>
        ) : (
          <div className="divide-y divide-slate-200/70">
            {unlocatedIncidents.map((inc) => {
              const selected = inc.id === selectedIncidentId;
              return (
                <div
                  key={inc.id}
                  className={`px-4 py-2 flex items-center justify-between gap-3 transition-colors ${
                    selected ? 'bg-white' : 'hover:bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectIncident(inc.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`font-mono font-semibold ${
                          inc.priority_tier === 'P1-CRITICAL' ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {inc.priority_tier}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500">{inc.id}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-amber-700 font-medium">LOCATION_UNCLEAR</span>
                    </div>
                    <div className="text-xs text-slate-700 truncate mt-0.5">{inc.summary}</div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    {onStartMapPick && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectIncident(inc.id);
                          onStartMapPick(inc.id);
                        }}
                        className="px-2 py-1 text-[11px] font-medium border border-blue-200 bg-blue-50 text-blue-800 rounded hover:bg-blue-100 whitespace-nowrap"
                      >
                        Pick on Map
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectIncident(inc.id)}
                      className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Verify Location
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
