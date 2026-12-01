import type {
  AssignmentItem,
  AuditLogItem,
  DuplicateCandidateItem,
  GazetteerEntry,
  IncidentItem,
  ModelHealthResponse,
  ReassignmentSuggestionItem,
  ResourceItem,
  SummaryResponse,
} from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const resp = await fetch(url, options);
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) msg = String(data.detail);
    } catch {
      // ignore non-json error
    }
    throw new Error(msg);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  getModelHealth: (refresh = false) =>
    request<ModelHealthResponse>(`/api/health/models${refresh ? '?refresh=true' : ''}`),

  getGazetteer: () => request<GazetteerEntry[]>('/api/gazetteer'),
  getIncidents: () => request<IncidentItem[]>('/api/incidents'),
  getDuplicates: () => request<DuplicateCandidateItem[]>('/api/duplicates'),
  getResources: () => request<ResourceItem[]>('/api/resources'),
  getAssignments: (params?: { resource_id?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.resource_id) qs.set('resource_id', params.resource_id);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<AssignmentItem[]>(`/api/assignments${suffix}`);
  },
  getReassignmentSuggestions: () =>
    request<ReassignmentSuggestionItem[]>('/api/reassignment-suggestions'),
  getSummary: (handover = false, withAudio = false) =>
    request<SummaryResponse>(`/api/summary?handover=${handover}&with_audio=${withAudio}`),
  getAuditLog: () => request<AuditLogItem[]>('/api/audit-log?limit=200'),

  seedDemoReports: () =>
    request<{
      reports_ingested: number;
      incidents_created: number;
      duplicate_candidates_found: number;
      last_incident_id?: string | null;
      total_demo_reports?: number;
      ingested_demo_reports?: number;
    }>('/api/demo/seed-reports', { method: 'POST' }),
  replayNextReport: () =>
    request<{
      reports_ingested: number;
      incidents_created: number;
      duplicate_candidates_found: number;
      last_incident_id?: string | null;
      total_demo_reports?: number;
      ingested_demo_reports?: number;
    }>('/api/demo/replay-next', { method: 'POST' }),
  resetDemo: () => request<{ resources_seeded: number }>('/api/demo/reset', { method: 'POST' }),

  submitTextReport: (payload: { raw_text: string; source_name?: string; source_contact?: string }) =>
    request<{ incident: IncidentItem }>('/api/reports/text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  submitImageReport: (formData: FormData) =>
    request<{ incident: IncidentItem }>('/api/reports/image', {
      method: 'POST',
      body: formData,
    }),

  submitVoiceReport: (formData: FormData) =>
    request<{ incident: IncidentItem }>('/api/reports/voice', {
      method: 'POST',
      body: formData,
    }),

  submitBulkUpload: (formData: FormData) =>
    request<{ reports_ingested: number; incidents_created: string[]; duplicate_candidates_found: number }>(
      '/api/reports/bulk',
      { method: 'POST', body: formData },
    ),

  submitManualReview: (
    reportId: string,
    payload: {
      ward?: string;
      location_text?: string;
      affected_count?: number;
      needs?: string[];
      hazard_indicators?: string[];
      life_threat?: boolean;
      transcript?: string;
      notes?: string;
      coordinator_name: string;
    },
  ) =>
    request<{ status: string; incident: IncidentItem | null }>(`/api/reports/${reportId}/manual-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateIncidentLocation: (
    incidentId: string,
    payload: { lat: number; lng: number; ward?: string; landmark?: string; location_text?: string; coordinator_name: string },
  ) =>
    request<IncidentItem>(`/api/incidents/${incidentId}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  resolveIncident: (incidentId: string, coordinatorName: string, resolutionNote?: string) =>
    request<IncidentItem>(`/api/incidents/${incidentId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName, resolution_note: resolutionNote }),
    }),

  confirmDuplicate: (candidateId: string, coordinatorName: string) =>
    request<{ primary_id: string; secondary_id: string }>(`/api/duplicates/${candidateId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  rejectDuplicate: (candidateId: string, coordinatorName: string) =>
    request<{ id: string; status: string }>(`/api/duplicates/${candidateId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  unmergeIncident: (primaryId: string, secondaryId: string, coordinatorName: string) =>
    request<{ primary_id: string; restored_id: string }>(
      `/api/incidents/${primaryId}/unmerge?secondary_id=${encodeURIComponent(secondaryId)}&coordinator_name=${encodeURIComponent(coordinatorName)}`,
      { method: 'POST' },
    ),

  runMatching: () =>
    request<{
      created_assignments: string[];
      unlocated_skipped: string[];
      unfulfilled_incidents: unknown[];
      reassignment_suggestions: string[];
    }>('/api/match/run', { method: 'POST' }),

  approveAssignment: (assignmentId: string, coordinatorName: string, autoDispatch = true) =>
    request<AssignmentItem>(`/api/assignments/${assignmentId}/approve?auto_dispatch=${autoDispatch}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  dispatchAssignment: (assignmentId: string, coordinatorName: string) =>
    request<AssignmentItem>(`/api/assignments/${assignmentId}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  rejectAssignment: (assignmentId: string, coordinatorName: string) =>
    request<AssignmentItem>(`/api/assignments/${assignmentId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  completeAssignment: (assignmentId: string, coordinatorName: string) =>
    request<AssignmentItem>(`/api/assignments/${assignmentId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  approveReassignment: (suggestionId: string, coordinatorName: string) =>
    request<{ suggestion_id: string; status: string }>(`/api/reassignment-suggestions/${suggestionId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  rejectReassignment: (suggestionId: string, coordinatorName: string) =>
    request<{ id: string; status: string }>(`/api/reassignment-suggestions/${suggestionId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coordinator_name: coordinatorName }),
    }),

  updateResourceStatus: (resourceId: string, status: ResourceItem['status'], coordinatorName: string) =>
    request<{ id: string; status: string }>(`/api/resources/${resourceId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, coordinator_name: coordinatorName }),
    }),
};
