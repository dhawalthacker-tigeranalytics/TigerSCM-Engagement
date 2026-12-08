interface NavItem {
  label: string;
  active?: boolean;
  onClick: () => void;
}

interface AppHeaderProps {
  variant?: 'participant' | 'host';
  navItems?: NavItem[];
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  onBrandClick?: () => void;
}

export function AppHeader({
  variant = 'participant',
  navItems = [],
  actionLabel,
  onAction,
  actionDisabled = false,
  onBrandClick,
}: AppHeaderProps) {
  const isHost = variant === 'host';

  return (
    <header
      className={
        isHost
          ? 'w-full border-b border-[#24324d] bg-[#0b1120]'
          : 'w-full border-b border-[#e2e6ec] bg-white'
      }
    >
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line brand wordmark */}
        {onBrandClick ? (
          <button
            type="button"
            onClick={onBrandClick}
            className={`font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 transition-opacity hover:opacity-80 ${
              isHost ? 'text-[#f1f5f9]' : 'text-[#0e1116]'
            }`}
          >
            Would You Rather
          </button>
        ) : (
          <span
            className={`font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 ${
              isHost ? 'text-[#f1f5f9]' : 'text-[#0e1116]'
            }`}
          >
            Would You Rather
          </span>
        )}

        {/* Zone 2: Clean single-line text navigation links */}
        {navItems.length > 0 && (
          <nav
            aria-label="Primary"
            className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
          >
            {navItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                  isHost
                    ? item.active
                      ? 'text-white after:absolute after:inset-x-0 after:-bottom-[19px] after:h-0.5 after:bg-[#e85d04]'
                      : 'text-[#94a3b8] hover:text-white'
                    : item.active
                      ? 'text-[#0e1116] after:absolute after:inset-x-0 after:-bottom-[19px] after:h-0.5 after:bg-[#d94e00]'
                      : 'text-[#4b5563] hover:text-[#0e1116]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              disabled={actionDisabled}
              className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                isHost
                  ? 'border border-[#334155] bg-[#17233b] text-[#f1f5f9] hover:bg-[#1e293b]'
                  : 'border border-[#d5dbe3] bg-white text-[#0e1116] hover:bg-[#f5f6f8]'
              }`}
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
