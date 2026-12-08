import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import type { HostActionType, HostDashboardState } from '../../shared/types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { ResultsChart } from './ResultsChart.tsx';
import { RoundProgress } from './RoundProgress.tsx';

interface HostDashboardProps {
  data: HostDashboardState;
  connectionStatus: 'connecting' | 'connected' | 'reconnecting';
  actionError: string | null;
  onAction: (action: HostActionType, options?: { clearParticipants?: boolean }) => void;
  onSync: () => void;
}

type RosterFilter = 'all' | 'voted' | 'pending';
type ConfirmKind = 'end_game' | 'reset_game' | 'delete_room' | null;

export function HostDashboard({
  data,
  connectionStatus,
  actionError,
  onAction,
  onSync,
}: HostDashboardProps) {
  const {
    session,
    questions,
    currentQuestion,
    stats,
    roundResults,
    currentResults,
    revealedParticipants,
  } = data;

  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [clearParticipantsOnReset, setClearParticipantsOnReset] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all');

  const isWaiting = session.status === 'waiting';
  const isActive = session.status === 'active';
  const isPaused = session.status === 'paused';
  const isEnded = session.status === 'ended';
  const isInPlay = isActive || isPaused;
  const isFinalRound = session.currentRound >= session.totalRounds;
  const offline = connectionStatus !== 'connected';

  const filteredParticipants = useMemo(() => {
    if (!revealedParticipants) return [];
    const term = rosterSearch.trim().toLowerCase();
    return revealedParticipants.filter((p) => {
      if (rosterFilter === 'voted' && !p.hasVotedCurrentRound) return false;
      if (rosterFilter === 'pending' && p.hasVotedCurrentRound) return false;
      if (term && !p.displayName.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [revealedParticipants, rosterSearch, rosterFilter]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(session.roomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const handleCopyJoinLink = async () => {
    try {
      const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(session.roomCode)}`;
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const handleConfirmed = () => {
    if (!confirmKind) return;
    const action = confirmKind;
    const clearRoster = action === 'reset_game' ? clearParticipantsOnReset : undefined;
    setConfirmKind(null);
    setClearParticipantsOnReset(false);
    onAction(action, clearRoster !== undefined ? { clearParticipants: clearRoster } : undefined);
  };

  const statusLabel = isWaiting
    ? 'Waiting'
    : isPaused
      ? 'Paused'
      : isActive
        ? 'Active'
        : 'Ended';

  return (
    <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 text-[#f1f5f9] sm:px-6 lg:px-8 lg:py-10">
      {/* Header Title, Prominent Room Code & Share Actions */}
      <div className="flex flex-col justify-between gap-5 border-b border-[#24324d] pb-6 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-medium text-[#94a3b8]">
            Host Console <span aria-hidden="true" className="mx-1.5 text-[#475569]">·</span>{' '}
            {session.title}
          </p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-white">
              Room{' '}
              <span className="font-mono tracking-[0.14em] text-[#fb923c]">
                {session.roomCode}
              </span>
            </h1>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-[#cbd5e1] underline-offset-4 transition-colors hover:text-white hover:underline"
            >
              {copiedCode ? (
                <Check className="h-3.5 w-3.5 text-[#4ade80]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copiedCode ? 'Code copied' : 'Copy code'}
            </button>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#94a3b8]">
            <span>
              Status:{' '}
              <strong
                className={`font-semibold ${
                  isPaused ? 'text-[#fbbf24]' : isActive ? 'text-[#4ade80]' : 'text-white'
                }`}
              >
                {statusLabel}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span>
              Voting:{' '}
              <strong
                className={`font-semibold ${
                  session.votingOpen && isActive ? 'text-[#4ade80]' : 'text-[#cbd5e1]'
                }`}
              >
                {isPaused ? 'Paused' : session.votingOpen ? 'Open' : 'Closed'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span>
              Results:{' '}
              <strong
                className={`font-semibold ${
                  session.resultsVisible ? 'text-[#fb923c]' : 'text-[#cbd5e1]'
                }`}
              >
                {session.resultsVisible ? 'Visible to participants' : 'Hidden'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            <span>
              Names:{' '}
              <strong
                className={`font-semibold ${
                  session.namesVisible ? 'text-[#60a5fa]' : 'text-[#cbd5e1]'
                }`}
              >
                {session.namesVisible ? 'Revealed (host only)' : 'Hidden'}
              </strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-[#94a3b8]">
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'connected' ? 'bg-[#22c55e]' : 'bg-[#f59e0b]'
              }`}
              aria-hidden="true"
            />
            {connectionStatus === 'connected' ? 'WebSocket live' : 'Reconnecting'}
          </span>
          <button
            type="button"
            onClick={handleCopyJoinLink}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#e85d04] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#d94e00]"
          >
            {copiedLink ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copiedLink ? 'Invite link copied' : 'Copy join link'}
          </button>
          <button
            type="button"
            onClick={onSync}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#334155] bg-[#111a2e] px-3.5 py-2 text-xs font-medium text-[#e2e8f0] whitespace-nowrap transition-colors hover:bg-[#17233b]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync
          </button>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#7f1d1d] bg-[#450a0a] px-4 py-3 text-sm text-[#fecaca]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {/* 4-Column Live KPI Strip */}
      <section aria-label="Live participation metrics">
        <dl className="grid grid-cols-2 divide-x divide-y divide-[#24324d] overflow-hidden rounded-xl border border-[#24324d] bg-[#111a2e] lg:grid-cols-4 lg:divide-y-0">
          <div className="px-5 py-4 sm:px-6 sm:py-5">
            <dt className="text-xs font-medium text-[#94a3b8]">Joined participants</dt>
            <dd className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-semibold tabular-nums text-white">
                {stats.totalParticipants}
              </span>
              <span className="font-mono text-xs tabular-nums text-[#64748b]">
                {stats.connectedParticipants} online
              </span>
            </dd>
          </div>
          <div className="px-5 py-4 sm:px-6 sm:py-5">
            <dt className="text-xs font-medium text-[#94a3b8]">
              Voted (Round {session.currentRound})
            </dt>
            <dd className="mt-1.5 font-mono text-3xl font-semibold tabular-nums text-[#4ade80]">
              {stats.votedCurrentRound}
            </dd>
          </div>
          <div className="px-5 py-4 sm:px-6 sm:py-5">
            <dt className="text-xs font-medium text-[#94a3b8]">Yet to vote</dt>
            <dd className="mt-1.5 font-mono text-3xl font-semibold tabular-nums text-[#fb923c]">
              {stats.remainingCurrentRound}
            </dd>
          </div>
          <div className="px-5 py-4 sm:px-6 sm:py-5">
            <dt className="text-xs font-medium text-[#94a3b8]">Response rate</dt>
            <dd className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-3xl font-semibold tabular-nums text-white">
                {stats.participationPercent}%
              </span>
              <span className="font-mono text-xs tabular-nums text-[#64748b]">
                ({stats.totalVotesAllRounds} total)
              </span>
            </dd>
          </div>
        </dl>
      </section>

      {/* Main Two-Column Question & Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Live Question & Aggregate Visualization */}
        <section className="space-y-6 rounded-xl border border-[#24324d] bg-[#111a2e] p-6 lg:col-span-7">
          <RoundProgress
            currentRound={session.currentRound}
            totalRounds={session.totalRounds}
            statusLabel={
              isWaiting
                ? 'Game not started'
                : isPaused
                  ? 'Paused by host'
                  : isEnded
                    ? 'Session ended'
                    : session.votingOpen
                      ? 'Voting open'
                      : 'Voting closed'
            }
            tone="dark"
          />

          {currentQuestion ? (
            <div className="border-t border-[#24324d] pt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-2xl font-bold text-white">
                  {currentQuestion.title}
                </h2>
                <span className="text-xs text-[#94a3b8]">
                  {session.resultsVisible
                    ? 'Shown on participant screens'
                    : 'Private to host until revealed'}
                </span>
              </div>
              <p className="mt-1 text-sm text-[#94a3b8]">{currentQuestion.questionText}</p>

              <div className="mt-6">
                <ResultsChart
                  optionALabel={currentQuestion.optionA}
                  optionBLabel={currentQuestion.optionB}
                  results={
                    currentResults ?? {
                      questionId: currentQuestion.id,
                      roundNumber: currentQuestion.roundNumber,
                      optionACount: 0,
                      optionBCount: 0,
                      totalVotes: 0,
                      optionAPercent: 0,
                      optionBPercent: 0,
                    }
                  }
                  tone="dark"
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#94a3b8]">No question found for this round.</p>
          )}
        </section>

        {/* Right: Host Controls (validated on server via host control token) */}
        <section className="space-y-6 rounded-xl border border-[#24324d] bg-[#111a2e] p-6 lg:col-span-5">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Host Controls</h2>
            <p className="mt-0.5 text-xs text-[#94a3b8]">
              Updates broadcast immediately over WebSockets. Rooms auto-expire after 2h idle.
            </p>
          </div>

          {/* Group 1: Start / Pause / Resume / Next Question */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#94a3b8]">Session flow</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {isWaiting || isEnded ? (
                <button
                  type="button"
                  onClick={() => onAction('start_game')}
                  disabled={offline}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#e85d04] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#d94e00] disabled:opacity-45"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Start Game
                </button>
              ) : isPaused ? (
                <button
                  type="button"
                  onClick={() => onAction('resume_game')}
                  disabled={offline}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#16a34a] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#15803d] disabled:opacity-45"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Resume Game
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onAction('pause_game')}
                  disabled={offline}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#b45309] bg-[#451a03]/60 px-4 py-2.5 text-sm font-semibold text-[#fde68a] whitespace-nowrap transition-colors hover:bg-[#78350f]/60 disabled:opacity-45"
                >
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  Pause Game
                </button>
              )}

              <button
                type="button"
                onClick={() => onAction('next_round')}
                disabled={offline || !isInPlay || isFinalRound}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                Next Question
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Group 2: Voting Gate */}
          <div className="space-y-2.5 border-t border-[#24324d] pt-5">
            <h3 className="text-xs font-semibold text-[#94a3b8]">Voting gate</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onAction('open_voting')}
                disabled={offline || !isInPlay || (isActive && session.votingOpen)}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                  session.votingOpen && isActive
                    ? 'border border-[#166534] bg-[#14532d]/50 text-[#86efac]'
                    : 'bg-[#16a34a] text-white hover:bg-[#15803d] disabled:bg-[#1e293b] disabled:text-[#64748b]'
                }`}
              >
                <Unlock className="h-4 w-4" aria-hidden="true" />
                Open Voting
              </button>

              <button
                type="button"
                onClick={() => onAction('close_voting')}
                disabled={offline || !isInPlay || !session.votingOpen}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                Close Voting
              </button>
            </div>
          </div>

          {/* Group 3: Aggregate Results Visibility */}
          <div className="space-y-2.5 border-t border-[#24324d] pt-5">
            <h3 className="text-xs font-semibold text-[#94a3b8]">
              Aggregate results (participant view)
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onAction('reveal_results')}
                disabled={offline || isWaiting || session.resultsVisible}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                  session.resultsVisible && !isWaiting
                    ? 'border border-[#1d4ed8] bg-[#1e3a8a]/50 text-[#93c5fd]'
                    : 'bg-[#2563eb] text-white hover:bg-[#1d4ed8] disabled:bg-[#1e293b] disabled:text-[#64748b]'
                }`}
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
                Reveal Results
              </button>

              <button
                type="button"
                onClick={() => onAction('hide_results')}
                disabled={offline || !session.resultsVisible}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <EyeOff className="h-4 w-4" aria-hidden="true" />
                Hide Results
              </button>
            </div>
          </div>

          {/* Group 4: Host-Only Name Visibility */}
          <div className="space-y-2.5 border-t border-[#24324d] pt-5">
            <h3 className="text-xs font-semibold text-[#94a3b8]">
              Participant names (host only · never shows A/B choices)
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onAction('reveal_names')}
                disabled={offline || session.namesVisible}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                Reveal Names
              </button>

              <button
                type="button"
                onClick={() => onAction('hide_names')}
                disabled={offline || !session.namesVisible}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <EyeOff className="h-4 w-4" aria-hidden="true" />
                Hide Names
              </button>
            </div>
          </div>

          {/* Group 5: Wrap Up & Data Cleanup */}
          <div className="space-y-2.5 border-t border-[#24324d] pt-5">
            <h3 className="text-xs font-semibold text-[#94a3b8]">Wrap up &amp; cleanup</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmKind('end_game')}
                disabled={offline || isEnded}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-medium text-[#e2e8f0] whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <Flag className="h-4 w-4" aria-hidden="true" />
                End Game
              </button>

              <button
                type="button"
                onClick={() => setConfirmKind('reset_game')}
                disabled={offline}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2.5 text-sm font-medium text-[#e2e8f0] whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Reset Game
              </button>
            </div>

            <button
              type="button"
              onClick={() => setConfirmKind('delete_room')}
              disabled={offline}
              className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-[#7f1d1d] bg-[#450a0a]/50 px-4 py-2 text-xs font-medium text-[#fca5a5] whitespace-nowrap transition-colors hover:bg-[#7f1d1d]/60 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete Room &amp; Wipe Temporary Data
            </button>
          </div>
        </section>
      </div>

      {/* All 5 Rounds Summary Table */}
      <section className="overflow-hidden rounded-xl border border-[#24324d] bg-[#111a2e]">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#24324d] px-6 py-4">
          <h2 className="font-display text-lg font-bold text-white">All Rounds Breakdown</h2>
          <span className="font-mono text-xs tabular-nums text-[#94a3b8]">
            {stats.totalVotesAllRounds} votes across {questions.length} rounds
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#24324d] text-xs font-medium text-[#94a3b8]">
                <th className="px-6 py-3">Round</th>
                <th className="px-4 py-3">Topic</th>
                <th className="px-4 py-3 text-right">Option A</th>
                <th className="px-4 py-3 text-right">Option B</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-6 py-3 text-right">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]">
              {questions.map((q) => {
                const agg = roundResults.find((r) => r.questionId === q.id);
                const isCurrent = q.roundNumber === session.currentRound && isInPlay;
                const total = agg?.totalVotes ?? 0;
                const remaining = Math.max(0, stats.totalParticipants - total);
                return (
                  <tr
                    key={q.id}
                    className={
                      isCurrent ? 'bg-[#17233b]' : 'transition-colors hover:bg-[#141f36]'
                    }
                  >
                    <td className="px-6 py-3.5 font-mono text-xs font-semibold tabular-nums text-[#cbd5e1]">
                      0{q.roundNumber}
                      {isCurrent && (
                        <span className="ml-2 font-sans font-medium text-[#fb923c]">
                          {isPaused ? 'Paused' : 'Current'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 font-medium text-white">{q.title}</td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-[#93c5fd]">
                      {agg ? `${agg.optionACount} (${agg.optionAPercent}%)` : '0 (0%)'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-[#fdba74]">
                      {agg ? `${agg.optionBCount} (${agg.optionBPercent}%)` : '0 (0%)'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-white">
                      {total}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono text-xs tabular-nums text-[#94a3b8]">
                      {remaining}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Host-Only Participant Names Roster (Hidden by Default) */}
      <section className="overflow-hidden rounded-xl border border-[#24324d] bg-[#111a2e]">
        <div className="flex flex-col justify-between gap-3 border-b border-[#24324d] px-6 py-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Participant Roster</h2>
            <p className="text-xs text-[#94a3b8]">
              Host-only access. Names remain hidden by default and individual A/B votes are never
              exposed.
            </p>
          </div>
          {session.namesVisible ? (
            <button
              type="button"
              onClick={() => onAction('hide_names')}
              disabled={offline}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#334155] bg-[#17233b] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              Hide Names
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onAction('reveal_names')}
              disabled={offline}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#334155] bg-[#17233b] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#223252] disabled:opacity-40"
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Reveal Names
            </button>
          )}
        </div>

        {!session.namesVisible || revealedParticipants === null ? (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#17233b] text-[#94a3b8]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-medium text-white">Participant names are hidden</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-[#94a3b8]">
              Names are omitted from WebSocket payloads until you click Reveal Names. Participants
              can never access this list.
            </p>
          </div>
        ) : (
          <div>
            <div className="flex flex-col gap-3 border-b border-[#24324d] px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#64748b]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                  placeholder="Search participant name"
                  className="min-h-[38px] w-full rounded-lg border border-[#24324d] bg-[#0b1120] py-1.5 pr-3 pl-9 text-xs text-white placeholder:text-[#64748b] focus:border-[#e85d04] focus:outline-none"
                />
              </div>

              <div
                className="inline-flex items-center rounded-lg border border-[#24324d] bg-[#0b1120] p-1"
                role="group"
                aria-label="Filter roster"
              >
                {(['all', 'voted', 'pending'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setRosterFilter(tab)}
                    className={`min-h-[30px] rounded-md px-3 py-1 text-xs font-medium capitalize whitespace-nowrap transition-colors ${
                      rosterFilter === tab
                        ? 'bg-[#1f2e4a] text-white'
                        : 'text-[#94a3b8] hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {filteredParticipants.length === 0 ? (
              <div className="px-6 py-10 text-center text-sm text-[#94a3b8]">
                {revealedParticipants.length === 0
                  ? 'No participants have joined yet.'
                  : 'No participants match your current filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#24324d] text-xs font-medium text-[#94a3b8]">
                      <th className="px-6 py-3">Participant</th>
                      <th className="px-4 py-3">Connection</th>
                      <th className="px-4 py-3">Round {session.currentRound}</th>
                      <th className="px-6 py-3 text-right">Rounds voted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]">
                    {filteredParticipants.map((p) => (
                      <tr key={p.id} className="transition-colors hover:bg-[#141f36]">
                        <td className="px-6 py-3 font-medium text-white">{p.displayName}</td>
                        <td className="px-4 py-3 text-xs text-[#94a3b8]">
                          {p.online ? 'Online' : 'Offline'}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {p.hasVotedCurrentRound ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#4ade80]">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Voted
                            </span>
                          ) : (
                            <span className="text-[#94a3b8]">Waiting</span>
                          )}
                        </td>
                        <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-[#cbd5e1]">
                          {p.totalRoundsVoted} / {session.totalRounds}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Confirmation Modals */}
      <ConfirmModal
        open={confirmKind === 'end_game'}
        title="End the game?"
        description="This closes voting, reveals all aggregate splits, moves everyone to the closing summary screen, and schedules automatic room deletion after 30 minutes."
        confirmLabel="End Game"
        onConfirm={handleConfirmed}
        onCancel={() => setConfirmKind(null)}
      />

      <ConfirmModal
        open={confirmKind === 'reset_game'}
        title="Reset game and clear all votes?"
        description="This clears all submitted votes, hides results and participant names, and returns everyone to the Round 1 waiting lobby."
        confirmLabel="Reset Game"
        onConfirm={handleConfirmed}
        onCancel={() => {
          setConfirmKind(null);
          setClearParticipantsOnReset(false);
        }}
      >
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[#24324d] bg-[#0b1120] px-3.5 py-2.5 text-xs text-[#cbd5e1]">
          <input
            type="checkbox"
            checked={clearParticipantsOnReset}
            onChange={(e) => setClearParticipantsOnReset(e.target.checked)}
            className="h-4 w-4 rounded accent-[#e85d04]"
          />
          <span>Also remove currently joined participant names</span>
        </label>
      </ConfirmModal>

      <ConfirmModal
        open={confirmKind === 'delete_room'}
        title="Delete room and wipe all data?"
        description={`This immediately disconnects all participants in room ${session.roomCode} and permanently deletes all temporary names and votes from SQLite storage.`}
        confirmLabel="Delete Room"
        destructive
        onConfirm={handleConfirmed}
        onCancel={() => setConfirmKind(null)}
      />
    </main>
  );
}
