import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ActiveTab,
  AppSettings,
  ChatMessage,
  Expense,
  ExpenseCategory,
  Friend,
  ItineraryStop,
  PendingSpendAlert,
  SettlementRecord,
  Trip,
} from '../types';
import { DEFAULT_USER, INITIAL_CHAT_MESSAGES, INITIAL_TRIPS } from '../utils/seedData';
import { MEMBER_PALETTE } from '../theme/colors';
import {
  clearProfileAvatar,
  CloudSyncStatus,
  deleteAccountCloud,
  deleteTripCloud,
  extractUserDisplay,
  fetchCloudTrips,
  fetchTripByInviteCode,
  fetchUserProfileAvatar,
  getCurrentSession,
  isSupabaseConfigured,
  leaveTripCloud,
  signInWithEmail,
  signInWithGoogle,
  signOutCloud,
  signUpWithEmail,
  subscribeAuthState,
  subscribeToTripRealtime,
  syncUserProfile,
  uploadProfileAvatar,
  uploadReceiptPhoto,
  upsertTripToCloud,
} from '../services/supabase';
import { subscribeToSpendAlerts } from '../services/spendNotifications';
import { mergeTripSnapshots } from '../utils/tripSync';

const STORAGE_KEYS = {
  TRIPS: 'roamsplit.trips.v2',
  ACTIVE_TRIP_ID: 'roamsplit.activeTripId.v2',
  CHAT: 'roamsplit.chat.v2',
  SETTINGS: 'roamsplit.settings.v3',
  PENDING_SPENDS: 'roamsplit.pendingSpends.v1',
};

const DEFAULT_SETTINGS: AppSettings = {
  currentUserId: 'u-you',
  geminiApiKey: process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim() ?? '',
  geminiModel: 'gemini-4-hydrogen',
  useEdgeFunction: isSupabaseConfigured,
};

interface AppContextValue {
  isHydrated: boolean;
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  trips: Trip[];
  activeTrip: Trip | null;
  isTripOwner: boolean;
  canDeleteTrip: (trip: Trip) => boolean;
  selectTrip: (tripId: string) => void;
  createTrip: (input: {
    name: string;
    destinationSummary: string;
    currency?: string;
    stops?: Omit<ItineraryStop, 'id'>[];
  }) => Trip;
  leaveTrip: (tripId?: string) => Promise<string | null>;
  deleteTrip: (tripId?: string) => Promise<string | null>;
  addStop: (stop: Omit<ItineraryStop, 'id'>) => void;
  updateStop: (stopId: string, patch: Partial<Omit<ItineraryStop, 'id'>>) => void;
  removeStop: (stopId: string) => void;
  replaceItinerary: (
    stops: Omit<ItineraryStop, 'id'>[],
    meta?: { tripName?: string; destinationSummary?: string }
  ) => void;
  appendStops: (stops: Omit<ItineraryStop, 'id'>[]) => void;
  addExpense: (
    expense: Omit<Expense, 'id' | 'tripId'>,
    receiptUpload?: { uri?: string; base64?: string | null; mimeType?: string }
  ) => Expense;
  updateExpense: (
    expenseId: string,
    patch: Partial<Omit<Expense, 'id' | 'tripId'>>,
    receiptUpload?: { uri?: string; base64?: string | null; mimeType?: string }
  ) => void;
  removeExpense: (expenseId: string) => void;
  recordSettlement: (fromId: string, toId: string, amount: number) => void;
  addFriend: (name: string, avatarEmoji?: string) => void;
  removeFriend: (friendId: string) => void;
  updateMyAvatar: (picked: {
    uri: string;
    base64?: string | null;
    mimeType?: string;
  }) => Promise<string | null>;
  removeMyAvatar: () => Promise<void>;
  chatMessages: ChatMessage[];
  appendChatMessage: (msg: ChatMessage) => void;
  markProposalApplied: (messageId: string) => void;
  clearChat: () => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  cloudStatus: CloudSyncStatus;
  isSigningOut: boolean;
  isDeletingAccount: boolean;
  signedOutNotice: string | null;
  signInGoogle: () => Promise<string | null>;
  signInCloud: (email: string, password: string) => Promise<string | null>;
  signUpCloud: (email: string, password: string, displayName: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<string | null>;
  syncNow: () => Promise<void>;
  joinTripByCode: (code: string) => Promise<string | null>;
  focusedStopIndex: number;
  setFocusedStopIndex: (index: number) => void;
  autoPlayTrigger: number;
  launchAnimatedJourney: () => void;
  pendingAiIntent: 'bill' | 'doc' | 'new-trip-doc' | null;
  setPendingAiIntent: (intent: 'bill' | 'doc' | 'new-trip-doc' | null) => void;
  pendingSpends: PendingSpendAlert[];
  activeSpendPrompt: PendingSpendAlert | null;
  openSpendPrompt: (alert: PendingSpendAlert) => void;
  queueSpendAlert: (alert: PendingSpendAlert, showPrompt?: boolean) => void;
  dismissSpendPrompt: (alertId: string, dropFromPending: boolean) => void;
  acceptSpendAlert: (
    alertId: string,
    payload: {
      title: string;
      amount: number;
      currency: string;
      category: ExpenseCategory;
      paidById: string;
      splitBetweenIds: string[];
    }
  ) => void;
}

function checkIsTripOwner(
  trip: Trip | null,
  cloudUserId: string | null,
  currentMemberId: string
): boolean {
  if (!trip) return false;
  if (trip.ownerUserId) {
    return Boolean(cloudUserId && trip.ownerUserId === cloudUserId);
  }
  if (trip.ownerMemberId) {
    return trip.ownerMemberId === currentMemberId;
  }
  return trip.members[0]?.id === currentMemberId;
}

const AppContext = createContext<AppContextValue | null>(null);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeInviteCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `ROAM-${num}`;
}

function getFirstName(displayName: string | null, email: string | null): string {
  if (displayName && displayName.trim()) {
    return displayName.trim().split(/\s+/)[0];
  }
  if (email && email.includes('@')) {
    const local = email.split('@')[0];
    return local.charAt(0).toUpperCase() + local.slice(1);
  }
  return 'Traveler';
}

function linkSignedInUserToTrip(
  trip: Trip,
  user: {
    userId: string;
    userEmail: string | null;
    userName: string | null;
    userAvatarUrl?: string | null;
  }
): { trip: Trip; memberId: string; changed: boolean } {
  const emailLower = user.userEmail?.trim().toLowerCase() ?? '';
  const firstName = getFirstName(user.userName, user.userEmail);
  const firstLower = firstName.toLowerCase();
  const nextAvatar = user.userAvatarUrl ?? undefined;

  const exact = trip.members.find(
    (m) =>
      (m.userId && m.userId === user.userId) ||
      (emailLower && m.email && m.email.toLowerCase() === emailLower)
  );
  if (exact) {
    const resolvedAvatar = nextAvatar ?? exact.avatarUrl;
    const needsMeta =
      exact.userId !== user.userId ||
      (user.userEmail && exact.email !== user.userEmail) ||
      exact.name === 'You' ||
      (Boolean(nextAvatar) && exact.avatarUrl !== nextAvatar);
    if (!needsMeta) {
      return { trip, memberId: exact.id, changed: false };
    }
    return {
      trip: {
        ...trip,
        members: trip.members.map((m) =>
          m.id === exact.id
            ? {
                ...m,
                name: m.name === 'You' ? firstName : m.name,
                email: user.userEmail ?? m.email,
                userId: user.userId,
                avatarUrl: resolvedAvatar,
              }
            : m
        ),
      },
      memberId: exact.id,
      changed: true,
    };
  }

  const placeholder = trip.members.find(
    (m) => m.id === 'u-you' && !m.userId && m.name.toLowerCase() === 'you'
  );
  if (placeholder) {
    return {
      trip: {
        ...trip,
        members: trip.members.map((m) =>
          m.id === placeholder.id
            ? {
                ...m,
                name: firstName,
                email: user.userEmail ?? undefined,
                userId: user.userId,
                avatarUrl: nextAvatar ?? m.avatarUrl,
              }
            : m
        ),
      },
      memberId: placeholder.id,
      changed: true,
    };
  }

  const nameMatch = trip.members.find(
    (m) => !m.userId && m.name.trim().toLowerCase() === firstLower
  );
  if (nameMatch) {
    return {
      trip: {
        ...trip,
        members: trip.members.map((m) =>
          m.id === nameMatch.id
            ? {
                ...m,
                email: user.userEmail ?? m.email,
                userId: user.userId,
                avatarUrl: nextAvatar ?? m.avatarUrl,
              }
            : m
        ),
      },
      memberId: nameMatch.id,
      changed: true,
    };
  }

  const newMember: Friend = {
    id: makeId('u'),
    name: firstName,
    avatarEmoji: '🧭',
    color: MEMBER_PALETTE[trip.members.length % MEMBER_PALETTE.length],
    email: user.userEmail ?? undefined,
    userId: user.userId,
    avatarUrl: nextAvatar,
  };
  return {
    trip: {
      ...trip,
      members: [...trip.members, newMember],
    },
    memberId: newMember.id,
    changed: true,
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isHydrated, setIsHydrated] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('journey');
  const [trips, setTrips] = useState<Trip[]>(INITIAL_TRIPS);
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(INITIAL_CHAT_MESSAGES);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [focusedStopIndex, setFocusedStopIndex] = useState(0);
  const [autoPlayTrigger, setAutoPlayTrigger] = useState(0);
  const [pendingAiIntent, setPendingAiIntent] = useState<'bill' | 'doc' | 'new-trip-doc' | null>(null);
  const [pendingSpends, setPendingSpends] = useState<PendingSpendAlert[]>([]);
  const [activeSpendPrompt, setActiveSpendPrompt] = useState<PendingSpendAlert | null>(null);

  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>({
    configured: isSupabaseConfigured,
    authenticated: false,
    userId: null,
    userEmail: null,
    userName: null,
    userAvatarUrl: null,
    lastSyncedAt: null,
    syncError: null,
  });
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [signedOutNotice, setSignedOutNotice] = useState<string | null>(null);
  const tripsRef = useRef<Trip[]>(trips);
  useEffect(() => {
    tripsRef.current = trips;
  }, [trips]);

  const clearLocalUserData = useCallback(async () => {
    tripsRef.current = [];
    setTrips([]);
    setActiveTripId('');
    setChatMessages(INITIAL_CHAT_MESSAGES);
    setPendingSpends([]);
    setActiveSpendPrompt(null);
    setFocusedStopIndex(0);
    setActiveTab('journey');
    setPendingAiIntent(null);
    setSettings((prev) => ({
      ...prev,
      currentUserId: DEFAULT_USER.id,
    }));
    await AsyncStorage.multiRemove([
      STORAGE_KEYS.TRIPS,
      STORAGE_KEYS.ACTIVE_TRIP_ID,
      STORAGE_KEYS.CHAT,
      STORAGE_KEYS.PENDING_SPENDS,
    ]).catch(() => {});
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [rawTrips, rawActiveId, rawChat, rawSettings, rawSpends] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.TRIPS),
          AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_TRIP_ID),
          AsyncStorage.getItem(STORAGE_KEYS.CHAT),
          AsyncStorage.getItem(STORAGE_KEYS.SETTINGS),
          AsyncStorage.getItem(STORAGE_KEYS.PENDING_SPENDS),
        ]);

        if (!mounted) return;
        if (rawSettings) {
          const parsedSettings = JSON.parse(rawSettings) as Partial<AppSettings>;
          const resolvedKey =
            parsedSettings.geminiApiKey ||
            process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim() ||
            '';
          setSettings((prev) => ({
            ...prev,
            ...parsedSettings,
            geminiApiKey: resolvedKey,
            useEdgeFunction:
              parsedSettings.useEdgeFunction ??
              (isSupabaseConfigured && !resolvedKey),
          }));
        }

        let hasActiveSession = !isSupabaseConfigured;
        if (isSupabaseConfigured) {
          const session = await getCurrentSession();
          if (mounted && session) {
            hasActiveSession = true;
            const info = extractUserDisplay(session.user);
            const savedAvatar = await fetchUserProfileAvatar(session.user.id).catch(
              () => null
            );
            if (mounted) {
              setCloudStatus((prev) => ({
                ...prev,
                authenticated: true,
                ...info,
                userAvatarUrl: savedAvatar ?? info.userAvatarUrl,
              }));
            }
          } else if (mounted) {
            // Signed out — ensure no prior account data remains cached locally
            await AsyncStorage.multiRemove([
              STORAGE_KEYS.TRIPS,
              STORAGE_KEYS.ACTIVE_TRIP_ID,
              STORAGE_KEYS.CHAT,
              STORAGE_KEYS.PENDING_SPENDS,
            ]).catch(() => {});
          }
        }

        if (!mounted || !hasActiveSession) return;

        if (rawTrips) {
          const parsed = JSON.parse(rawTrips) as Trip[];
          if (Array.isArray(parsed)) {
            setTrips(parsed);
            if (rawActiveId && parsed.some((t) => t.id === rawActiveId)) {
              setActiveTripId(rawActiveId);
            } else if (parsed[0]) {
              setActiveTripId(parsed[0].id);
            }
          }
        }
        if (rawChat) {
          const parsedChat = JSON.parse(rawChat) as ChatMessage[];
          if (Array.isArray(parsedChat) && parsedChat.length > 0) {
            setChatMessages(parsedChat);
          }
        }
        if (rawSpends) {
          const parsedSpends = JSON.parse(rawSpends) as PendingSpendAlert[];
          if (Array.isArray(parsedSpends)) {
            setPendingSpends(parsedSpends);
          }
        }
      } catch {
        // Start clean
      } finally {
        if (mounted) setIsHydrated(true);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Listen to Supabase Auth state changes & pull existing cloud trips
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const unsubscribe = subscribeAuthState(async (session) => {
      if (session?.user) {
        setSignedOutNotice(null);
        const info = extractUserDisplay(session.user);
        setCloudStatus((prev) => ({
          ...prev,
          authenticated: true,
          ...info,
          syncError: null,
        }));
        setSettings((prev) => ({
          ...prev,
          useEdgeFunction: !prev.geminiApiKey.trim() ? true : prev.useEdgeFunction,
          geminiModel:
            prev.geminiModel === 'gemini-3.8-flash' ||
            prev.geminiModel === 'gemini-3.6-flash' ||
            prev.geminiModel === 'gemini-3.5-flash-lite'
              ? 'gemini-4-hydrogen'
              : prev.geminiModel,
        }));
        const syncedAvatar = await syncUserProfile(session.user).catch(() => null);
        if (syncedAvatar) {
          setCloudStatus((prev) => ({
            ...prev,
            userAvatarUrl: syncedAvatar,
          }));
        }
        const { trips: remoteTrips, error: fetchErr } = await fetchCloudTrips();
        if (!fetchErr) {
          const remoteIds = new Set(remoteTrips.map((rt) => rt.id));
          setTrips((local) => {
            const merged = new Map<string, Trip>();
            // Keep only local trips belonging to this user (or freshly created offline), dropping stale trips from another account
            for (const t of local) {
              const belongsToAnotherAccount =
                Boolean(t.ownerUserId) &&
                t.ownerUserId !== session.user.id &&
                !remoteIds.has(t.id);
              if (!belongsToAnotherAccount) {
                merged.set(t.id, t);
              }
            }
            for (const rt of remoteTrips) {
              const existing = merged.get(rt.id);
              merged.set(rt.id, existing ? mergeTripSnapshots(existing, rt) : rt);
            }
            const next = Array.from(merged.values());
            if (next.length > 0) {
              setActiveTripId((curr) =>
                curr && next.some((t) => t.id === curr) ? curr : next[0].id
              );
            }
            return next;
          });
          setCloudStatus((prev) => ({
            ...prev,
            lastSyncedAt: new Date().toISOString(),
          }));
        }
      } else {
        await clearLocalUserData();
        setCloudStatus((prev) => ({
          ...prev,
          authenticated: false,
          userId: null,
          userEmail: null,
          userName: null,
          userAvatarUrl: null,
          lastSyncedAt: null,
          syncError: null,
        }));
      }
    });

    return unsubscribe;
  }, [clearLocalUserData]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.TRIPS, JSON.stringify(trips)).catch(() => {});
  }, [trips, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_TRIP_ID, activeTripId).catch(() => {});
  }, [activeTripId, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify(chatMessages.slice(-40))).catch(
      () => {}
    );
  }, [chatMessages, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings)).catch(() => {});
  }, [settings, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(
      STORAGE_KEYS.PENDING_SPENDS,
      JSON.stringify(pendingSpends.slice(0, 20))
    ).catch(() => {});
  }, [pendingSpends, isHydrated]);

  const activeTrip = useMemo<Trip | null>(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  const canDeleteTrip = useCallback(
    (trip: Trip) => checkIsTripOwner(trip, cloudStatus.userId, settings.currentUserId),
    [cloudStatus.userId, settings.currentUserId]
  );

  const isTripOwner = useMemo<boolean>(
    () => checkIsTripOwner(activeTrip, cloudStatus.userId, settings.currentUserId),
    [activeTrip, cloudStatus.userId, settings.currentUserId]
  );

  // Auto-link signed-in Google user into the active trip's Crew
  useEffect(() => {
    if (!isHydrated || !activeTrip || !cloudStatus.authenticated || !cloudStatus.userId) {
      return;
    }

    const result = linkSignedInUserToTrip(activeTrip, {
      userId: cloudStatus.userId,
      userEmail: cloudStatus.userEmail,
      userName: cloudStatus.userName,
      userAvatarUrl: cloudStatus.userAvatarUrl,
    });

    if (result.changed) {
      const updatedTrip: Trip = {
        ...result.trip,
        updatedAt: new Date().toISOString(),
      };
      setTrips((prev) =>
        prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
      );
      if (cloudStatus.configured) {
        upsertTripToCloud(updatedTrip).catch(() => {});
      }
    }

    if (settings.currentUserId !== result.memberId) {
      setSettings((prev) => ({ ...prev, currentUserId: result.memberId }));
    }
  }, [
    isHydrated,
    cloudStatus.authenticated,
    cloudStatus.configured,
    cloudStatus.userId,
    cloudStatus.userEmail,
    cloudStatus.userName,
    cloudStatus.userAvatarUrl,
    activeTrip,
    settings.currentUserId,
  ]);

  // Realtime cloud subscription for active trip (merges concurrent edits & handles host deletion)
  useEffect(() => {
    if (!cloudStatus.configured || !cloudStatus.authenticated || !activeTrip?.id) return;

    const unsubscribe = subscribeToTripRealtime(
      activeTrip.id,
      (remoteTrip) => {
        setTrips((prev) =>
          prev.map((t) =>
            t.id === remoteTrip.id ? mergeTripSnapshots(t, remoteTrip) : t
          )
        );
        setCloudStatus((prev) => ({ ...prev, lastSyncedAt: new Date().toISOString() }));
      },
      (deletedTripId) => {
        setTrips((prev) => {
          const remaining = prev.filter((t) => t.id !== deletedTripId);
          setActiveTripId((curr) =>
            curr === deletedTripId ? remaining[0]?.id ?? '' : curr
          );
          return remaining;
        });
        setFocusedStopIndex(0);
      }
    );

    return unsubscribe;
  }, [cloudStatus.configured, cloudStatus.authenticated, activeTrip?.id]);

  // Automatic pull-on-foreground / visibilitychange / network reconnect (throttled)
  const lastForegroundPullRef = useRef(0);
  const pullCloudTripsQuietly = useCallback(async () => {
    if (!cloudStatus.configured || !cloudStatus.authenticated) return;
    const nowMs = Date.now();
    if (nowMs - lastForegroundPullRef.current < 3000) return;
    lastForegroundPullRef.current = nowMs;

    const { trips: remoteTrips, error } = await fetchCloudTrips();
    if (error || remoteTrips.length === 0) return;
    setTrips((local) => {
      const merged = new Map<string, Trip>();
      for (const t of local) merged.set(t.id, t);
      for (const rt of remoteTrips) {
        const existing = merged.get(rt.id);
        merged.set(rt.id, existing ? mergeTripSnapshots(existing, rt) : rt);
      }
      return Array.from(merged.values());
    });
    setCloudStatus((prev) => ({
      ...prev,
      lastSyncedAt: new Date().toISOString(),
      syncError: null,
    }));
  }, [cloudStatus.configured, cloudStatus.authenticated]);

  useEffect(() => {
    if (!cloudStatus.configured || !cloudStatus.authenticated) return;

    if (Platform.OS === 'web') {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      const onVis = () => {
        if (document.visibilityState === 'visible') {
          void pullCloudTripsQuietly();
        }
      };
      const onOnline = () => {
        void pullCloudTripsQuietly();
      };
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('online', onOnline);
      return () => {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('online', onOnline);
      };
    }

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void pullCloudTripsQuietly();
      }
    });
    return () => sub.remove();
  }, [cloudStatus.configured, cloudStatus.authenticated, pullCloudTripsQuietly]);

  const queueSpendAlert = useCallback((alert: PendingSpendAlert, showPrompt = true) => {
    setPendingSpends((prev) => [alert, ...prev.filter((p) => p.id !== alert.id)]);
    if (showPrompt) {
      setActiveSpendPrompt(alert);
    }
  }, []);

  useEffect(() => {
    return subscribeToSpendAlerts(activeTrip?.currency || 'USD', (alert) => {
      queueSpendAlert(alert, true);
    });
  }, [activeTrip?.currency, queueSpendAlert]);

  const syncTripBackground = useCallback(
    (trip: Trip) => {
      if (!cloudStatus.configured || !cloudStatus.authenticated) return;
      upsertTripToCloud(trip).then(({ trip: mergedTrip, error }) => {
        if (mergedTrip && !error) {
          setTrips((prev) =>
            prev.map((t) =>
              t.id === mergedTrip.id ? mergeTripSnapshots(t, mergedTrip) : t
            )
          );
        }
        setCloudStatus((prev) => ({
          ...prev,
          lastSyncedAt: error ? prev.lastSyncedAt : new Date().toISOString(),
          syncError: error,
        }));
      });
    },
    [cloudStatus.configured, cloudStatus.authenticated]
  );

  const buildInitialMembers = useCallback((): Friend[] => {
    if (cloudStatus.authenticated && cloudStatus.userId) {
      return [
        {
          id: 'u-you',
          name: getFirstName(cloudStatus.userName, cloudStatus.userEmail),
          avatarEmoji: '🧭',
          color: MEMBER_PALETTE[0],
          email: cloudStatus.userEmail ?? undefined,
          userId: cloudStatus.userId,
          avatarUrl: cloudStatus.userAvatarUrl ?? undefined,
        },
      ];
    }
    return [{ ...DEFAULT_USER }];
  }, [
    cloudStatus.authenticated,
    cloudStatus.userId,
    cloudStatus.userName,
    cloudStatus.userEmail,
    cloudStatus.userAvatarUrl,
  ]);

  const selectTrip = useCallback((tripId: string) => {
    setActiveTripId(tripId);
    setFocusedStopIndex(0);
  }, []);

  const createTrip = useCallback(
    (input: {
      name: string;
      destinationSummary: string;
      currency?: string;
      stops?: Omit<ItineraryStop, 'id'>[];
    }): Trip => {
      const now = new Date();
      const end = new Date(now.getTime() + 5 * 86400000);
      const members = buildInitialMembers();
      const newTrip: Trip = {
        id: makeId('trip'),
        name: input.name.trim() || 'New Trip',
        destinationSummary: input.destinationSummary.trim() || 'Group Trip',
        startDate: now.toISOString().slice(0, 10),
        endDate: end.toISOString().slice(0, 10),
        currency: input.currency || activeTrip?.currency || 'USD',
        inviteCode: makeInviteCode(),
        ownerUserId:
          cloudStatus.authenticated && cloudStatus.userId ? cloudStatus.userId : undefined,
        ownerMemberId: members[0].id,
        members,
        stops: (input.stops ?? []).map((s) => ({ ...s, id: makeId('stop') })),
        expenses: [],
        settlements: [],
        updatedAt: new Date().toISOString(),
      };
      setTrips((prev) => [newTrip, ...prev]);
      setActiveTripId(newTrip.id);
      setSettings((prev) => ({ ...prev, currentUserId: members[0].id }));
      setFocusedStopIndex(0);
      syncTripBackground(newTrip);
      return newTrip;
    },
    [
      activeTrip?.currency,
      buildInitialMembers,
      cloudStatus.authenticated,
      cloudStatus.userId,
      syncTripBackground,
    ]
  );

  const removeTripLocally = useCallback((tripId: string) => {
    setTrips((prev) => {
      const remaining = prev.filter((t) => t.id !== tripId);
      setActiveTripId((curr) => (curr === tripId ? remaining[0]?.id ?? '' : curr));
      return remaining;
    });
    setFocusedStopIndex(0);
  }, []);

  const leaveTrip = useCallback(
    async (tripId?: string): Promise<string | null> => {
      const targetId = tripId || activeTrip?.id;
      if (!targetId) return 'No trip selected.';
      const target = tripsRef.current.find((t) => t.id === targetId);
      if (!target) return 'Trip not found.';
      if (checkIsTripOwner(target, cloudStatus.userId, settings.currentUserId)) {
        return 'Hosts cannot leave their own trip. Delete the trip instead.';
      }

      const emailLower = cloudStatus.userEmail?.trim().toLowerCase() ?? '';
      const removedIds: string[] = [];
      const remainingMembers = target.members.filter((m) => {
        const isMe =
          (cloudStatus.userId && m.userId === cloudStatus.userId) ||
          (emailLower && m.email && m.email.toLowerCase() === emailLower) ||
          m.id === settings.currentUserId;
        if (isMe) {
          removedIds.push(m.id);
          return false;
        }
        return true;
      });

      const updatedTrip: Trip = {
        ...target,
        members: remainingMembers,
        deletedMemberIds: Array.from(
          new Set([...(target.deletedMemberIds ?? []), ...removedIds])
        ).slice(-200),
        updatedAt: new Date().toISOString(),
      };

      if (cloudStatus.configured && cloudStatus.authenticated) {
        const { error } = await leaveTripCloud(updatedTrip);
        if (error) return error;
      }

      removeTripLocally(targetId);
      return null;
    },
    [
      activeTrip?.id,
      cloudStatus.userId,
      cloudStatus.userEmail,
      cloudStatus.configured,
      cloudStatus.authenticated,
      settings.currentUserId,
      removeTripLocally,
    ]
  );

  const deleteTrip = useCallback(
    async (tripId?: string): Promise<string | null> => {
      const targetId = tripId || activeTrip?.id;
      if (!targetId) return 'No trip selected.';
      const target = tripsRef.current.find((t) => t.id === targetId);
      if (!target) return 'Trip not found.';
      if (!checkIsTripOwner(target, cloudStatus.userId, settings.currentUserId)) {
        return 'Only the trip host can delete this trip.';
      }

      if (cloudStatus.configured && cloudStatus.authenticated) {
        const { error } = await deleteTripCloud(targetId);
        if (error) return error;
      }

      removeTripLocally(targetId);
      return null;
    },
    [
      activeTrip?.id,
      cloudStatus.userId,
      cloudStatus.configured,
      cloudStatus.authenticated,
      settings.currentUserId,
      removeTripLocally,
    ]
  );

  const mutateActiveTrip = useCallback(
    (updater: (trip: Trip) => Trip) => {
      if (!activeTrip) return;
      const targetId = activeTrip.id;
      setTrips((prev) =>
        prev.map((t) => {
          if (t.id !== targetId) return t;
          const next: Trip = {
            ...updater(t),
            updatedAt: new Date().toISOString(),
          };
          syncTripBackground(next);
          return next;
        })
      );
    },
    [activeTrip, syncTripBackground]
  );

  const addStop = useCallback(
    (stop: Omit<ItineraryStop, 'id'>) => {
      if (!activeTrip) {
        createTrip({
          name: stop.placeName || 'New Trip',
          destinationSummary: stop.country || stop.placeName || 'Group Trip',
          stops: [stop],
        });
        return;
      }
      mutateActiveTrip((trip) => ({
        ...trip,
        stops: [...trip.stops, { ...stop, id: makeId('stop') }],
      }));
    },
    [activeTrip, createTrip, mutateActiveTrip]
  );

  const updateStop = useCallback(
    (stopId: string, patch: Partial<Omit<ItineraryStop, 'id'>>) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        stops: trip.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s)),
      }));
    },
    [mutateActiveTrip]
  );

  const removeStop = useCallback(
    (stopId: string) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        stops: trip.stops.filter((s) => s.id !== stopId),
        deletedStopIds: Array.from(new Set([...(trip.deletedStopIds ?? []), stopId])).slice(-200),
      }));
      setFocusedStopIndex(0);
    },
    [mutateActiveTrip]
  );

  const replaceItinerary = useCallback(
    (
      stops: Omit<ItineraryStop, 'id'>[],
      meta?: { tripName?: string; destinationSummary?: string }
    ) => {
      if (!activeTrip) {
        createTrip({
          name: meta?.tripName?.trim() || stops[0]?.placeName || 'My Trip',
          destinationSummary:
            meta?.destinationSummary?.trim() ||
            stops[0]?.country ||
            `${stops.length} stops`,
          stops,
        });
        return;
      }
      mutateActiveTrip((trip) => ({
        ...trip,
        name: meta?.tripName?.trim() || trip.name,
        destinationSummary:
          meta?.destinationSummary?.trim() || `${stops.length} stops`,
        stops: stops.map((s) => ({ ...s, id: makeId('stop') })),
        itineraryVersion: (trip.itineraryVersion ?? 0) + 1,
      }));
      setFocusedStopIndex(0);
    },
    [activeTrip, createTrip, mutateActiveTrip]
  );

  const appendStops = useCallback(
    (stops: Omit<ItineraryStop, 'id'>[]) => {
      if (!activeTrip) {
        createTrip({
          name: stops[0]?.placeName || 'My Trip',
          destinationSummary: stops[0]?.country || `${stops.length} stops`,
          stops,
        });
        return;
      }
      mutateActiveTrip((trip) => ({
        ...trip,
        stops: [...trip.stops, ...stops.map((s) => ({ ...s, id: makeId('stop') }))],
      }));
    },
    [activeTrip, createTrip, mutateActiveTrip]
  );

  const addExpense = useCallback(
    (
      expenseInput: Omit<Expense, 'id' | 'tripId'>,
      receiptUpload?: { uri?: string; base64?: string | null; mimeType?: string }
    ): Expense => {
      let targetTrip = activeTrip;
      if (!targetTrip) {
        targetTrip = createTrip({
          name: 'My Trip',
          destinationSummary: 'Group Expenses',
          currency: expenseInput.currency || 'USD',
        });
      }

      const expenseId = makeId('exp');
      const tripId = targetTrip.id;
      const expense: Expense = {
        ...expenseInput,
        id: expenseId,
        tripId,
      };

      setTrips((prev) =>
        prev.map((t) => {
          if (t.id !== tripId) return t;
          const next: Trip = {
            ...t,
            expenses: [expense, ...t.expenses],
            updatedAt: new Date().toISOString(),
          };
          syncTripBackground(next);
          return next;
        })
      );

      const uploadUri = receiptUpload?.uri || expenseInput.receiptUri;
      if (
        cloudStatus.configured &&
        cloudStatus.authenticated &&
        (receiptUpload?.base64 || uploadUri) &&
        !expenseInput.receiptStoragePath
      ) {
        uploadReceiptPhoto({
          tripId,
          expenseId,
          uri: uploadUri,
          base64: receiptUpload?.base64,
          mimeType: receiptUpload?.mimeType,
        }).then(({ path, error }) => {
          if (error) {
            setCloudStatus((prev) => ({
              ...prev,
              syncError: `Receipt upload failed: ${error}`,
            }));
          }
          if (!path) return;
          setTrips((prev) =>
            prev.map((t) => {
              if (t.id !== tripId) return t;
              const nextTrip: Trip = {
                ...t,
                expenses: t.expenses.map((e) =>
                  e.id === expenseId ? { ...e, receiptStoragePath: path } : e
                ),
                updatedAt: new Date().toISOString(),
              };
              syncTripBackground(nextTrip);
              return nextTrip;
            })
          );
        });
      }

      return expense;
    },
    [
      activeTrip,
      createTrip,
      cloudStatus.configured,
      cloudStatus.authenticated,
      syncTripBackground,
    ]
  );

  const updateExpense = useCallback(
    (
      expenseId: string,
      patch: Partial<Omit<Expense, 'id' | 'tripId'>>,
      receiptUpload?: { uri?: string; base64?: string | null; mimeType?: string }
    ) => {
      if (!activeTrip) return;
      const tripId = activeTrip.id;
      mutateActiveTrip((trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId ? { ...e, ...patch } : e
        ),
      }));

      if (
        cloudStatus.configured &&
        cloudStatus.authenticated &&
        (receiptUpload?.base64 || receiptUpload?.uri)
      ) {
        uploadReceiptPhoto({
          tripId,
          expenseId,
          uri: receiptUpload.uri,
          base64: receiptUpload.base64,
          mimeType: receiptUpload.mimeType,
        }).then(({ path, error }) => {
          if (error) {
            setCloudStatus((prev) => ({
              ...prev,
              syncError: `Receipt upload failed: ${error}`,
            }));
          }
          if (!path) return;
          setTrips((prev) =>
            prev.map((t) => {
              if (t.id !== tripId) return t;
              const nextTrip: Trip = {
                ...t,
                expenses: t.expenses.map((e) =>
                  e.id === expenseId ? { ...e, receiptStoragePath: path } : e
                ),
                updatedAt: new Date().toISOString(),
              };
              syncTripBackground(nextTrip);
              return nextTrip;
            })
          );
        });
      }
    },
    [
      activeTrip,
      cloudStatus.configured,
      cloudStatus.authenticated,
      mutateActiveTrip,
      syncTripBackground,
    ]
  );

  const removeExpense = useCallback(
    (expenseId: string) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        expenses: trip.expenses.filter((e) => e.id !== expenseId),
        deletedExpenseIds: Array.from(
          new Set([...(trip.deletedExpenseIds ?? []), expenseId])
        ).slice(-200),
      }));
    },
    [mutateActiveTrip]
  );

  const recordSettlement = useCallback(
    (fromId: string, toId: string, amount: number) => {
      if (!activeTrip) return;
      const record: SettlementRecord = {
        id: makeId('settle'),
        tripId: activeTrip.id,
        fromId,
        toId,
        amount,
        currency: activeTrip.currency,
        settledAt: new Date().toISOString(),
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        settlements: [record, ...trip.settlements],
      }));
    },
    [activeTrip, mutateActiveTrip]
  );

  const addFriend = useCallback(
    (name: string, avatarEmoji = '🎒') => {
      const trimmed = name.trim();
      if (!trimmed || !activeTrip) return;
      mutateActiveTrip((trip) => {
        const friend: Friend = {
          id: makeId('u'),
          name: trimmed,
          avatarEmoji,
          color: MEMBER_PALETTE[trip.members.length % MEMBER_PALETTE.length],
        };
        return {
          ...trip,
          members: [...trip.members, friend],
        };
      });
    },
    [activeTrip, mutateActiveTrip]
  );

  const removeFriend = useCallback(
    (friendId: string) => {
      if (!isTripOwner) return;
      mutateActiveTrip((trip) => {
        if (trip.members.length <= 1) return trip;
        const target = trip.members.find((m) => m.id === friendId);
        if (!target) return trip;
        const isTargetOwner =
          (trip.ownerUserId && target.userId === trip.ownerUserId) ||
          (trip.ownerMemberId && target.id === trip.ownerMemberId);
        if (isTargetOwner || target.id === settings.currentUserId) return trip;
        return {
          ...trip,
          members: trip.members.filter((m) => m.id !== friendId),
          deletedMemberIds: Array.from(
            new Set([...(trip.deletedMemberIds ?? []), friendId])
          ).slice(-200),
        };
      });
    },
    [isTripOwner, mutateActiveTrip, settings.currentUserId]
  );

  const patchMyAvatarAcrossTrips = useCallback(
    (avatarUrl: string | undefined, shouldSyncCloud: boolean) => {
      const now = new Date().toISOString();
      const targetUserId = cloudStatus.userId;
      const targetMemberId = settings.currentUserId;
      setTrips((prev) =>
        prev.map((trip) => {
          let changed = false;
          const nextMembers = trip.members.map((m) => {
            const isMatch =
              (targetUserId && m.userId === targetUserId) ||
              m.id === targetMemberId;
            if (!isMatch) return m;
            if (m.avatarUrl === avatarUrl) return m;
            changed = true;
            return { ...m, avatarUrl };
          });
          if (!changed) return trip;
          const updated: Trip = { ...trip, members: nextMembers, updatedAt: now };
          if (shouldSyncCloud) {
            syncTripBackground(updated);
          }
          return updated;
        })
      );
    },
    [cloudStatus.userId, settings.currentUserId, syncTripBackground]
  );

  const updateMyAvatar = useCallback(
    async (picked: {
      uri: string;
      base64?: string | null;
      mimeType?: string;
    }): Promise<string | null> => {
      // Instant local preview across the app
      setCloudStatus((prev) => ({ ...prev, userAvatarUrl: picked.uri }));
      patchMyAvatarAcrossTrips(picked.uri, false);

      if (!cloudStatus.configured || !cloudStatus.authenticated) {
        return null;
      }

      const { url, error } = await uploadProfileAvatar({
        uri: picked.uri,
        base64: picked.base64,
        mimeType: picked.mimeType,
      });

      if (error || !url) {
        return error ?? 'Could not upload profile photo.';
      }

      setCloudStatus((prev) => ({ ...prev, userAvatarUrl: url }));
      patchMyAvatarAcrossTrips(url, true);
      return null;
    },
    [cloudStatus.configured, cloudStatus.authenticated, patchMyAvatarAcrossTrips]
  );

  const removeMyAvatar = useCallback(async () => {
    setCloudStatus((prev) => ({ ...prev, userAvatarUrl: null }));
    patchMyAvatarAcrossTrips(undefined, cloudStatus.configured && cloudStatus.authenticated);
    if (cloudStatus.configured && cloudStatus.authenticated) {
      await clearProfileAvatar().catch(() => {});
    }
  }, [cloudStatus.configured, cloudStatus.authenticated, patchMyAvatarAcrossTrips]);

  const appendChatMessage = useCallback((msg: ChatMessage) => {
    setChatMessages((prev) => [...prev, msg]);
  }, []);

  const markProposalApplied = useCallback((messageId: string) => {
    setChatMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.proposal
          ? { ...m, proposal: { ...m.proposal, applied: true } }
          : m
      )
    );
  }, []);

  const clearChat = useCallback(() => {
    setChatMessages(INITIAL_CHAT_MESSAGES);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const signInGoogle = useCallback(async () => {
    const res = await signInWithGoogle();
    if (res.error) return res.error;
    if (res.session?.user) {
      const info = extractUserDisplay(res.session.user);
      setCloudStatus((prev) => ({
        ...prev,
        authenticated: true,
        ...info,
        syncError: null,
      }));
    }
    return null;
  }, []);

  const signInCloud = useCallback(async (email: string, password: string) => {
    const res = await signInWithEmail(email, password);
    if (res.error) return res.error;
    const info = extractUserDisplay(res.session?.user);
    setCloudStatus((prev) => ({
      ...prev,
      authenticated: true,
      ...info,
      userEmail: info.userEmail ?? email,
      syncError: null,
    }));
    return null;
  }, []);

  const signUpCloud = useCallback(
    async (email: string, password: string, displayName: string) => {
      const res = await signUpWithEmail(email, password, displayName);
      if (res.error) return res.error;
      const info = extractUserDisplay(res.session?.user);
      setCloudStatus((prev) => ({
        ...prev,
        authenticated: Boolean(res.session),
        ...info,
        userEmail: info.userEmail ?? email,
        syncError: null,
      }));
      return null;
    },
    []
  );

  const signOut = useCallback(async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    let syncFailed = false;

    try {
      // 1. Flush EVERY local trip to Supabase before revoking the session
      if (cloudStatus.configured && cloudStatus.authenticated) {
        const currentTrips = tripsRef.current;
        if (currentTrips.length > 0) {
          const results = await Promise.allSettled(
            currentTrips.map((t) => upsertTripToCloud(t))
          );
          syncFailed = results.some(
            (r) => r.status === 'rejected' || Boolean(r.value.error)
          );
        }
      }

      // 2. Sign out of Supabase & clear receipt signed URL cache
      await signOutCloud();

      // 3. Clear all local trips, chat history, pending spends & AsyncStorage
      await clearLocalUserData();

      // 4. Reset auth state and show confirmation on the Sign-In screen
      setSignedOutNotice(
        syncFailed
          ? 'Signed out. Some local changes could not reach the cloud while offline.'
          : 'Everything synced to cloud and cleared from this device.'
      );
      setCloudStatus((prev) => ({
        ...prev,
        authenticated: false,
        userId: null,
        userEmail: null,
        userName: null,
        userAvatarUrl: null,
        lastSyncedAt: null,
        syncError: null,
      }));
    } finally {
      setIsSigningOut(false);
    }
  }, [
    isSigningOut,
    cloudStatus.configured,
    cloudStatus.authenticated,
    clearLocalUserData,
  ]);

  const deleteAccount = useCallback(async (): Promise<string | null> => {
    if (isDeletingAccount) return null;
    setIsDeletingAccount(true);
    try {
      if (cloudStatus.configured && cloudStatus.authenticated) {
        const { error } = await deleteAccountCloud();
        if (error) return error;
      }

      await signOutCloud().catch(() => {});
      await clearLocalUserData();
      setSignedOutNotice('Your account and hosted trips have been permanently deleted.');
      setCloudStatus((prev) => ({
        ...prev,
        authenticated: false,
        userId: null,
        userEmail: null,
        userName: null,
        userAvatarUrl: null,
        lastSyncedAt: null,
        syncError: null,
      }));
      return null;
    } finally {
      setIsDeletingAccount(false);
    }
  }, [
    isDeletingAccount,
    cloudStatus.configured,
    cloudStatus.authenticated,
    clearLocalUserData,
  ]);

  const syncNow = useCallback(async () => {
    if (!cloudStatus.configured || !cloudStatus.authenticated) return;
    let pushErr: string | null = null;
    const currentTrips = tripsRef.current;
    if (currentTrips.length > 0) {
      const results = await Promise.all(
        currentTrips.map((t) => upsertTripToCloud(t))
      );
      pushErr = results.find((r) => r.error)?.error ?? null;
    }
    const { trips: remoteTrips, error: pullErr } = await fetchCloudTrips();
    const error = pushErr || pullErr;
    if (!pullErr && remoteTrips.length > 0) {
      setTrips((local) => {
        const merged = new Map<string, Trip>();
        for (const t of local) merged.set(t.id, t);
        for (const rt of remoteTrips) {
          const existing = merged.get(rt.id);
          merged.set(rt.id, existing ? mergeTripSnapshots(existing, rt) : rt);
        }
        const next = Array.from(merged.values());
        if (next.length > 0) {
          setActiveTripId((curr) =>
            curr && next.some((t) => t.id === curr) ? curr : next[0].id
          );
        }
        return next;
      });
    }
    setCloudStatus((prev) => ({
      ...prev,
      lastSyncedAt: error ? prev.lastSyncedAt : new Date().toISOString(),
      syncError: error,
    }));
  }, [activeTrip, cloudStatus.configured, cloudStatus.authenticated]);

  const joinTripByCode = useCallback(
    async (code: string) => {
      const { trip, error } = await fetchTripByInviteCode(code);
      if (error || !trip) return error ?? 'Trip not found.';

      let finalTrip = trip;
      if (cloudStatus.authenticated && cloudStatus.userId) {
        const linked = linkSignedInUserToTrip(trip, {
          userId: cloudStatus.userId,
          userEmail: cloudStatus.userEmail,
          userName: cloudStatus.userName,
          userAvatarUrl: cloudStatus.userAvatarUrl,
        });
        if (linked.changed) {
          finalTrip = {
            ...linked.trip,
            updatedAt: new Date().toISOString(),
          };
          upsertTripToCloud(finalTrip).catch(() => {});
        }
        setSettings((prev) => ({ ...prev, currentUserId: linked.memberId }));
      }

      setTrips((prev) => {
        const exists = prev.some((t) => t.id === finalTrip.id);
        return exists
          ? prev.map((t) => (t.id === finalTrip.id ? finalTrip : t))
          : [finalTrip, ...prev];
      });
      setActiveTripId(finalTrip.id);
      setFocusedStopIndex(0);
      return null;
    },
    [
      cloudStatus.authenticated,
      cloudStatus.userId,
      cloudStatus.userEmail,
      cloudStatus.userName,
      cloudStatus.userAvatarUrl,
    ]
  );

  const launchAnimatedJourney = useCallback(() => {
    setFocusedStopIndex(0);
    setActiveTab('journey');
    setAutoPlayTrigger((n) => n + 1);
  }, []);

  const openSpendPrompt = useCallback((alert: PendingSpendAlert) => {
    setActiveSpendPrompt(alert);
  }, []);

  const dismissSpendPrompt = useCallback((alertId: string, dropFromPending: boolean) => {
    setActiveSpendPrompt(null);
    if (dropFromPending) {
      setPendingSpends((prev) => prev.filter((p) => p.id !== alertId));
    }
  }, []);

  const acceptSpendAlert = useCallback(
    (
      alertId: string,
      payload: {
        title: string;
        amount: number;
        currency: string;
        category: ExpenseCategory;
        paidById: string;
        splitBetweenIds: string[];
      }
    ) => {
      const found = pendingSpends.find((p) => p.id === alertId);
      addExpense({
        title: payload.title,
        merchant: found?.merchant || payload.title,
        amount: payload.amount,
        currency: payload.currency,
        category: payload.category,
        paidById: payload.paidById,
        splitBetweenIds: payload.splitBetweenIds,
        date: new Date().toISOString().slice(0, 10),
        notes: found ? `Detected via ${found.sourceApp}` : undefined,
        source: 'notification',
      });
      setPendingSpends((prev) => prev.filter((p) => p.id !== alertId));
      setActiveSpendPrompt(null);
    },
    [pendingSpends, addExpense]
  );

  const value = useMemo<AppContextValue>(
    () => ({
      isHydrated,
      activeTab,
      setActiveTab,
      trips,
      activeTrip,
      isTripOwner,
      canDeleteTrip,
      selectTrip,
      createTrip,
      leaveTrip,
      deleteTrip,
      addStop,
      updateStop,
      removeStop,
      replaceItinerary,
      appendStops,
      addExpense,
      updateExpense,
      removeExpense,
      recordSettlement,
      addFriend,
      removeFriend,
      updateMyAvatar,
      removeMyAvatar,
      chatMessages,
      appendChatMessage,
      markProposalApplied,
      clearChat,
      settings,
      updateSettings,
      cloudStatus,
      isSigningOut,
      isDeletingAccount,
      signedOutNotice,
      signInGoogle,
      signInCloud,
      signUpCloud,
      signOut,
      deleteAccount,
      syncNow,
      joinTripByCode,
      focusedStopIndex,
      setFocusedStopIndex,
      autoPlayTrigger,
      launchAnimatedJourney,
      pendingAiIntent,
      setPendingAiIntent,
      pendingSpends,
      activeSpendPrompt,
      openSpendPrompt,
      queueSpendAlert,
      dismissSpendPrompt,
      acceptSpendAlert,
    }),
    [
      isHydrated,
      activeTab,
      trips,
      activeTrip,
      isTripOwner,
      canDeleteTrip,
      selectTrip,
      createTrip,
      leaveTrip,
      deleteTrip,
      addStop,
      updateStop,
      removeStop,
      replaceItinerary,
      appendStops,
      addExpense,
      updateExpense,
      removeExpense,
      recordSettlement,
      addFriend,
      removeFriend,
      updateMyAvatar,
      removeMyAvatar,
      chatMessages,
      appendChatMessage,
      markProposalApplied,
      clearChat,
      settings,
      updateSettings,
      cloudStatus,
      isSigningOut,
      isDeletingAccount,
      signedOutNotice,
      signInGoogle,
      signInCloud,
      signUpCloud,
      signOut,
      deleteAccount,
      syncNow,
      joinTripByCode,
      focusedStopIndex,
      autoPlayTrigger,
      launchAnimatedJourney,
      pendingAiIntent,
      pendingSpends,
      activeSpendPrompt,
      openSpendPrompt,
      queueSpendAlert,
      dismissSpendPrompt,
      acceptSpendAlert,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
