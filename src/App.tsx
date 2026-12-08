import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { normalizeRoomCode } from '../shared/protocol.ts';
import type {
  HostActionType,
  HostDashboardState,
  ParticipantGameState,
  UserProfile,
  VoteOption,
} from '../shared/types.ts';
import { AppHeader } from './components/AppHeader.tsx';
import { HostDashboard } from './components/HostDashboard.tsx';
import { JoinScreen, type JoinTab } from './components/JoinScreen.tsx';
import { ParticipantView } from './components/ParticipantView.tsx';
import {
  createRoom,
  getSessionToken,
  joinRoom,
  leaveRoomSession,
  resumeSession,
  RoomSocketClient,
  setSessionToken,
} from './lib/api.ts';

type ActiveView = 'play' | 'host';

function readRoomParamFromUrl(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return normalizeRoomCode(params.get('room') ?? '');
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<ActiveView>('play');

  const [joinTab, setJoinTab] = useState<JoinTab>('join');
  const [initialRoomCode, setInitialRoomCode] = useState<string>(readRoomParamFromUrl);
  const [entryBusy, setEntryBusy] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [entryNotice, setEntryNotice] = useState<string | null>(null);

  const [gameState, setGameState] = useState<ParticipantGameState | null>(null);
  const [hostData, setHostData] = useState<HostDashboardState | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<
    'connecting' | 'connected' | 'reconnecting'
  >('connecting');

  const [submittingVote, setSubmittingVote] = useState(false);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);

  const socketRef = useRef<RoomSocketClient | null>(null);

  const clearClientSession = useCallback((notice?: string) => {
    socketRef.current?.close();
    socketRef.current = null;
    setSessionToken(null);
    setToken(null);
    setProfile(null);
    setGameState(null);
    setHostData(null);
    setVoteError(null);
    setHostError(null);
    setSubmittingVote(false);
    setView('play');
    if (notice) setEntryNotice(notice);
  }, []);

  // Attempt one-shot session resume via HttpOnly cookie on page load / refresh
  useEffect(() => {
    let active = true;
    const urlCode = readRoomParamFromUrl();
    if (urlCode) {
      setInitialRoomCode(urlCode);
      setJoinTab('join');
    }

    resumeSession()
      .then((res) => {
        if (!active) return;
        if (res.authenticated && res.profile && res.token) {
          // If the user explicitly opened a DIFFERENT room invite link, stay on Join screen for that room
          if (urlCode && urlCode !== res.profile.roomCode) {
            return;
          }
          setProfile(res.profile);
          setToken(res.token);
          if (res.state) setGameState(res.state);
          if (res.dashboard) setHostData(res.dashboard);
          setView(res.profile.role === 'host' ? 'host' : 'play');
        }
      })
      .catch(() => {
        // Stay on JoinScreen
      })
      .finally(() => {
        if (active) setBooting(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Open single WebSocket per active room session (zero polling!)
  useEffect(() => {
    const activeToken = token ?? getSessionToken();
    if (!profile || !activeToken) {
      return;
    }

    const initialView: ActiveView = profile.role === 'host' ? 'host' : 'play';

    const client = new RoomSocketClient(profile.roomCode, activeToken, initialView, {
      onState: (next) => {
        setGameState(next);
        setVoteError(null);
        setSubmittingVote(false);
      },
      onHost: (next) => {
        setHostData(next);
        setHostError(null);
      },
      onCount: (participantCount, connectedCount) => {
        setGameState((prev) =>
          prev
            ? {
                ...prev,
                session: { ...prev.session, participantCount, connectedCount },
              }
            : prev
        );
      },
      onVoteAck: (vote) => {
        setSubmittingVote(false);
        setVoteError(null);
        setGameState((prev) => (prev ? { ...prev, myCurrentVote: vote } : prev));
      },
      onError: (_code, message) => {
        setSubmittingVote(false);
        if (profile.role === 'host') {
          setHostError(message);
        }
        setVoteError(message);
      },
      onRoomClosed: (reason) => {
        window.history.replaceState({}, '', '/');
        clearClientSession(reason);
      },
      onConnectionChange: (status) => {
        setConnectionStatus(status);
      },
    });

    socketRef.current = client;

    // On mobile tab resume, request a single fresh sync over the existing socket
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        client.requestSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      client.close();
      if (socketRef.current === client) {
        socketRef.current = null;
      }
    };
    // Re-open socket only when room/user/token changes (switching Host<->Stage reuses the same socket!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.roomCode, token, clearClientSession]);

  const handleSwitchView = (next: ActiveView) => {
    if (next === 'host' && profile?.role !== 'host') return;
    setView(next);
    setVoteError(null);
    setHostError(null);
    socketRef.current?.setView(next);
  };

  const handleCreateRoom = async (displayName?: string) => {
    setEntryBusy(true);
    setEntryError(null);
    setEntryNotice(null);
    try {
      const res = await createRoom(displayName);
      setProfile(res.profile);
      setToken(res.token);
      setHostData(res.dashboard);
      setView('host');
      window.history.replaceState({}, '', `/?room=${encodeURIComponent(res.roomCode)}`);
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : 'Could not create room.');
    } finally {
      setEntryBusy(false);
    }
  };

  const handleJoinRoom = async (roomCode: string, displayName: string) => {
    setEntryBusy(true);
    setEntryError(null);
    setEntryNotice(null);
    try {
      const res = await joinRoom(roomCode, displayName);
      setProfile(res.profile);
      setToken(res.token);
      setGameState(res.state);
      setView('play');
      window.history.replaceState({}, '', `/?room=${encodeURIComponent(res.roomCode)}`);
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : 'Could not join room.');
    } finally {
      setEntryBusy(false);
    }
  };

  const handleLeave = async () => {
    await leaveRoomSession().catch(() => {});
    window.history.replaceState({}, '', '/');
    setInitialRoomCode('');
    clearClientSession();
  };

  const handleSubmitVote = (option: VoteOption) => {
    if (!gameState?.currentQuestion || !socketRef.current) return;
    setSubmittingVote(true);
    setVoteError(null);
    const sent = socketRef.current.sendVote(gameState.currentQuestion.id, option);
    if (!sent) {
      setSubmittingVote(false);
      setVoteError('Connection dropped briefly. Reconnecting—please tap again once connected.');
    }
  };

  const handleHostAction = (
    action: HostActionType,
    options?: { clearParticipants?: boolean }
  ) => {
    if (!socketRef.current) return;
    setHostError(null);
    const sent = socketRef.current.sendHostAction(action, options?.clearParticipants);
    if (!sent) {
      setHostError('WebSocket reconnecting—please retry in a moment.');
    }
  };

  const isHostView = Boolean(profile?.role === 'host' && view === 'host');

  return (
    <div className={isHostView ? 'min-h-screen bg-[#0b1120]' : 'min-h-screen bg-[#f5f6f8]'}>
      <AppHeader
        variant={isHostView ? 'host' : 'participant'}
        navItems={
          profile?.role === 'host'
            ? [
                {
                  label: 'Host Console',
                  active: view === 'host',
                  onClick: () => handleSwitchView('host'),
                },
                {
                  label: 'Game Stage',
                  active: view === 'play',
                  onClick: () => handleSwitchView('play'),
                },
              ]
            : []
        }
        actionLabel={
          profile
            ? 'Leave room'
            : booting
              ? undefined
              : joinTab === 'create'
                ? 'Join a room'
                : 'Host a room'
        }
        onAction={
          profile
            ? () => void handleLeave()
            : () => {
                setEntryError(null);
                setJoinTab((prev) => (prev === 'create' ? 'join' : 'create'));
              }
        }
      />

      {booting && (
        <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 px-4">
          <Loader2 className="h-6 w-6 animate-spin text-[#d94e00]" aria-hidden="true" />
          <p className="text-sm text-[#4b5563]">Loading…</p>
        </main>
      )}

      {!booting && !profile && (
        <JoinScreen
          activeTab={joinTab}
          onTabChange={setJoinTab}
          initialRoomCode={initialRoomCode}
          busy={entryBusy}
          error={entryError}
          notice={entryNotice}
          onJoinRoom={handleJoinRoom}
          onCreateRoom={handleCreateRoom}
        />
      )}

      {!booting && profile && (
        <>
          {isHostView ? (
            hostData ? (
              <HostDashboard
                data={hostData}
                connectionStatus={connectionStatus}
                actionError={hostError}
                onAction={handleHostAction}
                onSync={() => socketRef.current?.requestSync()}
              />
            ) : (
              <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-3 px-4">
                <Loader2 className="h-6 w-6 animate-spin text-[#fb923c]" aria-hidden="true" />
                <p className="text-sm text-[#94a3b8]">Connecting to room {profile.roomCode}…</p>
              </main>
            )
          ) : gameState ? (
            <ParticipantView
              state={gameState}
              connectionStatus={connectionStatus}
              nameAdjusted={profile.nameAdjusted}
              submittingVote={submittingVote}
              voteError={voteError}
              onSubmitVote={handleSubmitVote}
            />
          ) : (
            <main className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center gap-4 px-4">
              <Loader2 className="h-6 w-6 animate-spin text-[#d94e00]" aria-hidden="true" />
              <p className="text-sm text-[#4b5563]">Syncing room {profile.roomCode}…</p>
              <button
                type="button"
                onClick={() => socketRef.current?.requestSync()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d5dbe3] bg-white px-3.5 py-2 text-xs font-medium text-[#0e1116] hover:bg-[#f5f6f8]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry sync
              </button>
            </main>
          )}
        </>
      )}
    </div>
  );
}
