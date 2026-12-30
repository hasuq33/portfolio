"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useUser, type CurrentUser } from "@/context/UserContext";
import {
  addDiscussGroupMembers,
  buildDiscussSocketUrl,
  createDiscussClientMessageId,
  createDirectConversation,
  createGroupConversation,
  DiscussApiError,
  getDiscussContext,
  getDiscussConversations,
  getDiscussEligibleUsers,
  getDiscussMessageContext,
  getDiscussMessages,
  markDiscussConversationRead,
  removeDiscussGroupMember,
  sendDiscussMessage,
  setDiscussPreferences,
  snapshotDiscussMessages,
  type DiscussCompany,
  type DiscussContextInfo,
  type DiscussConversation,
  type DiscussMember,
  type DiscussMessage,
  type DiscussPreferences,
  type DiscussReplyPreview,
  type DiscussUser,
} from "@/lib/discuss";
import {
  conversationUnreadCount,
  encodeDiscussCursor,
  formatMessageExcerpt,
  formatMessagePreview,
  hasReadThrough,
  mergeMessageList,
} from "@/lib/discuss-format";

export type DiscussConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting";

export type DiscussToastTone = "info" | "success" | "error";

export interface DiscussToast {
  id: number;
  message: string;
  tone: DiscussToastTone;
}

export interface UiMessage extends DiscussMessage {
  senderId: string;
  pending?: boolean;
  failed?: boolean;
  error?: string;
}

export interface ConversationMessagesState {
  items: UiMessage[];
  hasMore: boolean;
  nextCursor: string | null;
  hasNewer: boolean;
  initialized: boolean;
  loading: boolean;
  loadingOlder: boolean;
  error: string | null;
}

type MessagesMap = Record<string, ConversationMessagesState>;
type TypingEntry = { name: string; expiresAt: number };
type TypingMap = Record<string, Record<string, TypingEntry>>;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface SocketEnvelope {
  event?: string;
  data?: unknown;
  requestId?: string;
  statusCode?: number;
  message?: string;
}

interface DiscussContextValue {
  loadingContext: boolean;
  available: boolean;
  contextError: string | null;
  retryContext: () => void;
  companies: DiscussCompany[];
  companyId: string | null;
  switchCompany: (companyId: string) => void;
  connectionState: DiscussConnectionState;
  conversations: DiscussConversation[];
  conversationsLoading: boolean;
  conversationsLoaded: boolean;
  conversationsError: string | null;
  refreshConversations: (silent?: boolean) => Promise<void>;
  selectedConversationId: string | null;
  selectedConversation: DiscussConversation | null;
  selectConversation: (conversationId: string | null, messageId?: string) => void;
  updatePreferences: (id: string, changes: Partial<Pick<DiscussPreferences, "isMuted" | "isPinned" | "markedUnread">>) => Promise<boolean>;
  starredVersion: number;
  invalidateStars: () => void;
  messagesByConversation: MessagesMap;
  loadOlderMessages: (conversationId: string) => Promise<void>;
  reloadLatestMessages: (conversationId: string) => Promise<void>;
  jumpToMessage: (conversationId: string, messageId: string) => Promise<void>;
  highlightMessageId: string | null;
  onViewedLatest: (conversationId: string) => void;
  setAtBottom: (conversationId: string, atBottom: boolean) => void;
  getDraft: (conversationId: string) => string;
  setDraft: (conversationId: string, content: string) => void;
  reconcileMessages: (company: string, conversationId: string, records: DiscussMessage[]) => void;
  sendMessage: (
    conversationId: string,
    content: string,
    replyTo?: DiscussReplyPreview | null,
  ) => Promise<boolean>;
  retryMessage: (conversationId: string, localId: string) => Promise<void>;
  notifyTyping: (conversationId: string) => void;
  stopTyping: (conversationId: string) => void;
  typingByConversation: TypingMap;
  presenceByUser: Record<string, boolean>;
  upsertConversation: (conversation: DiscussConversation) => void;
  createDirect: (participantId: string) => Promise<DiscussConversation>;
  createGroup: (input: {
    name: string;
    description?: string;
    memberIds: string[];
  }) => Promise<DiscussConversation>;
  searchEligibleUsers: (
    query: string,
    includeExisting?: boolean,
  ) => Promise<DiscussUser[]>;
  refreshSelectedConversation: () => Promise<void>;
  addMembers: (userIds: string[]) => Promise<void>;
  removeMember: (userId: string) => Promise<void>;
  toast: DiscussToast | null;
  notify: (message: string, tone?: DiscussToastTone) => void;
  dismissToast: () => void;
  unreadTotal: number;
  unreadConversations: DiscussConversation[];
  currentUserId: string | null;
}

const DiscussContext = createContext<DiscussContextValue | null>(null);

const COMPANY_STORAGE_KEY = "discuss:companyId";
const MESSAGE_PAGE_SIZE = 30;
const SOCKET_MESSAGE_TIMEOUT_MS = 10_000;
const READ_REQUEST_TIMEOUT_MS = 8_000;

function emptyMessagesState(): ConversationMessagesState {
  return {
    items: [],
    hasMore: false,
    nextCursor: null,
    hasNewer: false,
    initialized: false,
    loading: false,
    loadingOlder: false,
    error: null,
  };
}

function toUiMessage(message: DiscussMessage): UiMessage {
  return { ...message, senderId: message.sender?.id ?? "" };
}

function sortConversations(
  conversations: DiscussConversation[],
): DiscussConversation[] {
  return [...conversations].sort((left, right) => {
    const leftTime = new Date(
      left.lastMessageAt ?? left.updatedAt ?? left.createdAt,
    ).getTime();
    const rightTime = new Date(
      right.lastMessageAt ?? right.updatedAt ?? right.createdAt,
    ).getTime();
    if (leftTime !== rightTime) return rightTime - leftTime;
    return right.id.localeCompare(left.id);
  });
}

function readStoredCompany(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(COMPANY_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeCompany(companyId: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (companyId) {
      window.sessionStorage.setItem(COMPANY_STORAGE_KEY, companyId);
    } else {
      window.sessionStorage.removeItem(COMPANY_STORAGE_KEY);
    }
  } catch {
    // Storage may be unavailable in private browsing; selection stays in memory.
  }
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof DiscussApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function DiscussProvider({ children }: { children: React.ReactNode }) {
  const { user, loading: userLoading } = useUser();
  const userRef = useRef<CurrentUser | null>(user);
  userRef.current = user;

  const userId = user?._id ?? null;
  const accountType = user?.accountType ?? "internal";

  const [contextInfo, setContextInfo] = useState<DiscussContextInfo>({
    available: false,
    companies: [],
    defaultCompanyId: null,
  });
  const [loadingContext, setLoadingContext] = useState(true);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextRetry, setContextRetry] = useState(0);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const companyIdRef = useRef<string | null>(null);
  companyIdRef.current = companyId;

  const [connectionState, setConnectionState] =
    useState<DiscussConnectionState>("idle");
  const connectionStateRef = useRef<DiscussConnectionState>("idle");
  connectionStateRef.current = connectionState;
  const socketRef = useRef<WebSocket | null>(null);
  const pendingRequestsRef = useRef(new Map<string, PendingRequest>());
  const requestCounterRef = useRef(0);
  const eventHandlerRef = useRef<(envelope: SocketEnvelope) => void>(
    () => undefined,
  );
  const requestedReadRef = useRef(new Map<string, string>());

  const [conversations, setConversations] = useState<DiscussConversation[]>([]);
  const conversationsRef = useRef<DiscussConversation[]>([]);
  const conversationsCompanyRef = useRef<string | null>(null);
  const locallyCreatedRef = useRef(new Map<string, number>());
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [conversationsLoaded, setConversationsLoaded] = useState(false);
  const [conversationsError, setConversationsError] = useState<string | null>(
    null,
  );

  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null);
  const selectedIdRef = useRef<string | null>(null);
  const joinedConversationRef = useRef<string | null>(null);

  const [messagesByConversation, setMessagesByConversation] =
    useState<MessagesMap>({});
  const messagesRef = useRef<MessagesMap>({});
  const draftsRef = useRef(new Map<string, string>());
  const getDraft = useCallback(
    (id: string) => draftsRef.current.get(id) ?? "",
    [],
  );
  const setDraft = useCallback((id: string, content: string) => {
    if (!conversationsRef.current.some((conversation) => conversation.id === id)) return;
    if (content) draftsRef.current.set(id, content);
    else draftsRef.current.delete(id);
  }, []);
  const staleConversationIdsRef = useRef(new Set<string>());
  const atBottomRef = useRef<Record<string, boolean>>({});

  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(
    null,
  );
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [starredVersion, setStarredVersion] = useState(0);
  const invalidateStars = useCallback(() => setStarredVersion((value) => value + 1), []);
  const jumpToMessageRef = useRef<(id: string, messageId: string) => void>(() => undefined);

  const [typingByConversation, setTypingByConversation] = useState<TypingMap>(
    {},
  );
  const typingRef = useRef<TypingMap>({});
  const typingTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const typingSentRef = useRef(new Map<string, number>());
  const typingActiveRef = useRef(new Set<string>());

  const [presenceByUser, setPresenceByUser] = useState<Record<string, boolean>>(
    {},
  );

  const [toast, setToast] = useState<DiscussToast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestCountRef = useRef(0);
  const messageRefreshRef = useRef(new Map<string, number>());

  const commitConversations = useCallback(
    (updater: (previous: DiscussConversation[]) => DiscussConversation[]) => {
      const next = sortConversations(updater(conversationsRef.current));
      const authorized = new Set(next.map((item) => item.id));
      for (const id of draftsRef.current.keys()) {
        if (!authorized.has(id)) draftsRef.current.delete(id);
      }
      conversationsRef.current = next;
      setConversations(next);
    },
    [],
  );

  const commitMessages = useCallback(
    (
      conversationId: string,
      updater: (
        previous: ConversationMessagesState,
      ) => ConversationMessagesState,
    ) => {
      const previous =
        messagesRef.current[conversationId] ?? emptyMessagesState();
      const next = updater(previous);
      const updated = { ...messagesRef.current, [conversationId]: next };
      messagesRef.current = updated;
      setMessagesByConversation(updated);
    },
    [],
  );

  const commitSelected = useCallback((conversationId: string | null) => {
    selectedIdRef.current = conversationId;
    setSelectedConversationId(conversationId);
  }, []);

  const commitTyping = useCallback(
    (updater: (previous: TypingMap) => TypingMap) => {
      const next = updater(typingRef.current);
      typingRef.current = next;
      setTypingByConversation(next);
    },
    [],
  );

  const notify = useCallback(
    (message: string, tone: DiscussToastTone = "info") => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      const id = Date.now();
      setToast({ id, message, tone });
      toastTimerRef.current = setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
      }, 3800);
    },
    [],
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const clearAllTyping = useCallback(() => {
    for (const timer of typingTimersRef.current.values()) clearTimeout(timer);
    typingTimersRef.current.clear();
    typingActiveRef.current.clear();
    typingSentRef.current.clear();
    commitTyping(() => ({}));
  }, [commitTyping]);

  const rejectPendingRequests = useCallback((message: string) => {
    for (const pending of pendingRequestsRef.current.values()) {
      clearTimeout(pending.timer);
      pending.reject(new DiscussApiError(message, 0));
    }
    pendingRequestsRef.current.clear();
  }, []);

  const resetDiscussionState = useCallback(() => {
    draftsRef.current.clear();
    messageRefreshRef.current.clear();
    conversationsRef.current = [];
    setConversations([]);
    setConversationsError(null);
    setConversationsLoading(false);
    setConversationsLoaded(false);
    locallyCreatedRef.current.clear();
    messagesRef.current = {};
    setMessagesByConversation({});
    staleConversationIdsRef.current.clear();
    atBottomRef.current = {};
    commitSelected(null);
    joinedConversationRef.current = null;
    setHighlightMessageId(null);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    setPresenceByUser({});
    requestedReadRef.current.clear();
    clearAllTyping();
  }, [clearAllTyping, commitSelected]);

  // Load Discuss context (available companies) for the signed-in ERP user.
  useEffect(() => {
    if (userLoading) return;
    let cancelled = false;
    if (!userId || accountType === "portal" || !userRef.current) {
      setContextInfo({ available: false, companies: [], defaultCompanyId: null });
      setLoadingContext(false);
      setContextError(null);
      setCompanyId(null);
      resetDiscussionState();
      return;
    }
    setLoadingContext(true);
    setContextError(null);
    getDiscussContext()
      .then((info) => {
        if (cancelled) return;
        setContextInfo(info);
        if (!info.available || !info.companies.length) {
          setCompanyId(null);
          setConversationsError(null);
          return;
        }
        const currentAccessCompany = userRef.current?.access?.currentCompanyId;
        const availableIds = info.companies.map((company) => company.id);
        const stored = readStoredCompany();
        const initial =
          (currentAccessCompany && availableIds.includes(currentAccessCompany)
            ? currentAccessCompany
            : null) ??
          (stored && availableIds.includes(stored) ? stored : null) ??
          (info.defaultCompanyId &&
          availableIds.includes(info.defaultCompanyId)
            ? info.defaultCompanyId
            : null) ??
          availableIds[0] ??
          null;
        setCompanyId(initial);
        if (initial) storeCompany(initial);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setContextInfo({ available: false, companies: [], defaultCompanyId: null });
        setContextError(
          errorMessage(error, "Discuss could not be loaded. Please retry."),
        );
        setCompanyId(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingContext(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accountType, contextRetry, resetDiscussionState, userId, userLoading]);

  const retryContext = useCallback(() => {
    setContextRetry((value) => value + 1);
  }, []);

  const switchCompany = useCallback(
    (nextCompanyId: string) => {
      if (
        nextCompanyId === companyIdRef.current ||
        !contextInfo.companies.some((company) => company.id === nextCompanyId)
      ) {
        return;
      }
      storeCompany(nextCompanyId);
      resetDiscussionState();
      setCompanyId(nextCompanyId);
    },
    [contextInfo.companies, resetDiscussionState],
  );

  const upsertConversation = useCallback(
    (conversation: DiscussConversation) => {
      if (conversation.companyId !== companyIdRef.current) return;
      commitConversations((previous) => {
        const exists = previous.some((item) => item.id === conversation.id);
        if (exists) {
          return previous.map((item) =>
            item.id === conversation.id ? conversation : item,
          );
        }
        return [conversation, ...previous];
      });
    },
    [commitConversations],
  );

  const refreshSelectedConversation = useCallback(async () => {
    const company = companyIdRef.current;
    if (!company) return;
    const list = await getDiscussConversations(company);
    if (companyIdRef.current !== company) return;
    commitConversations(() => list);
  }, [commitConversations]);

  const handleConversationRemoved = useCallback(
    (removedId: string) => {
      locallyCreatedRef.current.delete(removedId);
      staleConversationIdsRef.current.delete(removedId);
      requestedReadRef.current.delete(removedId);
      delete atBottomRef.current[removedId];
      commitConversations((previous) =>
        previous.filter((conversation) => conversation.id !== removedId),
      );
      const nextMessages = { ...messagesRef.current };
      delete nextMessages[removedId];
      messagesRef.current = nextMessages;
      setMessagesByConversation(nextMessages);
      const keyPrefix = `${removedId}:`;
      for (const [key, timer] of typingTimersRef.current) {
        if (key.startsWith(keyPrefix)) {
          clearTimeout(timer);
          typingTimersRef.current.delete(key);
        }
      }
      commitTyping((previous) => {
        if (!previous[removedId]) return previous;
        const next = { ...previous };
        delete next[removedId];
        return next;
      });
      typingSentRef.current.delete(removedId);
      typingActiveRef.current.delete(removedId);
      if (selectedIdRef.current === removedId) {
        joinedConversationRef.current = null;
        commitSelected(null);
      }
    },
    [commitConversations, commitSelected, commitTyping],
  );

  const refreshConversations = useCallback(
    async (silent = false) => {
      const company = companyIdRef.current;
      if (!company || !userId) return;
      if (!silent) {
        setConversationsLoading(true);
        setConversationsError(null);
      }
      try {
        const list = await getDiscussConversations(company);
        if (companyIdRef.current !== company) return;
        const now = Date.now();
        const serverIds = new Set(list.map((conversation) => conversation.id));
        const preserved: DiscussConversation[] = [];
        for (const [id, createdAt] of locallyCreatedRef.current) {
          if (now - createdAt > 8000) {
            locallyCreatedRef.current.delete(id);
            continue;
          }
          if (!serverIds.has(id)) {
            const current = conversationsRef.current.find(
              (conversation) => conversation.id === id,
            );
            if (current) preserved.push(current);
          }
        }
        const merged = [...list, ...preserved];
        commitConversations(() => merged);
        conversationsCompanyRef.current = company;
        setConversationsError(null);
        setPresenceByUser((previous) => {
          const next = { ...previous };
          for (const conversation of merged) {
            for (const member of conversation.members) {
              next[member.id] = member.online;
            }
          }
          return next;
        });
        const selected = selectedIdRef.current;
        const visible = new Set(merged.map((item) => item.id));
        for (const id of new Set([...Object.keys(messagesRef.current), ...(selected ? [selected] : [])])) {
          if (!visible.has(id)) handleConversationRemoved(id);
        }
      } catch (error) {
        if (companyIdRef.current !== company) return;
        if (error instanceof DiscussApiError && (error.status === 401 || error.status === 403)) {
          resetDiscussionState();
          retryContext();
          return;
        }
        if (!silent) {
          setConversationsError(
            errorMessage(error, "Conversations could not be loaded."),
          );
        }
      } finally {
        if (companyIdRef.current === company) {
          if (!silent) setConversationsLoading(false);
          setConversationsLoaded(true);
        }
      }
    },
    [commitConversations, handleConversationRemoved, resetDiscussionState, retryContext, userId],
  );

  const loadConversationMessages = useCallback(
    async (
      conversationId: string,
      options: { preserveContext?: boolean } = {},
    ) => {
      const company = companyIdRef.current;
      if (!company) return;
      const existingState = messagesRef.current[conversationId];
      commitMessages(conversationId, (previous) => ({
        ...previous,
        loading: true,
        error: null,
      }));
      try {
        const page = await getDiscussMessages(company, conversationId, {
          limit: MESSAGE_PAGE_SIZE,
        });
        if (companyIdRef.current !== company || !conversationsRef.current.some((item) => item.id === conversationId)) return;
        const localPending = (
          messagesRef.current[conversationId]?.items ??
          existingState?.items ??
          []
        ).filter((item) => item.pending || item.failed);
        const serverMessages = page.messages.map(toUiMessage);
        const items = mergeMessageList(localPending, serverMessages);
        staleConversationIdsRef.current.delete(conversationId);
        commitMessages(conversationId, (previous) => ({
          ...previous,
          items,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          hasNewer: false,
          initialized: true,
          loading: false,
          loadingOlder: false,
          error: null,
        }));
      } catch (error) {
        if (companyIdRef.current !== company) return;
        commitMessages(conversationId, (previous) => ({
          ...previous,
          loading: false,
          error: errorMessage(error, "Messages could not be loaded."),
        }));
      }
    },
    [commitMessages],
  );
  const loadConversationMessagesRef = useRef(loadConversationMessages);
  loadConversationMessagesRef.current = loadConversationMessages;

  // Mutations must never look like newly received messages (no unread bump,
  // scroll-to-latest, or replacement of the current history window).
  const reconcileMessages = useCallback((company: string, conversationId: string, records: DiscussMessage[]) => {
    if (companyIdRef.current !== company || !conversationsRef.current.some((c) => c.id === conversationId)) return;
    const changes = new Map(records.map((record) => [record.id, record]));
    const state = messagesRef.current[conversationId];
    if (state?.initialized) {
      commitMessages(conversationId, (previous) => ({
        ...previous,
        items: previous.items.map((item) => {
          const changed = changes.get(item.id);
          const next = changed && (changed.revision ?? 0) >= (item.revision ?? 0)
            ? { ...item, ...changed, replyTo: changed.replyTo, senderId: changed.sender.id }
            : item;
          const original = next.replyTo ? changes.get(next.replyTo.id) : undefined;
          if (!original || !next.replyTo || next.replyTo.unavailable) return next;
          return {
            ...next,
            replyTo: original.isDeleted
              ? { id: original.id, unavailable: true }
              : { ...next.replyTo, excerpt: formatMessageExcerpt(original.content) },
          };
        }),
      }));
    }
    const last = conversationsRef.current.find((c) => c.id === conversationId)?.lastMessage;
    const changedLast = last && changes.get(last.id);
    if (changedLast) {
      commitConversations((items) => items.map((item) =>
        item.id === conversationId && item.lastMessage?.id === changedLast.id
          ? { ...item, lastMessage: { ...item.lastMessage, preview: changedLast.isDeleted
              ? "This message was deleted" : formatMessagePreview(changedLast.content) } }
          : item,
      ));
    }
  }, [commitConversations, commitMessages]);

  const refreshMessageSnapshots = useCallback(async (conversationId: string, ids: string[]) => {
    const company = companyIdRef.current;
    if (!company || !ids.length) return;
    for (let start = 0; start < ids.length; start += 100) {
      if (companyIdRef.current !== company) return;
      const batch = ids.slice(start, start + 100);
      const seq = ++requestCountRef.current;
      for (const id of batch) messageRefreshRef.current.set(id, seq);
      try {
        const records = await snapshotDiscussMessages(company, conversationId, batch);
        reconcileMessages(company, conversationId, records.filter(
          (record) => messageRefreshRef.current.get(record.id) === seq,
        ));
      } catch (error) {
        if (companyIdRef.current === company && error instanceof DiscussApiError &&
            (error.status === 403 || error.status === 404)) {
          handleConversationRemoved(conversationId);
        }
      } finally {
        for (const id of batch) {
          if (messageRefreshRef.current.get(id) === seq) messageRefreshRef.current.delete(id);
        }
      }
    }
  }, [handleConversationRemoved, reconcileMessages]);

  const syncConversationDelta = useCallback(
    async (conversationId: string) => {
      const company = companyIdRef.current;
      if (!company) return;
      const state = messagesRef.current[conversationId];
      if (!state || !state.initialized) {
        await loadConversationMessagesRef.current(conversationId);
        return;
      }
      if (state.hasNewer) {
        await loadConversationMessagesRef.current(conversationId);
        return;
      }
      const latest = [...state.items]
        .reverse()
        .find((item) => !item.pending && !item.failed && !item.id.startsWith("pending:"));
      if (!latest) {
        await loadConversationMessagesRef.current(conversationId);
        return;
      }
      const knownIds = [...new Set(state.items.flatMap((item) =>
        item.pending || item.failed ? [] : [item.id, ...(item.replyTo && !item.replyTo.unavailable ? [item.replyTo.id] : [])],
      ))];
      void refreshMessageSnapshots(conversationId, knownIds);
      try {
        let cursor = encodeDiscussCursor(latest);
        let incoming: UiMessage[] = [];
        let complete = false;
        for (let pageIndex = 0; pageIndex < 5; pageIndex += 1) {
          const page = await getDiscussMessages(company, conversationId, {
            after: cursor,
            limit: 100,
          });
          if (companyIdRef.current !== company) return;
          const mapped = page.messages.map(toUiMessage);
          incoming = mergeMessageList(incoming, mapped);
          if (!page.messages.length) {
            complete = true;
            break;
          }
          const last = page.messages[page.messages.length - 1];
          cursor = encodeDiscussCursor(last);
          if (!page.hasMore) {
            complete = true;
            break;
          }
        }
        if (!complete) {
          await loadConversationMessagesRef.current(conversationId);
          return;
        }
        staleConversationIdsRef.current.delete(conversationId);
        if (incoming.length) {
          commitMessages(conversationId, (previous) => ({
            ...previous,
            items: mergeMessageList(previous.items, incoming),
            error: null,
          }));
        }
      } catch {
        staleConversationIdsRef.current.add(conversationId);
      }
    },
    [commitMessages, refreshMessageSnapshots],
  );
  const syncConversationDeltaRef = useRef(syncConversationDelta);
  syncConversationDeltaRef.current = syncConversationDelta;

  const applyPreferences = useCallback((data: DiscussPreferences) => {
    const { conversationId, ...changes } = data;
    commitConversations((items) => items.map((item) =>
      item.id === conversationId && changes.preferencesVersion >= (item.preferencesVersion ?? 0)
        ? { ...item, ...changes }
        : item,
    ));
  }, [commitConversations]);

  const updatePreferences = useCallback(async (id: string, changes: Parameters<typeof setDiscussPreferences>[2]) => {
    const company = companyIdRef.current;
    if (!company) return false;
    try {
      const result = await setDiscussPreferences(company, id, changes);
      if (companyIdRef.current !== company) return false;
      applyPreferences(result);
      return true;
    } catch (error) {
      if (companyIdRef.current === company) notify(errorMessage(error, "Conversation preferences could not be saved."), "error");
      return false;
    }
  }, [applyPreferences, notify]);

  const selectConversation = useCallback(
    (conversationId: string | null, messageId?: string) => {
      const previous = selectedIdRef.current;
      if (previous === conversationId) {
        if (conversationId && messageId) jumpToMessageRef.current(conversationId, messageId);
        return;
      }
      if (previous) {
        const socket = socketRef.current;
        if (socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(
              JSON.stringify({
                event: "discuss:conversation:leave",
                payload: { conversationId: previous },
              }),
            );
          } catch {
            // Socket close handler cleans up subscriptions.
          }
        }
        if (typingActiveRef.current.has(previous)) {
          typingSentRef.current.delete(previous);
          typingActiveRef.current.delete(previous);
        }
      }
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      setHighlightMessageId(null);
      joinedConversationRef.current = null;
      commitSelected(conversationId);
      if (!conversationId) return;
      if (conversationsRef.current.find((item) => item.id === conversationId)?.markedUnread) {
        void updatePreferences(conversationId, { markedUnread: false });
      }

      const socket = socketRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(
            JSON.stringify({
              event: "discuss:conversation:join",
              payload: { conversationId },
            }),
          );
          joinedConversationRef.current = conversationId;
        } catch {
          // Ready/sweep events revalidate subscriptions.
        }
      }
      const state = messagesRef.current[conversationId];
      if (messageId) {
        jumpToMessageRef.current(conversationId, messageId);
        return;
      }
      if (!state?.initialized) {
        void loadConversationMessagesRef.current(conversationId);
      } else if (
        staleConversationIdsRef.current.has(conversationId) ||
        connectionStateRef.current !== "connected"
      ) {
        void syncConversationDeltaRef.current(conversationId);
      }
    },
    [commitSelected, updatePreferences],
  );
  const selectConversationRef = useRef(selectConversation);
  selectConversationRef.current = selectConversation;

  const loadOlderMessages = useCallback(
    async (conversationId: string) => {
      const company = companyIdRef.current;
      const state = messagesRef.current[conversationId];
      if (
        !company ||
        !state ||
        state.loading ||
        state.loadingOlder ||
        !state.hasMore ||
        !state.nextCursor
      ) {
        return;
      }
      const cursor = state.nextCursor;
      commitMessages(conversationId, (previous) => ({
        ...previous,
        loadingOlder: true,
      }));
      try {
        const page = await getDiscussMessages(company, conversationId, {
          before: cursor,
          limit: MESSAGE_PAGE_SIZE,
        });
        if (companyIdRef.current !== company) return;
        const older = page.messages.map(toUiMessage);
        commitMessages(conversationId, (previous) => ({
          ...previous,
          items: mergeMessageList(previous.items, older),
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          loadingOlder: false,
        }));
      } catch (error) {
        if (companyIdRef.current !== company) return;
        commitMessages(conversationId, (previous) => ({
          ...previous,
          loadingOlder: false,
        }));
        notify(errorMessage(error, "Older messages could not be loaded."), "error");
      }
    },
    [commitMessages, notify],
  );

  const reloadLatestMessages = useCallback(
    async (conversationId: string) => {
      await loadConversationMessagesRef.current(conversationId);
    },
    [],
  );

  const jumpToMessage = useCallback(
    async (conversationId: string, messageId: string) => {
      if (selectedIdRef.current !== conversationId) return;
      const state = messagesRef.current[conversationId];
      const flash = () => {
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        setHighlightMessageId(messageId);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightMessageId((current) =>
            current === messageId ? null : current,
          );
          highlightTimerRef.current = null;
        }, 3200);
      };
      if (state?.items.some((item) => item.id === messageId)) {
        flash();
        return;
      }
      const company = companyIdRef.current;
      if (!company) return;
      try {
        const page = await getDiscussMessageContext(
          company,
          conversationId,
          messageId,
        );
        if (companyIdRef.current !== company || selectedIdRef.current !== conversationId) return;
        const serverMessages = page.messages.map(toUiMessage);
        const localPending = (
          messagesRef.current[conversationId]?.items ?? []
        ).filter((item) => item.pending || item.failed);
        const items = mergeMessageList(localPending, serverMessages);
        staleConversationIdsRef.current.delete(conversationId);
        commitMessages(conversationId, (previous) => ({
          ...previous,
          items,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          hasNewer: page.hasNewer,
          initialized: true,
          loading: false,
          loadingOlder: false,
          error: null,
        }));
        flash();
      } catch {
        if (companyIdRef.current !== company || selectedIdRef.current !== conversationId) return;
        notify("The original message is no longer available.", "error");
        if (!messagesRef.current[conversationId]?.initialized) {
          void loadConversationMessagesRef.current(conversationId);
        }
      }
    },
    [commitMessages, notify],
  );
  jumpToMessageRef.current = jumpToMessage;

  const applyReadResult = useCallback(
    (result: {
      userId: string;
      conversationId: string;
      lastReadMessageId?: string;
      lastReadAt?: string;
      unreadCount?: number;
    }) => {
      commitConversations((previous) =>
        previous.map((conversation) => {
          if (conversation.id !== result.conversationId) return conversation;
          const previousMember = conversation.members.find(
            (member) => member.id === result.userId,
          );
          if (!result.lastReadMessageId) return conversation;
          const incomingCursor = result.lastReadMessageId;
          const previousCursor = previousMember?.lastReadMessageId;
          const shouldAdvance =
            !previousCursor || incomingCursor >= previousCursor;
          const members = shouldAdvance
            ? conversation.members.map((member) =>
                member.id === result.userId
                  ? {
                      ...member,
                      lastReadMessageId: incomingCursor,
                      lastReadAt: result.lastReadAt ?? member.lastReadAt,
                    }
                  : member,
              )
            : conversation.members;
          const applyUnread =
            result.userId === userId &&
            typeof result.unreadCount === "number" &&
            (shouldAdvance || incomingCursor === previousCursor);
          return {
            ...conversation,
            members,
            ...(applyUnread ? { unreadCount: result.unreadCount as number } : {}),
          };
        }),
      );
    },
    [commitConversations, userId],
  );

  const markConversationRead = useCallback(
    async (conversationId: string, messageId: string) => {
      const company = companyIdRef.current;
      if (!company) return;
      const conversation = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );
      if (!conversation) return;
      const currentMember = conversation.members.find(
        (member) => member.id === userId,
      );
      if (
        currentMember &&
        hasReadThrough(currentMember.lastReadMessageId, messageId)
      ) {
        return;
      }
      const requested = requestedReadRef.current.get(conversationId);
      if (requested && requested >= messageId) return;
      requestedReadRef.current.set(conversationId, messageId);
      const optimisticAt = new Date().toISOString();
      applyReadResult({
        conversationId,
        userId: userId ?? "",
        lastReadMessageId: messageId,
        lastReadAt: optimisticAt,
        unreadCount: 0,
      });
      const requestId = `read:${conversationId}:${++requestCountRef.current}`;
      try {
        const socket = socketRef.current;
        let result;
        if (socket && socket.readyState === WebSocket.OPEN) {
          result = await requestOverSocketRef.current(
            "discuss:message:read",
            { conversationId, messageId },
            requestId,
            READ_REQUEST_TIMEOUT_MS,
          );
        } else {
          result = await markDiscussConversationRead(
            company,
            conversationId,
            messageId,
          );
        }
        applyReadResult(result as Parameters<typeof applyReadResult>[0]);
      } catch {
        if (requestedReadRef.current.get(conversationId) === messageId) {
          requestedReadRef.current.delete(conversationId);
        }
        void refreshConversationsRef.current(true);
      }
    },
    [applyReadResult, userId],
  );
  const markConversationReadRef = useRef(markConversationRead);
  markConversationReadRef.current = markConversationRead;

  const triggerReadForConversation = useCallback(
    (conversationId: string) => {
      if (
        selectedIdRef.current !== conversationId ||
        typeof document === "undefined" ||
        window.location.pathname !== "/web/discuss" ||
        document.visibilityState !== "visible"
      ) {
        return;
      }
      const state = messagesRef.current[conversationId];
      if (!state?.initialized || state.hasNewer) return;
      const latest = [...state.items]
        .reverse()
        .find((item) => !item.pending && !item.failed && !item.id.startsWith("pending:"));
      if (!latest) return;
      void markConversationReadRef.current(conversationId, latest.id);
    },
    [],
  );

  const onViewedLatest = useCallback(
    (conversationId: string) => {
      atBottomRef.current[conversationId] = true;
      triggerReadForConversation(conversationId);
    },
    [triggerReadForConversation],
  );

  const setAtBottom = useCallback(
    (conversationId: string, atBottom: boolean) => {
      atBottomRef.current[conversationId] = atBottom;
      if (atBottom) triggerReadForConversation(conversationId);
    },
    [triggerReadForConversation],
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const selected = selectedIdRef.current;
      if (selected && atBottomRef.current[selected]) {
        triggerReadForConversation(selected);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [triggerReadForConversation]);

  const applyServerMessage = useCallback(
    (message: UiMessage) => {
      const conversationId = message.conversationId;
      const state = messagesRef.current[conversationId];
      const duplicate = state?.items.some((item) => item.id === message.id);
      if (state?.initialized && !state.hasNewer) {
        commitMessages(conversationId, (previous) => ({
          ...previous,
          items: mergeMessageList(previous.items, message),
          error: null,
        }));
      }
      const isOwn = message.sender.id === userId;
      const visibleAndAtBottom =
        selectedIdRef.current === conversationId &&
        atBottomRef.current[conversationId] &&
        typeof document !== "undefined" &&
        window.location.pathname === "/web/discuss" &&
        document.visibilityState === "visible" &&
        !messagesRef.current[conversationId]?.hasNewer;
      commitConversations((previous) =>
        previous.map((conversation) => {
          if (conversation.id !== conversationId) return conversation;
          if (duplicate || conversation.lastMessage?.id === message.id) return conversation;
          const previousLast = conversation.lastMessageAt
            ? new Date(conversation.lastMessageAt).getTime()
            : 0;
          const incomingTime = new Date(message.createdAt).getTime();
          const isNewer = incomingTime >= previousLast;
          return {
            ...conversation,
            ...(isNewer
              ? {
                  lastMessage: {
                    id: message.id,
                    senderId: message.senderId,
                    senderName: message.sender.name,
                    preview: formatMessagePreview(message.content, 160),
                    createdAt: message.createdAt,
                  },
                  lastMessageAt: message.createdAt,
                }
              : {}),
            unreadCount:
              isOwn || visibleAndAtBottom
                ? conversation.unreadCount
                : isNewer
                  ? conversation.unreadCount + 1
                  : conversation.unreadCount,
          };
        }),
      );
      if (!conversationsRef.current.some((c) => c.id === conversationId)) {
        void refreshConversationsRef.current(true);
      }
      if (visibleAndAtBottom) {
        // The message list will call onViewedLatest after auto-scrolling.
      }
    },
    [commitConversations, commitMessages, userId],
  );

  const applyServerMessageRef = useRef(applyServerMessage);
  applyServerMessageRef.current = applyServerMessage;

  const deliverMessage = useCallback(
    async (conversationId: string, message: UiMessage) => {
      const company = companyIdRef.current;
      if (!company) return;
      const active = () => companyIdRef.current === company &&
        conversationsRef.current.some((item) => item.id === conversationId);
      const replyToMessageId = message.replyTo?.id;
      const payload = {
        conversationId,
        content: message.content,
        clientMessageId: message.clientMessageId,
        ...(replyToMessageId ? { replyToMessageId } : {}),
      };
      const markFailed = (failure: unknown) => {
        if (!active()) return;
        commitMessages(conversationId, (previous) => ({
          ...previous,
          items: mergeMessageList(previous.items, {
            ...message,
            pending: false,
            failed: true,
            error: errorMessage(failure, "Message could not be sent."),
          }),
        }));
      };
      const acknowledge = (result: { message: DiscussMessage }) => {
        if (!active()) return;
        const inHistory = messagesRef.current[conversationId]?.hasNewer;
        applyServerMessageRef.current(toUiMessage(result.message));
        if (inHistory && selectedIdRef.current === conversationId) {
          void loadConversationMessagesRef.current(conversationId);
        }
      };
      const socket = socketRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          const result = (await requestOverSocketRef.current(
            "discuss:message:send",
            payload,
            `send:${message.clientMessageId}`,
            SOCKET_MESSAGE_TIMEOUT_MS,
          )) as { message: DiscussMessage };
          acknowledge(result);
          return;
        } catch (error) {
          const finalFailure =
            error instanceof DiscussApiError &&
            error.status >= 400 &&
            error.status < 500;
          if (finalFailure) {
            markFailed(error);
            return;
          }
          // Connection-level failures fall back to the idempotent REST endpoint.
        }
      }
      if (!active()) return;
      try {
        const result = await sendDiscussMessage(company, conversationId, {
          content: message.content,
          clientMessageId: message.clientMessageId,
          ...(replyToMessageId ? { replyToMessageId } : {}),
        });
        acknowledge(result);
      } catch (error) {
        markFailed(error);
      }
    },
    [commitMessages],
  );

  const sendMessage = useCallback(
    async (
      conversationId: string,
      rawContent: string,
      replyTo?: DiscussReplyPreview | null,
    ) => {
      const content = rawContent.trim();
      const currentUser = userRef.current;
      if (!content || content.length > 8000 || !currentUser || !userId) {
        return false;
      }
      if (
        selectedIdRef.current === conversationId &&
        typingActiveRef.current.has(conversationId)
      ) {
        sendTypingStop(conversationId);
      }
      const now = new Date().toISOString();
      const clientMessageId = createDiscussClientMessageId();
      const sender: DiscussUser = {
        id: userId,
        name: currentUser.name?.trim() || currentUser.login || "You",
        login: currentUser.login ?? "",
        hasAvatar: Boolean(currentUser.hasAvatar),
        ...(currentUser.updatedAt ? { updatedAt: currentUser.updatedAt } : {}),
      };
      const optimistic: UiMessage = {
        id: `pending:${clientMessageId}`,
        conversationId,
        clientMessageId,
        messageType: "text",
        content,
        sender,
        senderId: userId,
        ...(replyTo
          ? {
              replyTo: {
                ...replyTo,
                excerpt: replyTo.excerpt
                  ? formatMessageExcerpt(replyTo.excerpt)
                  : replyTo.excerpt,
              },
            }
          : {}),
        createdAt: now,
        updatedAt: now,
        pending: true,
      };
      atBottomRef.current[conversationId] = true;
      commitMessages(conversationId, (previous) => ({
        ...previous,
        items: mergeMessageList(previous.items, optimistic),
        error: null,
      }));
      void deliverMessage(conversationId, optimistic);
      return true;
    },
    [commitMessages, deliverMessage, userId],
  );

  const retryMessage = useCallback(
    async (conversationId: string, localId: string) => {
      const state = messagesRef.current[conversationId];
      const target = state?.items.find(
        (item) => item.id === localId && item.failed,
      );
      if (!target) return;
      const pending: UiMessage = {
        ...target,
        pending: true,
        failed: false,
        error: undefined,
      };
      commitMessages(conversationId, (previous) => ({
        ...previous,
        items: mergeMessageList(previous.items, pending),
      }));
      await deliverMessage(conversationId, pending);
    },
    [commitMessages, deliverMessage],
  );

  const sendTypingStart = useCallback((conversationId: string) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const last = typingSentRef.current.get(conversationId) ?? 0;
    if (now - last < 2000 && typingActiveRef.current.has(conversationId)) {
      return;
    }
    try {
      socket.send(
        JSON.stringify({
          event: "discuss:typing:start",
          payload: { conversationId },
        }),
      );
      typingSentRef.current.set(conversationId, now);
      typingActiveRef.current.add(conversationId);
    } catch {
      // Non-critical: typing state expires on the server.
    }
  }, []);

  const sendTypingStop = useCallback((conversationId: string) => {
    if (!typingActiveRef.current.has(conversationId)) return;
    typingActiveRef.current.delete(conversationId);
    typingSentRef.current.delete(conversationId);
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(
        JSON.stringify({
          event: "discuss:typing:stop",
          payload: { conversationId },
        }),
      );
    } catch {
      // Ignore; the server expires typing indicators after five seconds.
    }
  }, []);

  const notifyTyping = useCallback(
    (conversationId: string) => {
      sendTypingStart(conversationId);
    },
    [sendTypingStart],
  );

  const stopTyping = useCallback(
    (conversationId: string) => {
      sendTypingStop(conversationId);
    },
    [sendTypingStop],
  );

  /** Sends a socket request and waits for the matching ack/error. */
  const requestOverSocket = useCallback(
    (
      event: string,
      payload: unknown,
      requestId: string,
      timeoutMs: number,
    ): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const socket = socketRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          reject(new DiscussApiError("The realtime connection is unavailable.", 0));
          return;
        }
        const timer = setTimeout(() => {
          pendingRequestsRef.current.delete(requestId);
          reject(new DiscussApiError("The realtime request timed out.", 0));
        }, timeoutMs);
        pendingRequestsRef.current.set(requestId, {
          resolve,
          reject,
          timer,
        });
        try {
          socket.send(JSON.stringify({ event, payload, requestId }));
        } catch {
          clearTimeout(timer);
          pendingRequestsRef.current.delete(requestId);
          reject(new DiscussApiError("The realtime connection was interrupted.", 0));
        }
      }),
    [],
  );
  const requestOverSocketRef = useRef(requestOverSocket);
  requestOverSocketRef.current = requestOverSocket;

  // Socket lifecycle: one connection per tab, scoped to the active company.
  useEffect(() => {
    if (!userId || !companyId || !contextInfo.available) {
      setConnectionState("idle");
      return;
    }
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const scheduleReconnect = () => {
      if (disposed) return;
      attempt += 1;
      const delay =
        Math.min(15_000, 800 * 2 ** Math.min(attempt, 4)) +
        Math.floor(Math.random() * 400);
      setConnectionState("reconnecting");
      reconnectTimer = setTimeout(connect, delay);
    };

    const refreshAndReconnect = async () => {
      try {
        await fetch(
          `${process.env.NEXT_PUBLIC_BACKEND_URL ?? ""}/auth/refresh`,
          { method: "POST", credentials: "include" },
        );
      } catch {
        // Reconnect retries in the background; HTTP calls redirect on expiry.
      }
      scheduleReconnect();
    };

    const connect = () => {
      if (disposed) return;
      setConnectionState(attempt > 0 ? "reconnecting" : "connecting");
      let socket: WebSocket;
      try {
        socket = new WebSocket(buildDiscussSocketUrl(companyId));
      } catch {
        scheduleReconnect();
        return;
      }
      ws = socket;
      socketRef.current = socket;
      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        attempt = 0;
      };
      socket.onmessage = (event) => {
        if (disposed || socketRef.current !== socket) return;
        if (typeof event.data !== "string") return;
        let envelope: SocketEnvelope;
        try {
          envelope = JSON.parse(event.data) as SocketEnvelope;
        } catch {
          return;
        }
        eventHandlerRef.current(envelope);
      };
      socket.onerror = () => {
        // onclose handles reconnection and pending request cleanup.
      };
      socket.onclose = (event) => {
        if (socketRef.current === socket) socketRef.current = null;
        joinedConversationRef.current = null;
        rejectPendingRequests("The realtime connection was interrupted.");
        for (const conversation of Object.keys(messagesRef.current)) {
          if (messagesRef.current[conversation]?.initialized) {
            staleConversationIdsRef.current.add(conversation);
          }
        }
        if (disposed) return;
        if (event.code === 4001) {
          void refreshAndReconnect();
        } else {
          scheduleReconnect();
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const socket = ws;
      ws = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try {
          socket.close(1000, "Discuss session ended");
        } catch {
          // Ignore close errors during teardown.
        }
      }
      if (socketRef.current === socket) socketRef.current = null;
      joinedConversationRef.current = null;
      rejectPendingRequests("The Discuss session was closed.");
      clearAllTyping();
      setConnectionState("idle");
    };
  }, [
    clearAllTyping,
    companyId,
    contextInfo.available,
    rejectPendingRequests,
    userId,
  ]);

  const refreshConversationsRef = useRef(refreshConversations);
  refreshConversationsRef.current = refreshConversations;

  const sendSocketEvent = useCallback((event: string, payload: unknown) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify({ event, payload }));
    } catch {
      // Safe to ignore; reconnect will resubscribe.
    }
  }, []);

  const handleSocketEvent = useCallback(
    (envelope: SocketEnvelope) => {
      const event = envelope.event;
      if (!event) return;
      if (event === "discuss:ack") {
        if (!envelope.requestId) return;
        const pending = pendingRequestsRef.current.get(envelope.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingRequestsRef.current.delete(envelope.requestId);
        pending.resolve(envelope.data);
        return;
      }
      if (event === "discuss:error") {
        const failure = new DiscussApiError(
          envelope.message || "The Discuss request failed.",
          typeof envelope.statusCode === "number" ? envelope.statusCode : 500,
        );
        if (envelope.requestId) {
          const pending = pendingRequestsRef.current.get(envelope.requestId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingRequestsRef.current.delete(envelope.requestId);
            pending.reject(failure);
          }
        } else {
          notify(failure.message, "error");
        }
        return;
      }
      switch (event) {
        case "discuss:ready": {
          setConnectionState("connected");
          invalidateStars();
          joinedConversationRef.current = null;
          const selected = selectedIdRef.current;
          if (selected) {
            sendSocketEvent("discuss:conversation:join", {
              conversationId: selected,
            });
            joinedConversationRef.current = selected;
          }
          void refreshConversationsRef.current(true);
          if (selected) {
            const state = messagesRef.current[selected];
            if (state?.initialized) {
              void syncConversationDeltaRef.current(selected);
            }
          }
          break;
        }
        case "discuss:message:created": {
          const data = envelope.data as { message?: DiscussMessage } | undefined;
          if (data?.message) {
            applyServerMessageRef.current(toUiMessage(data.message));
          }
          break;
        }
        case "discuss:message:updated":
        case "discuss:message:deleted":
        case "discuss:reaction:added":
        case "discuss:reaction:removed":
        case "discuss:star:updated": {
          const data = envelope.data as { conversationId?: string; messageId?: string } | undefined;
          if (!data?.conversationId || !data.messageId) break;
          if (event === "discuss:message:deleted" || event === "discuss:message:updated" || event === "discuss:star:updated") invalidateStars();
          const current = messagesRef.current[data.conversationId];
          const summary = conversationsRef.current.find((c) => c.id === data.conversationId);
          if (summary?.lastMessage?.id === data.messageId || current?.items.some(
            (item) => item.id === data.messageId || item.replyTo?.id === data.messageId,
          )) void refreshMessageSnapshots(data.conversationId, [data.messageId]);
          break;
        }
        case "discuss:conversation:preferences": {
          const data = envelope.data as DiscussPreferences | undefined;
          if (data?.conversationId) applyPreferences(data);
          break;
        }
        case "discuss:message:read": {
          const data = envelope.data as {
            conversationId?: string;
            userId?: string;
            lastReadMessageId?: string;
            lastReadAt?: string;
          } | undefined;
          if (data?.conversationId && data.userId) {
            applyReadResult({
              conversationId: data.conversationId,
              userId: data.userId,
              lastReadMessageId: data.lastReadMessageId,
              lastReadAt: data.lastReadAt,
            });
          }
          break;
        }
        case "discuss:unread:updated": {
          const data = envelope.data as {
            conversationId?: string;
            unreadCount?: number;
          } | undefined;
          if (data?.conversationId && typeof data.unreadCount === "number") {
            commitConversations((previous) =>
              previous.map((conversation) =>
                conversation.id === data.conversationId
                  ? { ...conversation, unreadCount: data.unreadCount ?? 0 }
                  : conversation,
              ),
            );
          }
          break;
        }
        case "discuss:conversation:updated": {
          void refreshConversationsRef.current(true);
          break;
        }
        case "discuss:conversation:removed": {
          const data = envelope.data as { conversationId?: string } | undefined;
          if (data?.conversationId) {
            handleConversationRemoved(data.conversationId);
            if (data.conversationId === selectedIdRef.current) {
              notify("You no longer have access to that conversation.", "info");
            }
          }
          break;
        }
        case "discuss:typing:updated": {
          const data = envelope.data as {
            conversationId?: string;
            userId?: string;
            name?: string;
            typing?: boolean;
            expiresAt?: string;
          } | undefined;
          if (
            !data?.conversationId ||
            !data.userId ||
            data.userId === userId
          ) {
            break;
          }
          const conversationId = data.conversationId;
          const typingUserId = data.userId;
          const timerKey = `${conversationId}:${typingUserId}`;
          const existingTimer = typingTimersRef.current.get(timerKey);
          if (existingTimer) {
            clearTimeout(existingTimer);
            typingTimersRef.current.delete(timerKey);
          }
          if (data.typing) {
            const expiresAt = data.expiresAt
              ? Date.parse(data.expiresAt)
              : Date.now() + 5000;
            const safeExpiry = Number.isNaN(expiresAt)
              ? Date.now() + 5000
              : expiresAt;
            commitTyping((previous) => ({
              ...previous,
              [conversationId]: {
                ...(previous[conversationId] ?? {}),
                [typingUserId]: {
                  name: data.name?.trim() || "Someone",
                  expiresAt: safeExpiry,
                },
              },
            }));
            const timer = setTimeout(() => {
              typingTimersRef.current.delete(timerKey);
              commitTyping((previous) => {
                const room = previous[conversationId];
                if (!room || !room[typingUserId]) return previous;
                const nextRoom = { ...room };
                delete nextRoom[typingUserId];
                const next = { ...previous };
                if (Object.keys(nextRoom).length) next[conversationId] = nextRoom;
                else delete next[conversationId];
                return next;
              });
            }, Math.max(0, safeExpiry - Date.now()) + 200);
            typingTimersRef.current.set(timerKey, timer);
          } else {
            commitTyping((previous) => {
              const room = previous[conversationId];
              if (!room || !room[typingUserId]) return previous;
              const nextRoom = { ...room };
              delete nextRoom[typingUserId];
              const next = { ...previous };
              if (Object.keys(nextRoom).length) next[conversationId] = nextRoom;
              else delete next[conversationId];
              return next;
            });
          }
          break;
        }
        case "discuss:presence:updated": {
          const data = envelope.data as {
            userId?: string;
            online?: boolean;
          } | undefined;
          if (data?.userId && typeof data.online === "boolean") {
            setPresenceByUser((previous) => ({
              ...previous,
              [data.userId as string]: data.online as boolean,
            }));
          }
          break;
        }
        default:
          break;
      }
    },
    [
      applyPreferences,
      applyReadResult,
      commitConversations,
      commitTyping,
      handleConversationRemoved,
      invalidateStars,
      notify,
      refreshMessageSnapshots,
      sendSocketEvent,
      userId,
    ],
  );
  eventHandlerRef.current = handleSocketEvent;

  // Fetch conversations whenever the company/session becomes available.
  useEffect(() => {
    if (!userId || !companyId || !contextInfo.available) {
      return;
    }
    void refreshConversationsRef.current(false);
  }, [companyId, contextInfo.available, userId]);

  const searchEligibleUsers = useCallback(async (query: string) => {
    const company = companyIdRef.current;
    if (!company) return [];
    return getDiscussEligibleUsers(company, query);
  }, []);

  const createDirect = useCallback(
    async (participantId: string) => {
      const company = companyIdRef.current;
      if (!company) throw new DiscussApiError("Select a company first.", 400);
      const conversation = await createDirectConversation(
        company,
        participantId,
      );
      locallyCreatedRef.current.set(conversation.id, Date.now());
      upsertConversation(conversation);
      return conversation;
    },
    [upsertConversation],
  );

  const createGroup = useCallback(
    async (input: { name: string; description?: string; memberIds: string[] }) => {
      const company = companyIdRef.current;
      if (!company) throw new DiscussApiError("Select a company first.", 400);
      const conversation = await createGroupConversation(company, input);
      locallyCreatedRef.current.set(conversation.id, Date.now());
      upsertConversation(conversation);
      return conversation;
    },
    [upsertConversation],
  );

  const addMembers = useCallback(async (userIds: string[]) => {
    const company = companyIdRef.current;
    const conversationId = selectedIdRef.current;
    if (!company || !conversationId) return;
    const members = await addDiscussGroupMembers(
      company,
      conversationId,
      userIds,
    );
    commitConversations((previous) =>
      previous.map((conversation) =>
        conversation.id === conversationId
          ? { ...conversation, members }
          : conversation,
      ),
    );
  }, [commitConversations]);

  const removeMember = useCallback(async (memberUserId: string) => {
    const company = companyIdRef.current;
    const conversationId = selectedIdRef.current;
    if (!company || !conversationId) return;
    await removeDiscussGroupMember(company, conversationId, memberUserId);
    commitConversations((previous) =>
      previous.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              members: conversation.members.filter(
                (member) => member.id !== memberUserId,
              ),
            }
          : conversation,
      ),
    );
  }, [commitConversations]);

  const selectedConversation = useMemo(
    () =>
      conversations.find(
        (conversation) => conversation.id === selectedConversationId,
      ) ?? null,
    [conversations, selectedConversationId],
  );

  const unreadConversations = useMemo(
    () =>
      conversations
        .filter((conversation) => !conversation.isMuted && conversationUnreadCount(conversation) > 0)
        .sort((left, right) => {
          const leftTime = new Date(
            left.lastMessageAt ?? left.updatedAt,
          ).getTime();
          const rightTime = new Date(
            right.lastMessageAt ?? right.updatedAt,
          ).getTime();
          return rightTime - leftTime;
        }),
    [conversations],
  );

  const unreadTotal = useMemo(
    () =>
      conversations.reduce(
        (total, conversation) => total + (conversation.isMuted ? 0 : conversationUnreadCount(conversation)),
        0,
      ),
    [conversations],
  );

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      for (const timer of typingTimersRef.current.values()) clearTimeout(timer);
      typingTimersRef.current.clear();
    },
    [],
  );

  const value = useMemo<DiscussContextValue>(
    () => ({
      loadingContext,
      available: contextInfo.available,
      contextError,
      retryContext,
      companies: contextInfo.companies,
      companyId,
      switchCompany,
      connectionState,
      conversations,
      conversationsLoading,
      conversationsLoaded,
      conversationsError,
      refreshConversations,
      selectedConversationId,
      selectedConversation,
      selectConversation,
      updatePreferences,
      starredVersion,
      invalidateStars,
      messagesByConversation,
      loadOlderMessages,
      reloadLatestMessages,
      jumpToMessage,
      highlightMessageId,
      onViewedLatest,
      setAtBottom,
      getDraft,
      setDraft,
      reconcileMessages,
      sendMessage,
      retryMessage,
      notifyTyping,
      stopTyping,
      typingByConversation,
      presenceByUser,
      upsertConversation,
      createDirect,
      createGroup,
      searchEligibleUsers,
      refreshSelectedConversation,
      addMembers,
      removeMember,
      toast,
      notify,
      dismissToast,
      unreadTotal,
      unreadConversations,
      currentUserId: userId,
    }),
    [
      addMembers,
      companyId,
      contextError,
      contextInfo,
      connectionState,
      conversations,
      conversationsError,
      conversationsLoading,
      conversationsLoaded,
      createDirect,
      createGroup,
      dismissToast,
      highlightMessageId,
      getDraft,
      invalidateStars,
      jumpToMessage,
      loadOlderMessages,
      loadingContext,
      messagesByConversation,
      notify,
      notifyTyping,
      onViewedLatest,
      presenceByUser,
      reconcileMessages,
      refreshConversations,
      refreshSelectedConversation,
      reloadLatestMessages,
      removeMember,
      retryContext,
      retryMessage,
      searchEligibleUsers,
      selectConversation,
      selectedConversation,
      selectedConversationId,
      sendMessage,
      setAtBottom,
      setDraft,
      starredVersion,
      stopTyping,
      switchCompany,
      toast,
      typingByConversation,
      unreadConversations,
      unreadTotal,
      updatePreferences,
      upsertConversation,
      userId,
    ],
  );

  return (
    <DiscussContext.Provider value={value}>
      {children}
      {toast && (
        <div
          role={toast.tone === "error" ? "alert" : "status"}
          aria-live={toast.tone === "error" ? "assertive" : "polite"}
          className={`dark:bg-gray-900 fixed bottom-5 left-1/2 z-[120] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg border bg-white px-4 py-2.5 text-sm shadow-xl ${
            toast.tone === "error"
              ? "border-destructive/50 text-destructive"
              : "border-border text-foreground"
          }`}
        >
          <span className="min-w-0 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            ×
          </button>
        </div>
      )}
    </DiscussContext.Provider>
  );
}

export function useDiscuss(): DiscussContextValue {
  const context = useContext(DiscussContext);
  if (!context) {
    throw new Error("useDiscuss must be used inside DiscussProvider");
  }
  return context;
}

export type { DiscussMember };
