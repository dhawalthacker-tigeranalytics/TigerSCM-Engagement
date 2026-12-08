interface RoundProgressProps {
  currentRound: number;
  totalRounds: number;
  statusLabel: string;
  tone?: 'light' | 'dark';
}

export function RoundProgress({
  currentRound,
  totalRounds,
  statusLabel,
  tone = 'light',
}: RoundProgressProps) {
  const isDark = tone === 'dark';
  const safeTotal = Math.max(1, totalRounds);
  const clamped = Math.min(Math.max(1, currentRound), safeTotal);

  return (
    <div className="w-full space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex items-center gap-2">
          <span
            className={`font-mono text-xs font-semibold tabular-nums ${
              isDark ? 'text-[#f1f5f9]' : 'text-[#0e1116]'
            }`}
          >
            Round {clamped} of {safeTotal}
          </span>
          <span aria-hidden="true" className={isDark ? 'text-[#475569]' : 'text-[#94a3b8]'}>
            ·
          </span>
          <span className={isDark ? 'text-xs text-[#94a3b8]' : 'text-xs text-[#4b5563]'}>
            {statusLabel}
          </span>
        </div>
        <span
          className={`font-mono text-xs tabular-nums ${
            isDark ? 'text-[#94a3b8]' : 'text-[#64748b]'
          }`}
        >
          {String(clamped).padStart(2, '0')} / {String(safeTotal).padStart(2, '0')}
        </span>
      </div>

      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${safeTotal}, minmax(0, 1fr))` }}
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={1}
        aria-valuemax={safeTotal}
        aria-label={`Round ${clamped} of ${safeTotal}`}
      >
        {Array.from({ length: safeTotal }, (_, idx) => {
          const roundNum = idx + 1;
          const isCompleted = roundNum < clamped;
          const isCurrent = roundNum === clamped;

          return (
            <div
              key={roundNum}
              className={`h-1.5 w-full rounded-full transition-colors duration-200 ${
                isCurrent
                  ? 'bg-[#e85d04]'
                  : isCompleted
                    ? isDark
                      ? 'bg-[#3b82f6]'
                      : 'bg-[#1d4ed8]'
                    : isDark
                      ? 'bg-[#24324d]'
                      : 'bg-[#e2e6ec]'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}
