import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type {
  HostActionType,
  HostDashboardState,
  HostSetupStatus,
  ParticipantGameState,
  UserProfile,
  VoteOption,
} from '../shared/types';
import { AppHeader } from './components/AppHeader';
import { HostAuthModal } from './components/HostAuthModal';
import { HostDashboard } from './components/HostDashboard';
import { JoinScreen } from './components/JoinScreen';
import { ParticipantView } from './components/ParticipantView';
import {
  ApiError,
  claimHostSession,
  fetchCurrentSession,
  fetchHostDashboard,
  fetchParticipantGameState,
  fetchPublicStatus,
  joinGameByName,
  leaveSession,
  loginHostSession,
  setSessionToken,
  submitParticipantVote,
  subscribeLiveStream,
  triggerHostAction,
} from './lib/api';

type ActiveRoute = 'play' | 'host';

function parseInitialRoute(): ActiveRoute {
  if (typeof window === 'undefined') return 'play';
  return window.location.pathname.startsWith('/host') ? 'host' : 'play';
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [publicStatus, setPublicStatus] = useState<HostSetupStatus | null>(null);
  const [route, setRoute] = useState<ActiveRoute>(parseInitialRoute);

  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [hostModalOpen, setHostModalOpen] = useState(false);
  const [hostAuthBusy, setHostAuthBusy] = useState(false);
  const [hostAuthError, setHostAuthError] = useState<string | null>(null);

  const [gameState, setGameState] = useState<ParticipantGameState | null>(null);
  const [hostData, setHostData] = useState<HostDashboardState | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [submittingVote, setSubmittingVote] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);

  const [busyHostAction, setBusyHostAction] = useState<HostActionType | null>(null);
  const [hostActionError, setHostActionError] = useState<string | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(false);

  const navigate = useCallback((next: ActiveRoute) => {
    setRoute(next);
    const targetPath = next === 'host' ? '/host' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  // Keep browser Back/Forward aligned with active view
  useEffect(() => {
    const onPopState = () => {
      const next = parseInitialRoute();
      if (next === 'host' && profile?.role !== 'host') {
        setRoute('play');
        window.history.replaceState({}, '', '/');
        setHostModalOpen(true);
      } else {
        setRoute(next);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [profile?.role]);

  const handleForcedSignOut = useCallback((reason?: string) => {
    setSessionToken(null);
    setProfile(null);
    setGameState(null);
    setHostData(null);
    setRealtimeConnected(false);
    setRoute('play');
    window.history.replaceState({}, '', '/');
    if (reason) {
      setJoinError(reason);
    }
    void fetchPublicStatus().then(setPublicStatus).catch(() => {});
  }, []);

  const loadParticipantState = useCallback(async () => {
    try {
      const next = await fetchParticipantGameState();
      setGameState(next);
      setDataError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleForcedSignOut();
        return;
      }
      setDataError(err instanceof Error ? err.message : 'Unable to load the live round.');
    }
  }, [handleForcedSignOut]);

  const loadHostState = useCallback(async () => {
    try {
      const next = await fetchHostDashboard();
      setHostData(next);
      setDataError(null);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          handleForcedSignOut();
          return;
        }
        if (err.code === 'HOST_ONLY') {
          navigate('play');
          return;
        }
      }
      setDataError(err instanceof Error ? err.message : 'Unable to load the host dashboard.');
    }
  }, [handleForcedSignOut, navigate]);

  // Auto-resume existing session on load/refresh (HttpOnly cookie)
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const me = await fetchCurrentSession();
        if (!active) return;
        setPublicStatus(me.status);

        if (me.authenticated && me.profile) {
          setProfile(me.profile);
          const initial = parseInitialRoute();
          const finalRoute: ActiveRoute =
            me.profile.role === 'host' && initial === 'host' ? 'host' : 'play';
          setRoute(finalRoute);
          if (initial === 'host' && me.profile.role !== 'host') {
            window.history.replaceState({}, '', '/');
          }
          if (finalRoute === 'host') {
            await loadHostState();
          } else {
            await loadParticipantState();
          }
        } else if (parseInitialRoute() === 'host') {
          setHostModalOpen(true);
        }
      } catch {
        // Leave on Join screen
      } finally {
        if (active) setBooting(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load state when host toggles between Host Console and Game Stage
  useEffect(() => {
    if (!profile) return;
    if (route === 'host' && profile.role === 'host') {
      setDataLoading(!hostData);
      void loadHostState().finally(() => setDataLoading(false));
    } else if (route === 'play') {
      setDataLoading(!gameState);
      void loadParticipantState().finally(() => setDataLoading(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, profile?.id, profile?.role]);

  // Live SSE real-time subscription + mobile tab-wake sync
  useEffect(() => {
    if (!profile) return;
    const isHostConsole = route === 'host' && profile.role === 'host';
    const view: 'play' | 'host' = isHostConsole ? 'host' : 'play';

    const unsubscribe = subscribeLiveStream({
      view,
      onParticipantState: (next) => {
        setGameState(next);
        setDataError(null);
      },
      onHostDashboard: (next) => {
        setHostData(next);
        setDataError(null);
      },
      onSignedOut: (reason) => {
        handleForcedSignOut(reason);
      },
      onConnectionChange: (connected) => {
        setRealtimeConnected(connected);
      },
    });

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (isHostConsole) {
          void loadHostState();
        } else {
          void loadParticipantState();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      setRealtimeConnected(false);
      unsubscribe();
    };
  }, [profile, route, handleForcedSignOut, loadHostState, loadParticipantState]);

  const handleOpenHostModal = () => {
    setHostAuthError(null);
    setHostModalOpen(true);
    void fetchPublicStatus().then(setPublicStatus).catch(() => {});
  };

  const handleJoin = async (displayName: string) => {
    setJoining(true);
    setJoinError(null);
    try {
      const { profile: joined, state } = await joinGameByName(displayName);
      setProfile(joined);
      setGameState(state);
      navigate('play');
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not join the game.');
    } finally {
      setJoining(false);
    }
  };

  const handleClaimHost = async (input: { displayName?: string; passcode: string }) => {
    setHostAuthBusy(true);
    setHostAuthError(null);
    try {
      const { profile: hostProfile, dashboard } = await claimHostSession(input);
      setProfile(hostProfile);
      setHostData(dashboard);
      setPublicStatus((prev) => (prev ? { ...prev, hostClaimed: true } : prev));
      setHostModalOpen(false);
      navigate('host');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'HOST_ALREADY_CLAIMED') {
        setPublicStatus((prev) => (prev ? { ...prev, hostClaimed: true } : prev));
      }
      setHostAuthError(err instanceof Error ? err.message : 'Could not set host passcode.');
    } finally {
      setHostAuthBusy(false);
    }
  };

  const handleLoginHost = async (input: { displayName?: string; passcode: string }) => {
    setHostAuthBusy(true);
    setHostAuthError(null);
    try {
      const { profile: hostProfile, dashboard } = await loginHostSession(input);
      setProfile(hostProfile);
      setHostData(dashboard);
      setHostModalOpen(false);
      navigate('host');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'HOST_NOT_CLAIMED') {
        setPublicStatus((prev) => (prev ? { ...prev, hostClaimed: false } : prev));
      }
      setHostAuthError(err instanceof Error ? err.message : 'Incorrect host passcode.');
    } finally {
      setHostAuthBusy(false);
    }
  };

  const handleLeave = async () => {
    await leaveSession().catch(() => {});
    setProfile(null);
    setGameState(null);
    setHostData(null);
    setVoteError(null);
    setHostActionError(null);
    setJoinError(null);
    navigate('play');
    void fetchPublicStatus().then(setPublicStatus).catch(() => {});
  };

  const handleSubmitVote = async (option: VoteOption): Promise<boolean> => {
    if (!gameState?.currentQuestion) return false;
    setSubmittingVote(true);
    setVoteError(null);
    try {
      const { vote } = await submitParticipantVote({
        sessionId: gameState.session.id,
        questionId: gameState.currentQuestion.id,
        selectedOption: option,
      });
      setGameState((prev) => (prev ? { ...prev, myCurrentVote: vote } : prev));
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        setVoteError(err.message);
        if (
          err.code === 'ALREADY_VOTED' ||
          err.code === 'VOTING_CLOSED' ||
          err.code === 'WRONG_ROUND' ||
          err.code === 'GAME_NOT_ACTIVE'
        ) {
          void loadParticipantState();
        }
      } else {
        setVoteError('Network error while recording your vote. Please try again.');
      }
      return false;
    } finally {
      setSubmittingVote(false);
    }
  };

  const handleHostAction = async (
    action: HostActionType,
    options?: { clearParticipants?: boolean }
  ) => {
    setBusyHostAction(action);
    setHostActionError(null);
    try {
      const updated = await triggerHostAction(action, options);
      setHostData(updated);
    } catch (err) {
      setHostActionError(
        err instanceof Error ? err.message : 'Failed to update the live session.'
      );
    } finally {
      setBusyHostAction(null);
    }
  };

  const isHostView = Boolean(profile?.role === 'host' && route === 'host');

  return (
    <div className={isHostView ? 'min-h-screen bg-[#0b1120]' : 'min-h-screen bg-[#f5f6f8]'}>
      <AppHeader
        variant={isHostView ? 'host' : 'participant'}
        navItems={
          profile?.role === 'host'
            ? [
                {
                  label: 'Host Console',
                  active: route === 'host',
                  onClick: () => navigate('host'),
                },
                {
                  label: 'Game Stage',
                  active: route === 'play',
                  onClick: () => navigate('play'),
                },
              ]
            : []
        }
        actionLabel={profile ? 'Leave' : booting ? undefined : 'Host console'}
        onAction={profile ? () => void handleLeave() : handleOpenHostModal}
      />

      {booting && (
        <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 px-4">
          <Loader2 className="h-6 w-6 animate-spin text-[#d94e00]" aria-hidden="true" />
          <p className="text-sm text-[#4b5563]">Connecting to live room…</p>
        </main>
      )}

      {!booting && !profile && (
        <JoinScreen
          status={publicStatus}
          joining={joining}
          error={joinError}
          onJoin={handleJoin}
          onOpenHostModal={handleOpenHostModal}
        />
      )}

      {!booting && profile && (
        <>
          {dataLoading && !(isHostView ? hostData : gameState) ? (
            <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 px-4">
              <Loader2
                className={`h-6 w-6 animate-spin ${
                  isHostView ? 'text-[#fb923c]' : 'text-[#d94e00]'
                }`}
                aria-hidden="true"
              />
              <p className={`text-sm ${isHostView ? 'text-[#94a3b8]' : 'text-[#4b5563]'}`}>
                Loading live session…
              </p>
            </main>
          ) : dataError && !(isHostView ? hostData : gameState) ? (
            <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-lg flex-col items-center justify-center px-4 text-center">
              <div
                className={`w-full rounded-xl border p-8 ${
                  isHostView
                    ? 'border-[#24324d] bg-[#111a2e] text-white'
                    : 'border-[#e2e6ec] bg-white text-[#0e1116]'
                }`}
              >
                <h1 className="font-display text-xl font-bold">Could not load session</h1>
                <p className={`mt-2 text-sm ${isHostView ? 'text-[#94a3b8]' : 'text-[#4b5563]'}`}>
                  {dataError}
                </p>
                <button
                  type="button"
                  onClick={() => (isHostView ? void loadHostState() : void loadParticipantState())}
                  className="mt-6 inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#e85d04] px-4 py-2 text-sm font-semibold text-white hover:bg-[#d94e00]"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Retry
                </button>
              </div>
            </main>
          ) : isHostView && hostData ? (
            <HostDashboard
              data={hostData}
              busyAction={busyHostAction}
              actionError={hostActionError ?? dataError}
              realtimeConnected={realtimeConnected}
              onAction={handleHostAction}
              onRefresh={() => void loadHostState()}
            />
          ) : gameState ? (
            <ParticipantView
              state={gameState}
              submittingVote={submittingVote}
              voteError={voteError ?? dataError}
              onSubmitVote={handleSubmitVote}
            />
          ) : null}
        </>
      )}

      <HostAuthModal
        open={hostModalOpen}
        hostClaimed={publicStatus?.hostClaimed ?? false}
        defaultName={profile?.displayName ?? ''}
        busy={hostAuthBusy}
        error={hostAuthError}
        onClaim={handleClaimHost}
        onLogin={handleLoginHost}
        onClose={() => setHostModalOpen(false)}
      />
    </div>
  );
}
