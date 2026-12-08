import { DurableObject } from 'cloudflare:workers';
import {
  disambiguateDisplayName,
  MAX_PARTICIPANTS_PER_ROOM,
  MAX_WS_MESSAGE_BYTES,
  ROOM_ENDED_TTL_MS,
  ROOM_IDLE_TTL_MS,
  WS_CLOSE,
  wsClientMessageSchema,
  type WsServerMessage,
} from '../shared/protocol.ts';
import {
  calculatePercentages,
  GAME_TITLE,
  OFFICE_EDITION_QUESTIONS,
} from '../shared/questions.ts';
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
} from '../shared/types.ts';
import {
  constantTimeEqual,
  generateSecureToken,
  isQuotaExceededError,
  sha256Hex,
} from './crypto.ts';
import type { WorkerEnv } from './env.ts';

interface SocketAttachment {
  authed: boolean;
  userId: string | null;
  role: UserRole | null;
  view: 'play' | 'host';
}

interface RoomRow {
  room_code: string;
  title: string;
  host_token_hash: string;
  host_user_id: string;
  status: GameStatus;
  current_round: number;
  voting_open: number;
  results_visible: number;
  names_visible: number;
  expires_at: number;
  created_at: string;
  updated_at: string;
}

interface ParticipantRow {
  id: string;
  display_name: string;
  token_hash: string;
  role: UserRole;
  joined_at: string;
}

interface VoteRow {
  id: string;
  question_id: string;
  participant_id: string;
  selected_option: VoteOption;
  created_at: string;
}

const ALARM_DEBOUNCE_MS = 5 * 60 * 1000; // Avoid extra SQLite writes on rapid votes
const encoder = new TextEncoder();

/**
 * SQLite-backed Durable Object for a single live Would You Rather room.
 * Uses the Cloudflare WebSocket Hibernation API and automatic alarm() expiry
 * to stay comfortably inside the Cloudflare Workers Free plan quotas.
 */
export class GameRoom extends DurableObject<WorkerEnv> {
  private sql: SqlStorage;
  private schemaReady = false;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    // Auto-reply to lightweight client heartbeat pings WITHOUT waking this DO from hibernation!
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private ensureSchema(): void {
    if (this.schemaReady) return;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        room_code TEXT NOT NULL,
        title TEXT NOT NULL,
        host_token_hash TEXT NOT NULL,
        host_user_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'paused', 'ended')),
        current_round INTEGER NOT NULL CHECK (current_round >= 1 AND current_round <= 5),
        voting_open INTEGER NOT NULL DEFAULT 0,
        results_visible INTEGER NOT NULL DEFAULT 0,
        names_visible INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('host', 'participant')),
        joined_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS votes (
        id TEXT PRIMARY KEY,
        question_id TEXT NOT NULL,
        participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        selected_option TEXT NOT NULL CHECK (selected_option IN ('A', 'B')),
        created_at TEXT NOT NULL,
        UNIQUE (question_id, participant_id)
      );

      CREATE INDEX IF NOT EXISTS idx_votes_question ON votes(question_id);
      CREATE INDEX IF NOT EXISTS idx_votes_participant ON votes(participant_id);
    `);
    this.schemaReady = true;
  }

  private getRoomRow(): RoomRow | null {
    this.ensureSchema();
    const rows = this.sql
      .exec<Record<string, SqlStorageValue>>(
        `SELECT room_code, title, host_token_hash, host_user_id, status, current_round,
                voting_open, results_visible, names_visible, expires_at, created_at, updated_at
         FROM room_meta WHERE id = 1 LIMIT 1`
      )
      .toArray();

    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      room_code: String(r.room_code),
      title: String(r.title),
      host_token_hash: String(r.host_token_hash),
      host_user_id: String(r.host_user_id),
      status: String(r.status) as GameStatus,
      current_round: Number(r.current_round),
      voting_open: Number(r.voting_open),
      results_visible: Number(r.results_visible),
      names_visible: Number(r.names_visible),
      expires_at: Number(r.expires_at),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }

  private buildQuestions(roomCode: string): Question[] {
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

  private getConnectedUserIds(): Set<string> {
    const ids = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (att.authed && att.userId) {
        ids.add(att.userId);
      }
    }
    return ids;
  }

  private getParticipantCount(): number {
    const rows = this.sql
      .exec<Record<string, SqlStorageValue>>('SELECT COUNT(*) AS cnt FROM participants')
      .toArray();
    return Number(rows[0]?.cnt ?? 0);
  }

  private getParticipantById(id: string): ParticipantRow | null {
    const rows = this.sql
      .exec<Record<string, SqlStorageValue>>(
        'SELECT id, display_name, token_hash, role, joined_at FROM participants WHERE id = ? LIMIT 1',
        id
      )
      .toArray();
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: String(r.id),
      display_name: String(r.display_name),
      token_hash: String(r.token_hash),
      role: String(r.role) as UserRole,
      joined_at: String(r.joined_at),
    };
  }

  private getParticipantByTokenHash(tokenHash: string): ParticipantRow | null {
    const rows = this.sql
      .exec<Record<string, SqlStorageValue>>(
        'SELECT id, display_name, token_hash, role, joined_at FROM participants WHERE token_hash = ? LIMIT 1',
        tokenHash
      )
      .toArray();
    if (rows.length === 0) return null;
    const r = rows[0];
    const storedHash = String(r.token_hash);
    if (!constantTimeEqual(storedHash, tokenHash)) return null;
    return {
      id: String(r.id),
      display_name: String(r.display_name),
      token_hash: storedHash,
      role: String(r.role) as UserRole,
      joined_at: String(r.joined_at),
    };
  }

  private readAttachment(ws: WebSocket): SocketAttachment {
    try {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && typeof att === 'object' && 'authed' in att) {
        return att;
      }
    } catch {
      // Fall back to unauthenticated default
    }
    return { authed: false, userId: null, role: null, view: 'play' };
  }

  private sendWs(ws: WebSocket, msg: WsServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Closed socket cleaned up automatically
    }
  }

  private async touchExpiry(room: RoomRow, force = false): Promise<number> {
    const ttl = room.status === 'ended' ? ROOM_ENDED_TTL_MS : ROOM_IDLE_TTL_MS;
    const nextExpiry = Date.now() + ttl;
    if (!force && Math.abs(nextExpiry - room.expires_at) < ALARM_DEBOUNCE_MS) {
      return room.expires_at;
    }
    this.sql.exec('UPDATE room_meta SET expires_at = ? WHERE id = 1', nextExpiry);
    await this.ctx.storage.setAlarm(nextExpiry);
    return nextExpiry;
  }

  private buildRoundAggregates(questions: Question[]): RoundAggregate[] {
    const rows = this.sql
      .exec<Record<string, SqlStorageValue>>(
        `SELECT question_id,
                SUM(CASE WHEN selected_option = 'A' THEN 1 ELSE 0 END) AS a_cnt,
                SUM(CASE WHEN selected_option = 'B' THEN 1 ELSE 0 END) AS b_cnt
         FROM votes
         GROUP BY question_id`
      )
      .toArray();

    const map = new Map<string, { a: number; b: number }>();
    for (const r of rows) {
      map.set(String(r.question_id), { a: Number(r.a_cnt ?? 0), b: Number(r.b_cnt ?? 0) });
    }

    return questions.map((q) => {
      const counts = map.get(q.id) ?? { a: 0, b: 0 };
      const { totalVotes, optionAPercent, optionBPercent } = calculatePercentages(
        counts.a,
        counts.b
      );
      return {
        questionId: q.id,
        roundNumber: q.roundNumber,
        optionACount: counts.a,
        optionBCount: counts.b,
        totalVotes,
        optionAPercent,
        optionBPercent,
      };
    });
  }

  private toGameSession(room: RoomRow, participantCount: number, connectedCount: number): GameSession {
    return {
      id: room.room_code,
      roomCode: room.room_code,
      title: room.title,
      status: room.status,
      currentRound: room.current_round,
      votingOpen: room.voting_open === 1,
      resultsVisible: room.results_visible === 1,
      namesVisible: room.names_visible === 1,
      totalRounds: OFFICE_EDITION_QUESTIONS.length,
      participantCount,
      connectedCount,
      expiresAt: new Date(room.expires_at).toISOString(),
      createdAt: room.created_at,
      updatedAt: room.updated_at,
    };
  }

  private buildParticipantState(room: RoomRow, participant: ParticipantRow): ParticipantGameState {
    const questions = this.buildQuestions(room.room_code);
    const participantCount = this.getParticipantCount();
    const connectedCount = this.getConnectedUserIds().size;
    const { namesVisible: _hidden, ...publicSession } = this.toGameSession(
      room,
      participantCount,
      connectedCount
    );

    const currentQuestion =
      room.status === 'waiting'
        ? null
        : questions.find((q) => q.roundNumber === room.current_round) ?? null;

    const myVotesRows = this.sql
      .exec<Record<string, SqlStorageValue>>(
        'SELECT id, question_id, selected_option, created_at FROM votes WHERE participant_id = ?',
        participant.id
      )
      .toArray();

    const myVotes: VoteRow[] = myVotesRows.map((r) => ({
      id: String(r.id),
      question_id: String(r.question_id),
      participant_id: participant.id,
      selected_option: String(r.selected_option) as VoteOption,
      created_at: String(r.created_at),
    }));

    const curVote = currentQuestion
      ? myVotes.find((v) => v.question_id === currentQuestion.id) ?? null
      : null;

    const myCurrentVote: MyVote | null = curVote
      ? {
          id: curVote.id,
          questionId: curVote.question_id,
          selectedOption: curVote.selected_option,
          createdAt: curVote.created_at,
        }
      : null;

    let currentResults: RoundAggregate | null = null;
    let finalSummary: ParticipantGameState['finalSummary'] = null;

    if (room.status === 'ended') {
      const aggregates = this.buildRoundAggregates(questions);
      if (currentQuestion) {
        currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
      }
      const totalVotesRow = this.sql
        .exec<Record<string, SqlStorageValue>>('SELECT COUNT(*) AS cnt FROM votes')
        .toArray();
      const totalVotesSubmitted = Number(totalVotesRow[0]?.cnt ?? 0);
      const myVoteMap = new Map(myVotes.map((v) => [v.question_id, v.selected_option]));

      finalSummary = {
        totalParticipants: participantCount,
        totalVotesSubmitted,
        myVotesCount: myVotes.length,
        rounds: questions.map((q) => ({
          question: q,
          results: aggregates.find((a) => a.questionId === q.id)!,
          mySelectedOption: myVoteMap.get(q.id) ?? null,
        })),
      };
    } else if (room.results_visible === 1 && currentQuestion) {
      const aggregates = this.buildRoundAggregates(questions);
      currentResults = aggregates.find((a) => a.questionId === currentQuestion.id) ?? null;
    }

    return {
      profile: {
        id: participant.id,
        displayName: participant.display_name,
        role: participant.role,
      },
      session: publicSession,
      currentQuestion,
      myCurrentVote,
      currentResults,
      finalSummary,
    };
  }

  private buildHostDashboard(room: RoomRow): HostDashboardState {
    const questions = this.buildQuestions(room.room_code);
    const currentQuestion =
      questions.find((q) => q.roundNumber === room.current_round) ?? null;
    const roundResults = this.buildRoundAggregates(questions);
    const currentResults = currentQuestion
      ? roundResults.find((r) => r.questionId === currentQuestion.id) ?? null
      : null;

    const participantCount = this.getParticipantCount();
    const connectedIds = this.getConnectedUserIds();

    const totalVotesAllRounds = roundResults.reduce((sum, r) => sum + r.totalVotes, 0);
    const votedCurrentRound = currentResults?.totalVotes ?? 0;
    const remainingCurrentRound = Math.max(0, participantCount - votedCurrentRound);
    const participationPercent =
      participantCount > 0
        ? Math.min(100, Math.round((votedCurrentRound / participantCount) * 100))
        : 0;

    // PRIVACY GATE: only query/transmit names when host explicitly toggled Reveal Names.
    // Individual A/B selections are NEVER selected or included alongside names.
    let revealedParticipants: RevealedParticipant[] | null = null;
    if (room.names_visible === 1) {
      const curQId = currentQuestion?.id ?? '';
      const rows = this.sql
        .exec<Record<string, SqlStorageValue>>(
          `SELECT p.id,
                  p.display_name,
                  p.joined_at,
                  COUNT(v.id) AS total_voted,
                  MAX(CASE WHEN v.question_id = ? THEN 1 ELSE 0 END) AS voted_current
           FROM participants p
           LEFT JOIN votes v ON v.participant_id = p.id
           GROUP BY p.id
           ORDER BY lower(p.display_name) ASC`,
          curQId
        )
        .toArray();

      revealedParticipants = rows.map((r) => {
        const id = String(r.id);
        return {
          id,
          displayName: String(r.display_name),
          joinedAt: String(r.joined_at),
          online: connectedIds.has(id),
          hasVotedCurrentRound: Number(r.voted_current ?? 0) === 1,
          totalRoundsVoted: Number(r.total_voted ?? 0),
        };
      });
    }

    return {
      session: this.toGameSession(room, participantCount, connectedIds.size),
      questions,
      currentQuestion,
      stats: {
        totalParticipants: participantCount,
        connectedParticipants: connectedIds.size,
        votedCurrentRound,
        remainingCurrentRound,
        participationPercent,
        totalVotesAllRounds,
      },
      roundResults,
      currentResults,
      revealedParticipants,
    };
  }

  private broadcastHosts(room: RoomRow): void {
    let cached: HostDashboardState | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (att.authed && att.role === 'host' && att.view === 'host') {
        if (!cached) cached = this.buildHostDashboard(room);
        this.sendWs(ws, { type: 'host', data: cached });
      }
    }
  }

  private broadcastParticipantCounts(room: RoomRow): void {
    const participantCount = this.getParticipantCount();
    const connectedCount = this.getConnectedUserIds().size;
    let hostSnapshot: HostDashboardState | null = null;

    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (!att.authed) continue;
      if (att.role === 'host' && att.view === 'host') {
        if (!hostSnapshot) hostSnapshot = this.buildHostDashboard(room);
        this.sendWs(ws, { type: 'host', data: hostSnapshot });
      } else {
        // Tiny payload (~48 bytes) instead of full state whenever someone joins/disconnects
        this.sendWs(ws, { type: 'count', participantCount, connectedCount });
      }
    }
  }

  private broadcastFullState(room: RoomRow): void {
    let hostSnapshot: HostDashboardState | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (!att.authed || !att.userId) continue;

      if (att.role === 'host' && att.view === 'host') {
        if (!hostSnapshot) hostSnapshot = this.buildHostDashboard(room);
        this.sendWs(ws, { type: 'host', data: hostSnapshot });
        continue;
      }

      const participant = this.getParticipantById(att.userId);
      if (!participant) {
        this.sendWs(ws, {
          type: 'room_closed',
          reason: 'The host cleared the room roster. Rejoin with the room code to play again.',
        });
        try {
          ws.close(WS_CLOSE.REMOVED_BY_RESET, 'Cleared by host reset');
        } catch {
          // ignore
        }
        continue;
      }
      this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
    }
  }

  private async purgeRoom(reason: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      this.sendWs(ws, { type: 'room_closed', reason });
      try {
        ws.close(WS_CLOSE.ROOM_CLOSED, 'Room closed');
      } catch {
        // ignore
      }
    }
    this.schemaReady = false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---------------------------------------------------------------------------
  // Automatic Expiration Alarm (deletes all temporary SQLite data)
  // ---------------------------------------------------------------------------
  async alarm(): Promise<void> {
    const room = this.getRoomRow();
    if (!room) {
      await this.ctx.storage.deleteAll();
      return;
    }
    if (Date.now() >= room.expires_at - 1000) {
      await this.purgeRoom(
        room.status === 'ended'
          ? 'This completed game session has expired and temporary data has been deleted.'
          : 'This room expired due to inactivity and temporary data has been deleted.'
      );
      return;
    }
    await this.ctx.storage.setAlarm(room.expires_at);
  }

  // ---------------------------------------------------------------------------
  // Internal HTTP Router (called only by worker/index.ts)
  // ---------------------------------------------------------------------------
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    try {
      // Lazy expiry cleanup if an alarm hasn't fired yet
      const existing = pathname !== '/internal/create' ? this.getRoomRow() : null;
      if (existing && Date.now() >= existing.expires_at) {
        await this.purgeRoom('This room has expired and temporary data has been deleted.');
      }

      if (pathname === '/internal/create' && request.method === 'POST') {
        return await this.handleCreate(request);
      }

      if (pathname === '/internal/meta' && request.method === 'GET') {
        const room = this.getRoomRow();
        const meta: RoomMeta = room
          ? {
              exists: true,
              roomCode: room.room_code,
              status: room.status,
              participantCount: this.getParticipantCount(),
              connectedCount: this.getConnectedUserIds().size,
              expiresAt: new Date(room.expires_at).toISOString(),
            }
          : { exists: false, roomCode: url.searchParams.get('code') ?? '' };
        return Response.json(meta);
      }

      if (pathname === '/internal/join' && request.method === 'POST') {
        return await this.handleJoin(request);
      }

      if (pathname === '/internal/resume' && request.method === 'POST') {
        return await this.handleResume(request);
      }

      if (pathname === '/internal/ws' && request.method === 'GET') {
        return this.handleWebSocketUpgrade(request);
      }

      return Response.json({ error: 'Not found', code: 'NOT_FOUND' }, { status: 404 });
    } catch (err) {
      if (isQuotaExceededError(err)) {
        return Response.json(
          {
            error: 'Free-tier room capacity was temporarily reached. Please try again shortly.',
            code: 'QUOTA_EXCEEDED',
          },
          { status: 429 }
        );
      }
      return Response.json(
        { error: 'Room storage encountered an error. Please retry.', code: 'ROOM_ERROR' },
        { status: 500 }
      );
    }
  }

  private async handleCreate(request: Request): Promise<Response> {
    const body = (await request.json()) as { roomCode: string; displayName?: string };
    const existing = this.getRoomRow();
    if (existing && Date.now() < existing.expires_at) {
      return Response.json({ error: 'Room code collision.', code: 'ROOM_EXISTS' }, { status: 409 });
    }
    if (existing) {
      await this.purgeRoom('Room expired.');
      this.ensureSchema();
    }

    const now = new Date().toISOString();
    const expiresAt = Date.now() + ROOM_IDLE_TTL_MS;
    const hostToken = generateSecureToken();
    const hostTokenHash = await sha256Hex(hostToken);
    const hostUserId = crypto.randomUUID();
    const hostName = body.displayName?.trim() || 'Host';

    this.sql.exec(
      `INSERT INTO room_meta (
         id, room_code, title, host_token_hash, host_user_id,
         status, current_round, voting_open, results_visible, names_visible,
         expires_at, created_at, updated_at
       ) VALUES (1, ?, ?, ?, ?, 'waiting', 1, 0, 0, 0, ?, ?, ?)`,
      body.roomCode,
      GAME_TITLE,
      hostTokenHash,
      hostUserId,
      expiresAt,
      now,
      now
    );

    this.sql.exec(
      `INSERT INTO participants (id, display_name, token_hash, role, joined_at)
       VALUES (?, ?, ?, 'host', ?)`,
      hostUserId,
      hostName,
      hostTokenHash,
      now
    );

    await this.ctx.storage.setAlarm(expiresAt);

    const room = this.getRoomRow()!;
    const profile: UserProfile = {
      id: hostUserId,
      displayName: hostName,
      role: 'host',
      roomCode: room.room_code,
      joinedAt: now,
    };

    return Response.json(
      {
        roomCode: room.room_code,
        token: hostToken,
        profile,
        dashboard: this.buildHostDashboard(room),
      },
      { status: 201 }
    );
  }

  private async handleJoin(request: Request): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json(
        { error: 'Room not found or has expired. Double-check the 6-character code.', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    const count = this.getParticipantCount();
    if (count >= MAX_PARTICIPANTS_PER_ROOM) {
      return Response.json(
        {
          error: `This room has reached the ${MAX_PARTICIPANTS_PER_ROOM}-participant free-tier limit.`,
          code: 'ROOM_FULL',
        },
        { status: 429 }
      );
    }

    const body = (await request.json()) as { displayName: string };
    const existingRows = this.sql
      .exec<Record<string, SqlStorageValue>>('SELECT display_name FROM participants')
      .toArray();
    const existingNames = existingRows.map((r) => String(r.display_name));

    const { displayName, nameAdjusted } = disambiguateDisplayName(body.displayName, existingNames);

    const userId = crypto.randomUUID();
    const token = generateSecureToken();
    const tokenHash = await sha256Hex(token);
    const now = new Date().toISOString();

    this.sql.exec(
      `INSERT INTO participants (id, display_name, token_hash, role, joined_at)
       VALUES (?, ?, ?, 'participant', ?)`,
      userId,
      displayName,
      tokenHash,
      now
    );

    await this.touchExpiry(room);

    const participant: ParticipantRow = {
      id: userId,
      display_name: displayName,
      token_hash: tokenHash,
      role: 'participant',
      joined_at: now,
    };

    this.broadcastParticipantCounts(room);

    const profile: UserProfile = {
      id: userId,
      displayName,
      role: 'participant',
      roomCode: room.room_code,
      joinedAt: now,
      nameAdjusted,
    };

    return Response.json(
      {
        roomCode: room.room_code,
        token,
        profile,
        state: this.buildParticipantState(room, participant),
      },
      { status: 201 }
    );
  }

  private async handleResume(request: Request): Promise<Response> {
    const room = this.getRoomRow();
    if (!room) {
      return Response.json({ authenticated: false, code: 'ROOM_NOT_FOUND' }, { status: 404 });
    }

    const body = (await request.json()) as { token?: string };
    if (!body.token || body.token.length < 16) {
      return Response.json({ authenticated: false }, { status: 401 });
    }

    const tokenHash = await sha256Hex(body.token);
    const participant = this.getParticipantByTokenHash(tokenHash);
    if (!participant) {
      return Response.json({ authenticated: false }, { status: 401 });
    }

    const profile: UserProfile = {
      id: participant.id,
      displayName: participant.display_name,
      role: participant.role,
      roomCode: room.room_code,
      joinedAt: participant.joined_at,
    };

    return Response.json({
      authenticated: true,
      profile,
      token: body.token,
      state: this.buildParticipantState(room, participant),
      ...(participant.role === 'host' ? { dashboard: this.buildHostDashboard(room) } : {}),
    });
  }

  private handleWebSocketUpgrade(request: Request): Response {
    if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
      return Response.json({ error: 'Expected WebSocket upgrade.' }, { status: 426 });
    }

    const room = this.getRoomRow();
    if (!room) {
      return Response.json(
        { error: 'Room not found or expired.', code: 'ROOM_NOT_FOUND' },
        { status: 404 }
      );
    }

    if (this.ctx.getWebSockets().length >= MAX_PARTICIPANTS_PER_ROOM * 2) {
      return Response.json(
        { error: 'Too many simultaneous connections on this room.', code: 'QUOTA_EXCEEDED' },
        { status: 429 }
      );
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Accept using the WebSocket Hibernation API so idle sockets incur zero DO compute duration
    this.ctx.acceptWebSocket(server);
    const initialAttachment: SocketAttachment = {
      authed: false,
      userId: null,
      role: null,
      view: 'play',
    };
    server.serializeAttachment(initialAttachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------------------------------------------------------------------------
  // WebSocket Hibernation API Handlers
  // ---------------------------------------------------------------------------
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      this.sendWs(ws, { type: 'error', code: 'INVALID_MESSAGE', error: 'Binary frames are not supported.' });
      return;
    }

    if (encoder.encode(message).byteLength > MAX_WS_MESSAGE_BYTES) {
      this.sendWs(ws, { type: 'error', code: 'MESSAGE_TOO_LARGE', error: 'Message exceeds size limit.' });
      return;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      this.sendWs(ws, { type: 'error', code: 'INVALID_JSON', error: 'Malformed WebSocket payload.' });
      return;
    }

    const parsed = wsClientMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.sendWs(ws, { type: 'error', code: 'VALIDATION_ERROR', error: 'Invalid message format.' });
      return;
    }

    const room = this.getRoomRow();
    if (!room || Date.now() >= room.expires_at) {
      this.sendWs(ws, {
        type: 'room_closed',
        reason: 'This room has expired or was deleted by the host.',
      });
      try {
        ws.close(WS_CLOSE.ROOM_CLOSED, 'Room expired');
      } catch {
        // ignore
      }
      return;
    }

    const msg = parsed.data;
    const attachment = this.readAttachment(ws);

    try {
      // Authenticate via first encrypted WS message (keeps secrets out of URL query logs)
      if (msg.type === 'auth') {
        const tokenHash = await sha256Hex(msg.token);
        const participant = this.getParticipantByTokenHash(tokenHash);
        if (!participant) {
          this.sendWs(ws, {
            type: 'error',
            code: 'UNAUTHORIZED',
            error: 'Session token invalid or expired. Please rejoin the room.',
          });
          ws.close(WS_CLOSE.UNAUTHORIZED, 'Invalid token');
          return;
        }

        const isVerifiedHost =
          participant.role === 'host' &&
          constantTimeEqual(room.host_token_hash, tokenHash);

        const role: UserRole = isVerifiedHost ? 'host' : 'participant';
        const view: 'play' | 'host' = role === 'host' && msg.view === 'host' ? 'host' : 'play';

        const nextAtt: SocketAttachment = {
          authed: true,
          userId: participant.id,
          role,
          view,
        };
        ws.serializeAttachment(nextAtt);

        if (view === 'host') {
          this.sendWs(ws, { type: 'host', data: this.buildHostDashboard(room) });
        } else {
          this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
        }

        this.broadcastParticipantCounts(room);
        return;
      }

      if (!attachment.authed || !attachment.userId) {
        this.sendWs(ws, {
          type: 'error',
          code: 'UNAUTHORIZED',
          error: 'Authenticate before sending commands.',
        });
        ws.close(WS_CLOSE.UNAUTHORIZED, 'Unauthenticated');
        return;
      }

      const participant = this.getParticipantById(attachment.userId);
      if (!participant) {
        this.sendWs(ws, {
          type: 'room_closed',
          reason: 'Your session was cleared when the host reset the room.',
        });
        ws.close(WS_CLOSE.REMOVED_BY_RESET, 'Participant removed');
        return;
      }

      if (msg.type === 'set_view') {
        const nextView: 'play' | 'host' =
          msg.view === 'host' && attachment.role === 'host' ? 'host' : 'play';
        ws.serializeAttachment({ ...attachment, view: nextView });
        if (nextView === 'host') {
          this.sendWs(ws, { type: 'host', data: this.buildHostDashboard(room) });
        } else {
          this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
        }
        return;
      }

      if (msg.type === 'sync') {
        if (attachment.role === 'host' && attachment.view === 'host') {
          this.sendWs(ws, { type: 'host', data: this.buildHostDashboard(room) });
        } else {
          this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
        }
        return;
      }

      if (msg.type === 'vote') {
        await this.handleVoteMessage(ws, room, participant, msg.questionId, msg.selectedOption);
        return;
      }

      if (msg.type === 'host_action') {
        if (
          attachment.role !== 'host' ||
          !constantTimeEqual(room.host_token_hash, participant.token_hash)
        ) {
          this.sendWs(ws, {
            type: 'error',
            code: 'HOST_ONLY',
            error: 'Valid host authorization is required for this action.',
          });
          return;
        }
        await this.handleHostAction(ws, room, msg.action, Boolean(msg.clearParticipants));
      }
    } catch (err) {
      if (isQuotaExceededError(err)) {
        this.sendWs(ws, {
          type: 'error',
          code: 'QUOTA_EXCEEDED',
          error: 'Cloudflare free-tier quota limit reached. Please retry in a moment.',
        });
        return;
      }
      this.sendWs(ws, {
        type: 'error',
        code: 'INTERNAL_ERROR',
        error: 'Could not process action. Please try again.',
      });
    }
  }

  private async handleVoteMessage(
    ws: WebSocket,
    room: RoomRow,
    participant: ParticipantRow,
    questionId: string,
    selectedOption: VoteOption
  ): Promise<void> {
    if (room.status === 'paused') {
      this.sendWs(ws, {
        type: 'error',
        code: 'GAME_PAUSED',
        error: 'The game is paused by the host. Voting will resume shortly.',
      });
      return;
    }

    if (room.status !== 'active') {
      this.sendWs(ws, {
        type: 'error',
        code: 'GAME_NOT_ACTIVE',
        error:
          room.status === 'waiting'
            ? 'The host has not started the game yet.'
            : 'This game has ended. Voting is closed.',
      });
      return;
    }

    if (room.voting_open !== 1) {
      this.sendWs(ws, {
        type: 'error',
        code: 'VOTING_CLOSED',
        error: 'Voting is currently closed for this round.',
      });
      return;
    }

    const expectedQuestionId = `round-${room.current_round}`;
    if (questionId !== expectedQuestionId) {
      this.sendWs(ws, {
        type: 'error',
        code: 'WRONG_ROUND',
        error: 'This round is no longer active. Syncing you to the current round.',
      });
      this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
      return;
    }

    const voteId = crypto.randomUUID();
    const now = new Date().toISOString();

    try {
      this.sql.exec(
        `INSERT INTO votes (id, question_id, participant_id, selected_option, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        voteId,
        questionId,
        participant.id,
        selectedOption,
        now
      );
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err).toLowerCase();
      if (msg.includes('unique')) {
        this.sendWs(ws, {
          type: 'error',
          code: 'ALREADY_VOTED',
          error: 'Your vote for this round is already locked in and cannot be changed.',
        });
        this.sendWs(ws, { type: 'state', data: this.buildParticipantState(room, participant) });
        return;
      }
      throw err;
    }

    await this.touchExpiry(room);

    const vote: MyVote = {
      id: voteId,
      questionId,
      selectedOption,
      createdAt: now,
    };

    this.sendWs(ws, { type: 'vote_ack', vote });

    // Minimize message fan-out: only push full state to everyone if aggregate results are currently revealed
    if (room.results_visible === 1) {
      this.broadcastFullState(room);
    } else {
      this.broadcastHosts(room);
    }
  }

  private async handleHostAction(
    ws: WebSocket,
    room: RoomRow,
    action: HostActionType,
    clearParticipants: boolean
  ): Promise<void> {
    if (action === 'delete_room') {
      await this.purgeRoom('The host ended this session and deleted all temporary room data.');
      return;
    }

    const maxRound = OFFICE_EDITION_QUESTIONS.length;
    const now = new Date().toISOString();
    let status: GameStatus = room.status;
    let currentRound = room.current_round;
    let votingOpen = room.voting_open;
    let resultsVisible = room.results_visible;
    let namesVisible = room.names_visible;
    let notifyParticipants = true;
    let forceAlarm = false;

    switch (action) {
      case 'start_game':
        status = 'active';
        currentRound = 1;
        votingOpen = 1;
        resultsVisible = 0;
        break;

      case 'pause_game':
        if (room.status !== 'active') {
          this.sendWs(ws, {
            type: 'error',
            code: 'INVALID_STATE',
            error: 'Only an active game can be paused.',
          });
          return;
        }
        status = 'paused';
        break;

      case 'resume_game':
        if (room.status !== 'paused') {
          this.sendWs(ws, {
            type: 'error',
            code: 'INVALID_STATE',
            error: 'The game is not currently paused.',
          });
          return;
        }
        status = 'active';
        break;

      case 'open_voting':
        if (room.status !== 'active' && room.status !== 'paused') {
          this.sendWs(ws, {
            type: 'error',
            code: 'GAME_NOT_ACTIVE',
            error: 'Start the game before opening voting.',
          });
          return;
        }
        status = 'active';
        votingOpen = 1;
        break;

      case 'close_voting':
        if (room.status !== 'active' && room.status !== 'paused') {
          this.sendWs(ws, {
            type: 'error',
            code: 'GAME_NOT_ACTIVE',
            error: 'Voting can only be closed during an active game.',
          });
          return;
        }
        votingOpen = 0;
        break;

      case 'reveal_results':
        if (room.status === 'waiting') {
          this.sendWs(ws, {
            type: 'error',
            code: 'GAME_NOT_ACTIVE',
            error: 'Start the game before revealing results.',
          });
          return;
        }
        resultsVisible = 1;
        break;

      case 'hide_results':
        resultsVisible = 0;
        break;

      case 'reveal_names':
        namesVisible = 1;
        notifyParticipants = false;
        break;

      case 'hide_names':
        namesVisible = 0;
        notifyParticipants = false;
        break;

      case 'next_round':
        if (room.status !== 'active' && room.status !== 'paused') {
          this.sendWs(ws, {
            type: 'error',
            code: 'GAME_NOT_ACTIVE',
            error: 'Start the game before moving to the next question.',
          });
          return;
        }
        if (room.current_round >= maxRound) {
          this.sendWs(ws, {
            type: 'error',
            code: 'ALREADY_FINAL_ROUND',
            error: `Already on question ${maxRound} of ${maxRound}. Use End Game to finish.`,
          });
          return;
        }
        status = 'active';
        currentRound = room.current_round + 1;
        votingOpen = 1;
        resultsVisible = 0;
        break;

      case 'end_game':
        status = 'ended';
        votingOpen = 0;
        resultsVisible = 1;
        forceAlarm = true; // Shorten TTL to 30m post-session auto-cleanup
        break;

      case 'reset_game':
        this.sql.exec('DELETE FROM votes');
        if (clearParticipants) {
          this.sql.exec("DELETE FROM participants WHERE role <> 'host'");
        }
        status = 'waiting';
        currentRound = 1;
        votingOpen = 0;
        resultsVisible = 0;
        namesVisible = 0;
        forceAlarm = true;
        break;
    }

    this.sql.exec(
      `UPDATE room_meta
       SET status = ?, current_round = ?, voting_open = ?,
           results_visible = ?, names_visible = ?, updated_at = ?
       WHERE id = 1`,
      status,
      currentRound,
      votingOpen,
      resultsVisible,
      namesVisible,
      now
    );

    const updatedRoom = this.getRoomRow()!;
    await this.touchExpiry(updatedRoom, forceAlarm);
    const refreshed = this.getRoomRow()!;

    if (notifyParticipants) {
      this.broadcastFullState(refreshed);
    } else {
      this.broadcastHosts(refreshed);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = this.readAttachment(ws);
    if (!att.authed) return;
    const room = this.getRoomRow();
    if (!room) return;
    this.broadcastParticipantCounts(room);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // ignore
    }
    const room = this.getRoomRow();
    if (room) {
      this.broadcastParticipantCounts(room);
    }
  }
}
