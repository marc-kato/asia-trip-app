interface BrowserSpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface BrowserSpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: BrowserSpeechRecognitionResult;
}

interface BrowserSpeechRecognitionEvent {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function isAndroidDevice(): boolean {
  return typeof navigator !== 'undefined' && /\bAndroid\b/i.test(navigator.userAgent);
}

export function isVoiceToTextSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function joinTranscriptParts(base: string, addition: string): string {
  const cleaned = addition.trim();
  if (!cleaned) return base;
  if (!base) return cleaned;
  if (/\s$/.test(base) || /^[,.;:!?)\]]/.test(cleaned)) {
    return `${base}${cleaned}`;
  }
  return `${base} ${cleaned}`;
}

function appendTranscriptChunk(acc: string, chunk: string): string {
  const cleaned = chunk.trim();
  if (!cleaned) return acc;
  if (!acc) return cleaned;
  if (/^[,.;:!?)\]]/.test(cleaned)) {
    return `${acc}${cleaned}`;
  }
  return `${acc} ${cleaned}`;
}

export interface VoiceToTextTranscript {
  finalText: string;
  interimText: string;
}

export interface ActiveVoiceToTextSession {
  stop: () => void;
  abort: () => void;
}

function mapRecognitionError(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow microphone permission in your browser settings.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return 'Voice-to-text needs an internet connection in this browser. Check your connection or type instead.';
    case 'no-speech':
      return 'No speech detected. Tap the mic and try speaking again.';
    case 'language-not-supported':
      return 'Voice-to-text is not supported for your current browser language.';
    default:
      return 'Voice-to-text stopped unexpectedly. Please try again.';
  }
}

/**
 * Starts browser speech recognition (voice-to-text) synchronously within a user gesture.
 * Streams live interim + final transcripts via `onResult` and always signals completion via `onEnd`.
 */
export function startVoiceToText(options: {
  lang?: string;
  onResult: (transcript: VoiceToTextTranscript) => void;
  onError?: (message: string, code: string) => void;
  onEnd?: () => void;
}): ActiveVoiceToTextSession {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    throw new Error('Voice-to-text is not supported in this browser. Try typing instead.');
  }

  const recognition = new Ctor();
  recognition.lang =
    options.lang || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
  // Android Chrome has a known quirk with duplicate final segments when continuous=true.
  recognition.continuous = !isAndroidDevice();
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let cancelled = false;
  let ended = false;
  let hasReceivedSpeech = false;

  const finish = () => {
    if (ended) return;
    ended = true;
    if (!cancelled) {
      options.onEnd?.();
    }
  };

  recognition.onresult = (event) => {
    if (cancelled || ended) return;

    let finalText = '';
    let interimText = '';

    for (let i = 0; i < event.results.length; i += 1) {
      const result = event.results[i];
      const alt = result?.[0];
      const segment = alt?.transcript ?? '';
      if (!segment.trim()) continue;
      if (result.isFinal) {
        finalText = appendTranscriptChunk(finalText, segment);
      } else {
        interimText = appendTranscriptChunk(interimText, segment);
      }
    }

    if (finalText || interimText) {
      hasReceivedSpeech = true;
    }

    options.onResult({ finalText, interimText });
  };

  recognition.onerror = (event) => {
    if (cancelled || ended) return;
    const code = event.error || 'unknown';
    // Ignore trailing no-speech timeouts if we already captured spoken words in this session.
    if (code === 'no-speech' && hasReceivedSpeech) {
      return;
    }
    const message = mapRecognitionError(code);
    if (message) {
      options.onError?.(message, code);
    }
  };

  recognition.onend = () => {
    finish();
  };

  try {
    recognition.start();
  } catch {
    ended = true;
    throw new Error('Could not start voice-to-text. Check microphone permissions and try again.');
  }

  return {
    stop: () => {
      if (ended || cancelled) return;
      try {
        recognition.stop();
      } catch {
        finish();
      }
    },
    abort: () => {
      if (cancelled) return;
      cancelled = true;
      ended = true;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors
      }
    }
  };
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function speakAssistantReply(text: string): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
    const cleaned = text
      .replace(/[*_`#>-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600);
    if (!cleaned) return;
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.rate = 1.03;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore browser speech synthesis failures
  }
}

export function stopAssistantSpeech(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
