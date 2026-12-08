import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  calculatePercentages,
  GAME_TITLE,
  OFFICE_EDITION_QUESTIONS,
} from './shared/questions.ts';
import type {
  GameSession,
  HostActionType,
  HostDashboardState,
  HostSetupStatus,
  MyVote,
  ParticipantGameState,
  Question,
  RevealedParticipant,
  RoundAggregate,
  UserProfile,
  VoteOption,
} from './shared/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'wyr_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours (more than enough for a 10-min team connect)

// -----------------------------------------------------------------------------
// In-Memory Server-Authoritative Game State (Zero Database Required)
// -----------------------------------------------------------------------------

interface StoredSessionAuth {
  token: string;
  userId: string;
  createdAt: number;
}

interface StoredVote {
  id: string;
  sessionId: string;
  questionId: string;
  userId: string;
  selectedOption: VoteOption;
  createdAt: string;
}

interface PasscodeHash {
  salt: string;
  hashHex: string;
}

interface SseClient {
  id: string;
  userId: string;
  role: 'host' | 'participant';
  view: 'play' | 'host';
  res: Response;
}

const GAME_SESSION_ID = 'office-edition-live';

const gameSession: GameSession = {
  id: GAME_SESSION_ID,
  title: GAME_TITLE,
  status: 'waiting',
  currentRound: 1,
  votingOpen: false,
  resultsVisible: false,
  namesVisible: false,
  totalRounds: OFFICE_EDITION_QUESTIONS.length,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const questions: Question[] = OFFICE_EDITION_QUESTIONS.map((q) => ({
  id: `round-${q.roundNumber}`,
  sessionId: GAME_SESSION_ID,
  roundNumber: q.roundNumber,
  title: q.title,
  questionText: q.questionText,
  optionA: q.optionA,
  optionB: q.optionB,
}));

const profiles = new Map<string, UserProfile>();
const authSessions = new Map<string, StoredSessionAuth>();
/** Keyed by `${questionId}:${userId}` to guarantee 1 immutable vote per round per person */
const votes = new Map<string, StoredVote>();
const sseClients = new Map<string, SseClient>();

// Claimed host passcode hash (used when process.env.HOST_PASSCODE is unset)
let claimedHostPasscode: PasscodeHash | null = null;

// Simple in-memory rate limit for host passcode attempts (keyed by client IP)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function hashPasscode(passcode: string, salt = crypto.randomBytes(16).toString('hex')): PasscodeHash {
  const derived = crypto.scryptSync(passcode, salt, 64);
  return { salt, hashHex: derived.toString('hex') };
}

function verifyPasscodeHash(passcode: string, stored: PasscodeHash): boolean {
  const candidate = crypto.scryptSync(passcode, stored.salt, 64);
  const expected = Buffer.from(stored.hashHex, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function getEnvHostPasscode(): string | null {
  const raw = (process.env.HOST_PASSCODE ?? '').trim();
  return raw.length > 0 ? raw : null;
}

function isHostPasscodeConfigured(): boolean {
  return getEnvHostPasscode() !== null || claimedHostPasscode !== null;
}

function verifyHostPasscode(candidate: string): boolean {
  const envCode = getEnvHostPasscode();
  if (envCode !== null) {
    // Compare scrypt digests with fixed random boot salt for constant-time comparison
    const envHash = hashPasscode(envCode, ENV_COMPARE_SALT);
    return verifyPasscodeHash(candidate, envHash);
  }
  if (!claimedHostPasscode) {
    return false;
  }
  return verifyPasscodeHash(candidate, claimedHostPasscode);
}

const ENV_COMPARE_SALT = crypto.randomBytes(16).toString('hex');

function checkHostRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
    return true;
  }
  if (entry.count >= 12) {
    return false;
  }
  entry.count += 1;
  return true;
}

function clearHostRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

function sanitizeName(raw: string): string {
  // Strip ASCII control characters and collapse consecutive whitespace
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function resolveSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
    if (match) return match[1];
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE_NAME] ?? null;
}

function getAuthenticatedUser(req: Request): { profile: UserProfile; token: string } | null {
  const token = resolveSessionToken(req);
  if (!token) return null;
  const session = authSessions.get(token);
  if (!session) return null;
  if (Date.now() - session.createdAt > SESSION_TTL_SECONDS * 1000) {
    authSessions.delete(token);
    return null;
  }
  const profile = profiles.get(session.userId);
  if (!profile) {
    authSessions.delete(token);
    return null;
  }
  return { profile, token };
}

function createAuthToken(userId: string): string {
  const token = crypto.randomBytes(32).toString('base64url');
  authSessions.set(token, { token, userId, createdAt: Date.now() });
  return token;
}

function buildRoundAggregates(): RoundAggregate[] {
  const counts = new Map<string, { a: number; b: number }>();
  for (const q of questions) {
    counts.set(q.id, { a: 0, b: 0 });
  }
  for (const v of votes.values()) {
    const entry = counts.get(v.questionId);
    if (!entry) continue;
    if (v.selectedOption === 'A') entry.a += 1;
    else entry.b += 1;
  }
  return questions.map((q) => {
    const entry = counts.get(q.id) ?? { a: 0, b: 0 };
    const { totalVotes, optionAPercent, optionBPercent } = calculatePercentages(entry.a, entry.b);
    return {
      questionId: q.id,
      roundNumber: q.roundNumber,
      optionACount: entry.a,
      optionBCount: entry.b,
      totalVotes,
      optionAPercent,
      optionBPercent,
    };
  });
}

function buildParticipantState(profile: UserProfile): ParticipantGameState {
  const { namesVisible: _omitted, ...publicSession } = gameSession;
  const currentQuestion =
    gameSession.status === 'waiting'
      ? null
      : questions.find((q) => q.roundNumber === gameSession.currentRound) ?? null;

  const myVoteRecord = currentQuestion
    ? votes.get(`${currentQuestion.id}:${profile.id}`) ?? null
    : null;

  const myCurrentVote: MyVote | null = myVoteRecord
    ? {
        id: myVoteRecord.id,
        questionId: myVoteRecord.questionId,
        selectedOption: myVoteRecord.selectedOption,
        createdAt: myVoteRecord.createdAt,
      }
    : null;

  let currentResults: RoundAggregate | null = null;
  let finalSummary: ParticipantGameState['finalSummary'] = null;

  if (gameSession.status === 'ended') {
    const aggregates = buildRoundAggregates();
    if (currentQuestion) {
      currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
    }
    let myVotesCount = 0;
    const roundsSummary = questions.map((q) => {
      const mine = votes.get(`${q.id}:${profile.id}`)?.selectedOption ?? null;
      if (mine) myVotesCount += 1;
      return {
        question: q,
        results: aggregates.find((a) => a.questionId === q.id)!,
        mySelectedOption: mine,
      };
    });
    finalSummary = {
      totalParticipants: profiles.size,
      totalVotesSubmitted: votes.size,
      myVotesCount,
      rounds: roundsSummary,
    };
  } else if (gameSession.resultsVisible && currentQuestion) {
    const aggregates = buildRoundAggregates();
    currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
  }

  return {
    profile: {
      id: profile.id,
      displayName: profile.displayName,
      role: profile.role,
    },
    session: { ...publicSession },
    currentQuestion,
    myCurrentVote,
    currentResults,
    finalSummary,
  };
}

function buildHostDashboard(): HostDashboardState {
  const currentQuestion =
    questions.find((q) => q.roundNumber === gameSession.currentRound) ?? null;
  const roundResults = buildRoundAggregates();
  const currentResults = currentQuestion
    ? roundResults.find((r) => r.questionId === currentQuestion.id) ?? null
    : null;

  const currentRoundVoters = new Set<string>();
  const roundsVotedByUser = new Map<string, number>();

  for (const v of votes.values()) {
    roundsVotedByUser.set(v.userId, (roundsVotedByUser.get(v.userId) ?? 0) + 1);
    if (currentQuestion && v.questionId === currentQuestion.id) {
      currentRoundVoters.add(v.userId);
    }
  }

  const totalParticipants = profiles.size;
  const votedCurrentRound = currentRoundVoters.size;
  const remainingCurrentRound = Math.max(0, totalParticipants - votedCurrentRound);
  const participationPercent =
    totalParticipants > 0
      ? Math.min(100, Math.round((votedCurrentRound / totalParticipants) * 100))
      : 0;

  // PRIVACY GATE: omit participant names completely when namesVisible is false.
  // Never attach individual A/B vote selections to participant records.
  let revealedParticipants: RevealedParticipant[] | null = null;
  if (gameSession.namesVisible) {
    revealedParticipants = Array.from(profiles.values())
      .map((p) => ({
        id: p.id,
        displayName: p.displayName,
        joinedAt: p.joinedAt,
        hasVotedCurrentRound: currentRoundVoters.has(p.id),
        totalRoundsVoted: roundsVotedByUser.get(p.id) ?? 0,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  return {
    session: { ...gameSession },
    questions,
    currentQuestion,
    stats: {
      totalParticipants,
      votedCurrentRound,
      remainingCurrentRound,
      participationPercent,
      totalVotesAllRounds: votes.size,
    },
    roundResults,
    currentResults,
    revealedParticipants,
  };
}

function buildPublicStatus(): HostSetupStatus {
  return {
    hostClaimed: isHostPasscodeConfigured(),
    envPasscodeSet: getEnvHostPasscode() !== null,
    participantCount: profiles.size,
    gameStatus: gameSession.status,
  };
}

function sendSseEvent(res: Response, eventName: string, data: unknown): void {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Broken pipe cleaned up on 'close'
  }
}

function broadcastHosts(): void {
  const snapshot = buildHostDashboard();
  for (const client of sseClients.values()) {
    if (client.role === 'host' && client.view === 'host') {
      sendSseEvent(client.res, 'host', snapshot);
    }
  }
}

function broadcastAllGameState(): void {
  const hostSnapshot = buildHostDashboard();
  for (const client of sseClients.values()) {
    if (client.role === 'host' && client.view === 'host') {
      sendSseEvent(client.res, 'host', hostSnapshot);
      continue;
    }
    const profile = profiles.get(client.userId);
    if (!profile) {
      sendSseEvent(client.res, 'signed_out', { reason: 'Session was reset by the host.' });
      continue;
    }
    sendSseEvent(client.res, 'state', buildParticipantState(profile));
  }
}

// Keep SSE connections alive behind proxies
setInterval(() => {
  for (const client of sseClients.values()) {
    try {
      client.res.write(': keepalive\n\n');
    } catch {
      sseClients.delete(client.id);
    }
  }
}, 20_000).unref();

// -----------------------------------------------------------------------------
// Validation Schemas
// -----------------------------------------------------------------------------

const joinSchema = z.object({
  displayName: z
    .string()
    .transform(sanitizeName)
    .refine((v) => v.length >= 2, 'Please enter your name (at least 2 characters).')
    .refine((v) => v.length <= 50, 'Name must be 50 characters or fewer.'),
});

const hostClaimOrLoginSchema = z.object({
  displayName: z
    .string()
    .optional()
    .transform((v) => (v ? sanitizeName(v) : ''))
    .refine((v) => v.length <= 50, 'Name must be 50 characters or fewer.'),
  passcode: z
    .string()
    .trim()
    .min(4, 'Passcode must be at least 4 characters.')
    .max(64, 'Passcode must be 64 characters or fewer.'),
});

const voteSchema = z.object({
  sessionId: z.string().min(1),
  questionId: z.string().min(1),
  selectedOption: z.enum(['A', 'B']),
});

const hostActionSchema = z.object({
  action: z.enum([
    'start_game',
    'open_voting',
    'close_voting',
    'reveal_results',
    'hide_results',
    'reveal_names',
    'hide_names',
    'next_round',
    'end_game',
    'reset_game',
  ]),
  clearParticipants: z.boolean().optional(),
});

// -----------------------------------------------------------------------------
// Express Application
// -----------------------------------------------------------------------------

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

// Security headers for API responses (no wildcard CORS)
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Same-origin CSRF check for mutating requests
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originHost = new URL(origin).host;
        const expectedHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
          .split(',')[0]
          .trim();
        if (expectedHost && originHost !== expectedHost) {
          res.status(403).json({ error: 'Cross-origin request rejected.', code: 'ORIGIN_MISMATCH' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.', code: 'ORIGIN_MISMATCH' });
        return;
      }
    }
  }
  next();
});

// Public session readiness (counts only — never names or votes)
app.get('/api/status', (_req: Request, res: Response) => {
  res.json(buildPublicStatus());
});

// Resume existing browser session (cookie or Bearer token)
app.get('/api/me', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.json({ authenticated: false, status: buildPublicStatus() });
    return;
  }
  res.json({
    authenticated: true,
    profile: auth.profile,
    token: auth.token,
    status: buildPublicStatus(),
  });
});

// Participant instant join — just enter your name and start playing
app.post('/api/join', (req: Request, res: Response) => {
  const parsed = joinSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? 'Please enter a valid name.';
    res.status(400).json({ error: msg, code: 'VALIDATION_ERROR' });
    return;
  }

  const { displayName } = parsed.data;

  // If this browser already has a participant session, simply update their display name
  const existing = getAuthenticatedUser(req);
  if (existing) {
    existing.profile.displayName = displayName;
    broadcastHosts();
    res.json({
      profile: existing.profile,
      token: existing.token,
      state: buildParticipantState(existing.profile),
    });
    return;
  }

  if (profiles.size >= 500) {
    res.status(429).json({
      error: 'This live room has reached capacity. Ask the host to reset the session.',
      code: 'ROOM_FULL',
    });
    return;
  }

  const profile: UserProfile = {
    id: crypto.randomUUID(),
    displayName,
    role: 'participant',
    joinedAt: new Date().toISOString(),
  };

  profiles.set(profile.id, profile);
  const token = createAuthToken(profile.id);
  setSessionCookie(req, res, token);
  broadcastHosts();

  res.status(201).json({
    profile,
    token,
    state: buildParticipantState(profile),
  });
});

// First-run host claim (sets an in-memory scrypt-hashed passcode when none is configured)
app.post('/api/host/claim', (req: Request, res: Response) => {
  if (isHostPasscodeConfigured()) {
    res.status(409).json({
      error: 'A host passcode is already set for this session. Sign in with the passcode instead.',
      code: 'HOST_ALREADY_CLAIMED',
    });
    return;
  }

  const parsed = hostClaimOrLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? 'Please enter a passcode (4+ characters).';
    res.status(400).json({ error: msg, code: 'VALIDATION_ERROR' });
    return;
  }

  claimedHostPasscode = hashPasscode(parsed.data.passcode);
  const hostName = parsed.data.displayName || 'Host';

  const existing = getAuthenticatedUser(req);
  let profile: UserProfile;
  let token: string;

  if (existing) {
    existing.profile.role = 'host';
    if (parsed.data.displayName) {
      existing.profile.displayName = parsed.data.displayName;
    }
    profile = existing.profile;
    token = existing.token;
  } else {
    profile = {
      id: crypto.randomUUID(),
      displayName: hostName,
      role: 'host',
      joinedAt: new Date().toISOString(),
    };
    profiles.set(profile.id, profile);
    token = createAuthToken(profile.id);
    setSessionCookie(req, res, token);
  }

  broadcastHosts();

  res.status(201).json({
    profile,
    token,
    dashboard: buildHostDashboard(),
  });
});

// Host sign-in with existing passcode
app.post('/api/host/login', (req: Request, res: Response) => {
  const ip = req.ip ?? 'unknown';
  if (!checkHostRateLimit(ip)) {
    res.status(429).json({
      error: 'Too many passcode attempts. Please wait a few minutes and try again.',
      code: 'RATE_LIMITED',
    });
    return;
  }

  if (!isHostPasscodeConfigured()) {
    res.status(409).json({
      error: 'No host passcode has been set yet. Create one to claim host controls.',
      code: 'HOST_NOT_CLAIMED',
    });
    return;
  }

  const parsed = hostClaimOrLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? 'Please enter the host passcode.';
    res.status(400).json({ error: msg, code: 'VALIDATION_ERROR' });
    return;
  }

  if (!verifyHostPasscode(parsed.data.passcode)) {
    res.status(401).json({
      error: 'Incorrect host passcode. Please try again.',
      code: 'INVALID_PASSCODE',
    });
    return;
  }

  clearHostRateLimit(ip);
  const hostName = parsed.data.displayName || 'Host';

  const existing = getAuthenticatedUser(req);
  let profile: UserProfile;
  let token: string;

  if (existing) {
    existing.profile.role = 'host';
    if (parsed.data.displayName) {
      existing.profile.displayName = parsed.data.displayName;
    }
    profile = existing.profile;
    token = existing.token;
  } else {
    profile = {
      id: crypto.randomUUID(),
      displayName: hostName,
      role: 'host',
      joinedAt: new Date().toISOString(),
    };
    profiles.set(profile.id, profile);
    token = createAuthToken(profile.id);
    setSessionCookie(req, res, token);
  }

  broadcastHosts();

  res.json({
    profile,
    token,
    dashboard: buildHostDashboard(),
  });
});

// Leave session / sign out (keeps already-cast votes intact so aggregate totals don't jump)
app.post('/api/logout', (req: Request, res: Response) => {
  const token = resolveSessionToken(req);
  if (token) {
    authSessions.delete(token);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// Participant sanitized game state
app.get('/api/game/state', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Please enter your name to join the game.', code: 'UNAUTHORIZED' });
    return;
  }
  res.json(buildParticipantState(auth.profile));
});

// Submit one immutable vote for the active open round
app.post('/api/votes', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Please enter your name to join the game.', code: 'UNAUTHORIZED' });
    return;
  }

  const parsed = voteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please choose Option A or Option B.', code: 'VALIDATION_ERROR' });
    return;
  }

  const { sessionId, questionId, selectedOption } = parsed.data;

  if (sessionId !== gameSession.id) {
    res.status(404).json({ error: 'Game session not found.', code: 'SESSION_NOT_FOUND' });
    return;
  }

  if (gameSession.status !== 'active') {
    res.status(409).json({
      error:
        gameSession.status === 'waiting'
          ? 'The host hasn’t started the game yet.'
          : 'This game has ended. Voting is closed.',
      code: 'GAME_NOT_ACTIVE',
    });
    return;
  }

  if (!gameSession.votingOpen) {
    res.status(409).json({
      error: 'Voting is currently closed for this round.',
      code: 'VOTING_CLOSED',
    });
    return;
  }

  const question = questions.find((q) => q.id === questionId);
  if (!question) {
    res.status(404).json({ error: 'Question not found.', code: 'QUESTION_NOT_FOUND' });
    return;
  }

  if (question.roundNumber !== gameSession.currentRound) {
    res.status(409).json({
      error: 'This round is no longer active. Syncing to the current round.',
      code: 'WRONG_ROUND',
    });
    return;
  }

  const voteKey = `${question.id}:${auth.profile.id}`;
  if (votes.has(voteKey)) {
    res.status(409).json({
      error: 'Your vote for this round is already locked in and cannot be changed.',
      code: 'ALREADY_VOTED',
    });
    return;
  }

  const record: StoredVote = {
    id: crypto.randomUUID(),
    sessionId: gameSession.id,
    questionId: question.id,
    userId: auth.profile.id,
    selectedOption,
    createdAt: new Date().toISOString(),
  };

  votes.set(voteKey, record);
  broadcastHosts();

  // If results are already visible while voting is open, refresh participants' aggregates too
  if (gameSession.resultsVisible) {
    broadcastAllGameState();
  }

  res.status(201).json({
    vote: {
      id: record.id,
      questionId: record.questionId,
      selectedOption: record.selectedOption,
      createdAt: record.createdAt,
    },
  });
});

// Host-only live dashboard payload
app.get('/api/host/dashboard', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    return;
  }
  if (auth.profile.role !== 'host') {
    res.status(403).json({ error: 'Host privileges required.', code: 'HOST_ONLY' });
    return;
  }
  res.json(buildHostDashboard());
});

// Host-only game control actions (all 10 controls)
app.post('/api/host/action', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    return;
  }
  if (auth.profile.role !== 'host') {
    res.status(403).json({ error: 'Host privileges required.', code: 'HOST_ONLY' });
    return;
  }

  const parsed = hostActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Unsupported host action.', code: 'VALIDATION_ERROR' });
    return;
  }

  const { action, clearParticipants } = parsed.data;
  const maxRound = questions.length;
  let notifyParticipants = true;

  switch (action as HostActionType) {
    case 'start_game':
      gameSession.status = 'active';
      gameSession.currentRound = 1;
      gameSession.votingOpen = false;
      gameSession.resultsVisible = false;
      break;

    case 'open_voting':
      if (gameSession.status !== 'active') {
        res.status(409).json({
          error: 'Start the game before opening voting.',
          code: 'GAME_NOT_ACTIVE',
        });
        return;
      }
      gameSession.votingOpen = true;
      break;

    case 'close_voting':
      if (gameSession.status !== 'active') {
        res.status(409).json({
          error: 'Voting can only be closed during an active game.',
          code: 'GAME_NOT_ACTIVE',
        });
        return;
      }
      gameSession.votingOpen = false;
      break;

    case 'reveal_results':
      if (gameSession.status === 'waiting') {
        res.status(409).json({
          error: 'Start the game before revealing results.',
          code: 'GAME_NOT_ACTIVE',
        });
        return;
      }
      gameSession.resultsVisible = true;
      break;

    case 'hide_results':
      gameSession.resultsVisible = false;
      break;

    case 'reveal_names':
      gameSession.namesVisible = true;
      notifyParticipants = false;
      break;

    case 'hide_names':
      gameSession.namesVisible = false;
      notifyParticipants = false;
      break;

    case 'next_round':
      if (gameSession.status !== 'active') {
        res.status(409).json({
          error: 'Start the game before advancing rounds.',
          code: 'GAME_NOT_ACTIVE',
        });
        return;
      }
      if (gameSession.currentRound >= maxRound) {
        res.status(409).json({
          error: `Already on the final round (${maxRound} of ${maxRound}). Use End Game to wrap up.`,
          code: 'ALREADY_FINAL_ROUND',
        });
        return;
      }
      gameSession.currentRound += 1;
      gameSession.votingOpen = false;
      gameSession.resultsVisible = false;
      break;

    case 'end_game':
      gameSession.status = 'ended';
      gameSession.votingOpen = false;
      gameSession.resultsVisible = true;
      break;

    case 'reset_game':
      votes.clear();
      gameSession.status = 'waiting';
      gameSession.currentRound = 1;
      gameSession.votingOpen = false;
      gameSession.resultsVisible = false;
      gameSession.namesVisible = false;
      if (clearParticipants) {
        for (const [id, user] of profiles.entries()) {
          if (user.role !== 'host') {
            profiles.delete(id);
          }
        }
        for (const [tok, sess] of authSessions.entries()) {
          if (!profiles.has(sess.userId)) {
            authSessions.delete(tok);
          }
        }
      }
      break;
  }

  gameSession.updatedAt = new Date().toISOString();

  if (notifyParticipants) {
    broadcastAllGameState();
  } else {
    broadcastHosts();
  }

  res.json(buildHostDashboard());
});

// Server-Sent Events live stream (works with HttpOnly cookie or Authorization: Bearer header)
app.get('/api/stream', (req: Request, res: Response) => {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    return;
  }

  const requestedView = req.query.view === 'host' ? 'host' : 'play';
  if (requestedView === 'host' && auth.profile.role !== 'host') {
    res.status(403).json({ error: 'Host privileges required.', code: 'HOST_ONLY' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const clientId = crypto.randomUUID();
  const client: SseClient = {
    id: clientId,
    userId: auth.profile.id,
    role: auth.profile.role,
    view: requestedView,
    res,
  };
  sseClients.set(clientId, client);

  // Send immediate snapshot so the client is instantly synced
  if (requestedView === 'host') {
    sendSseEvent(res, 'host', buildHostDashboard());
  } else {
    sendSseEvent(res, 'state', buildParticipantState(auth.profile));
  }

  req.on('close', () => {
    sseClients.delete(clientId);
  });
});

// Unknown API routes return clean JSON 404
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
});

// Handle malformed JSON payloads gracefully
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON request body.', code: 'INVALID_JSON' });
    return;
  }
  next(err);
});

async function startServer(): Promise<void> {
  const distDir = path.resolve(__dirname, 'dist');
  const useProdStatic = IS_PROD && fs.existsSync(path.join(distDir, 'index.html'));

  if (!useProdStatic) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir, { index: false }));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Would You Rather server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
