import {
  createRoomBodySchema,
  generateRoomCode,
  joinRoomBodySchema,
  roomCodeParamSchema,
} from '../shared/protocol.ts';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  errorResponse,
  handleCorsPreflight,
  isOriginPermitted,
  jsonResponse,
  readSessionToken,
} from './cors.ts';
import { isQuotaExceededError } from './crypto.ts';
import type { WorkerEnv } from './env.ts';

export { GameRoom } from './gameRoom.ts';

const MAX_HTTP_BODY_BYTES = 4096;

async function readJson(request: Request): Promise<unknown> {
  const len = request.headers.get('Content-Length');
  if (len && Number(len) > MAX_HTTP_BODY_BYTES) {
    throw new Error('PAYLOAD_TOO_LARGE');
  }
  const text = await request.text();
  if (text.length > MAX_HTTP_BODY_BYTES) {
    throw new Error('PAYLOAD_TOO_LARGE');
  }
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function getRoomStub(env: WorkerEnv, roomCode: string): DurableObjectStub {
  const id = env.GAME_ROOMS.idFromName(roomCode);
  return env.GAME_ROOMS.get(id);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    // CORS preflight for Cloudflare Pages -> Workers requests
    if (method === 'OPTIONS') {
      return handleCorsPreflight(request, env);
    }

    // Strict origin check on all API and WebSocket routes
    if (!isOriginPermitted(request, env)) {
      return errorResponse(
        request,
        env,
        'Origin not permitted. Add your Cloudflare Pages URL to ALLOWED_ORIGINS in wrangler.jsonc.',
        403,
        'ORIGIN_NOT_ALLOWED'
      );
    }

    try {
      // Tiny health check (does NOT touch any Durable Object!)
      if (pathname === '/api/health' && method === 'GET') {
        return jsonResponse(request, env, {
          ok: true,
          runtime: 'cloudflare-workers-free',
          storage: 'durable-objects-sqlite',
          realtime: 'websocket-hibernation',
        });
      }

      // POST /api/rooms — create a new room with a unique 6-character code and secure host token
      if (pathname === '/api/rooms' && method === 'POST') {
        let rawBody: unknown;
        try {
          rawBody = await readJson(request);
        } catch (err) {
          const msg = err instanceof Error ? err.message : '';
          return errorResponse(
            request,
            env,
            msg === 'PAYLOAD_TOO_LARGE' ? 'Request payload too large.' : 'Invalid JSON body.',
            msg === 'PAYLOAD_TOO_LARGE' ? 413 : 400,
            'BAD_REQUEST'
          );
        }

        const parsed = createRoomBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          return errorResponse(
            request,
            env,
            parsed.error.issues[0]?.message ?? 'Invalid display name.',
            400,
            'VALIDATION_ERROR'
          );
        }

        for (let attempt = 0; attempt < 4; attempt++) {
          const roomCode = generateRoomCode((arr) => crypto.getRandomValues(arr));
          const stub = getRoomStub(env, roomCode);
          const doRes = await stub.fetch('https://room.internal/internal/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomCode, displayName: parsed.data.displayName }),
          });

          if (doRes.status === 409) {
            continue; // Rare collision, retry with a fresh code
          }

          const payload = (await doRes.json()) as {
            roomCode?: string;
            token?: string;
            error?: string;
            code?: string;
          };

          if (!doRes.ok) {
            return errorResponse(
              request,
              env,
              payload.error ?? 'Could not create room.',
              doRes.status,
              payload.code
            );
          }

          const cookie = buildSessionCookie(request, payload.roomCode!, payload.token!);
          return jsonResponse(request, env, payload, 201, { 'Set-Cookie': cookie });
        }

        return errorResponse(
          request,
          env,
          'Could not allocate a unique room code. Please try again.',
          503,
          'ROOM_CODE_UNAVAILABLE'
        );
      }

      // GET /api/session — resume from HttpOnly cookie when refreshing the page
      if (pathname === '/api/session' && method === 'GET') {
        const { roomCode, token } = readSessionToken(request);
        if (!roomCode || !token) {
          return jsonResponse(request, env, { authenticated: false });
        }
        const validCode = roomCodeParamSchema.safeParse(roomCode);
        if (!validCode.success) {
          return jsonResponse(
            request,
            env,
            { authenticated: false },
            200,
            { 'Set-Cookie': buildClearSessionCookie(request) }
          );
        }

        const stub = getRoomStub(env, validCode.data);
        const doRes = await stub.fetch('https://room.internal/internal/resume', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });

        if (!doRes.ok) {
          return jsonResponse(
            request,
            env,
            { authenticated: false },
            200,
            { 'Set-Cookie': buildClearSessionCookie(request) }
          );
        }

        const payload = await doRes.json();
        return jsonResponse(request, env, payload);
      }

      // POST /api/leave — clear HttpOnly cookie (keeps cast votes intact)
      if (pathname === '/api/leave' && method === 'POST') {
        return jsonResponse(
          request,
          env,
          { ok: true },
          200,
          { 'Set-Cookie': buildClearSessionCookie(request) }
        );
      }

      // Match /api/rooms/:code/(meta|join|ws)
      const roomMatch = /^\/api\/rooms\/([^/]+)\/(meta|join|ws)$/.exec(pathname);
      if (roomMatch) {
        const [, rawCode, action] = roomMatch;
        // Validate room code BEFORE invoking Durable Object (prevents free-tier abuse!)
        const codeParsed = roomCodeParamSchema.safeParse(rawCode);
        if (!codeParsed.success) {
          return errorResponse(
            request,
            env,
            'Enter a valid 6-character room code (letters A–Z and numbers 2–9).',
            400,
            'INVALID_ROOM_CODE'
          );
        }
        const roomCode = codeParsed.data;
        const stub = getRoomStub(env, roomCode);

        if (action === 'meta' && method === 'GET') {
          const doRes = await stub.fetch(`https://room.internal/internal/meta?code=${roomCode}`);
          const payload = await doRes.json();
          return jsonResponse(request, env, payload, doRes.status);
        }

        if (action === 'join' && method === 'POST') {
          let rawBody: unknown;
          try {
            rawBody = await readJson(request);
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            return errorResponse(
              request,
              env,
              msg === 'PAYLOAD_TOO_LARGE' ? 'Request payload too large.' : 'Invalid JSON body.',
              msg === 'PAYLOAD_TOO_LARGE' ? 413 : 400,
              'BAD_REQUEST'
            );
          }

          const parsed = joinRoomBodySchema.safeParse(rawBody);
          if (!parsed.success) {
            return errorResponse(
              request,
              env,
              parsed.error.issues[0]?.message ?? 'Please enter a valid display name.',
              400,
              'VALIDATION_ERROR'
            );
          }

          const doRes = await stub.fetch('https://room.internal/internal/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ displayName: parsed.data.displayName }),
          });

          const payload = (await doRes.json()) as {
            roomCode?: string;
            token?: string;
            error?: string;
            code?: string;
          };

          if (!doRes.ok) {
            return errorResponse(
              request,
              env,
              payload.error ?? 'Could not join room.',
              doRes.status,
              payload.code
            );
          }

          const cookie = buildSessionCookie(request, payload.roomCode!, payload.token!);
          return jsonResponse(request, env, payload, 201, { 'Set-Cookie': cookie });
        }

        if (action === 'ws' && method === 'GET') {
          return stub.fetch('https://room.internal/internal/ws', {
            headers: request.headers,
          });
        }
      }

      return errorResponse(request, env, 'Endpoint not found.', 404, 'NOT_FOUND');
    } catch (err) {
      if (isQuotaExceededError(err)) {
        return errorResponse(
          request,
          env,
          'Cloudflare free-tier quota temporarily reached. Please retry in a few moments.',
          429,
          'QUOTA_EXCEEDED'
        );
      }
      return errorResponse(request, env, 'Unexpected server error.', 500, 'INTERNAL_ERROR');
    }
  },
} satisfies ExportedHandler<WorkerEnv>;
