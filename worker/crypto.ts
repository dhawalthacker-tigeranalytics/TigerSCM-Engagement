const encoder = new TextEncoder();

/** Generates a 256-bit cryptographically random URL-safe token. */
export function generateSecureToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Computes lowercase hex SHA-256 hash using Web Crypto (tokens are never stored in plaintext). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/** Constant-time string comparison for fixed-length hex hashes. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Detects Cloudflare free-tier quota, rate limit, or storage limit errors. */
export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    msg.includes('quota') ||
    msg.includes('limit exceeded') ||
    msg.includes('exceeded') ||
    msg.includes('storage is full') ||
    msg.includes('sqlite_full') ||
    msg.includes('overloaded') ||
    msg.includes('too many requests')
  );
}
