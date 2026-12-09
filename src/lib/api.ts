import {
  WS_CLOSE,
  type WsClientMessage,
  type WsServerMessage,
} from '../../shared/protocol.ts';
import type {
  ApiErrorPayload,
  HostActionType,
  HostDashboardState,
  MyVote,
  ParticipantGameState,
  RoomMeta,
  UserProfile,
  VoteOption,
} from '../../shared/types.ts';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Base URL for the deployed Cloudflare Worker when the React frontend is hosted
 * on Cloudflare Pages Free. Leave unset for local same-origin preview (`npm run dev`).
 */
const configuredBase = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export function getApiUrl(path: string): string {
  return configuredBase ? `${configuredBase}${path}` : path;
}

export function getWebSocketUrl(roomCode: string): string {
  const path = `/api/rooms/${encodeURIComponent(roomCode)}/ws`;
  if (configuredBase) {
    const parsed = new URL(configuredBase);
    const protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${parsed.host}${path}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${path}`;
}

// Held strictly in JS memory (never written to localStorage or sessionStorage).
// HttpOnly cookie from the Worker handles full page refreshes automatically.
let inMemoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  inMemoryToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryToken;
}

async function apiFetch<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const { method = 'GET', body } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'fetch',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  let response: Response;
  try {
    response = await fetch(getApiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(
      'Unable to reach the game server. Check your internet connection and retry.',
      0,
      'NETWORK_ERROR'
    );
  }

  let payload: unknown = null;
  const ct = response.headers.get('Content-Type') ?? '';
  if (ct.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const err = (payload ?? {}) as Partial<ApiErrorPayload>;
    const fallbackMessage =
      response.status === 429 || err.code === 'QUOTA_EXCEEDED'
        ? 'Free-tier limit reached temporarily. Please wait a moment and try again.'
        : `Request failed (${response.status}).`;
    const message = extractErrorMessage(payload, fallbackMessage);
    if (response.status === 429 || err.code === 'QUOTA_EXCEEDED') {
      throw new ApiError(message, response.status, err.code ?? 'QUOTA_EXCEEDED');
    }
    throw new ApiError(message, response.status, err.code);
  }

  return payload as T;
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object') {
    return fallback;
  }
  const record = data as { error?: unknown; message?: unknown };
  const raw = record.error !== undefined ? record.error : record.message;
  if (typeof raw === 'string' && raw.trim()) {
    return raw;
  }
  if (raw && typeof raw === 'object') {
    const nested = (raw as { message?: unknown }).message;
    if (typeof nested === 'string' && nested.trim()) {
      return nested;
    }
    try {
      return JSON.stringify(raw);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export interface ResumeSessionResponse {
  authenticated: boolean;
  profile?: UserProfile;
  token?: string;
  state?: ParticipantGameState;
  dashboard?: HostDashboardState;
}

export async function resumeSession(): Promise<ResumeSessionResponse> {
  const data = await apiFetch<ResumeSessionResponse>('/api/session');
  if (data.authenticated && data.token) {
    setSessionToken(data.token);
  }
  return data;
}

export function fetchRoomMeta(roomCode: string): Promise<RoomMeta> {
  return apiFetch<RoomMeta>(`/api/rooms/${encodeURIComponent(roomCode)}/meta`);
}

export async function createRoom(displayName?: string): Promise<{
  roomCode: string;
  token: string;
  profile: UserProfile;
  dashboard: HostDashboardState;
}> {
  const data = await apiFetch<{
    roomCode: string;
    token: string;
    profile: UserProfile;
    dashboard: HostDashboardState;
  }>('/api/rooms', {
    method: 'POST',
    body: displayName ? { displayName } : {},
  });
  setSessionToken(data.token);
  return data;
}

export async function joinRoom(
  roomCode: string,
  displayName: string
): Promise<{
  roomCode: string;
  token: string;
  profile: UserProfile;
  state: ParticipantGameState;
}> {
  const data = await apiFetch<{
    roomCode: string;
    token: string;
    profile: UserProfile;
    state: ParticipantGameState;
  }>(`/api/rooms/${encodeURIComponent(roomCode)}/join`, {
    method: 'POST',
    body: { displayName },
  });
  setSessionToken(data.token);
  return data;
}

export async function leaveRoomSession(): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>('/api/leave', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

// -----------------------------------------------------------------------------
// Managed WebSocket Client (Zero Polling + Hibernation-Friendly 'ping' Heartbeat)
// -----------------------------------------------------------------------------

export interface RoomSocketCallbacks {
  onState: (state: ParticipantGameState) => void;
  onHost: (dashboard: HostDashboardState) => void;
  onCount: (participantCount: number, connectedCount: number) => void;
  onVoteAck: (vote: MyVote) => void;
  onError: (code: string, message: string) => void;
  onRoomClosed: (reason: string) => void;
  onConnectionChange: (status: 'connecting' | 'connected' | 'reconnecting') => void;
}

export class RoomSocketClient {
  private roomCode: string;
  private token: string;
  private view: 'play' | 'host';
  private callbacks: RoomSocketCallbacks;

  private ws: WebSocket | null = null;
  private disposed = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private attempt = 0;

  constructor(
    roomCode: string,
    token: string,
    initialView: 'play' | 'host',
    callbacks: RoomSocketCallbacks
  ) {
    this.roomCode = roomCode;
    this.token = token;
    this.view = initialView;
    this.callbacks = callbacks;
    this.connect();
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private connect(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.callbacks.onConnectionChange(this.attempt === 0 ? 'connecting' : 'reconnecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(getWebSocketUrl(this.roomCode));
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.addEventListener('open', () => {
      if (this.disposed || this.ws !== socket) return;
      this.attempt = 0;
      this.callbacks.onConnectionChange('connected');

      // Authenticate inside the first encrypted WS message (keeps secret token out of URLs)
      this.rawSend({ type: 'auth', token: this.token, view: this.view });

      // Send tiny plain-text 'ping' every 45s.
      // Answered with 'pong' by Cloudflare DO WebSocket Auto-Response WITHOUT waking compute!
      this.pingTimer = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send('ping');
          } catch {
            // handled on close
          }
        }
      }, 45_000);
    });

    socket.addEventListener('message', (event) => {
      if (this.disposed || typeof event.data !== 'string') return;
      if (event.data === 'pong') return;

      let parsed: WsServerMessage;
      try {
        parsed = JSON.parse(event.data) as WsServerMessage;
      } catch {
        return;
      }

      switch (parsed.type) {
        case 'state':
          this.callbacks.onState(parsed.data);
          break;
        case 'host':
          this.callbacks.onHost(parsed.data);
          break;
        case 'count':
          this.callbacks.onCount(parsed.participantCount, parsed.connectedCount);
          break;
        case 'vote_ack':
          this.callbacks.onVoteAck(parsed.vote);
          break;
        case 'error':
          this.callbacks.onError(
            parsed.code,
            extractErrorMessage(parsed, 'Something went wrong. Please retry.')
          );
          break;
        case 'room_closed':
          this.disposed = true;
          this.clearTimers();
          this.callbacks.onRoomClosed(parsed.reason);
          break;
      }
    });

    socket.addEventListener('close', (event) => {
      if (this.ws === socket) {
        this.ws = null;
      }
      this.clearTimers();
      if (this.disposed) return;

      if (
        event.code === WS_CLOSE.ROOM_CLOSED ||
        event.code === WS_CLOSE.ROOM_NOT_FOUND
      ) {
        this.disposed = true;
        this.callbacks.onRoomClosed('This room has closed or expired.');
        return;
      }

      if (event.code === WS_CLOSE.REMOVED_BY_RESET) {
        this.disposed = true;
        this.callbacks.onRoomClosed('The host cleared the room. Rejoin with the room code to play again.');
        return;
      }

      if (event.code === WS_CLOSE.UNAUTHORIZED) {
        this.disposed = true;
        this.callbacks.onRoomClosed('Your session token expired. Please rejoin the room.');
        return;
      }

      if (event.code === WS_CLOSE.QUOTA_EXCEEDED) {
        this.callbacks.onError(
          'QUOTA_EXCEEDED',
          'Free-tier connection limit reached temporarily. Reconnecting with backoff…'
        );
      }

      this.scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // 'close' fires immediately afterwards and handles reconnect
    });
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.callbacks.onConnectionChange('reconnecting');
    // Jittered exponential backoff (1s -> 2s -> 4s -> 8s -> 15s cap) to prevent thundering herd
    const base = Math.min(1000 * 2 ** this.attempt, 15_000);
    const jitter = Math.floor(Math.random() * 500);
    this.attempt = Math.min(this.attempt + 1, 5);
    this.reconnectTimer = window.setTimeout(() => {
      this.connect();
    }, base + jitter);
  }

  private rawSend(payload: WsClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  setView(nextView: 'play' | 'host'): void {
    this.view = nextView;
    this.rawSend({ type: 'set_view', view: nextView });
  }

  sendVote(questionId: string, selectedOption: VoteOption): boolean {
    return this.rawSend({ type: 'vote', questionId, selectedOption });
  }

  sendHostAction(action: HostActionType, clearParticipants?: boolean): boolean {
    return this.rawSend({
      type: 'host_action',
      action,
      ...(clearParticipants !== undefined ? { clearParticipants } : {}),
    });
  }

  requestSync(): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      if (!this.disposed && this.reconnectTimer === null) {
        this.connect();
      }
      return false;
    }
    return this.rawSend({ type: 'sync' });
  }

  close(): void {
    this.disposed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(WS_CLOSE.NORMAL, 'Client closed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
