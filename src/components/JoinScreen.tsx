import { useEffect, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, ArrowRight, Plus, Scale } from 'lucide-react';
import { normalizeRoomCode, ROOM_CODE_REGEX } from '../../shared/protocol.ts';
import {
  GAME_SUBTITLE,
  GAME_TITLE,
  OFFICE_EDITION_QUESTIONS,
} from '../../shared/questions.ts';
import type { RoomMeta } from '../../shared/types.ts';
import heroIllustration from '../assets/images/office_dilemma_hero_1796716449649.jpg';
import { fetchRoomMeta } from '../lib/api.ts';

export type JoinTab = 'join' | 'create';

interface JoinScreenProps {
  activeTab: JoinTab;
  onTabChange: (tab: JoinTab) => void;
  initialRoomCode: string;
  busy: boolean;
  error: string | null;
  notice: string | null;
  onJoinRoom: (roomCode: string, displayName: string) => Promise<void>;
  onCreateRoom: (displayName?: string) => Promise<void>;
}

export function JoinScreen({
  activeTab,
  onTabChange,
  initialRoomCode,
  busy,
  error,
  notice,
  onJoinRoom,
  onCreateRoom,
}: JoinScreenProps) {
  const [roomCode, setRoomCode] = useState(() => normalizeRoomCode(initialRoomCode));
  const [displayName, setDisplayName] = useState('');
  const [hostName, setHostName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [roomMeta, setRoomMeta] = useState<RoomMeta | null>(null);
  const [checkingRoom, setCheckingRoom] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    const normalized = normalizeRoomCode(initialRoomCode);
    if (normalized) {
      setRoomCode(normalized);
    }
  }, [initialRoomCode]);

  // Single one-shot room preview lookup when a valid 6-character code is entered (NO polling!)
  useEffect(() => {
    if (activeTab !== 'join' || !ROOM_CODE_REGEX.test(roomCode)) {
      setRoomMeta(null);
      setCheckingRoom(false);
      return;
    }

    let cancelled = false;
    setCheckingRoom(true);
    fetchRoomMeta(roomCode)
      .then((meta) => {
        if (!cancelled) setRoomMeta(meta);
      })
      .catch(() => {
        if (!cancelled) setRoomMeta(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingRoom(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, roomCode]);

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedCode = normalizeRoomCode(roomCode);
    const cleanedName = displayName.replace(/\s+/g, ' ').trim();

    if (!ROOM_CODE_REGEX.test(cleanedCode)) {
      setLocalError('Enter a valid 6-character room code (ask your host for the code).');
      return;
    }
    if (cleanedName.length < 2) {
      setLocalError('Please enter your display name (at least 2 characters).');
      return;
    }
    setLocalError(null);
    await onJoinRoom(cleanedCode, cleanedName);
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedHost = hostName.replace(/\s+/g, ' ').trim();
    if (cleanedHost.length > 0 && cleanedHost.length < 2) {
      setLocalError('Host name must be at least 2 characters, or leave it blank.');
      return;
    }
    setLocalError(null);
    await onCreateRoom(cleanedHost || undefined);
  };

  const displayError = localError ?? error;

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-16">
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="flex flex-col justify-center lg:col-span-6"
        >
          <p className="text-sm font-medium text-[#4b5563]">
            Team Connect <span aria-hidden="true" className="mx-1.5 text-[#94a3b8]">·</span> Live
            Multiplayer <span aria-hidden="true" className="mx-1.5 text-[#94a3b8]">·</span> 5 Rounds
          </p>

          <h1 className="mt-4 font-display text-4xl font-bold leading-[1.08] tracking-tight text-[#0e1116] sm:text-5xl">
            {GAME_TITLE}
          </h1>

          <p className="mt-3.5 max-w-xl text-lg leading-relaxed text-[#4b5563]">
            “{GAME_SUBTITLE}”
          </p>

          {notice && (
            <div className="mt-5 max-w-md rounded-xl border border-[#e2e6ec] bg-white px-4 py-3 text-sm text-[#374151]">
              {notice}
            </div>
          )}

          {/* Segmented interactive mode switch: Join a room | Create a room */}
          <div className="mt-7 max-w-md">
            <div
              className="grid grid-cols-2 rounded-xl bg-[#e8ecf1] p-1"
              role="tablist"
              aria-label="Play mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'join'}
                onClick={() => {
                  onTabChange('join');
                  setLocalError(null);
                }}
                className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'join'
                    ? 'bg-white text-[#0e1116] shadow-xs'
                    : 'text-[#4b5563] hover:text-[#0e1116]'
                }`}
              >
                Join Game
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'create'}
                onClick={() => {
                  onTabChange('create');
                  setLocalError(null);
                }}
                className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'create'
                    ? 'bg-white text-[#0e1116] shadow-xs'
                    : 'text-[#4b5563] hover:text-[#0e1116]'
                }`}
              >
                Host New Room
              </button>
            </div>

            {activeTab === 'join' ? (
              <form onSubmit={handleJoinSubmit} className="mt-5 space-y-4" noValidate>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label
                      htmlFor="room-code-input"
                      className="block text-xs font-semibold text-[#0e1116]"
                    >
                      Room code
                    </label>
                    <input
                      id="room-code-input"
                      name="roomCode"
                      type="text"
                      inputMode="text"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      maxLength={6}
                      value={roomCode}
                      onChange={(e) => {
                        setRoomCode(normalizeRoomCode(e.target.value));
                        if (localError) setLocalError(null);
                      }}
                      disabled={busy}
                      placeholder="K7M9P2"
                      className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#d5dbe3] bg-white px-3.5 py-2.5 font-mono text-base font-semibold tracking-[0.18em] text-[#0e1116] uppercase placeholder:font-normal placeholder:tracking-[0.12em] placeholder:text-[#94a3b8] focus:border-[#d94e00] focus:outline-none disabled:opacity-60"
                    />
                  </div>

                  <div className="sm:col-span-7">
                    <label
                      htmlFor="participant-name-input"
                      className="block text-xs font-semibold text-[#0e1116]"
                    >
                      Your display name
                    </label>
                    <input
                      id="participant-name-input"
                      name="displayName"
                      type="text"
                      autoComplete="nickname"
                      autoFocus={Boolean(initialRoomCode)}
                      maxLength={40}
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      disabled={busy}
                      placeholder="e.g., Priya Sharma"
                      className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#d5dbe3] bg-white px-3.5 py-2.5 text-base text-[#0e1116] placeholder:text-[#94a3b8] focus:border-[#d94e00] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>

                {/* Live one-shot room preview line (zero polling) */}
                {ROOM_CODE_REGEX.test(roomCode) && !checkingRoom && roomMeta && (
                  <p
                    className={`text-xs font-medium ${
                      roomMeta.exists ? 'text-[#15803d]' : 'text-[#b45309]'
                    }`}
                  >
                    {roomMeta.exists
                      ? `Room ${roomMeta.roomCode} found · ${roomMeta.participantCount ?? 0} joined · ${
                          roomMeta.status === 'active'
                            ? 'Game in progress'
                            : roomMeta.status === 'paused'
                              ? 'Paused'
                              : roomMeta.status === 'ended'
                                ? 'Final results shown'
                                : 'Waiting in lobby'
                        }`
                      : `No active room found for code ${roomMeta.roomCode}.`}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || roomCode.length < 6 || displayName.trim().length < 2}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#d94e00] px-6 py-3 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#b84200] disabled:bg-[#cbd5e1] disabled:text-[#64748b]"
                >
                  <span>{busy ? 'Joining room…' : 'Join Game'}</span>
                  {!busy && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>

                <p className="text-xs text-[#64748b]">
                  No account, email, or password required · Duplicate names are numbered
                  automatically.
                </p>
              </form>
            ) : (
              <form onSubmit={handleCreateSubmit} className="mt-5 space-y-4" noValidate>
                <div>
                  <label
                    htmlFor="host-name-input"
                    className="block text-xs font-semibold text-[#0e1116]"
                  >
                    Host name <span className="font-normal text-[#64748b]">(optional)</span>
                  </label>
                  <input
                    id="host-name-input"
                    name="hostName"
                    type="text"
                    maxLength={40}
                    value={hostName}
                    onChange={(e) => {
                      setHostName(e.target.value);
                      if (localError) setLocalError(null);
                    }}
                    disabled={busy}
                    placeholder="e.g., Host"
                    className="mt-1.5 min-h-[48px] w-full rounded-xl border border-[#d5dbe3] bg-white px-3.5 py-2.5 text-base text-[#0e1116] placeholder:text-[#94a3b8] focus:border-[#0e1116] focus:outline-none disabled:opacity-60"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#0e1116] px-6 py-3 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#1f2937] disabled:opacity-60"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{busy ? 'Creating room…' : 'Create Room & Get Code'}</span>
                </button>

                <p className="text-xs text-[#64748b]">
                  Generates a unique 6-character room code and secure host control token. Inactive
                  rooms auto-delete after 2 hours.
                </p>
              </form>
            )}

            {displayError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-sm text-[#991b1b]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.36, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
          className="flex lg:col-span-6"
        >
          <div className="relative flex w-full overflow-hidden rounded-2xl border border-[#e2e6ec] bg-white">
            {!imgFailed ? (
              <img
                src={heroIllustration}
                alt="Editorial balance scale weighing meeting clocks and video calls against chart presentations and a laptop"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-64 w-full object-cover sm:h-80 lg:h-full"
              />
            ) : (
              <div className="flex h-64 w-full flex-col items-center justify-center gap-3 bg-[#eef1f5] p-8 text-center sm:h-80 lg:h-full">
                <Scale className="h-12 w-12 text-[#1d4ed8]" aria-hidden="true" />
                <p className="font-display text-lg font-bold text-[#0e1116]">Option A vs. Option B</p>
                <p className="text-xs text-[#4b5563]">Five consulting dilemmas, zero easy answers.</p>
              </div>
            )}
          </div>
        </motion.div>
      </section>

      {/* Five Rounds Preview Strip */}
      <section className="mt-14 border-t border-[#e2e6ec] pt-10 lg:mt-20 lg:pt-12">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight text-[#0e1116]">
            Today’s five rounds
          </h2>
          <span className="font-mono text-xs tabular-nums text-[#64748b]">
            5–10 min · Anonymous voting
          </span>
        </div>

        <ol className="mt-6 grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-5">
          {OFFICE_EDITION_QUESTIONS.map((q) => (
            <li key={q.roundNumber} className="border-t border-[#e2e6ec] pt-3.5">
              <div className="font-mono text-xs font-semibold tabular-nums text-[#d94e00]">
                0{q.roundNumber}
              </div>
              <div className="mt-1 font-display text-base font-bold leading-snug text-[#0e1116]">
                {q.title}
              </div>
              <p className="mt-1 text-xs text-[#64748b]">Revealed live by host</p>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
