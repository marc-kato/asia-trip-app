export interface RecordedAudioClip {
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

export const MAX_RECORDING_SECONDS = 45;

export function isVoiceRecordingSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickSupportedAudioMimeType(): string {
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
        reject(new Error('Could not encode audio recording.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Could not read audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export interface ActiveVoiceRecording {
  stop: () => Promise<RecordedAudioClip>;
  cancel: () => void;
}

/**
 * Starts capturing microphone audio via MediaRecorder.
 * Always stops all MediaStream tracks on stop or cancel so the OS mic indicator turns off immediately.
 */
export async function startVoiceRecording(options?: {
  maxSeconds?: number;
  onAutoStop?: (clip: RecordedAudioClip) => void;
  onError?: (message: string) => void;
}): Promise<ActiveVoiceRecording> {
  if (!isVoiceRecordingSupported()) {
    throw new Error('Voice recording is not supported in this browser. Try typing instead.');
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
      throw new Error('Microphone access was blocked. Allow microphone permission in your browser settings.');
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('No microphone was found on this device.');
    }
    throw new Error('Could not access the microphone. Check browser permissions and try again.');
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
      throw new Error('Could not start audio recording on this device.');
    }
  }

  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let cancelled = false;
  let settled = false;
  let autoStopTimer: number | null = null;
  let resolveStop: ((clip: RecordedAudioClip) => void) | null = null;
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
        // Ignore cleanup errors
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
    const err = new Error('Voice recording interrupted. Please try again.');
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
    const finalMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0] || 'audio/webm';
    const blob = new Blob(chunks, { type: finalMime });

    if (blob.size < 200) {
      const err = new Error('Recording was too short. Tap the mic, speak clearly, then tap stop.');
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
      const clip: RecordedAudioClip = {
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
      const error = err instanceof Error ? err : new Error('Could not process voice clip.');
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

  recorder.start(250);

  const maxSec = options?.maxSeconds ?? MAX_RECORDING_SECONDS;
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
      new Promise<RecordedAudioClip>((resolve, reject) => {
        if (settled) {
          reject(new Error('Recording already ended.'));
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
            reject(new Error('Could not finish recording.'));
          }
        } else {
          cleanup();
          settled = true;
          reject(new Error('Recording was not active.'));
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
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
