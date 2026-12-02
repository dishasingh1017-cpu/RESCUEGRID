import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ChevronDown, ChevronUp, Crosshair, MapPin, MapPinOff, X } from 'lucide-react';
import type { IncidentItem, ResourceItem } from '../types';
import { TIER_META } from '../ui';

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

const RESOURCE_COLOR: Record<string, string> = {
  AVAILABLE: '#059669',
  RESERVED: '#D97706',
  DISPATCHED: '#2563EB',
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
  const [unlocatedOpen, setUnlocatedOpen] = useState(false);

  pickingRef.current = pickingLocationForId;
  onPickRef.current = onPickLocation;

  const locatedIncidents = incidents.filter(
    (inc) => inc.lat !== null && inc.lng !== null && inc.location_confidence !== 'UNCLEAR',
  );
  const unlocatedIncidents = incidents.filter(
    (inc) =>
      (inc.lat === null || inc.lng === null || inc.location_confidence === 'UNCLEAR') &&
      inc.status !== 'RESOLVED',
  );

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    const map = L.map(mapElRef.current, {
      center: [12.966, 77.588],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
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

    for (const inc of locatedIncidents) {
      if (inc.lat === null || inc.lng === null) continue;
      const isSelected = inc.id === selectedIncidentId;
      const tierMeta = TIER_META[inc.priority_tier] || TIER_META['P4-LOW'];
      const color = inc.status === 'RESOLVED' ? '#94A3B8' : tierMeta.hex;
      const hasUnfulfilled = inc.flags.includes('UNFULFILLED_NEED');

      const marker = L.circleMarker([inc.lat, inc.lng], {
        radius: isSelected ? 11 : inc.priority_tier === 'P1-CRITICAL' ? 9 : 7,
        color: isSelected ? '#0F172A' : hasUnfulfilled ? '#991B1B' : '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: color,
        fillOpacity: inc.status === 'RESOLVED' ? 0.45 : 0.92,
      });

      const title = escapeHtml(inc.ward || inc.location_text || inc.id);
      const summary = escapeHtml(inc.summary);
      marker.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px;max-width:220px">
          <div style="font-weight:700;color:${color}">${escapeHtml(tierMeta.short)} · ${escapeHtml(inc.id)}</div>
          <div style="font-weight:600;color:#0F172A;margin-top:2px">${title}</div>
          <div style="color:#475569;margin-top:2px;white-space:normal">${summary}</div>
        </div>`,
        { direction: 'top', opacity: 0.96 },
      );

      marker.on('click', () => {
        if (!pickingRef.current) onSelectIncident(inc.id);
      });
      marker.addTo(group);

      for (const asg of inc.assignments) {
        if (asg.status === 'APPROVED' || asg.status === 'RECOMMENDED') {
          const res = resources.find((r) => r.id === asg.resource_id);
          if (res) {
            L.polyline(
              [
                [res.lat, res.lng],
                [inc.lat, inc.lng],
              ],
              {
                color: asg.status === 'APPROVED' ? '#2563EB' : '#D97706',
                weight: 2,
                dashArray: asg.status === 'APPROVED' ? undefined : '5, 5',
                opacity: 0.85,
              },
            ).addTo(group);
          }
        }
      }
    }

    for (const res of resources) {
      const color = RESOURCE_COLOR[res.status] || '#64748B';
      const sym = RESOURCE_SYMBOL[res.type] || 'U';
      const icon = L.divIcon({
        className: 'rescuegrid-unit-marker',
        html: `<div style="width:22px;height:22px;border-radius:6px;background:${color};color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;box-shadow:0 2px 5px rgba(15,23,42,0.3)">${sym}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      const marker = L.marker([res.lat, res.lng], { icon });
      marker.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px">
          <div style="font-weight:700;color:#0F172A">${escapeHtml(res.name)}</div>
          <div style="color:#475569">${escapeHtml(res.status)} · Cap ${res.capacity}</div>
        </div>`,
        { direction: 'top' },
      );
      marker.addTo(group);
    }
  }, [locatedIncidents, resources, selectedIncidentId, onSelectIncident]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedIncidentId) return;
    const sel = incidents.find((i) => i.id === selectedIncidentId);
    if (sel && sel.lat !== null && sel.lng !== null && sel.location_confidence !== 'UNCLEAR') {
      map.panTo([sel.lat, sel.lng], { animate: true, duration: 0.35 });
    }
  }, [selectedIncidentId, incidents]);

  return (
    <div className="relative h-full w-full bg-white border border-slate-200 rounded-lg overflow-hidden shadow-2xs">
      {/* Leaflet Canvas */}
      <div
        ref={mapElRef}
        className={`h-full w-full ${pickingLocationForId ? 'cursor-crosshair' : ''}`}
      />

      {/* Top-Left Telemetry Pill */}
      <div className="absolute top-3 left-13 z-20 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-md px-2.5 py-1 shadow-sm flex items-center gap-2 text-[11px] font-mono text-slate-700">
        <span>{locatedIncidents.length} plotted</span>
        <span className="text-slate-300">|</span>
        <span>{resources.length} units</span>
      </div>

      {/* Top-Center Pinning Mode Banner */}
      {pickingLocationForId && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 bg-slate-900 text-white rounded-lg px-3.5 py-2 shadow-lg flex items-center gap-3 text-xs">
          <Crosshair className="w-4 h-4 text-blue-400 animate-pulse shrink-0" />
          <span>
            Click map to pin <strong className="font-mono">{pickingLocationForId}</strong>
          </span>
          <button
            type="button"
            onClick={onCancelPick}
            className="text-slate-300 hover:text-white inline-flex items-center gap-1 pl-2 border-l border-slate-700"
          >
            <X className="w-3.5 h-3.5" />
            Cancel
          </button>
        </div>
      )}

      {/* Top-Right Floating Unlocated Tray */}
      {unlocatedIncidents.length > 0 && (
        <div className="absolute top-3 right-3 z-20 w-64 max-w-[calc(100%-24px)]">
          <button
            type="button"
            onClick={() => setUnlocatedOpen((p) => !p)}
            className="w-full bg-amber-50/95 backdrop-blur-xs hover:bg-amber-100/95 border border-amber-300/80 text-amber-950 rounded-md px-3 py-1.5 shadow-sm flex items-center justify-between text-xs font-medium transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <MapPinOff className="w-3.5 h-3.5 text-amber-700" />
              <span>{unlocatedIncidents.length} Unlocated</span>
            </span>
            {unlocatedOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {unlocatedOpen && (
            <div className="mt-1.5 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-y-auto divide-y divide-slate-100">
              {unlocatedIncidents.map((inc) => {
                const isSelected = inc.id === selectedIncidentId;
                const tier = TIER_META[inc.priority_tier] || TIER_META['P4-LOW'];
                return (
                  <div
                    key={inc.id}
                    className={`p-2.5 text-xs space-y-1.5 ${isSelected ? 'bg-blue-50/70' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectIncident(inc.id)}
                        className="font-mono font-semibold text-slate-900 hover:underline flex items-center gap-1.5"
                      >
                        <span className={`w-2 h-2 rounded-full ${tier.dot}`} />
                        {inc.id}
                      </button>
                      {onStartMapPick && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectIncident(inc.id);
                            onStartMapPick(inc.id);
                            setUnlocatedOpen(false);
                          }}
                          className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-medium hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          <MapPin className="w-2.5 h-2.5" />
                          Pin
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{inc.summary}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Compact Legend */}
      <div className="absolute bottom-3 left-3 z-20 bg-white/95 backdrop-blur-xs border border-slate-200/90 rounded-md px-2.5 py-1.5 shadow-sm flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600" /> P1
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> P2
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> P3
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-3 h-3 rounded bg-emerald-600 text-white font-mono text-[9px] font-bold inline-flex items-center justify-center">
            B
          </span>
          Unit
        </span>
      </div>
    </div>
  );
}
