export type GeolocationFailureKind =
  | 'unsupported'
  | 'insecure_context'
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unknown';

export type GeolocationResult =
  | {
      ok: true;
      lat: number;
      lng: number;
      accuracy: number;
      usedFallback: boolean;
    }
  | {
      ok: false;
      kind: GeolocationFailureKind;
      message: string;
    };

export interface GeolocationLike {
  getCurrentPosition: (
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions
  ) => void;
}

export interface RequestPositionOptions {
  geolocation?: GeolocationLike | null;
  isSecureContext?: boolean;
  isIos?: boolean;
  highAccuracyTimeoutMs?: number;
  fallbackTimeoutMs?: number;
  highAccuracyMaxAgeMs?: number;
  fallbackMaxAgeMs?: number;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS Safari reports MacIntel with touch points
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

export function classifyGeolocationError(
  err: Pick<GeolocationPositionError, 'code'> | null | undefined
): GeolocationFailureKind {
  switch (err?.code) {
    case 1:
      return 'permission_denied';
    case 2:
      return 'position_unavailable';
    case 3:
      return 'timeout';
    default:
      return 'unknown';
  }
}

export function formatGeolocationError(
  kind: GeolocationFailureKind,
  opts?: { isIos?: boolean; fallbackHint?: string }
): string {
  const ios = opts?.isIos ?? isIosDevice();
  const suffix = opts?.fallbackHint ? ` ${opts.fallbackHint}` : '';

  switch (kind) {
    case 'unsupported':
      return `Location is not supported on this device or browser.${suffix}`;
    case 'insecure_context':
      return `Location requires a secure HTTPS connection.${suffix}`;
    case 'permission_denied':
      return ios
        ? `Location permission is blocked. On iPhone/iPad, enable Settings → Privacy & Security → Location Services → Safari Websites (While Using) and allow Location in Safari's site settings.${suffix}`
        : `Location permission is blocked. Allow Location in your browser's site settings and make sure device Location Services are on.${suffix}`;
    case 'position_unavailable':
      return `Couldn't get a location fix right now. Make sure device Location Services and Wi-Fi are turned on.${suffix}`;
    case 'timeout':
      return `Location timed out before getting a fix. Try again near a window or with Wi-Fi enabled.${suffix}`;
    default:
      return `Couldn't determine your location right now.${suffix}`;
  }
}

function getPositionOnce(
  geo: GeolocationLike,
  options: PositionOptions
): Promise<{ pos: GeolocationPosition } | { err: GeolocationPositionError }> {
  return new Promise((resolve) => {
    try {
      geo.getCurrentPosition(
        (pos) => resolve({ pos }),
        (err) => resolve({ err }),
        options
      );
    } catch {
      resolve({
        err: {
          code: 2,
          message: 'Geolocation threw synchronously',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3
        } as GeolocationPositionError
      });
    }
  });
}

/**
 * Requests the user's current coordinates with automatic fallback from high-accuracy GPS
 * to standard Wi-Fi / network accuracy (which fixes frequent indoor and desktop failures),
 * and returns specific, actionable error messages when location fails.
 */
export async function requestCurrentPosition(
  options: RequestPositionOptions = {}
): Promise<GeolocationResult> {
  const geo =
    options.geolocation !== undefined
      ? options.geolocation
      : typeof navigator !== 'undefined' && 'geolocation' in navigator
        ? navigator.geolocation
        : null;

  const ios = options.isIos ?? isIosDevice();

  if (!geo) {
    return {
      ok: false,
      kind: 'unsupported',
      message: formatGeolocationError('unsupported', { isIos: ios })
    };
  }

  const secure =
    options.isSecureContext !== undefined
      ? options.isSecureContext
      : typeof window === 'undefined'
        ? true
        : window.isSecureContext !== false;

  if (!secure) {
    return {
      ok: false,
      kind: 'insecure_context',
      message: formatGeolocationError('insecure_context', { isIos: ios })
    };
  }

  const first = await getPositionOnce(geo, {
    enableHighAccuracy: true,
    timeout: options.highAccuracyTimeoutMs ?? 8_000,
    maximumAge: options.highAccuracyMaxAgeMs ?? 30_000
  });

  if ('pos' in first) {
    return {
      ok: true,
      lat: first.pos.coords.latitude,
      lng: first.pos.coords.longitude,
      accuracy: first.pos.coords.accuracy,
      usedFallback: false
    };
  }

  const firstKind = classifyGeolocationError(first.err);
  if (firstKind === 'permission_denied') {
    return {
      ok: false,
      kind: 'permission_denied',
      message: formatGeolocationError('permission_denied', { isIos: ios })
    };
  }

  // High-accuracy GPS often fails indoors or on laptops (POSITION_UNAVAILABLE / TIMEOUT);
  // fall back to standard network/Wi-Fi accuracy before reporting an error.
  const second = await getPositionOnce(geo, {
    enableHighAccuracy: false,
    timeout: options.fallbackTimeoutMs ?? 12_000,
    maximumAge: options.fallbackMaxAgeMs ?? 300_000
  });

  if ('pos' in second) {
    return {
      ok: true,
      lat: second.pos.coords.latitude,
      lng: second.pos.coords.longitude,
      accuracy: second.pos.coords.accuracy,
      usedFallback: true
    };
  }

  const finalKind = classifyGeolocationError(second.err);
  return {
    ok: false,
    kind: finalKind,
    message: formatGeolocationError(finalKind, { isIos: ios })
  };
}
