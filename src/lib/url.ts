/**
 * Returns a validated http(s) URL string, or null if empty/invalid/unsafe (e.g. javascript:).
 */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a user-typed link input before saving:
 * - Empty string -> { value: null, error: null }
 * - Bare domain/path (e.g. "example.com/tickets") -> prepends "https://"
 * - Rejects non-http(s) protocols (e.g. "javascript:", "data:") or malformed URLs
 */
export function normalizeUserUrlInput(raw: string): { value: string | null; error: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, error: null };

  // If the user explicitly typed a scheme (e.g. "javascript:", "ftp:", "http:"), validate as-is.
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  const validated = safeHttpUrl(candidate);
  if (!validated) {
    return { value: null, error: 'Please enter a valid http:// or https:// link.' };
  }
  return { value: validated, error: null };
}
