import type {
  ApiErrorPayload,
  HostActionType,
  HostDashboardState,
  HostSetupStatus,
  MyVote,
  ParticipantGameState,
  UserProfile,
  VoteOption,
} from '../../shared/types';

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

// Held strictly in JS memory (never written to localStorage or sessionStorage).
// HttpOnly cookie handles browser refreshes automatically; Bearer header acts as
// a reliable fallback when third-party iframe cookies are restricted.
let inMemoryToken: string | null = null;

export function setSessionToken(token: string | null): void {
  inMemoryToken = token;
}

export function getSessionToken(): string | null {
  return inMemoryToken;
}

async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
  } = {}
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

  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'include',
  });

  let payload: unknown = null;
  const contentType = response.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const errPayload = (payload ?? {}) as Partial<ApiErrorPayload>;
    throw new ApiError(
      errPayload.error ?? `Request failed (${response.status})`,
      response.status,
      errPayload.code
    );
  }

  return payload as T;
}

export interface MeResponse {
  authenticated: boolean;
  profile?: UserProfile;
  token?: string;
  status: HostSetupStatus;
}

export function fetchPublicStatus(): Promise<HostSetupStatus> {
  return apiFetch<HostSetupStatus>('/api/status');
}

export async function fetchCurrentSession(): Promise<MeResponse> {
  const data = await apiFetch<MeResponse>('/api/me');
  if (data.authenticated && data.token) {
    setSessionToken(data.token);
  }
  return data;
}

export async function joinGameByName(displayName: string): Promise<{
  profile: UserProfile;
  state: ParticipantGameState;
}> {
  const data = await apiFetch<{
    profile: UserProfile;
    token: string;
    state: ParticipantGameState;
  }>('/api/join', {
    method: 'POST',
    body: { displayName },
  });
  setSessionToken(data.token);
  return { profile: data.profile, state: data.state };
}

export async function claimHostSession(input: {
  displayName?: string;
  passcode: string;
}): Promise<{ profile: UserProfile; dashboard: HostDashboardState }> {
  const data = await apiFetch<{
    profile: UserProfile;
    token: string;
    dashboard: HostDashboardState;
  }>('/api/host/claim', {
    method: 'POST',
    body: input,
  });
  setSessionToken(data.token);
  return { profile: data.profile, dashboard: data.dashboard };
}

export async function loginHostSession(input: {
  displayName?: string;
  passcode: string;
}): Promise<{ profile: UserProfile; dashboard: HostDashboardState }> {
  const data = await apiFetch<{
    profile: UserProfile;
    token: string;
    dashboard: HostDashboardState;
  }>('/api/host/login', {
    method: 'POST',
    body: input,
  });
  setSessionToken(data.token);
  return { profile: data.profile, dashboard: data.dashboard };
}

export async function leaveSession(): Promise<void> {
  try {
    await apiFetch<{ ok: boolean }>('/api/logout', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

export function fetchParticipantGameState(): Promise<ParticipantGameState> {
  return apiFetch<ParticipantGameState>('/api/game/state');
}

export function submitParticipantVote(input: {
  sessionId: string;
  questionId: string;
  selectedOption: VoteOption;
}): Promise<{ vote: MyVote }> {
  return apiFetch<{ vote: MyVote }>('/api/votes', {
    method: 'POST',
    body: input,
  });
}

export function fetchHostDashboard(): Promise<HostDashboardState> {
  return apiFetch<HostDashboardState>('/api/host/dashboard');
}

export function triggerHostAction(
  action: HostActionType,
  options?: { clearParticipants?: boolean }
): Promise<HostDashboardState> {
  return apiFetch<HostDashboardState>('/api/host/action', {
    method: 'POST',
    body: {
      action,
      ...(options?.clearParticipants !== undefined
        ? { clearParticipants: options.clearParticipants }
        : {}),
    },
  });
}

/**
 * Connects to GET /api/stream using Fetch streaming so both HttpOnly cookies
 * and in-memory Authorization Bearer tokens work (never leaking tokens in URLs).
 */
export function subscribeLiveStream(params: {
  view: 'play' | 'host';
  onParticipantState?: (state: ParticipantGameState) => void;
  onHostDashboard?: (dashboard: HostDashboardState) => void;
  onSignedOut?: (reason?: string) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  const { view, onParticipantState, onHostDashboard, onSignedOut, onConnectionChange } = params;
  let disposed = false;
  let controller: AbortController | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const scheduleReconnect = () => {
    if (disposed) return;
    onConnectionChange?.(false);
    const delay = Math.min(1000 * 2 ** attempt, 8000);
    attempt = Math.min(attempt + 1, 5);
    retryTimer = window.setTimeout(() => {
      void connect();
    }, delay);
  };

  const dispatchEvent = (eventName: string, dataText: string) => {
    if (!dataText) return;
    try {
      const parsed: unknown = JSON.parse(dataText);
      if (eventName === 'state') {
        onParticipantState?.(parsed as ParticipantGameState);
      } else if (eventName === 'host') {
        onHostDashboard?.(parsed as HostDashboardState);
      } else if (eventName === 'signed_out') {
        const reason = (parsed as { reason?: string })?.reason;
        onSignedOut?.(reason);
      }
    } catch {
      // Ignore malformed chunk
    }
  };

  const connect = async () => {
    if (disposed) return;
    controller = new AbortController();
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
    };
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }

    try {
      const response = await fetch(`/api/stream?view=${view}`, {
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

      if (response.status === 401) {
        onConnectionChange?.(false);
        onSignedOut?.('Your session ended. Enter your name to rejoin.');
        return;
      }

      if (!response.ok || !response.body) {
        scheduleReconnect();
        return;
      }

      attempt = 0;
      onConnectionChange?.(true);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!disposed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const rawBlock = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);

          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of rawBlock.split('\n')) {
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }

          if (dataLines.length > 0) {
            dispatchEvent(eventName, dataLines.join('\n'));
          }

          boundary = buffer.indexOf('\n\n');
        }
      }

      if (!disposed) {
        scheduleReconnect();
      }
    } catch {
      if (!disposed) {
        scheduleReconnect();
      }
    }
  };

  void connect();

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
    }
    controller?.abort();
  };
}
