import { useEffect, useState } from 'react';
import { FileAudio, FileSpreadsheet, Image as ImageIcon, MessageSquareText, Sparkles, X } from 'lucide-react';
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

  const loadSampleImage = async (filename: string, caption: string, reporter: string, key: string) => {
    setLoadingSample(key);
    try {
      const resp = await fetch(`/media/${filename}`);
      if (!resp.ok) throw new Error(`Could not load sample image ${filename}`);
      const blob = await resp.blob();
      setChannel('image');
      setFile(new File([blob], filename, { type: blob.type || 'image/png' }));
      setRawText(caption);
      setSourceName(reporter);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load sample flood photo');
    } finally {
      setLoadingSample(null);
    }
  };

  const loadSampleVoice = async (filename: string, preTranscript: string, reporter: string, key: string) => {
    setLoadingSample(key);
    try {
      const resp = await fetch(`/media/${filename}`);
      if (!resp.ok) throw new Error(`Could not load sample audio ${filename}`);
      const blob = await resp.blob();
      setChannel('voice');
      setFile(new File([blob], filename, { type: blob.type || 'audio/wav' }));
      setTranscript(preTranscript);
      setSourceName(reporter);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load sample voice clip');
    } finally {
      setLoadingSample(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (channel === 'text') {
        if (!rawText.trim()) throw new Error('Enter report text.');
        const res = await api.submitTextReport({
          raw_text: rawText.trim(),
          source_name: sourceName.trim() || undefined,
          source_contact: sourceContact.trim() || undefined,
        });
        await onCreated(res.incident.id, `Created incident ${res.incident.id}`);
      } else if (channel === 'image') {
        if (!file) throw new Error('Select a flood photo.');
        const fd = new FormData();
        fd.append('file', file);
        fd.append('caption', rawText.trim());
        fd.append('source_name', sourceName.trim());
        const res = await api.submitImageReport(fd);
        await onCreated(res.incident.id, `Analyzed photo → ${res.incident.id}`);
      } else if (channel === 'voice') {
        if (!file) throw new Error('Select an audio file.');
        const fd = new FormData();
        fd.append('file', file);
        if (transcript.trim()) fd.append('transcript', transcript.trim());
        fd.append('source_name', sourceName.trim());
        const res = await api.submitVoiceReport(fd);
        await onCreated(res.incident.id, `Processed voice report → ${res.incident.id}`);
      } else {
        if (!file) throw new Error('Select a CSV or ZIP manifest.');
        const fd = new FormData();
        fd.append('file', file);
        const res = await api.submitBulkUpload(fd);
        await onCreated(
          res.incidents_created[0],
          `Bulk imported ${res.reports_ingested} reports (${res.duplicate_candidates_found} duplicates flagged)`,
        );
      }
      setRawText('');
      setTranscript('');
      setFile(null);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to submit report');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl max-w-lg w-full overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">New Field Report</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {/* Channel Tabs */}
          <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['text', 'Text', MessageSquareText],
                ['image', 'Photo', ImageIcon],
                ['voice', 'Voice', FileAudio],
                ['bulk', 'CSV / ZIP', FileSpreadsheet],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setChannel(key);
                  setFile(null);
                }}
                className={`py-1.5 rounded-md font-medium inline-flex items-center justify-center gap-1.5 transition-all ${
                  channel === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* Sample Presets */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-500 inline-flex items-center gap-1 mr-1">
              <Sparkles className="w-3 h-3" /> Samples:
            </span>
            <button
              type="button"
              onClick={fillRooftopPreset}
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              P1 Rooftop
            </button>
            <button
              type="button"
              onClick={fillHinglishPreset}
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              Hinglish SMS
            </button>
            <button
              type="button"
              disabled={loadingSample === 'img'}
              onClick={() =>
                void loadSampleImage(
                  'flooded_road_ward8.png',
                  'Ward 8 Market Road flooded waist deep, families stranded.',
                  'Ward 8 Photo Desk',
                  'img',
                )
              }
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              Flood Photo
            </button>
            <button
              type="button"
              disabled={loadingSample === 'voice'}
              onClick={() =>
                void loadSampleVoice(
                  'voice_ward5_school.wav',
                  '',
                  'Ward 5 School Caller',
                  'voice',
                )
              }
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
            >
              Voice Clip
            </button>
          </div>

          {channel === 'text' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Report Message</label>
                <textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={4}
                  placeholder="Enter SMS, WhatsApp, or hotline message..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Source Name</label>
                  <input
                    type="text"
                    value={sourceName}
                    onChange={(e) => setSourceName(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Contact</label>
                  <input
                    type="text"
                    value={sourceContact}
                    onChange={(e) => setSourceContact(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>
          )}

          {channel === 'image' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Flood Photo</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-slate-900 file:text-white file:text-xs"
                />
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt="Preview"
                    className="mt-2 max-h-40 rounded-md border border-slate-200 object-cover"
                  />
                )}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Caption / Location Note</label>
                <input
                  type="text"
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Optional caption or ward..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          {channel === 'voice' && (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Audio Recording</label>
                <input
                  type="file"
                  accept="audio/*"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-slate-900 file:text-white file:text-xs"
                />
                {previewUrl && <audio controls src={previewUrl} className="mt-2 w-full h-9" />}
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Optional Transcript Override
                </label>
                <textarea
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  rows={2}
                  placeholder="Leave blank to transcribe via STT..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          {channel === 'bulk' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">CSV or ZIP Manifest</label>
              <input
                type="file"
                accept=".csv,.zip"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:bg-slate-900 file:text-white file:text-xs"
              />
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md border border-slate-300 text-slate-700 font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50"
            >
              {busy ? 'Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
