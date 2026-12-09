import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket as WsSocket } from 'ws';
import {
  createRoomBodySchema,
  disambiguateDisplayName,
  generateRoomCode,
  joinRoomBodySchema,
  MAX_PARTICIPANTS_PER_ROOM,
  MAX_WS_MESSAGE_BYTES,
  ROOM_ENDED_TTL_MS,
  ROOM_IDLE_TTL_MS,
  roomCodeParamSchema,
  WS_CLOSE,
  wsClientMessageSchema,
  type WsServerMessage,
} from './shared/protocol.ts';
import {
  calculatePercentages,
  GAME_TITLE,
  OFFICE_EDITION_QUESTIONS,
} from './shared/questions.ts';
import type {
  GameSession,
  GameStatus,
  HostActionType,
  HostDashboardState,
  MyVote,
  ParticipantGameState,
  Question,
  RevealedParticipant,
  RoomMeta,
  RoundAggregate,
  UserProfile,
  UserRole,
  VoteOption,
} from './shared/types.ts';

/**
 * Local Node/Express + WebSocket mirror of `worker/index.ts` + `worker/gameRoom.ts`
 * used for local development preview (`npm run dev` on port 3000).
 *
 * Production hosting uses Cloudflare Pages Free (`dist/`) + Cloudflare Workers Free
 * with SQLite-backed Durable Objects (`worker/index.ts`, `wrangler.jsonc`).
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'wyr_session';
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 3;
const MAX_LOCAL_ROOMS = 200;

interface StoredParticipant {
  id: string;
  displayName: string;
  tokenHash: string;
  role: UserRole;
  joinedAt: string;
}

interface StoredVote {
  id: string;
  questionId: string;
  participantId: string;
  selectedOption: VoteOption;
  createdAt: string;
}

interface LocalSocketMeta {
  ws: WsSocket;
  authed: boolean;
  userId: string | null;
  role: UserRole | null;
  view: 'play' | 'host';
}

interface LocalRoom {
  roomCode: string;
  title: string;
  hostTokenHash: string;
  hostUserId: string;
  status: GameStatus;
  currentRound: number;
  votingOpen: boolean;
  resultsVisible: boolean;
  namesVisible: boolean;
  expiresAt: number;
  createdAt: string;
  updatedAt: string;
  participants: Map<string, StoredParticipant>;
  tokenIndex: Map<string, string>; // tokenHash -> userId
  votes: Map<string, StoredVote>; // `${questionId}:${participantId}` -> vote
  sockets: Set<LocalSocketMeta>;
}

const rooms = new Map<string, LocalRoom>();

function generateSecureToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function buildQuestions(roomCode: string): Question[] {
  return OFFICE_EDITION_QUESTIONS.map((q) => ({
    id: `round-${q.roundNumber}`,
    sessionId: roomCode,
    roundNumber: q.roundNumber,
    title: q.title,
    questionText: q.questionText,
    optionA: q.optionA,
    optionB: q.optionB,
  }));
}

function getConnectedIds(room: LocalRoom): Set<string> {
  const ids = new Set<string>();
  for (const s of room.sockets) {
    if (s.authed && s.userId && s.ws.readyState === 1) {
      ids.add(s.userId);
    }
  }
  return ids;
}

function sendWs(ws: WsSocket, msg: WsServerMessage): void {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // cleaned up on close
  }
}

function touchExpiry(room: LocalRoom): void {
  const ttl = room.status === 'ended' ? ROOM_ENDED_TTL_MS : ROOM_IDLE_TTL_MS;
  room.expiresAt = Date.now() + ttl;
}

function purgeRoom(roomCode: string, reason: string): void {
  const room = rooms.get(roomCode);
  if (!room) return;
  for (const s of room.sockets) {
    sendWs(s.ws, { type: 'room_closed', reason });
    try {
      s.ws.close(WS_CLOSE.ROOM_CLOSED, 'Room closed');
    } catch {
      // ignore
    }
  }
  room.sockets.clear();
  room.votes.clear();
  room.participants.clear();
  room.tokenIndex.clear();
  rooms.delete(roomCode);
}

function getActiveRoom(roomCode: string): LocalRoom | null {
  const room = rooms.get(roomCode);
  if (!room) return null;
  if (Date.now() >= room.expiresAt) {
    purgeRoom(roomCode, 'This room expired due to inactivity and temporary data has been deleted.');
    return null;
  }
  return room;
}

function buildAggregates(room: LocalRoom, questions: Question[]): RoundAggregate[] {
  const counts = new Map<string, { a: number; b: number }>();
  for (const q of questions) counts.set(q.id, { a: 0, b: 0 });
  for (const v of room.votes.values()) {
    const entry = counts.get(v.questionId);
    if (!entry) continue;
    if (v.selectedOption === 'A') entry.a += 1;
    else entry.b += 1;
  }
  return questions.map((q) => {
    const c = counts.get(q.id) ?? { a: 0, b: 0 };
    const { totalVotes, optionAPercent, optionBPercent } = calculatePercentages(c.a, c.b);
    return {
      questionId: q.id,
      roundNumber: q.roundNumber,
      optionACount: c.a,
      optionBCount: c.b,
      totalVotes,
      optionAPercent,
      optionBPercent,
    };
  });
}

function toGameSession(room: LocalRoom, connectedCount: number): GameSession {
  return {
    id: room.roomCode,
    roomCode: room.roomCode,
    title: room.title,
    status: room.status,
    currentRound: room.currentRound,
    votingOpen: room.votingOpen,
    resultsVisible: room.resultsVisible,
    namesVisible: room.namesVisible,
    totalRounds: OFFICE_EDITION_QUESTIONS.length,
    participantCount: room.participants.size,
    connectedCount,
    expiresAt: new Date(room.expiresAt).toISOString(),
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function buildParticipantState(room: LocalRoom, participant: StoredParticipant): ParticipantGameState {
  const questions = buildQuestions(room.roomCode);
  const connectedCount = getConnectedIds(room).size;
  const { namesVisible: _hidden, ...publicSession } = toGameSession(room, connectedCount);

  const currentQuestion =
    room.status === 'waiting'
      ? null
      : questions.find((q) => q.roundNumber === room.currentRound) ?? null;

  const curVote = currentQuestion
    ? room.votes.get(`${currentQuestion.id}:${participant.id}`) ?? null
    : null;

  const myCurrentVote: MyVote | null = curVote
    ? {
        id: curVote.id,
        questionId: curVote.questionId,
        selectedOption: curVote.selectedOption,
        createdAt: curVote.createdAt,
      }
    : null;

  let currentResults: RoundAggregate | null = null;
  let finalSummary: ParticipantGameState['finalSummary'] = null;

  if (room.status === 'ended') {
    const aggregates = buildAggregates(room, questions);
    if (currentQuestion) {
      currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
    }
    let myVotesCount = 0;
    const rounds = questions.map((q) => {
      const mine = room.votes.get(`${q.id}:${participant.id}`)?.selectedOption ?? null;
      if (mine) myVotesCount += 1;
      return {
        question: q,
        results: aggregates.find((a) => a.questionId === q.id)!,
        mySelectedOption: mine,
      };
    });
    finalSummary = {
      totalParticipants: room.participants.size,
      totalVotesSubmitted: room.votes.size,
      myVotesCount,
      rounds,
    };
  } else if (room.resultsVisible && currentQuestion) {
    const aggregates = buildAggregates(room, questions);
    currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
  }

  return {
    profile: {
      id: participant.id,
      displayName: participant.displayName,
      role: participant.role,
    },
    session: publicSession,
    currentQuestion,
    myCurrentVote,
    currentResults,
    finalSummary,
  };
}

function buildHostDashboard(room: LocalRoom): HostDashboardState {
  const questions = buildQuestions(room.roomCode);
  const currentQuestion = questions.find((q) => q.roundNumber === room.currentRound) ?? null;
  const roundResults = buildAggregates(room, questions);
  const currentResults = currentQuestion
    ? roundResults.find((r) => r.questionId === currentQuestion.id) ?? null
    : null;

  const connectedIds = getConnectedIds(room);
  const totalParticipants = room.participants.size;
  const votedCurrentRound = currentResults?.totalVotes ?? 0;
  const remainingCurrentRound = Math.max(0, totalParticipants - votedCurrentRound);
  const participationPercent =
    totalParticipants > 0
      ? Math.min(100, Math.round((votedCurrentRound / totalParticipants) * 100))
      : 0;

  let revealedParticipants: RevealedParticipant[] | null = null;
  if (room.namesVisible) {
    const roundsVotedByUser = new Map<string, number>();
    const votedCurrentSet = new Set<string>();
    for (const v of room.votes.values()) {
      roundsVotedByUser.set(v.participantId, (roundsVotedByUser.get(v.participantId) ?? 0) + 1);
      if (currentQuestion && v.questionId === currentQuestion.id) {
        votedCurrentSet.add(v.participantId);
      }
    }
    revealedParticipants = Array.from(room.participants.values())
      .map((p) => ({
        id: p.id,
        displayName: p.displayName,
        joinedAt: p.joinedAt,
        online: connectedIds.has(p.id),
        hasVotedCurrentRound: votedCurrentSet.has(p.id),
        totalRoundsVoted: roundsVotedByUser.get(p.id) ?? 0,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  return {
    session: toGameSession(room, connectedIds.size),
    questions,
    currentQuestion,
    stats: {
      totalParticipants,
      connectedParticipants: connectedIds.size,
      votedCurrentRound,
      remainingCurrentRound,
      participationPercent,
      totalVotesAllRounds: room.votes.size,
    },
    roundResults,
    currentResults,
    revealedParticipants,
  };
}

function broadcastHosts(room: LocalRoom): void {
  let cached: HostDashboardState | null = null;
  for (const s of room.sockets) {
    if (s.authed && s.role === 'host' && s.view === 'host') {
      if (!cached) cached = buildHostDashboard(room);
      sendWs(s.ws, { type: 'host', data: cached });
    }
  }
}

function broadcastCounts(room: LocalRoom): void {
  const participantCount = room.participants.size;
  const connectedCount = getConnectedIds(room).size;
  let hostSnap: HostDashboardState | null = null;
  for (const s of room.sockets) {
    if (!s.authed) continue;
    if (s.role === 'host' && s.view === 'host') {
      if (!hostSnap) hostSnap = buildHostDashboard(room);
      sendWs(s.ws, { type: 'host', data: hostSnap });
    } else {
      sendWs(s.ws, { type: 'count', participantCount, connectedCount });
    }
  }
}

function broadcastFullState(room: LocalRoom): void {
  let hostSnap: HostDashboardState | null = null;
  for (const s of room.sockets) {
    if (!s.authed || !s.userId) continue;
    if (s.role === 'host' && s.view === 'host') {
      if (!hostSnap) hostSnap = buildHostDashboard(room);
      sendWs(s.ws, { type: 'host', data: hostSnap });
      continue;
    }
    const p = room.participants.get(s.userId);
    if (!p) {
      sendWs(s.ws, {
        type: 'room_closed',
        reason: 'The host cleared the room roster. Rejoin with the room code to play again.',
      });
      try {
        s.ws.close(WS_CLOSE.REMOVED_BY_RESET, 'Cleared by reset');
      } catch {
        // ignore
      }
      continue;
    }
    sendWs(s.ws, { type: 'state', data: buildParticipantState(room, p) });
  }
}

function isHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, roomCode: string, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(`${roomCode}.${token}`)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_COOKIE_MAX_AGE}`,
  ];
  if (isHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function parseSessionCookie(cookieHeader: string | undefined): {
  roomCode: string | null;
  token: string | null;
} {
  if (!cookieHeader) return { roomCode: null, token: null };
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE_NAME) continue;
    const raw = decodeURIComponent(part.slice(eq + 1).trim());
    const dot = raw.indexOf('.');
    if (dot === -1) return { roomCode: null, token: null };
    return { roomCode: raw.slice(0, dot), token: raw.slice(dot + 1) };
  }
  return { roomCode: null, token: null };
}

// Periodic expiry sweep (mirrors Durable Object alarm() behavior locally)
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now >= room.expiresAt) {
      purgeRoom(
        code,
        room.status === 'ended'
          ? 'This completed game session has expired and temporary data has been deleted.'
          : 'This room expired due to inactivity and temporary data has been deleted.'
      );
    }
  }
}, 60_000).unref();

// -----------------------------------------------------------------------------
// Express HTTP API (exact mirror of worker/index.ts)
// -----------------------------------------------------------------------------

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '8kb' }));

app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const expectedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
          .split(',')[0]
          .trim();
        if (expectedHost && originHost !== expectedHost) {
          res.status(403).json({ error: 'Cross-origin request rejected.', code: 'ORIGIN_NOT_ALLOWED' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.', code: 'ORIGIN_NOT_ALLOWED' });
        return;
      }
    }
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    runtime: 'local-preview-node',
    storage: 'in-memory-mirror',
    realtime: 'websocket',
  });
});

app.post('/api/rooms', (req, res) => {
  if (rooms.size >= MAX_LOCAL_ROOMS) {
    res.status(429).json({
      error: 'Maximum active rooms reached temporarily. Please try again shortly.',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  const parsed = createRoomBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid host name.',
      code: 'VALIDATION_ERROR',
    });
    return;
  }

  let roomCode = '';
  for (let i = 0; i < 6; i++) {
    const candidate = generateRoomCode((arr) => crypto.randomFillSync(arr));
    if (!getActiveRoom(candidate)) {
      roomCode = candidate;
      break;
    }
  }
  if (!roomCode) {
    res.status(503).json({ error: 'Could not allocate room code. Retry.', code: 'ROOM_CODE_UNAVAILABLE' });
    return;
  }

  const now = new Date().toISOString();
  const hostToken = generateSecureToken();
  const hostTokenHash = sha256Hex(hostToken);
  const hostUserId = crypto.randomUUID();
  const hostName = parsed.data.displayName || 'Host';

  const hostParticipant: StoredParticipant = {
    id: hostUserId,
    displayName: hostName,
    tokenHash: hostTokenHash,
    role: 'host',
    joinedAt: now,
  };

  const room: LocalRoom = {
    roomCode,
    title: GAME_TITLE,
    hostTokenHash,
    hostUserId,
    status: 'waiting',
    currentRound: 1,
    votingOpen: false,
    resultsVisible: false,
    namesVisible: false,
    expiresAt: Date.now() + ROOM_IDLE_TTL_MS,
    createdAt: now,
    updatedAt: now,
    participants: new Map([[hostUserId, hostParticipant]]),
    tokenIndex: new Map([[hostTokenHash, hostUserId]]),
    votes: new Map(),
    sockets: new Set(),
  };

  rooms.set(roomCode, room);
  setSessionCookie(req, res, roomCode, hostToken);

  const profile: UserProfile = {
    id: hostUserId,
    displayName: hostName,
    role: 'host',
    roomCode,
    joinedAt: now,
  };

  res.status(201).json({
    roomCode,
    token: hostToken,
    profile,
    dashboard: buildHostDashboard(room),
  });
});

app.get('/api/session', (req, res) => {
  const { roomCode, token } = parseSessionCookie(req.headers.cookie);
  if (!roomCode || !token) {
    res.json({ authenticated: false });
    return;
  }
  const codeParsed = roomCodeParamSchema.safeParse(roomCode);
  if (!codeParsed.success) {
    clearSessionCookie(req, res);
    res.json({ authenticated: false });
    return;
  }
  const room = getActiveRoom(codeParsed.data);
  if (!room) {
    clearSessionCookie(req, res);
    res.json({ authenticated: false });
    return;
  }
  const hash = sha256Hex(token);
  const userId = room.tokenIndex.get(hash);
  const participant = userId ? room.participants.get(userId) : undefined;
  if (!participant || !safeEqualHex(participant.tokenHash, hash)) {
    clearSessionCookie(req, res);
    res.json({ authenticated: false });
    return;
  }

  const profile: UserProfile = {
    id: participant.id,
    displayName: participant.displayName,
    role: participant.role,
    roomCode: room.roomCode,
    joinedAt: participant.joinedAt,
  };

  res.json({
    authenticated: true,
    profile,
    token,
    state: buildParticipantState(room, participant),
    ...(participant.role === 'host' ? { dashboard: buildHostDashboard(room) } : {}),
  });
});

app.post('/api/leave', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/rooms/:code/meta', (req, res) => {
  const codeParsed = roomCodeParamSchema.safeParse(req.params.code);
  if (!codeParsed.success) {
    res.status(400).json({ error: 'Enter a valid 6-character room code.', code: 'INVALID_ROOM_CODE' });
    return;
  }
  const room = getActiveRoom(codeParsed.data);
  const meta: RoomMeta = room
    ? {
        exists: true,
        roomCode: room.roomCode,
        status: room.status,
        participantCount: room.participants.size,
        connectedCount: getConnectedIds(room).size,
        expiresAt: new Date(room.expiresAt).toISOString(),
      }
    : { exists: false, roomCode: codeParsed.data };
  res.json(meta);
});

app.post('/api/rooms/:code/join', (req, res) => {
  const codeParsed = roomCodeParamSchema.safeParse(req.params.code);
  if (!codeParsed.success) {
    res.status(400).json({ error: 'Enter a valid 6-character room code.', code: 'INVALID_ROOM_CODE' });
    return;
  }
  const room = getActiveRoom(codeParsed.data);
  if (!room) {
    res.status(404).json({
      error: 'Room not found or has expired. Double-check the 6-character code.',
      code: 'ROOM_NOT_FOUND',
    });
    return;
  }

  if (room.participants.size >= MAX_PARTICIPANTS_PER_ROOM) {
    res.status(429).json({
      error: `This room has reached the ${MAX_PARTICIPANTS_PER_ROOM}-participant limit.`,
      code: 'ROOM_FULL',
    });
    return;
  }

  const parsed = joinRoomBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Please enter a valid display name.',
      code: 'VALIDATION_ERROR',
    });
    return;
  }

  const existingNames = Array.from(room.participants.values()).map((p) => p.displayName);
  const { displayName, nameAdjusted } = disambiguateDisplayName(parsed.data.displayName, existingNames);

  const userId = crypto.randomUUID();
  const token = generateSecureToken();
  const tokenHash = sha256Hex(token);
  const now = new Date().toISOString();

  const participant: StoredParticipant = {
    id: userId,
    displayName,
    tokenHash,
    role: 'participant',
    joinedAt: now,
  };

  room.participants.set(userId, participant);
  room.tokenIndex.set(tokenHash, userId);
  touchExpiry(room);
  setSessionCookie(req, res, room.roomCode, token);
  broadcastCounts(room);

  const profile: UserProfile = {
    id: userId,
    displayName,
    role: 'participant',
    roomCode: room.roomCode,
    joinedAt: now,
    nameAdjusted,
  };

  res.status(201).json({
    roomCode: room.roomCode,
    token,
    profile,
    state: buildParticipantState(room, participant),
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint not found.', code: 'NOT_FOUND' });
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
    return;
  }
  next(err);
});

// -----------------------------------------------------------------------------
// WebSocket Upgrade Server (exact mirror of GameRoom Hibernation WS protocol)
// -----------------------------------------------------------------------------

function handleLocalHostAction(
  meta: LocalSocketMeta,
  room: LocalRoom,
  action: HostActionType,
  clearParticipants: boolean
): void {
  if (action === 'delete_room') {
    purgeRoom(room.roomCode, 'The host ended this session and deleted all temporary room data.');
    return;
  }

  const maxRound = OFFICE_EDITION_QUESTIONS.length;
  let notifyParticipants = true;

  switch (action) {
    case 'start_game':
      room.status = 'active';
      room.currentRound = 1;
      room.votingOpen = true;
      room.resultsVisible = false;
      break;
    case 'pause_game':
      if (room.status !== 'active') {
        sendWs(meta.ws, { type: 'error', code: 'INVALID_STATE', error: 'Only an active game can be paused.' });
        return;
      }
      room.status = 'paused';
      break;
    case 'resume_game':
      if (room.status !== 'paused') {
        sendWs(meta.ws, { type: 'error', code: 'INVALID_STATE', error: 'The game is not currently paused.' });
        return;
      }
      room.status = 'active';
      break;
    case 'open_voting':
      if (room.status !== 'active' && room.status !== 'paused') {
        sendWs(meta.ws, { type: 'error', code: 'GAME_NOT_ACTIVE', error: 'Start the game before opening voting.' });
        return;
      }
      room.status = 'active';
      room.votingOpen = true;
      break;
    case 'close_voting':
      if (room.status !== 'active' && room.status !== 'paused') {
        sendWs(meta.ws, { type: 'error', code: 'GAME_NOT_ACTIVE', error: 'Voting can only be closed during an active game.' });
        return;
      }
      room.votingOpen = false;
      break;
    case 'reveal_results':
      if (room.status === 'waiting') {
        sendWs(meta.ws, { type: 'error', code: 'GAME_NOT_ACTIVE', error: 'Start the game before revealing results.' });
        return;
      }
      room.resultsVisible = true;
      break;
    case 'hide_results':
      room.resultsVisible = false;
      break;
    case 'reveal_names':
      room.namesVisible = true;
      notifyParticipants = false;
      break;
    case 'hide_names':
      room.namesVisible = false;
      notifyParticipants = false;
      break;
    case 'next_round':
      if (room.status !== 'active' && room.status !== 'paused') {
        sendWs(meta.ws, { type: 'error', code: 'GAME_NOT_ACTIVE', error: 'Start the game before moving to the next question.' });
        return;
      }
      if (room.currentRound >= maxRound) {
        sendWs(meta.ws, {
          type: 'error',
          code: 'ALREADY_FINAL_ROUND',
          error: `Already on question ${maxRound} of ${maxRound}. Use End Game to finish.`,
        });
        return;
      }
      room.status = 'active';
      room.currentRound += 1;
      room.votingOpen = true;
      room.resultsVisible = false;
      break;
    case 'end_game':
      room.status = 'ended';
      room.votingOpen = false;
      room.resultsVisible = true;
      break;
    case 'reset_game':
      room.votes.clear();
      if (clearParticipants) {
        for (const [id, p] of room.participants.entries()) {
          if (p.role !== 'host') {
            room.participants.delete(id);
            room.tokenIndex.delete(p.tokenHash);
          }
        }
      }
      room.status = 'waiting';
      room.currentRound = 1;
      room.votingOpen = false;
      room.resultsVisible = false;
      room.namesVisible = false;
      break;
  }

  room.updatedAt = new Date().toISOString();
  touchExpiry(room);

  if (notifyParticipants) {
    broadcastFullState(room);
  } else {
    broadcastHosts(room);
  }
}

async function startServer(): Promise<void> {
  if (IS_PROD) {
    const candidateDirs = [
      path.resolve(__dirname, 'dist/client'),
      path.resolve(__dirname, 'dist'),
    ];
    const staticDir =
      candidateDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ??
      path.resolve(__dirname, 'dist');

    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_MESSAGE_BYTES });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url ?? '').split('?')[0];
    const match = /^\/api\/rooms\/([^/]+)\/ws$/.exec(urlPath);
    if (!match) {
      socket.destroy();
      return;
    }

    // Same-origin check on WebSocket upgrade
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const expectedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
          .split(',')[0]
          .trim();
        if (expectedHost && originHost !== expectedHost) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      } catch {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    const codeParsed = roomCodeParamSchema.safeParse(match[1]);
    if (!codeParsed.success) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const room = getActiveRoom(codeParsed.data);
    if (!room) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    if (room.sockets.size >= MAX_PARTICIPANTS_PER_ROOM * 2) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const meta: LocalSocketMeta = {
        ws,
        authed: false,
        userId: null,
        role: null,
        view: 'play',
      };
      room.sockets.add(meta);

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          sendWs(ws, { type: 'error', code: 'INVALID_MESSAGE', error: 'Binary frames are not supported.' });
          return;
        }
        const text = data.toString('utf8');
        // Mirror Cloudflare Durable Object setWebSocketAutoResponse('ping', 'pong')
        if (text === 'ping') {
          if (ws.readyState === 1) ws.send('pong');
          return;
        }
        if (Buffer.byteLength(text, 'utf8') > MAX_WS_MESSAGE_BYTES) {
          sendWs(ws, { type: 'error', code: 'MESSAGE_TOO_LARGE', error: 'Message exceeds size limit.' });
          return;
        }

        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          sendWs(ws, { type: 'error', code: 'INVALID_JSON', error: 'Malformed WebSocket payload.' });
          return;
        }

        const parsed = wsClientMessageSchema.safeParse(raw);
        if (!parsed.success) {
          sendWs(ws, { type: 'error', code: 'VALIDATION_ERROR', error: 'Invalid message format.' });
          return;
        }

        const activeRoom = getActiveRoom(room.roomCode);
        if (!activeRoom) {
          sendWs(ws, { type: 'room_closed', reason: 'This room has expired or was deleted.' });
          ws.close(WS_CLOSE.ROOM_CLOSED, 'Expired');
          return;
        }

        const msg = parsed.data;
        if (msg.type === 'auth') {
          const hash = sha256Hex(msg.token);
          const uid = activeRoom.tokenIndex.get(hash);
          const participant = uid ? activeRoom.participants.get(uid) : undefined;
          if (!participant || !safeEqualHex(participant.tokenHash, hash)) {
            sendWs(ws, { type: 'error', code: 'UNAUTHORIZED', error: 'Invalid or expired session token.' });
            ws.close(WS_CLOSE.UNAUTHORIZED, 'Invalid token');
            return;
          }

          const isHost =
            participant.role === 'host' && safeEqualHex(activeRoom.hostTokenHash, hash);
          meta.authed = true;
          meta.userId = participant.id;
          meta.role = isHost ? 'host' : 'participant';
          meta.view = isHost && msg.view === 'host' ? 'host' : 'play';

          if (meta.view === 'host') {
            sendWs(ws, { type: 'host', data: buildHostDashboard(activeRoom) });
          } else {
            sendWs(ws, { type: 'state', data: buildParticipantState(activeRoom, participant) });
          }
          broadcastCounts(activeRoom);
          return;
        }

        if (!meta.authed || !meta.userId) {
          sendWs(ws, { type: 'error', code: 'UNAUTHORIZED', error: 'Authenticate first.' });
          ws.close(WS_CLOSE.UNAUTHORIZED, 'Unauthenticated');
          return;
        }

        const participant = activeRoom.participants.get(meta.userId);
        if (!participant) {
          sendWs(ws, { type: 'room_closed', reason: 'Cleared by host reset.' });
          ws.close(WS_CLOSE.REMOVED_BY_RESET, 'Removed');
          return;
        }

        if (msg.type === 'set_view') {
          meta.view = msg.view === 'host' && meta.role === 'host' ? 'host' : 'play';
          if (meta.view === 'host') {
            sendWs(ws, { type: 'host', data: buildHostDashboard(activeRoom) });
          } else {
            sendWs(ws, { type: 'state', data: buildParticipantState(activeRoom, participant) });
          }
          return;
        }

        if (msg.type === 'sync') {
          if (meta.role === 'host' && meta.view === 'host') {
            sendWs(ws, { type: 'host', data: buildHostDashboard(activeRoom) });
          } else {
            sendWs(ws, { type: 'state', data: buildParticipantState(activeRoom, participant) });
          }
          return;
        }

        if (msg.type === 'vote') {
          if (activeRoom.status === 'paused') {
            sendWs(ws, { type: 'error', code: 'GAME_PAUSED', error: 'The game is paused by the host. Voting will resume shortly.' });
            return;
          }
          if (activeRoom.status !== 'active') {
            sendWs(ws, {
              type: 'error',
              code: 'GAME_NOT_ACTIVE',
              error: activeRoom.status === 'waiting' ? 'The host has not started the game yet.' : 'This game has ended.',
            });
            return;
          }
          if (!activeRoom.votingOpen) {
            sendWs(ws, { type: 'error', code: 'VOTING_CLOSED', error: 'Voting is currently closed for this round.' });
            return;
          }
          if (msg.questionId !== `round-${activeRoom.currentRound}`) {
            sendWs(ws, { type: 'error', code: 'WRONG_ROUND', error: 'This round is no longer active.' });
            sendWs(ws, { type: 'state', data: buildParticipantState(activeRoom, participant) });
            return;
          }
          const key = `${msg.questionId}:${participant.id}`;
          if (activeRoom.votes.has(key)) {
            sendWs(ws, { type: 'error', code: 'ALREADY_VOTED', error: 'Your vote for this round is already locked in and cannot be changed.' });
            sendWs(ws, { type: 'state', data: buildParticipantState(activeRoom, participant) });
            return;
          }
          const vote: StoredVote = {
            id: crypto.randomUUID(),
            questionId: msg.questionId,
            participantId: participant.id,
            selectedOption: msg.selectedOption,
            createdAt: new Date().toISOString(),
          };
          activeRoom.votes.set(key, vote);
          touchExpiry(activeRoom);
          sendWs(ws, {
            type: 'vote_ack',
            vote: {
              id: vote.id,
              questionId: vote.questionId,
              selectedOption: vote.selectedOption,
              createdAt: vote.createdAt,
            },
          });
          if (activeRoom.resultsVisible) {
            broadcastFullState(activeRoom);
          } else {
            broadcastHosts(activeRoom);
          }
          return;
        }

        if (msg.type === 'host_action') {
          if (meta.role !== 'host' || !safeEqualHex(activeRoom.hostTokenHash, participant.tokenHash)) {
            sendWs(ws, { type: 'error', code: 'HOST_ONLY', error: 'Valid host authorization is required.' });
            return;
          }
          handleLocalHostAction(meta, activeRoom, msg.action, Boolean(msg.clearParticipants));
        }
      });

      ws.on('close', () => {
        room.sockets.delete(meta);
        if (meta.authed && rooms.has(room.roomCode)) {
          broadcastCounts(room);
        }
      });

      ws.on('error', () => {
        room.sockets.delete(meta);
      });
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Would You Rather dev preview listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
