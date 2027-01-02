import { describe, expect, it, vi } from 'vitest';
import {
  classifyGeolocationError,
  formatGeolocationError,
  requestCurrentPosition,
  type GeolocationLike
} from './geolocation';

function makePosition(lat: number, lng: number, accuracy = 15): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({})
    },
    timestamp: Date.now(),
    toJSON: () => ({})
  } as GeolocationPosition;
}

function makeGeoError(code: number, message = 'error'): GeolocationPositionError {
  return {
    code,
    message,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3
  } as GeolocationPositionError;
}

describe('geolocation helper', () => {
  it('returns high-accuracy fix immediately when first attempt succeeds', async () => {
    const getCurrentPosition = vi.fn<GeolocationLike['getCurrentPosition']>((success) => {
      success(makePosition(22.1987, 113.5439, 12));
    });

    const result = await requestCurrentPosition({
      geolocation: { getCurrentPosition },
      isSecureContext: true
    });

    expect(result).toEqual({
      ok: true,
      lat: 22.1987,
      lng: 113.5439,
      accuracy: 12,
      usedFallback: false
    });
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true });
  });

  it('falls back to standard network accuracy when high-accuracy times out or is unavailable', async () => {
    const getCurrentPosition = vi.fn<GeolocationLike['getCurrentPosition']>((success, error, opts) => {
      if (opts?.enableHighAccuracy) {
        error?.(makeGeoError(3, 'Timeout'));
      } else {
        success(makePosition(22.2819, 114.1589, 85));
      }
    });

    const result = await requestCurrentPosition({
      geolocation: { getCurrentPosition },
      isSecureContext: true
    });

    expect(result).toEqual({
      ok: true,
      lat: 22.2819,
      lng: 114.1589,
      accuracy: 85,
      usedFallback: true
    });
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true });
    expect(getCurrentPosition.mock.calls[1][2]).toMatchObject({ enableHighAccuracy: false });
  });

  it('does not retry when permission is denied and tailors copy for iOS Home Screen vs Safari', async () => {
    const getCurrentPosition = vi.fn<GeolocationLike['getCurrentPosition']>((_success, error) => {
      error?.(makeGeoError(1, 'User denied Geolocation'));
    });

    const pwaResult = await requestCurrentPosition({
      geolocation: { getCurrentPosition },
      isSecureContext: true,
      isIos: true,
      isStandalone: true
    });

    expect(pwaResult.ok).toBe(false);
    if (!pwaResult.ok) {
      expect(pwaResult.kind).toBe('permission_denied');
      expect(pwaResult.message).toContain('Close and reopen the app');
      expect(pwaResult.message).toContain('Safari Websites');
    }
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);

    const safariMsg = formatGeolocationError('permission_denied', {
      isIos: true,
      isStandalone: false
    });
    expect(safariMsg).toContain('Website Settings');
    expect(safariMsg).toContain('Safari Websites');
  });

  it('reports insecure context before calling geolocation', async () => {
    const getCurrentPosition = vi.fn<GeolocationLike['getCurrentPosition']>();

    const result = await requestCurrentPosition({
      geolocation: { getCurrentPosition },
      isSecureContext: false
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe('insecure_context');
      expect(result.message).toContain('HTTPS');
    }
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it('classifies and formats unavailable vs timeout errors distinctly', () => {
    expect(classifyGeolocationError(makeGeoError(1))).toBe('permission_denied');
    expect(classifyGeolocationError(makeGeoError(2))).toBe('position_unavailable');
    expect(classifyGeolocationError(makeGeoError(3))).toBe('timeout');
    expect(formatGeolocationError('timeout', { isIos: false })).toContain('timed out');
    expect(formatGeolocationError('position_unavailable', { isIos: false })).toContain(
      'Location Services'
    );
  });
});
