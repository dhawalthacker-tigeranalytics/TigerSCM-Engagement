import { SESSION_COOKIE_MAX_AGE, SESSION_COOKIE_NAME, type WorkerEnv } from './env.ts';

function parseAllowedOrigins(env: WorkerEnv): string[] {
  return (env.ALLOWED_ORIGINS ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s.startsWith('http://') || s.startsWith('https://'));
}

function isLocalOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

/**
 * Validates the Origin header against same-origin, localhost (dev), or the
 * configured ALLOWED_ORIGINS allowlist (e.g. your Cloudflare Pages URL).
 * Never emits wildcard `*` CORS headers on authenticated endpoints.
 */
export function resolveAllowedOrigin(request: Request, env: WorkerEnv): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) return null;

  const normalized = origin.replace(/\/+$/, '');
  const reqOrigin = new URL(request.url).origin;
  if (normalized === reqOrigin) return normalized;
  if (isLocalOrigin(normalized)) return normalized;

  const allowlist = parseAllowedOrigins(env);
  if (allowlist.includes(normalized)) {
    return normalized;
  }

  return null;
}

export function isOriginPermitted(request: Request, env: WorkerEnv): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true; // Non-browser clients / same-origin navigation
  return resolveAllowedOrigin(request, env) !== null;
}

export function buildSecurityHeaders(
  request: Request,
  env: WorkerEnv,
  extra: Record<string, string> = {}
): Headers {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    Vary: 'Origin',
    ...extra,
  });

  const allowed = resolveAllowedOrigin(request, env);
  if (allowed) {
    headers.set('Access-Control-Allow-Origin', allowed);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }

  return headers;
}

export function jsonResponse(
  request: Request,
  env: WorkerEnv,
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildSecurityHeaders(request, env, extraHeaders),
  });
}

export function errorResponse(
  request: Request,
  env: WorkerEnv,
  error: string,
  status: number,
  code?: string
): Response {
  return jsonResponse(request, env, code ? { error, code } : { error }, status);
}

export function handleCorsPreflight(request: Request, env: WorkerEnv): Response {
  const allowed = resolveAllowedOrigin(request, env);
  if (!allowed) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': allowed,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
  });
}

export function buildSessionCookie(request: Request, roomCode: string, token: string): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const value = encodeURIComponent(`${roomCode}.${token}`);
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_COOKIE_MAX_AGE}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(request: Request): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function readSessionToken(request: Request, expectedRoomCode?: string): {
  roomCode: string | null;
  token: string | null;
} {
  const auth = request.headers.get('Authorization');
  if (auth) {
    const m = /^Bearer\s+([^\s]+)$/i.exec(auth.trim());
    if (m) {
      return { roomCode: expectedRoomCode ?? null, token: m[1] };
    }
  }

  const cookieHeader = request.headers.get('Cookie');
  if (!cookieHeader) return { roomCode: null, token: null };

  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const raw = decodeURIComponent(part.slice(eq + 1).trim());
    const dot = raw.indexOf('.');
    if (dot === -1) return { roomCode: null, token: null };
    const code = raw.slice(0, dot);
    const token = raw.slice(dot + 1);
    if (expectedRoomCode && code !== expectedRoomCode) {
      return { roomCode: code, token: null };
    }
    return { roomCode: code, token };
  }

  return { roomCode: null, token: null };
}
