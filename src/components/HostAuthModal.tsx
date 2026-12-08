import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, X } from 'lucide-react';

interface HostAuthModalProps {
  open: boolean;
  hostClaimed: boolean;
  defaultName?: string;
  busy: boolean;
  error: string | null;
  onClaim: (input: { displayName?: string; passcode: string }) => Promise<void>;
  onLogin: (input: { displayName?: string; passcode: string }) => Promise<void>;
  onClose: () => void;
}

export function HostAuthModal({
  open,
  hostClaimed,
  defaultName = '',
  busy,
  error,
  onClaim,
  onLogin,
  onClose,
}: HostAuthModalProps) {
  const [displayName, setDisplayName] = useState(defaultName);
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDisplayName(defaultName);
    setPasscode('');
    setLocalError(null);
    setShowPasscode(false);
  }, [open, defaultName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedCode = passcode.trim();
    if (cleanedCode.length < 4) {
      setLocalError('Passcode must be at least 4 characters.');
      return;
    }
    setLocalError(null);
    const cleanedName = displayName.replace(/\s+/g, ' ').trim();
    if (hostClaimed) {
      await onLogin({
        ...(cleanedName ? { displayName: cleanedName } : {}),
        passcode: cleanedCode,
      });
    } else {
      await onClaim({
        ...(cleanedName ? { displayName: cleanedName } : {}),
        passcode: cleanedCode,
      });
    }
  };

  const displayError = localError ?? error;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1120]/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="host-auth-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#24324d] bg-[#111a2e] p-6 text-[#f1f5f9] shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#fb923c]">Host Console</p>
            <h2 id="host-auth-title" className="mt-1 font-display text-2xl font-bold text-white">
              {hostClaimed ? 'Enter host passcode' : 'Set up host controls'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close host dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#94a3b8] transition-colors hover:bg-[#1e293b] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2.5 text-sm leading-relaxed text-[#94a3b8]">
          {hostClaimed
            ? 'Enter the session passcode to manage rounds, open or close voting, and reveal results.'
            : 'Pick a quick passcode for this session so participants cannot accidentally open rounds or reveal names.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div>
            <label htmlFor="host-name" className="block text-xs font-medium text-[#cbd5e1]">
              Your name <span className="text-[#64748b]">(optional)</span>
            </label>
            <input
              id="host-name"
              type="text"
              maxLength={50}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={busy}
              placeholder="e.g., Host"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#24324d] bg-[#0b1120] px-3.5 py-2.5 text-sm text-white placeholder:text-[#64748b] focus:border-[#e85d04] focus:outline-none disabled:opacity-60"
            />
          </div>

          <div>
            <label htmlFor="host-passcode" className="block text-xs font-medium text-[#cbd5e1]">
              {hostClaimed ? 'Host passcode' : 'Create session passcode (4+ characters)'}
            </label>
            <div className="relative mt-1.5">
              <input
                id="host-passcode"
                type={showPasscode ? 'text' : 'password'}
                autoFocus
                maxLength={64}
                value={passcode}
                onChange={(e) => {
                  setPasscode(e.target.value);
                  if (localError) setLocalError(null);
                }}
                disabled={busy}
                placeholder={hostClaimed ? 'Enter passcode' : 'Choose a passcode'}
                className="min-h-[44px] w-full rounded-xl border border-[#24324d] bg-[#0b1120] py-2.5 pr-11 pl-3.5 text-sm text-white placeholder:text-[#64748b] focus:border-[#e85d04] focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#94a3b8] hover:text-white"
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {displayError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#7f1d1d] bg-[#450a0a] px-3.5 py-2.5 text-xs text-[#fecaca]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="min-h-[42px] rounded-lg border border-[#334155] bg-[#17233b] px-4 py-2 text-sm font-medium text-[#e2e8f0] transition-colors hover:bg-[#1e293b] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || passcode.trim().length < 4}
              className="min-h-[42px] rounded-lg bg-[#e85d04] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#d94e00] disabled:opacity-50"
            >
              {busy
                ? 'Opening…'
                : hostClaimed
                  ? 'Open Host Console'
                  : 'Create & Start Hosting'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
