export type PriorityTier = 'P1-CRITICAL' | 'P2-HIGH' | 'P3-MEDIUM' | 'P4-LOW';
export type LocationConfidence = 'EXACT' | 'APPROXIMATE' | 'UNCLEAR';

export interface EvidenceQuote {
  field: string;
  quote: string;
  source_report_id?: string | null;
}

export interface ReportItem {
  id: string;
  received_at: string | null;
  channel: 'text' | 'image' | 'voice';
  raw_text: string | null;
  media_path: string | null;
  media_url: string | null;
  transcript: string | null;
  source_name: string | null;
  source_contact: string | null;
  status: 'NEW' | 'NORMALIZED' | 'NEEDS_MANUAL_REVIEW';
  vision_observations: Record<string, unknown> | null;
  extraction_json: Record<string, unknown> | null;
}

export interface AssignmentItem {
  id: string;
  incident_id: string;
  resource_id: string;
  resource_name: string | null;
  resource_type: 'boat' | 'water_tanker' | 'medical_team' | null;
  resource_capacity: number | null;
  resource_base: string | null;
  status: 'RECOMMENDED' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  rationale: string;
  evidence: EvidenceQuote[];
  assumptions: string[];
  approved_by: string | null;
  approved_at: string | null;
  dispatched_at: string | null;
  briefing_script: string | null;
  briefing_audio_url: string | null;
  incident_summary: string | null;
  incident_location: string | null;
  incident_lat: number | null;
  incident_lng: number | null;
  incident_tier: PriorityTier | null;
  incident_affected_count: number | null;
  incident_needs: string[];
  incident_hazards: string[];
}

export interface PriorityBreakdownComponent {
  rule: string;
  label: string;
  points: number;
}

export interface PriorityBreakdown {
  total_score: number;
  tier: PriorityTier;
  life_threat_locked: boolean;
  location_penalty_applied: boolean;
  components: PriorityBreakdownComponent[];
}

export interface IncidentItem {
  id: string;
  report_ids: string[];
  reports: ReportItem[];
  summary: string;
  location_text: string | null;
  lat: number | null;
  lng: number | null;
  location_confidence: LocationConfidence;
  ward: string | null;
  landmark: string | null;
  affected_count: number | null;
  affected_count_known: boolean;
  vulnerable_groups: string[];
  needs: string[];
  life_threat: boolean;
  hazard_indicators: string[];
  urgency_evidence: EvidenceQuote[];
  no_water_hours: number | null;
  first_reported_at: string | null;
  last_updated_at: string | null;
  status: 'NEW' | 'CONFIRMED' | 'DISPATCH_RECOMMENDED' | 'DISPATCHED' | 'RESOLVED';
  priority_score: number;
  priority_tier: PriorityTier;
  priority_breakdown: PriorityBreakdown;
  flags: string[];
  unfulfilled_reason: string | null;
  merge_history: Array<{
    candidate_id: string;
    secondary_id: string;
    merged_at: string;
    merged_by: string;
  }>;
  assignments: AssignmentItem[];
}

export interface DuplicateCandidateItem {
  id: string;
  incident_a: string;
  incident_b: string;
  rule_score: number;
  semantic_score: number | null;
  reasons: string[];
  llm_reasoning: string | null;
  status: 'PENDING' | 'CONFIRMED_DUPLICATE' | 'REJECTED';
  decided_by: string | null;
  decided_at: string | null;
  incident_a_detail: IncidentItem | null;
  incident_b_detail: IncidentItem | null;
}

export interface ResourceItem {
  id: string;
  type: 'boat' | 'water_tanker' | 'medical_team';
  name: string;
  capacity: number;
  base_location: string;
  lat: number;
  lng: number;
  status: 'AVAILABLE' | 'RESERVED' | 'DISPATCHED' | 'UNAVAILABLE' | 'MAINTENANCE';
  current_assignment_id: string | null;
  current_assignment: AssignmentItem | null;
}

export interface ReassignmentSuggestionItem {
  id: string;
  target_incident_id: string;
  release_assignment_id: string;
  resource_id: string;
  trade_off_summary: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  created_at: string | null;
}

export interface ModelProbeItem {
  capability: string;
  model: string;
  available: boolean;
  status: 'available' | 'unavailable' | 'unconfigured';
  latency_ms: number | null;
  reason: string | null;
}

export interface ModelHealthResponse {
  configured: boolean;
  all_available: boolean;
  models: ModelProbeItem[];
}

export interface GazetteerEntry {
  id: string;
  name: string;
  ward: string;
  type: string;
  lat: number;
  lng: number;
  aliases: string[];
}

export interface SummaryResponse {
  mode: 'situation' | 'handover';
  ai_generated: boolean;
  model_summary?: string;
  model_tts?: string;
  narrative: string;
  audio_url: string | null;
  audio_available: boolean;
  metrics: {
    active_incidents: number;
    resolved_incidents: number;
    tiers: Record<PriorityTier, number>;
    unfulfilled_count: number;
    unfulfilled_incidents: Array<{
      id: string;
      tier: PriorityTier;
      location: string | null;
      reason: string | null;
    }>;
    unlocated_count: number;
    unlocated_incidents: Array<{
      id: string;
      tier: PriorityTier;
      location_text: string | null;
      summary: string;
    }>;
    pending_duplicates: number;
    recommended_assignments: number;
    approved_dispatched: number;
    resources: Record<
      string,
      {
        total: number;
        available: number;
        reserved: number;
        dispatched: number;
        unavailable: number;
      }
    >;
    trends_24h?: Array<{
      hour: string;
      timestamp: string;
      P1: number;
      P2: number;
      P3: number;
      total: number;
    }>;
    trends_window_label?: string;
  };
}

export interface AuditLogItem {
  id: number;
  timestamp: string | null;
  actor: string;
  action_type: string;
  entity_type: string;
  entity_id: string | null;
  model: string | null;
  purpose: string | null;
  input_hash: string | null;
  output_summary: string | null;
  details_json: Record<string, unknown> | null;
}
