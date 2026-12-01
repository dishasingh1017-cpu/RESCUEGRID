import { useEffect, useState } from 'react';
import { FileAudio, Image as ImageIcon, MessageSquareText, Sparkles, X } from 'lucide-react';
import { api } from '../api';

interface InjectReportModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (incidentId?: string, description?: string) => Promise<void>;
  onError: (msg: string) => void;
}

export function InjectReportModal({ open, onClose, onCreated, onError }: InjectReportModalProps) {
  const [channel, setChannel] = useState<'text' | 'image' | 'voice' | 'bulk'>('text');
  const [rawText, setRawText] = useState('');
  const [sourceName, setSourceName] = useState('Emergency Hotline');
  const [sourceContact, setSourceContact] = useState('+91-98450-99001');
  const [transcript, setTranscript] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!open) return null;

  const fillRooftopPreset = () => {
    setChannel('text');
    setFile(null);
    setRawText(
      'EMERGENCY! 4 residents including 2 children trapped on rooftop in Ward 16 Polytechnic road, floodwater rising above first floor, need rescue boat immediately!',
    );
    setSourceName('Ward 16 Watch');
  };

  const fillHinglishPreset = () => {
    setChannel('text');
    setFile(null);
    setRawText(
      'Ward 14 Kaveri Nagar near water tank - 18 log fasse hain, 4 elderly aur bacche hain, peene ka paani khatam ho gaya hai 14 ghante se, tanker bhejo please.',
    );
    setSourceName('Ravi (Ward 14 Volunteer)');
  };

  const loadSampleImage = async (
    filename: string,
    caption: string,
    reporter: string,
    key: string,
  ) => {
    setLoadingSample(key);
    try {
      const resp = await fetch(`/media/${filename}`);
      if (!resp.ok) throw new Error(`Could not load sample image ${filename}`);
      const blob = await resp.blob();
      const sampleFile = new File([blob], filename, { type: blob.type || 'image/png' });
      setChannel('image');
      setFile(sampleFile);
      setRawText(caption);
      setSourceName(reporter);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load sample flood photo');
    } finally {
      setLoadingSample(null);
    }
  };

  const loadSampleVoice = async (
    filename: string,
    preTranscript: string,
    reporter: string,
    key: string,
  ) => {
    setLoadingSample(key);
    try {
      const resp = await fetch(`/media/${filename}`);
      if (!resp.ok) throw new Error(`Could not load sample audio ${filename}`);
      const blob = await resp.blob();
      const sampleFile = new File([blob], filename, { type: blob.type || 'audio/wav' });
      setChannel('voice');
      setFile(sampleFile);
      setTranscript(preTranscript);
      setSourceName(reporter);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load sample voice recording');
    } finally {
      setLoadingSample(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (channel === 'text') {
        const res = await api.submitTextReport({
          raw_text: rawText,
          source_name: sourceName,
          source_contact: sourceContact,
        });
        await onCreated(res.incident.id, `Text report normalized into ${res.incident.priority_tier}`);
      } else if (channel === 'image' && file) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('caption', rawText);
        fd.append('source_name', sourceName);
        fd.append('source_contact', sourceContact);
        const res = await api.submitImageReport(fd);
        await onCreated(res.incident.id, `Flood photo analyzed into ${res.incident.priority_tier}`);
      } else if (channel === 'voice' && file) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('transcript', transcript);
        fd.append('source_name', sourceName);
        fd.append('source_contact', sourceContact);
        const res = await api.submitVoiceReport(fd);
        await onCreated(res.incident.id, `Voice report processed into ${res.incident.priority_tier}`);
      } else if (channel === 'bulk' && file) {
        const fd = new FormData();
        fd.append('file', file);
        const res = await api.submitBulkUpload(fd);
        await onCreated(
          res.incidents_created?.[0],
          `Bulk archive ingested ${res.reports_ingested} report(s)`,
        );
      }
      setRawText('');
      setTranscript('');
      setFile(null);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to ingest report');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-lg">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Inject Incoming Report</h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Submit your own report or click a built-in sample below to watch RescueGrid extract needs, location, and priority.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 rounded"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {/* Interactive One-Click Sample Tryouts */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
              <Sparkles className="w-3.5 h-3.5 text-blue-700" />
              <span>One-Click Interactive Scenarios (no local files needed)</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={fillRooftopPreset}
                className="px-2.5 py-2 text-left border border-red-200 bg-red-50/70 text-red-900 rounded hover:bg-red-100/70 flex items-center gap-2"
              >
                <MessageSquareText className="w-3.5 h-3.5 text-red-700 shrink-0" />
                <div>
                  <div className="font-semibold">Rooftop P1 Text</div>
                  <div className="text-[10px] text-red-700">4 stranded · Ward 16</div>
                </div>
              </button>
              <button
                type="button"
                onClick={fillHinglishPreset}
                className="px-2.5 py-2 text-left border border-slate-200 bg-white text-slate-800 rounded hover:bg-slate-100 flex items-center gap-2"
              >
                <MessageSquareText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <div>
                  <div className="font-semibold">Hinglish Water Call</div>
                  <div className="text-[10px] text-slate-500">18 ppl · Ward 14</div>
                </div>
              </button>
              <button
                type="button"
                disabled={loadingSample !== null}
                onClick={() =>
                  void loadSampleImage(
                    'rooftop_wave_unlocated.png',
                    '',
                    'Citizen Photo Upload',
                    'img-unlocated',
                  )
                }
                className="px-2.5 py-2 text-left border border-amber-200 bg-amber-50/70 text-amber-950 rounded hover:bg-amber-100/70 flex items-center gap-2"
              >
                <ImageIcon className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <div>
                  <div className="font-semibold">
                    {loadingSample === 'img-unlocated' ? 'Loading Photo...' : 'Sample Flood Photo'}
                  </div>
                  <div className="text-[10px] text-amber-800">Tests vision &amp; unlocated tray</div>
                </div>
              </button>
              <button
                type="button"
                disabled={loadingSample !== null}
                onClick={() =>
                  void loadSampleVoice(
                    'voice_ward5_school.wav',
                    '',
                    'Ward 5 Teacher',
                    'voice-ward5',
                  )
                }
                className="px-2.5 py-2 text-left border border-blue-200 bg-blue-50/70 text-blue-950 rounded hover:bg-blue-100/70 flex items-center gap-2"
              >
                <FileAudio className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <div>
                  <div className="font-semibold">
                    {loadingSample === 'voice-ward5' ? 'Loading Audio...' : 'Sample Voice Call'}
                  </div>
                  <div className="text-[10px] text-blue-800">Spoken emergency call (WAV)</div>
                </div>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(['text', 'image', 'voice', 'bulk'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setChannel(ch);
                    setFile(null);
                  }}
                  className={`px-3 py-1.5 rounded font-medium capitalize whitespace-nowrap ${
                    channel === ch ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500">
              Channel: <strong className="uppercase text-slate-800">{channel}</strong>
            </span>
          </div>

          {channel === 'text' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Report Message</label>
              <textarea
                required
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Describe location/ward, people affected, hazards, and needs..."
                className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
              />
            </div>
          )}

          {channel === 'image' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Flood Photo (PNG/JPG)</label>
                <input
                  required={!file}
                  type="file"
                  accept="image/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-xs"
                />
                {file && previewUrl && (
                  <div className="mt-2 p-2 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                    <div className="text-[11px] font-mono text-slate-600">
                      Ready to upload: {file.name} ({Math.round(file.size / 1024)} KB)
                    </div>
                    <img
                      src={previewUrl}
                      alt="Selected flood sample"
                      className="w-full max-h-40 object-cover rounded border border-slate-200"
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Optional Caption / Location</label>
                <input
                  type="text"
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Leave blank to test UNCLEAR photo handling..."
                  className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
                />
              </div>
            </div>
          )}

          {channel === 'voice' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Voice Audio File (WAV/MP3)</label>
                <input
                  required={!file}
                  type="file"
                  accept="audio/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-xs"
                />
                {file && previewUrl && (
                  <div className="mt-2 p-2 bg-slate-50 border border-slate-200 rounded space-y-1.5">
                    <div className="text-[11px] font-mono text-slate-600">
                      Ready to upload: {file.name} ({Math.round(file.size / 1024)} KB)
                    </div>
                    <audio controls preload="metadata" className="w-full h-9" src={previewUrl} />
                  </div>
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Optional Pre-Transcript (leave blank to run AI speech-to-text / manual fallback)
                </label>
                <textarea
                  rows={2}
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Leave blank so RescueGrid transcribes the spoken recording automatically..."
                  className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
                />
              </div>
            </div>
          )}

          {channel === 'bulk' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Bulk Archive (.zip, .csv, or .json)</label>
              <input
                required
                type="file"
                accept=".zip,.csv,.json"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-xs"
              />
            </div>
          )}

          {channel !== 'bulk' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Reporter Name</label>
                <input
                  type="text"
                  value={sourceName}
                  onChange={(e) => setSourceName(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact</label>
                <input
                  type="text"
                  value={sourceContact}
                  onChange={(e) => setSourceContact(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded text-xs"
                />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || ((channel === 'image' || channel === 'voice' || channel === 'bulk') && !file)}
              className="px-4 py-2 bg-slate-900 text-white font-medium rounded hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? 'Processing...' : 'Ingest Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
