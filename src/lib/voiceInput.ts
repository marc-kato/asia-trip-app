export interface CapturedVoiceClip {
  data: string; // raw base64 (without data: prefix)
  mimeType: string;
  durationSec: number;
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg'
];

export const MAX_VOICE_SECONDS = 45;

export function isVoiceCaptureSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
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

function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const mime of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Could not encode voice audio.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Could not read voice audio.'));
    reader.readAsDataURL(blob);
  });
}

export interface ActiveVoiceCapture {
  stop: () => Promise<CapturedVoiceClip>;
  cancel: () => void;
}

/**
 * Captures microphone audio via MediaRecorder for speech-to-text transcription.
 * Works reliably across repeated taps on iPhone Home Screen PWAs, iOS Safari, Android, and desktop.
 * Always stops all MediaStream tracks immediately on stop, cancel, or error.
 */
export async function startVoiceCapture(options?: {
  maxSeconds?: number;
  onAutoStop?: (clip: CapturedVoiceClip) => void;
  onError?: (message: string) => void;
}): Promise<ActiveVoiceCapture> {
  if (!isVoiceCaptureSupported()) {
    throw new Error('Voice input is not supported in this browser. Try typing instead.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error(
        'Microphone permission was denied. Allow mic access for this site in your browser settings.'
      );
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('No microphone was found on this device.');
    }
    throw new Error('Could not access the microphone. Check permissions and try again.');
  }

  const preferredMime = pickSupportedAudioMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = preferredMime
      ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 32000 })
      : new MediaRecorder(stream);
  } catch {
    try {
      recorder = new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('Could not start microphone capture on this device.');
    }
  }

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let cancelled = false;
  let settled = false;
  let autoStopTimer: number | null = null;
  let resolveStop: ((clip: CapturedVoiceClip) => void) | null = null;
  let rejectStop: ((err: Error) => void) | null = null;

  const cleanup = () => {
    if (autoStopTimer !== null) {
      window.clearTimeout(autoStopTimer);
      autoStopTimer = null;
    }
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore track cleanup errors
      }
    });
  };

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.onerror = () => {
    cleanup();
    const err = new Error('Microphone capture was interrupted. Please try again.');
    if (!settled) {
      settled = true;
      rejectStop?.(err);
      options?.onError?.(err.message);
    }
  };

  recorder.onstop = async () => {
    cleanup();
    if (cancelled) {
      settled = true;
      return;
    }
    const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const finalMime =
      (recorder.mimeType || preferredMime || 'audio/mp4').split(';')[0] || 'audio/mp4';
    const blob = new Blob(chunks, { type: finalMime });

    if (blob.size < 200) {
      const err = new Error('Didn’t catch any speech. Tap the mic, speak clearly, then tap Done.');
      if (!settled) {
        settled = true;
        if (rejectStop) {
          rejectStop(err);
        } else {
          options?.onError?.(err.message);
        }
      }
      return;
    }

    try {
      const data = await blobToBase64(blob);
      const clip: CapturedVoiceClip = {
        data,
        mimeType: finalMime,
        durationSec
      };
      if (!settled) {
        settled = true;
        if (resolveStop) {
          resolveStop(clip);
        } else {
          options?.onAutoStop?.(clip);
        }
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Could not process microphone audio.');
      if (!settled) {
        settled = true;
        if (rejectStop) {
          rejectStop(error);
        } else {
          options?.onError?.(error.message);
        }
      }
    }
  };

  // Starting without a timeslice produces a single clean container (especially for audio/mp4 on iOS).
  recorder.start();

  const maxSec = options?.maxSeconds ?? MAX_VOICE_SECONDS;
  autoStopTimer = window.setTimeout(() => {
    if (recorder.state === 'recording') {
      try {
        recorder.stop();
      } catch {
        cleanup();
      }
    }
  }, maxSec * 1000);

  return {
    stop: () =>
      new Promise<CapturedVoiceClip>((resolve, reject) => {
        if (settled) {
          reject(new Error('Voice capture already ended.'));
          return;
        }
        resolveStop = resolve;
        rejectStop = reject;
        if (recorder.state === 'recording' || recorder.state === 'paused') {
          try {
            recorder.stop();
          } catch {
            cleanup();
            settled = true;
            reject(new Error('Could not finish voice capture.'));
          }
        } else {
          cleanup();
          settled = true;
          reject(new Error('Voice capture was not active.'));
        }
      }),
    cancel: () => {
      cancelled = true;
      settled = true;
      if (recorder.state === 'recording' || recorder.state === 'paused') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors on cancel
        }
      }
      cleanup();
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
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore
  }
}
