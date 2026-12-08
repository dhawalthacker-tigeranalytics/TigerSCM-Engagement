import { z } from 'zod';
import type { HostDashboardState, MyVote, ParticipantGameState } from './types.ts';

/** Unambiguous uppercase alphanumeric alphabet (excludes 0, O, 1, I) */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/** Free-tier safety & payload bounds */
export const MAX_PARTICIPANTS_PER_ROOM = 100;
export const MAX_WS_MESSAGE_BYTES = 2048;
export const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours inactivity
export const ROOM_ENDED_TTL_MS = 30 * 60 * 1000; // 30 minutes after game ends

export function sanitizeDisplayName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

/**
 * Generates a cryptographically secure room code using rejection sampling
 * compatible with both Web Crypto (Cloudflare Workers) and Node 22+.
 */
export function generateRoomCode(getRandomValues: (arr: Uint8Array) => Uint8Array): string {
  const chars: string[] = [];
  const alphabetLen = ROOM_CODE_ALPHABET.length; // 32 (power of 2 -> no modulo bias!)
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  getRandomValues(bytes);
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    chars.push(ROOM_CODE_ALPHABET[bytes[i] % alphabetLen]);
  }
  return chars.join('');
}

/**
 * Resolves duplicate display names gracefully by appending (2), (3), etc.
 * Case-insensitive comparison so "Priya" and "priya" are kept distinct in the roster.
 */
export function disambiguateDisplayName(
  desired: string,
  existingNames: Iterable<string>
): { displayName: string; nameAdjusted: boolean } {
  const taken = new Set<string>();
  for (const name of existingNames) {
    taken.add(name.trim().toLowerCase());
  }

  if (!taken.has(desired.toLowerCase())) {
    return { displayName: desired, nameAdjusted: false };
  }

  for (let n = 2; n <= MAX_PARTICIPANTS_PER_ROOM + 5; n++) {
    const suffix = ` (${n})`;
    const maxBase = Math.max(1, 40 - suffix.length);
    const candidate = `${desired.slice(0, maxBase).trimEnd()}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return { displayName: candidate, nameAdjusted: true };
    }
  }

  return { displayName: `${desired.slice(0, 32)} (${Date.now() % 1000})`, nameAdjusted: true };
}

// -----------------------------------------------------------------------------
// HTTP Input Schemas
// -----------------------------------------------------------------------------

export const createRoomBodySchema = z.object({
  displayName: z
    .string()
    .optional()
    .transform((v) => (v ? sanitizeDisplayName(v) : ''))
    .refine((v) => v.length === 0 || (v.length >= 2 && v.length <= 40), {
      message: 'Host name must be between 2 and 40 characters (or leave blank).',
    }),
});

export const joinRoomBodySchema = z.object({
  displayName: z
    .string()
    .transform(sanitizeDisplayName)
    .refine((v) => v.length >= 2, 'Please enter your name (at least 2 characters).')
    .refine((v) => v.length <= 40, 'Display name must be 40 characters or fewer.'),
});

export const roomCodeParamSchema = z
  .string()
  .transform(normalizeRoomCode)
  .refine((v) => ROOM_CODE_REGEX.test(v), 'Enter a valid 6-character room code.');

// -----------------------------------------------------------------------------
// WebSocket Client -> Server Schemas (all strictly validated on server)
// -----------------------------------------------------------------------------

export const hostActionEnum = z.enum([
  'start_game',
  'pause_game',
  'resume_game',
  'open_voting',
  'close_voting',
  'reveal_results',
  'hide_results',
  'reveal_names',
  'hide_names',
  'next_round',
  'end_game',
  'reset_game',
  'delete_room',
]);

export const wsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    token: z.string().min(16).max(128),
    view: z.enum(['play', 'host']).optional(),
  }),
  z.object({
    type: z.literal('set_view'),
    view: z.enum(['play', 'host']),
  }),
  z.object({
    type: z.literal('vote'),
    questionId: z.string().min(1).max(64),
    selectedOption: z.enum(['A', 'B']),
  }),
  z.object({
    type: z.literal('host_action'),
    action: hostActionEnum,
    clearParticipants: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('sync'),
  }),
]);

export type WsClientMessage = z.infer<typeof wsClientMessageSchema>;

// -----------------------------------------------------------------------------
// WebSocket Server -> Client Message Types (compact & minimal)
// -----------------------------------------------------------------------------

export type WsServerMessage =
  | { type: 'state'; data: ParticipantGameState }
  | { type: 'host'; data: HostDashboardState }
  | { type: 'count'; participantCount: number; connectedCount: number }
  | { type: 'vote_ack'; vote: MyVote }
  | { type: 'error'; code: string; error: string }
  | { type: 'room_closed'; reason: string };

/** WebSocket application close codes */
export const WS_CLOSE = {
  NORMAL: 1000,
  TRY_AGAIN_LATER: 1013,
  UNAUTHORIZED: 4401,
  ROOM_NOT_FOUND: 4404,
  ROOM_CLOSED: 4410,
  QUOTA_EXCEEDED: 4429,
  REMOVED_BY_RESET: 4411,
} as const;
