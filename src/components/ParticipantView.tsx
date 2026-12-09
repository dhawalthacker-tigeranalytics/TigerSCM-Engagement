import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Clock,
  Lock,
  PartyPopper,
  PauseCircle,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  GAME_SUBTITLE,
  GAME_TITLE,
} from '../../shared/questions.ts';
import type { ParticipantGameState, VoteOption } from '../../shared/types.ts';
import closingIllustration from '../assets/images/closing_celebration_1796716449669.jpg';
import { SCENARIO_IMAGES } from '../lib/scenarioImages.ts';
import {
  isSoundMuted,
  playResultsRevealChord,
  playSelectTick,
  playVoteLockedChime,
  setSoundMuted,
} from '../lib/sound.ts';
import { ResultsChart } from './ResultsChart.tsx';
import { RoundProgress } from './RoundProgress.tsx';

interface ParticipantViewProps {
  state: ParticipantGameState;
  connectionStatus: 'connecting' | 'connected' | 'reconnecting';
  nameAdjusted?: boolean;
  submittingVote: boolean;
  voteError: string | null;
  onSubmitVote: (option: VoteOption) => void;
}

export function ParticipantView({
  state,
  connectionStatus,
  nameAdjusted = false,
  submittingVote,
  voteError,
  onSubmitVote,
}: ParticipantViewProps) {
  const { profile, session, currentQuestion, myCurrentVote, currentResults, finalSummary } = state;
  const [draftChoice, setDraftChoice] = useState<VoteOption | null>(null);
  const [muted, setMuted] = useState<boolean>(isSoundMuted());
  const [closingImgFailed, setClosingImgFailed] = useState(false);
  const prevRevealRef = useRef<boolean>(session.resultsVisible);
  const prevRoundRef = useRef<number>(session.currentRound);
  const prevVoteIdRef = useRef<string | null>(myCurrentVote?.id ?? null);

  useEffect(() => {
    if (prevRoundRef.current !== session.currentRound) {
      prevRoundRef.current = session.currentRound;
      setDraftChoice(null);
    }
  }, [session.currentRound]);

  useEffect(() => {
    if (myCurrentVote) {
      setDraftChoice(null);
      if (prevVoteIdRef.current !== myCurrentVote.id) {
        prevVoteIdRef.current = myCurrentVote.id;
        playVoteLockedChime();
      }
    } else {
      prevVoteIdRef.current = null;
    }
  }, [myCurrentVote]);

  useEffect(() => {
    if (!prevRevealRef.current && session.resultsVisible && session.status !== 'ended') {
      playResultsRevealChord();
    }
    prevRevealRef.current = session.resultsVisible;
  }, [session.resultsVisible, session.status]);

  const canVote =
    session.status === 'active' &&
    session.votingOpen &&
    Boolean(currentQuestion) &&
    !myCurrentVote;

  // Keyboard shortcuts (A / B to select)
  useEffect(() => {
    if (!canVote || submittingVote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'a') {
        setDraftChoice('A');
        playSelectTick();
      } else if (key === 'b') {
        setDraftChoice('B');
        playSelectTick();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canVote, submittingVote]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
  };

  const handleConfirmVote = () => {
    if (!draftChoice || !canVote || submittingVote) return;
    onSubmitVote(draftChoice);
  };

  const statusText =
    session.status === 'waiting'
      ? 'Waiting to start'
      : session.status === 'paused'
        ? 'Paused by host'
        : session.status === 'ended'
          ? 'Game complete'
          : session.resultsVisible
            ? 'Results revealed'
            : session.votingOpen
              ? myCurrentVote
                ? 'Vote locked'
                : 'Voting open'
              : myCurrentVote
                ? 'Voting closed'
                : 'Starting soon';

  const isInRound = (session.status === 'active' || session.status === 'paused') && Boolean(currentQuestion);
  const scenarioMedia = currentQuestion ? SCENARIO_IMAGES[currentQuestion.roundNumber] : undefined;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:py-12">
      {/* Quiet participant meta bar with room code & live participant count */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748b]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            Playing as <span className="font-medium text-[#0e1116]">{profile.displayName}</span>
          </span>
          <span aria-hidden="true" className="text-[#cbd5e1]">·</span>
          <span>
            Room{' '}
            <span className="font-mono font-semibold tracking-wider text-[#0e1116]">
              {session.roomCode}
            </span>
          </span>
          <span aria-hidden="true" className="text-[#cbd5e1]">·</span>
          <span className="font-mono tabular-nums text-[#0e1116]">
            {session.participantCount}{' '}
            {session.participantCount === 1 ? 'participant' : 'participants'}
          </span>
          {connectionStatus === 'reconnecting' && (
            <>
              <span aria-hidden="true" className="text-[#cbd5e1]">·</span>
              <span className="font-medium text-[#b45309]">Reconnecting…</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#4b5563] transition-colors hover:bg-[#e9edf2] hover:text-[#0e1116] shrink-0"
        >
          {muted ? (
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{muted ? 'Sound off' : 'Sound on'}</span>
        </button>
      </div>

      {nameAdjusted && session.status === 'waiting' && (
        <p className="mb-5 text-xs text-[#4b5563]">
          Someone else already used that name, so we numbered yours{' '}
          <span className="font-semibold text-[#0e1116]">{profile.displayName}</span> to keep votes
          separate.
        </p>
      )}

      <AnimatePresence mode="wait">
        {/* 1. WAITING LOBBY */}
        {session.status === 'waiting' && (
          <motion.section
            key="waiting"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-2xl border border-[#e2e6ec] bg-white p-8 sm:p-12"
          >
            <div className="mx-auto max-w-xl text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#fff4ec] text-[#d94e00]">
                <Clock className="h-6 w-6" aria-hidden="true" />
              </div>

              <p className="mt-6 text-xs font-medium text-[#64748b]">
                Room <span className="font-mono font-semibold text-[#0e1116]">{session.roomCode}</span>{' '}
                ·{' '}
                <span className="font-mono tabular-nums text-[#0e1116]">
                  {session.participantCount} joined
                </span>
              </p>
              <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0e1116] sm:text-4xl">
                {GAME_TITLE}
              </h1>
              <p className="mt-3 text-base text-[#4b5563]">“{GAME_SUBTITLE}”</p>

              <div className="mt-8 border-t border-[#e2e6ec] pt-6">
                <p className="font-display text-xl font-bold text-[#0e1116]">
                  The host will start the game shortly.
                </p>
                <p className="mt-2 text-sm text-[#4b5563]">
                  You’re connected via live WebSocket. Round 1 will appear automatically when the
                  host starts—no refresh needed.
                </p>
              </div>
            </div>
          </motion.section>
        )}

        {/* 2. ACTIVE OR PAUSED GAME ROUND */}
        {isInRound && currentQuestion && (
          <motion.section
            key={`round-${currentQuestion.id}-${session.status}-${session.votingOpen}-${session.resultsVisible}-${Boolean(myCurrentVote)}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-8"
          >
            <RoundProgress
              currentRound={session.currentRound}
              totalRounds={session.totalRounds}
              statusLabel={statusText}
            />

            {/* Paused screen (when results are not currently revealed) */}
            {session.status === 'paused' && !session.resultsVisible && (
              <div className="rounded-2xl border border-[#e2e6ec] bg-white p-8 text-center sm:p-14">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#fff4ec] text-[#d94e00]">
                  <PauseCircle className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-5 font-mono text-xs font-semibold tabular-nums text-[#d94e00]">
                  Round {currentQuestion.roundNumber} of {session.totalRounds} · Paused
                </p>
                <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0e1116]">
                  Game paused by the host
                </h1>
                <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#4b5563]">
                  {myCurrentVote
                    ? `Your vote for Option ${myCurrentVote.selectedOption} is safely locked in. Hang tight—we’ll resume shortly.`
                    : 'Hang tight—voting is temporarily paused and will resume automatically.'}
                </p>
              </div>
            )}

            {/* Between-round / voting closed without voting yet */}
            {session.status === 'active' &&
              !session.votingOpen &&
              !session.resultsVisible &&
              !myCurrentVote && (
                <div className="rounded-2xl border border-[#e2e6ec] bg-white p-8 text-center sm:p-14">
                  <p className="font-mono text-xs font-semibold tabular-nums text-[#d94e00]">
                    Round {currentQuestion.roundNumber} of {session.totalRounds}
                  </p>
                  <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-[#0e1116] sm:text-4xl">
                    Voting is currently closed
                  </h1>
                  <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-[#4b5563]">
                    Waiting for the host to open voting for this round or reveal the results.
                  </p>
                  <div className="mt-6 inline-flex items-center gap-2 text-xs font-medium text-[#64748b]">
                    <Clock className="h-4 w-4 text-[#d94e00]" aria-hidden="true" />
                    <span>Standing by for host</span>
                  </div>
                </div>
              )}

            {/* Open voting: Large selectable A / B cards */}
            {canVote && (
              <div className="space-y-6">
                <div>
                  <h1 className="font-display text-3xl font-bold tracking-tight text-[#0e1116] sm:text-4xl">
                    {currentQuestion.title}
                  </h1>
                  <p className="mt-2 text-lg font-medium text-[#4b5563]">
                    {currentQuestion.questionText}
                  </p>
                </div>

                <div
                  className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 md:gap-6"
                  role="radiogroup"
                  aria-label={`${currentQuestion.title} — choose Option A or Option B`}
                >
                  {/* Option A */}
                  <motion.button
                    type="button"
                    role="radio"
                    aria-checked={draftChoice === 'A'}
                    whileTap={{ scale: 0.99 }}
                    onClick={() => {
                      setDraftChoice('A');
                      playSelectTick();
                    }}
                    disabled={submittingVote}
                    className={`group flex min-h-[240px] flex-col justify-between rounded-2xl border-2 p-5 text-left transition-colors duration-150 sm:p-6 ${
                      draftChoice === 'A'
                        ? 'border-[#1d4ed8] bg-[#eff6ff]'
                        : 'border-[#e2e6ec] bg-white hover:border-[#93c5fd] hover:bg-[#f8fbff]'
                    }`}
                  >
                    <div className="w-full">
                      <div className="flex w-full items-center justify-between gap-3">
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-xl font-mono text-base font-semibold transition-colors ${
                            draftChoice === 'A'
                              ? 'bg-[#1d4ed8] text-white'
                              : 'bg-[#eff6ff] text-[#1d4ed8] group-hover:bg-[#dbeafe]'
                          }`}
                        >
                          A
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            draftChoice === 'A' ? 'text-[#1d4ed8]' : 'text-[#64748b]'
                          }`}
                        >
                          {draftChoice === 'A' ? (
                            <>
                              <Check className="h-4 w-4" aria-hidden="true" />
                              Selected
                            </>
                          ) : (
                            'Choose A'
                          )}
                        </span>
                      </div>

                      {scenarioMedia && (
                        <div className="mt-4 aspect-[3/2] w-full overflow-hidden rounded-xl border border-[#e2e6ec]/80 bg-[#f8f9fb]">
                          <img
                            src={scenarioMedia.optionA}
                            alt={scenarioMedia.altA}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        </div>
                      )}
                    </div>

                    <p className="mt-4 text-lg font-semibold leading-snug text-[#0e1116]">
                      {currentQuestion.optionA}
                    </p>
                  </motion.button>

                  {/* Option B */}
                  <motion.button
                    type="button"
                    role="radio"
                    aria-checked={draftChoice === 'B'}
                    whileTap={{ scale: 0.99 }}
                    onClick={() => {
                      setDraftChoice('B');
                      playSelectTick();
                    }}
                    disabled={submittingVote}
                    className={`group flex min-h-[240px] flex-col justify-between rounded-2xl border-2 p-5 text-left transition-colors duration-150 sm:p-6 ${
                      draftChoice === 'B'
                        ? 'border-[#d94e00] bg-[#fff4ec]'
                        : 'border-[#e2e6ec] bg-white hover:border-[#fdba74] hover:bg-[#fffaf6]'
                    }`}
                  >
                    <div className="w-full">
                      <div className="flex w-full items-center justify-between gap-3">
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-xl font-mono text-base font-semibold transition-colors ${
                            draftChoice === 'B'
                              ? 'bg-[#d94e00] text-white'
                              : 'bg-[#fff4ec] text-[#d94e00] group-hover:bg-[#ffedd5]'
                          }`}
                        >
                          B
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            draftChoice === 'B' ? 'text-[#d94e00]' : 'text-[#64748b]'
                          }`}
                        >
                          {draftChoice === 'B' ? (
                            <>
                              <Check className="h-4 w-4" aria-hidden="true" />
                              Selected
                            </>
                          ) : (
                            'Choose B'
                          )}
                        </span>
                      </div>

                      {scenarioMedia && (
                        <div className="mt-4 aspect-[3/2] w-full overflow-hidden rounded-xl border border-[#e2e6ec]/80 bg-[#f8f9fb]">
                          <img
                            src={scenarioMedia.optionB}
                            alt={scenarioMedia.altB}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        </div>
                      )}
                    </div>

                    <p className="mt-4 text-lg font-semibold leading-snug text-[#0e1116]">
                      {currentQuestion.optionB}
                    </p>
                  </motion.button>
                </div>

                {voteError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm text-[#991b1b]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{voteError}</span>
                  </div>
                )}

                <div className="flex flex-col items-stretch justify-between gap-4 border-t border-[#e2e6ec] pt-5 sm:flex-row sm:items-center">
                  <p className="text-xs text-[#64748b]">
                    Once submitted, your vote is locked and cannot be changed.
                  </p>
                  <button
                    type="button"
                    onClick={handleConfirmVote}
                    disabled={!draftChoice || submittingVote || connectionStatus !== 'connected'}
                    className={`min-h-[48px] rounded-xl px-7 py-3 text-sm font-semibold text-white whitespace-nowrap transition-colors disabled:opacity-45 ${
                      draftChoice === 'A'
                        ? 'bg-[#1d4ed8] hover:bg-[#1e40af]'
                        : draftChoice === 'B'
                          ? 'bg-[#d94e00] hover:bg-[#b84200]'
                          : 'bg-[#0e1116]'
                    }`}
                  >
                    {submittingVote
                      ? 'Locking vote…'
                      : connectionStatus !== 'connected'
                        ? 'Reconnecting…'
                        : draftChoice
                          ? `Lock in Option ${draftChoice}`
                          : 'Select an option above'}
                  </button>
                </div>
              </div>
            )}

            {/* Vote locked, waiting for results */}
            {session.status === 'active' && myCurrentVote && !session.resultsVisible && (
              <div className="rounded-2xl border border-[#e2e6ec] bg-white p-8 sm:p-10">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#15803d]">
                  <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {session.votingOpen
                      ? 'Vote locked! Waiting for the results…'
                      : 'Voting closed · Your vote is safely recorded'}
                  </span>
                </div>

                {session.votingOpen ? (
                  <>
                    <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-[#0e1116] sm:text-3xl">
                      {currentQuestion.title}
                    </h1>
                    <p className="mt-1.5 text-sm text-[#4b5563]">
                      Your selection has been recorded. Only aggregate team percentages will be shown
                      when the host reveals results.
                    </p>
                  </>
                ) : (
                  <>
                    <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-[#0e1116] sm:text-3xl">
                      Round {currentQuestion.roundNumber} of {session.totalRounds}
                    </h1>
                    <p className="mt-1.5 text-sm text-[#4b5563]">
                      Voting has stopped for this round. Waiting for the host to reveal results or
                      move on.
                    </p>
                  </>
                )}

                <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {(['A', 'B'] as const).map((letter) => {
                    const isMine = myCurrentVote.selectedOption === letter;
                    const text = letter === 'A' ? currentQuestion.optionA : currentQuestion.optionB;
                    const imageSrc = scenarioMedia
                      ? letter === 'A'
                        ? scenarioMedia.optionA
                        : scenarioMedia.optionB
                      : null;
                    const imageAlt = scenarioMedia
                      ? letter === 'A'
                        ? scenarioMedia.altA
                        : scenarioMedia.altB
                      : '';
                    return (
                      <div
                        key={letter}
                        className={`flex flex-col rounded-xl border p-5 transition-opacity ${
                          isMine
                            ? letter === 'A'
                              ? 'border-[#1d4ed8] bg-[#eff6ff]'
                              : 'border-[#d94e00] bg-[#fff4ec]'
                            : 'border-[#e2e6ec] bg-[#f8f9fb] opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className={letter === 'A' ? 'text-[#1d4ed8]' : 'text-[#d94e00]'}>
                            Option {letter}
                          </span>
                          {isMine && (
                            <span className="inline-flex items-center gap-1 text-[#0e1116]">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Your locked vote
                            </span>
                          )}
                        </div>
                        {imageSrc && (
                          <div className="mt-3 aspect-[3/2] w-full overflow-hidden rounded-lg border border-[#e2e6ec]/80 bg-white">
                            <img
                              src={imageSrc}
                              alt={imageAlt}
                              className="h-full w-full object-cover"
                            />
                          </div>
                        )}
                        <p className="mt-3 text-sm font-medium leading-relaxed text-[#0e1116]">
                          {text}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <p className="mt-6 text-xs text-[#64748b]">
                  {session.votingOpen
                    ? 'Voting is still open for teammates. Refreshing keeps your vote saved.'
                    : 'Voting is now closed. Waiting for the host to reveal the split.'}
                </p>
              </div>
            )}

            {/* Aggregate Results Revealed */}
            {session.resultsVisible && currentResults && (
              <div className="rounded-2xl border border-[#e2e6ec] bg-white p-6 sm:p-10">
                <div className="border-b border-[#e2e6ec] pb-5">
                  <p className="text-xs font-semibold text-[#d94e00]">
                    Round {currentQuestion.roundNumber} Results · Aggregate split
                    {session.status === 'paused' ? ' · Paused' : ''}
                  </p>
                  <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-[#0e1116] sm:text-3xl">
                    {currentQuestion.title}
                  </h1>
                  <p className="mt-1 text-sm text-[#64748b]">
                    {myCurrentVote
                      ? `You voted for Option ${myCurrentVote.selectedOption}. Individual responses remain private.`
                      : 'Individual responses remain private.'}
                  </p>
                </div>

                <div className="mt-6">
                  <ResultsChart
                    optionALabel={currentQuestion.optionA}
                    optionBLabel={currentQuestion.optionB}
                    results={currentResults}
                    myChoice={myCurrentVote?.selectedOption ?? null}
                    tone="light"
                  />
                </div>

                <p className="mt-7 border-t border-[#eef1f5] pt-4 text-xs text-[#64748b]">
                  {session.currentRound < session.totalRounds
                    ? 'Waiting for the host to move to the next question.'
                    : 'Final round results shown. Waiting for the host to wrap up the session.'}
                </p>
              </div>
            )}
          </motion.section>
        )}

        {/* 3. CLOSING SCREEN AFTER FINAL ROUND */}
        {session.status === 'ended' && (
          <motion.section
            key="ended"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-8"
          >
            <div className="overflow-hidden rounded-2xl border border-[#e2e6ec] bg-white">
              <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
                <div className="flex flex-col justify-center p-8 lg:col-span-7 lg:p-10">
                  <p className="text-xs font-semibold text-[#d94e00]">
                    Session complete · Room {session.roomCode}
                  </p>
                  <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#0e1116] sm:text-4xl">
                    And that’s a wrap on the office dilemmas!
                  </h1>
                  <p className="mt-3 text-sm leading-relaxed text-[#4b5563]">
                    No matter whether you picked 5 PM logouts, chaotic weekly requirements, or
                    fixing a 100-slide deck—thanks for bringing the energy to today’s team connect.
                  </p>
                </div>
                <div className="border-t border-[#e2e6ec] lg:col-span-5 lg:border-t-0 lg:border-l">
                  {!closingImgFailed ? (
                    <img
                      src={closingIllustration}
                      alt="Two stylized coffee mugs clinking surrounded by geometric shipping route arcs and chart accents"
                      referrerPolicy="no-referrer"
                      onError={() => setClosingImgFailed(true)}
                      className="h-52 w-full object-cover lg:h-full"
                    />
                  ) : (
                    <div className="flex h-52 w-full items-center justify-center bg-[#f5f6f8] lg:h-full">
                      <PartyPopper className="h-12 w-12 text-[#d94e00]" aria-hidden="true" />
                    </div>
                  )}
                </div>
              </div>

              {finalSummary && (
                <dl className="grid grid-cols-1 divide-y divide-[#e2e6ec] border-t border-[#e2e6ec] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="px-6 py-5">
                    <dt className="text-xs font-medium text-[#64748b]">Participants joined</dt>
                    <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0e1116]">
                      {finalSummary.totalParticipants}
                    </dd>
                  </div>
                  <div className="px-6 py-5">
                    <dt className="text-xs font-medium text-[#64748b]">Total votes cast</dt>
                    <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0e1116]">
                      {finalSummary.totalVotesSubmitted}
                    </dd>
                  </div>
                  <div className="px-6 py-5">
                    <dt className="text-xs font-medium text-[#64748b]">Your participation</dt>
                    <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0e1116]">
                      {finalSummary.myVotesCount} / {session.totalRounds}
                    </dd>
                  </div>
                </dl>
              )}
            </div>

            {finalSummary && finalSummary.rounds.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-xl font-bold text-[#0e1116]">
                    Final team splits
                  </h2>
                  <span className="text-xs text-[#64748b]">
                    Aggregate percentages only · Temporary room data deletes automatically
                  </span>
                </div>

                <div className="divide-y divide-[#e2e6ec] rounded-2xl border border-[#e2e6ec] bg-white">
                  {finalSummary.rounds.map(({ question, results, mySelectedOption }) => (
                    <div key={question.id} className="p-6 sm:p-7">
                      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-semibold tabular-nums text-[#d94e00]">
                            Round {question.roundNumber}
                          </span>
                          <h3 className="font-display text-lg font-bold text-[#0e1116]">
                            {question.title}
                          </h3>
                        </div>
                        <span className="font-mono text-xs tabular-nums text-[#64748b]">
                          {results.totalVotes} {results.totalVotes === 1 ? 'vote' : 'votes'}
                        </span>
                      </div>
                      <ResultsChart
                        optionALabel={question.optionA}
                        optionBLabel={question.optionB}
                        results={results}
                        myChoice={mySelectedOption}
                        compact
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </main>
  );
}
