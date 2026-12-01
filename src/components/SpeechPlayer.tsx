import { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';

interface SpeechPlayerProps {
  text: string;
  label?: string;
  note?: string;
  compact?: boolean;
}

function pickClearEnglishVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pool = english.length > 0 ? english : voices;
  const preferred =
    pool.find((v) => /natural|neural|google|samantha|daniel|karen|rishi|heera|raveena/i.test(v.name)) ||
    pool.find((v) => /en-in|en-gb|en-us/i.test(v.lang)) ||
    pool[0];
  return preferred || null;
}

export function SpeechPlayer({
  text,
  label = 'Play Spoken Voice',
  note,
  compact = false,
}: SpeechPlayerProps) {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [speaking, setSpeaking] = useState(false);
  const [rate, setRate] = useState<number>(0.95);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    if (!supported) return;
    const loadVoices = () => setVoices(window.speechSynthesis.getVoices());
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  if (!supported || !text.trim()) {
    return null;
  }

  const handleToggle = () => {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const chosen = pickClearEnglishVoice(voices);
    if (chosen) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang;
    } else {
      utterance.lang = 'en-US';
    }
    utterance.rate = rate;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleToggle}
          className={`inline-flex items-center gap-1.5 font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-2 text-xs min-h-[40px]'
          } ${
            speaking
              ? 'bg-red-50 border-red-300 text-red-800 hover:bg-red-100'
              : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100'
          }`}
        >
          {speaking ? <Square className="w-3.5 h-3.5 shrink-0" /> : <Volume2 className="w-3.5 h-3.5 shrink-0 text-blue-700" />}
          <span>{speaking ? 'Stop Spoken Audio' : label}</span>
        </button>

        <div className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600">
          <span>Speed:</span>
          {[0.85, 0.95, 1.1].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRate(r)}
              className={`px-1.5 py-0.5 rounded border ${
                rate === r
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {r === 0.95 ? '1x' : `${r}x`}
            </button>
          ))}
        </div>
      </div>
      {note && <div className="text-[11px] text-slate-500">{note}</div>}
    </div>
  );
}
