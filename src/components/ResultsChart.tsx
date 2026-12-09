import { useState } from 'react';
import { motion } from 'motion/react';
import type { RoundAggregate, VoteOption } from '../../shared/types';

interface ResultsChartProps {
  optionALabel: string;
  optionBLabel: string;
  results: RoundAggregate;
  myChoice?: VoteOption | null;
  tone?: 'light' | 'dark';
  defaultMode?: 'bars' | 'donut';
  compact?: boolean;
}

export function ResultsChart({
  optionALabel,
  optionBLabel,
  results,
  myChoice = null,
  tone = 'light',
  defaultMode = 'bars',
  compact = false,
}: ResultsChartProps) {
  const [mode, setMode] = useState<'bars' | 'donut'>(defaultMode);
  const isDark = tone === 'dark';

  const hasVotes = results.totalVotes > 0;
  const aScale = hasVotes ? Math.max(results.optionAPercent / 100, results.optionACount > 0 ? 0.02 : 0) : 0;
  const bScale = hasVotes ? Math.max(results.optionBPercent / 100, results.optionBCount > 0 ? 0.02 : 0) : 0;

  const leader: 'A' | 'B' | 'tie' | null = !hasVotes
    ? null
    : results.optionACount > results.optionBCount
      ? 'A'
      : results.optionBCount > results.optionACount
        ? 'B'
        : 'tie';

  // Donut SVG geometry
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const aDash = hasVotes ? (results.optionAPercent / 100) * circumference : 0;
  const bDash = hasVotes ? circumference - aDash : 0;

  return (
    <div className="space-y-5">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={`flex flex-wrap items-center gap-2 text-sm ${isDark ? 'text-[#94a3b8]' : 'text-[#4b5563]'}`}>
            <span className={`font-mono font-semibold tabular-nums ${isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'}`}>
              {results.totalVotes} {results.totalVotes === 1 ? 'vote' : 'votes'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {leader === null
                ? 'No votes recorded yet'
                : leader === 'tie'
                  ? 'Dead even split'
                  : `Option ${leader} leads`}
            </span>
          </div>

          <div
            className={`inline-flex items-center rounded-lg p-1 ${
              isDark ? 'bg-[#0b1120] border border-[#24324d]' : 'bg-[#eef1f5]'
            }`}
            role="group"
            aria-label="Chart view"
          >
            <button
              type="button"
              onClick={() => setMode('bars')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'bars'
                  ? isDark
                    ? 'bg-[#1f2e4a] text-white'
                    : 'bg-white text-[#0e1116] shadow-xs'
                  : isDark
                    ? 'text-[#94a3b8] hover:text-white'
                    : 'text-[#4b5563] hover:text-[#0e1116]'
              }`}
            >
              Split bars
            </button>
            <button
              type="button"
              onClick={() => setMode('donut')}
              className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'donut'
                  ? isDark
                    ? 'bg-[#1f2e4a] text-white'
                    : 'bg-white text-[#0e1116] shadow-xs'
                  : isDark
                    ? 'text-[#94a3b8] hover:text-white'
                    : 'text-[#4b5563] hover:text-[#0e1116]'
              }`}
            >
              Donut chart
            </button>
          </div>
        </div>
      )}

      {mode === 'bars' ? (
        <div className="space-y-4">
          {/* Option A bar */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className={isDark ? 'text-[#60a5fa]' : 'text-[#1d4ed8]'}>Option A</span>
                  {myChoice === 'A' && (
                    <>
                      <span aria-hidden="true" className={isDark ? 'text-[#475569]' : 'text-[#94a3b8]'}>·</span>
                      <span className={isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'}>Your vote</span>
                    </>
                  )}
                  {leader === 'A' && (
                    <>
                      <span aria-hidden="true" className={isDark ? 'text-[#475569]' : 'text-[#94a3b8]'}>·</span>
                      <span className={isDark ? 'text-[#94a3b8]' : 'text-[#4b5563]'}>Majority</span>
                    </>
                  )}
                </div>
                <p
                  className={`mt-1 text-sm leading-snug ${
                    compact ? 'line-clamp-2' : ''
                  } ${isDark ? 'text-[#e2e8f0]' : 'text-[#0e1116]'}`}
                >
                  {optionALabel}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div
                  className={`font-mono text-2xl font-semibold tabular-nums ${
                    isDark ? 'text-[#60a5fa]' : 'text-[#1d4ed8]'
                  }`}
                >
                  {results.optionAPercent}%
                </div>
                <div className={`font-mono text-xs tabular-nums ${isDark ? 'text-[#94a3b8]' : 'text-[#64748b]'}`}>
                  ({results.optionACount} {results.optionACount === 1 ? 'person' : 'people'})
                </div>
              </div>
            </div>
            <div
              className={`h-3.5 w-full overflow-hidden rounded-md ${
                isDark ? 'bg-[#1e293b]' : 'bg-[#e8edf5]'
              }`}
            >
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: aScale }}
                transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                style={{ transformOrigin: '0% 50%' }}
                className={`h-full w-full rounded-md ${
                  isDark ? 'bg-[#3b82f6]' : 'bg-[#1d4ed8]'
                }`}
              />
            </div>
          </div>

          {/* Option B bar */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className={isDark ? 'text-[#fb923c]' : 'text-[#d94e00]'}>Option B</span>
                  {myChoice === 'B' && (
                    <>
                      <span aria-hidden="true" className={isDark ? 'text-[#475569]' : 'text-[#94a3b8]'}>·</span>
                      <span className={isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'}>Your vote</span>
                    </>
                  )}
                  {leader === 'B' && (
                    <>
                      <span aria-hidden="true" className={isDark ? 'text-[#475569]' : 'text-[#94a3b8]'}>·</span>
                      <span className={isDark ? 'text-[#94a3b8]' : 'text-[#4b5563]'}>Majority</span>
                    </>
                  )}
                </div>
                <p
                  className={`mt-1 text-sm leading-snug ${
                    compact ? 'line-clamp-2' : ''
                  } ${isDark ? 'text-[#e2e8f0]' : 'text-[#0e1116]'}`}
                >
                  {optionBLabel}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div
                  className={`font-mono text-2xl font-semibold tabular-nums ${
                    isDark ? 'text-[#fb923c]' : 'text-[#d94e00]'
                  }`}
                >
                  {results.optionBPercent}%
                </div>
                <div className={`font-mono text-xs tabular-nums ${isDark ? 'text-[#94a3b8]' : 'text-[#64748b]'}`}>
                  ({results.optionBCount} {results.optionBCount === 1 ? 'person' : 'people'})
                </div>
              </div>
            </div>
            <div
              className={`h-3.5 w-full overflow-hidden rounded-md ${
                isDark ? 'bg-[#1e293b]' : 'bg-[#f6ebe4]'
              }`}
            >
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: bScale }}
                transition={{ duration: 0.65, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                style={{ transformOrigin: '0% 50%' }}
                className="h-full w-full rounded-md bg-[#e85d04]"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-center gap-8 sm:grid-cols-[190px_1fr]">
          <div className="relative mx-auto flex h-44 w-44 items-center justify-center">
            <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={isDark ? '#1e293b' : '#e2e6ec'}
                strokeWidth="22"
              />
              {hasVotes && (
                <>
                  <motion.circle
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke={isDark ? '#3b82f6' : '#1d4ed8'}
                    strokeWidth="22"
                    strokeDasharray={`${aDash} ${circumference}`}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.5 }}
                  />
                  <motion.circle
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke="#e85d04"
                    strokeWidth="22"
                    strokeDasharray={`${bDash} ${circumference}`}
                    strokeDashoffset={-aDash}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.5, delay: 0.1 }}
                  />
                </>
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                className={`font-mono text-2xl font-semibold tabular-nums ${
                  isDark ? 'text-white' : 'text-[#0e1116]'
                }`}
              >
                {results.totalVotes}
              </span>
              <span className={`text-xs ${isDark ? 'text-[#94a3b8]' : 'text-[#64748b]'}`}>
                {results.totalVotes === 1 ? 'vote' : 'votes'}
              </span>
            </div>
          </div>

          <div className="space-y-4">
            <div className={`border-b pb-4 ${isDark ? 'border-[#24324d]' : 'border-[#e2e6ec]'}`}>
              <div className="flex items-baseline justify-between gap-4">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-xs ${
                      isDark ? 'bg-[#3b82f6]' : 'bg-[#1d4ed8]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className={isDark ? 'text-[#60a5fa]' : 'text-[#1d4ed8]'}>Option A</span>
                  {myChoice === 'A' && (
                    <span className={isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'}>· Your vote</span>
                  )}
                </div>
                <span className={`font-mono text-lg font-semibold tabular-nums ${isDark ? 'text-white' : 'text-[#0e1116]'}`}>
                  {results.optionAPercent}% ({results.optionACount} {results.optionACount === 1 ? 'person' : 'people'})
                </span>
              </div>
              <p className={`mt-1.5 text-sm leading-snug ${isDark ? 'text-[#cbd5e1]' : 'text-[#374151]'}`}>
                {optionALabel}
              </p>
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-4">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#e85d04]" aria-hidden="true" />
                  <span className={isDark ? 'text-[#fb923c]' : 'text-[#d94e00]'}>Option B</span>
                  {myChoice === 'B' && (
                    <span className={isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'}>· Your vote</span>
                  )}
                </div>
                <span className={`font-mono text-lg font-semibold tabular-nums ${isDark ? 'text-white' : 'text-[#0e1116]'}`}>
                  {results.optionBPercent}% ({results.optionBCount} {results.optionBCount === 1 ? 'person' : 'people'})
                </span>
              </div>
              <p className={`mt-1.5 text-sm leading-snug ${isDark ? 'text-[#cbd5e1]' : 'text-[#374151]'}`}>
                {optionBLabel}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
