import { useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, ArrowRight, Scale, Shield } from 'lucide-react';
import {
  GAME_SUBTITLE,
  GAME_TITLE,
  OFFICE_EDITION_QUESTIONS,
} from '../../shared/questions';
import type { HostSetupStatus } from '../../shared/types';
import heroIllustration from '../assets/images/office_dilemma_hero_1796716449649.jpg';

interface JoinScreenProps {
  status: HostSetupStatus | null;
  joining: boolean;
  error: string | null;
  onJoin: (displayName: string) => Promise<void>;
  onOpenHostModal: () => void;
}

export function JoinScreen({
  status,
  joining,
  error,
  onJoin,
  onOpenHostModal,
}: JoinScreenProps) {
  const [name, setName] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.replace(/\s+/g, ' ').trim();
    if (trimmed.length < 2) {
      setLocalError('Please enter your name (at least 2 characters).');
      return;
    }
    setLocalError(null);
    await onJoin(trimmed);
  };

  const displayError = localError ?? error;

  const gameHint =
    status?.gameStatus === 'active'
      ? 'Game in progress — jump right in'
      : status?.gameStatus === 'ended'
        ? 'Final results are up'
        : 'Lobby open';

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-16">
      {/* Balanced 2-Column Editorial Hero */}
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12 lg:gap-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="flex flex-col justify-center lg:col-span-6"
        >
          <p className="text-sm font-medium text-[#4b5563]">
            Supply Chain Consulting{' '}
            <span aria-hidden="true" className="mx-1.5 text-[#94a3b8]">·</span> Team Connect
            {status && (
              <>
                <span aria-hidden="true" className="mx-1.5 text-[#94a3b8]">·</span>
                <span className="font-mono text-xs tabular-nums text-[#0e1116]">
                  {status.participantCount} joined
                </span>
              </>
            )}
          </p>

          <h1 className="mt-4 font-display text-4xl font-bold leading-[1.08] tracking-tight text-[#0e1116] sm:text-5xl">
            {GAME_TITLE}
          </h1>

          <p className="mt-4 max-w-xl text-lg leading-relaxed text-[#4b5563]">
            “{GAME_SUBTITLE}”
          </p>

          <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-[#64748b]">
            Five rapid-fire office dilemmas, one locked vote per round, and live anonymous team
            splits. Just type your name and start playing.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 max-w-md space-y-3" noValidate>
            <div>
              <label
                htmlFor="participant-name"
                className="block text-xs font-semibold text-[#0e1116]"
              >
                Your name
              </label>
              <div className="mt-1.5 flex flex-col gap-2.5 sm:flex-row">
                <input
                  id="participant-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  autoFocus
                  maxLength={50}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  disabled={joining}
                  placeholder="e.g., Priya Sharma"
                  className="min-h-[50px] flex-1 rounded-xl border border-[#d5dbe3] bg-white px-4 py-3 text-base text-[#0e1116] placeholder:text-[#94a3b8] transition-colors focus:border-[#d94e00] focus:outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={joining || name.trim().length === 0}
                  className="inline-flex min-h-[50px] items-center justify-center gap-2 rounded-xl bg-[#d94e00] px-6 py-3 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#b84200] disabled:bg-[#cbd5e1] disabled:text-[#64748b]"
                >
                  <span>{joining ? 'Joining…' : 'Join Game'}</span>
                  {!joining && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>
            </div>

            {displayError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-sm text-[#991b1b]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}

            <p className="text-xs text-[#64748b]">
              {gameHint} · No login required · Individual A/B votes stay anonymous.
            </p>
          </form>

          <div className="mt-7 border-t border-[#e2e6ec] pt-5">
            <button
              type="button"
              onClick={onOpenHostModal}
              className="inline-flex min-h-[40px] items-center gap-2 text-xs font-semibold text-[#4b5563] underline-offset-4 transition-colors hover:text-[#0e1116] hover:underline"
            >
              <Shield className="h-3.5 w-3.5 text-[#d94e00]" aria-hidden="true" />
              <span>
                {status?.hostClaimed
                  ? 'Running this session? Sign in to Host Console'
                  : 'Running this session? Start as Host'}
              </span>
            </button>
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
            5–10 min · Live splits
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
