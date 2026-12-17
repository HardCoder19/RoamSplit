import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { AnimatedSheetModal } from '../components/AnimatedSheetModal';
import { MemberSelectAvatar } from '../components/MemberSelectAvatar';
import {
  ChatMessage,
  ExpenseLineItem,
  ExpenseProposal,
  ItineraryProposal,
  Trip,
} from '../types';
import { DEFAULT_USER } from '../utils/seedData';
import { CATEGORY_META, COLORS } from '../theme/colors';
import {
  computeCustomSharesFromItems,
  formatMoney,
  roundCents,
} from '../utils/settlements';
import { readAttachmentPayload } from '../utils/fileHelpers';
import { pickOrCaptureReceiptImage } from '../utils/cameraPicker';
import { runRoamSplitAssistant } from '../services/gemini';

interface StagedAttachment {
  type: 'image' | 'document';
  name: string;
  uri: string;
  mimeType: string;
  base64?: string | null;
}

type ReviewSplitMode = 'equal' | 'exact' | 'itemized';

interface ReviewDraftItem {
  id: string;
  name: string;
  amountText: string;
  assignedToIds: string[];
}

export const AIChatScreen: React.FC = () => {
  const {
    activeTrip,
    createTrip,
    settings,
    chatMessages,
    appendChatMessage,
    markProposalApplied,
    clearChat,
    addExpense,
    replaceItinerary,
    appendStops,
    setActiveTab,
    setFocusedStopIndex,
    launchAnimatedJourney,
    pendingAiIntent,
    setPendingAiIntent,
    cloudStatus,
  } = useApp();

  const [input, setInput] = useState('');
  const [staged, setStaged] = useState<StagedAttachment | null>(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showReceiptSourceModal, setShowReceiptSourceModal] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);

  // Interactive Review & Split sheet state for expense proposals
  const [reviewContext, setReviewContext] = useState<{
    messageId: string;
    proposal: ExpenseProposal;
  } | null>(null);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewAmount, setReviewAmount] = useState('');
  const [reviewPaidById, setReviewPaidById] = useState('u-you');
  const [reviewSplitMode, setReviewSplitMode] = useState<ReviewSplitMode>('equal');
  const [reviewSplitIds, setReviewSplitIds] = useState<string[]>([]);
  const [reviewExactDraft, setReviewExactDraft] = useState<Record<string, string>>({});
  const [reviewItems, setReviewItems] = useState<ReviewDraftItem[]>([]);
  const [reviewNotes, setReviewNotes] = useState('');
  const [addedStopIndicesByMsg, setAddedStopIndicesByMsg] = useState<
    Record<string, number[]>
  >({});
  const containerRef = useRef<React.ComponentRef<typeof View>>(null);
  const keyboardTopYRef = useRef<number>(0);
  const keyboardHeightRef = useRef<number>(0);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const syncKeyboardInset = useCallback(() => {
    if (Platform.OS === 'web') return;
    const kbHeight = keyboardHeightRef.current;
    const kbTopY = keyboardTopYRef.current;
    if (kbHeight <= 0) {
      setKeyboardInset(0);
      return;
    }

    if (containerRef.current && typeof containerRef.current.measureInWindow === 'function') {
      containerRef.current.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        if (h > 0 && kbTopY > 0) {
          const overlap = Math.max(0, Math.round(y + h - kbTopY));
          setKeyboardInset(overlap);
        } else {
          setKeyboardInset(kbHeight);
        }
      });
    } else {
      setKeyboardInset(kbHeight);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleShow = (e: KeyboardEvent) => {
      keyboardHeightRef.current = e.endCoordinates?.height ?? 0;
      keyboardTopYRef.current = e.endCoordinates?.screenY ?? 0;
      syncKeyboardInset();
      // Re-measure after App.tsx hides the bottom tab bar on the next frame
      setTimeout(syncKeyboardInset, 60);
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 100);
    };

    const handleHide = () => {
      keyboardHeightRef.current = 0;
      keyboardTopYRef.current = 0;
      setKeyboardInset(0);
    };

    const subs = [
      Keyboard.addListener('keyboardDidShow', handleShow),
      Keyboard.addListener('keyboardDidHide', handleHide),
    ];
    if (Platform.OS === 'ios') {
      subs.push(
        Keyboard.addListener('keyboardWillShow', handleShow),
        Keyboard.addListener('keyboardWillHide', handleHide)
      );
    }
    return () => {
      subs.forEach((s) => s.remove());
    };
  }, [syncKeyboardInset]);

  const isLiveGemini =
    Boolean(settings.geminiApiKey?.trim()) ||
    Boolean(
      settings.useEdgeFunction &&
        cloudStatus.configured &&
        cloudStatus.authenticated
    );

  const hasUserMessages = chatMessages.some((m) => m.role === 'user');

  const draftTrip: Trip = activeTrip ?? {
    id: 'draft-trip',
    name: 'New Trip',
    destinationSummary: 'Planning',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    currency: 'USD',
    inviteCode: 'DRAFT',
    members: [DEFAULT_USER],
    stops: [],
    expenses: [],
    settlements: [],
    updatedAt: new Date().toISOString(),
  };

  const memberById = (id: string) =>
    draftTrip.members.find((m) => m.id === id) ?? draftTrip.members[0];

  useEffect(() => {
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 80);
  }, [chatMessages.length, isSending]);

  const pickImageFromGallery = async (delayNativeMs = 0) => {
    setShowAttachMenu(false);
    const picked = await pickOrCaptureReceiptImage('library', { delayNativeMs });
    if (!picked) return;
    setStaged({
      type: 'image',
      name: picked.name,
      uri: picked.uri,
      mimeType: picked.mimeType,
      base64: picked.base64,
    });
  };

  const captureBillPhoto = async (delayNativeMs = 0) => {
    setShowAttachMenu(false);
    const picked = await pickOrCaptureReceiptImage('camera', { delayNativeMs });
    if (!picked) return;
    setStaged({
      type: 'image',
      name: picked.name,
      uri: picked.uri,
      mimeType: picked.mimeType,
      base64: picked.base64,
    });
  };

  const pickTripDocument = async () => {
    setShowAttachMenu(false);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'text/plain',
          'text/markdown',
          'application/pdf',
          'application/json',
          'text/csv',
          '*/*',
        ],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const doc = result.assets[0];
      setStaged({
        type: 'document',
        name: doc.name || 'trip-plan.txt',
        uri: doc.uri,
        mimeType: doc.mimeType || 'text/plain',
      });
    } catch (err) {
      Alert.alert(
        'Document Error',
        err instanceof Error ? err.message : 'Could not open document picker.'
      );
    }
  };

  useEffect(() => {
    if (!pendingAiIntent) return;
    const intent = pendingAiIntent;
    setPendingAiIntent(null);
    if (intent === 'bill') {
      setShowReceiptSourceModal(true);
    } else if (intent === 'doc' || intent === 'new-trip-doc') {
      pickTripDocument();
    }
  }, [pendingAiIntent, setPendingAiIntent]);

  const handleSend = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? input).trim();
    const attachmentToSend = staged;

    if (!promptText && !attachmentToSend) return;
    if (isSending) return;

    setShowAttachMenu(false);

    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text:
        promptText ||
        (attachmentToSend?.type === 'image'
          ? `Scan receipt: ${attachmentToSend.name}`
          : `Import itinerary: ${attachmentToSend?.name}`),
      createdAt: new Date().toISOString(),
      attachment: attachmentToSend
        ? {
            type: attachmentToSend.type,
            name: attachmentToSend.name,
            uri: attachmentToSend.uri,
            mimeType: attachmentToSend.mimeType,
          }
        : undefined,
    };

    appendChatMessage(userMsg);
    setInput('');
    setStaged(null);
    setIsSending(true);

    try {
      let loadedAttachment:
        | {
            type: 'image' | 'document';
            name: string;
            uri: string;
            data: Awaited<ReturnType<typeof readAttachmentPayload>>;
          }
        | undefined;

      if (attachmentToSend) {
        const data = await readAttachmentPayload({
          uri: attachmentToSend.uri,
          name: attachmentToSend.name,
          mimeType: attachmentToSend.mimeType,
          existingBase64: attachmentToSend.base64,
        });
        loadedAttachment = {
          type: attachmentToSend.type,
          name: attachmentToSend.name,
          uri: attachmentToSend.uri,
          data,
        };
      }

      const aiRes = await runRoamSplitAssistant({
        prompt: promptText,
        trip: draftTrip,
        settings,
        history: chatMessages,
        attachment: loadedAttachment,
      });

      const assistantMsg: ChatMessage = {
        id: `msg-a-${Date.now()}`,
        role: 'assistant',
        text: aiRes.reply,
        createdAt: new Date().toISOString(),
        proposal: aiRes.proposal,
        isDemoResponse: aiRes.isDemoResponse,
      };
      appendChatMessage(assistantMsg);
    } catch (err) {
      appendChatMessage({
        id: `msg-err-${Date.now()}`,
        role: 'assistant',
        text: `Could not process that request: ${
          err instanceof Error ? err.message : 'Unknown error'
        }`,
        createdAt: new Date().toISOString(),
      });
    } finally {
      setIsSending(false);
    }
  };

  const applyExpenseProposal = (messageId: string, proposal: ExpenseProposal) => {
    addExpense(
      {
        title: proposal.title,
        merchant: proposal.merchant,
        amount: proposal.amount,
        currency: proposal.currency,
        category: proposal.category,
        paidById: proposal.paidById,
        splitBetweenIds: proposal.splitBetweenIds,
        customShares: proposal.customShares,
        items: proposal.items,
        notes: proposal.notes,
        receiptUri: proposal.receiptUri,
        date: new Date().toISOString().slice(0, 10),
        source: proposal.receiptUri ? 'ai-receipt' : 'ai-chat',
      },
      proposal.receiptUri ? { uri: proposal.receiptUri, mimeType: 'image/jpeg' } : undefined
    );
    markProposalApplied(messageId);
  };

  const openExpenseReview = (messageId: string, proposal: ExpenseProposal) => {
    const members = draftTrip.members;
    const allIds = members.map((m) => m.id);
    const defaultSplitIds =
      proposal.splitBetweenIds.length > 0 ? proposal.splitBetweenIds : allIds;
    const hasItems = Boolean(proposal.items && proposal.items.length > 0);
    const hasCustom = Boolean(
      proposal.customShares && Object.keys(proposal.customShares).length > 0
    );

    const initialMode: ReviewSplitMode = hasItems
      ? 'itemized'
      : hasCustom
        ? 'exact'
        : 'equal';

    const exactSeed: Record<string, string> = {};
    if (hasCustom && proposal.customShares) {
      for (const m of members) {
        const val = proposal.customShares[m.id];
        if (val && val > 0) exactSeed[m.id] = val.toFixed(2);
      }
    } else if (defaultSplitIds.length > 0) {
      const base = roundCents(proposal.amount / defaultSplitIds.length);
      let running = 0;
      defaultSplitIds.forEach((id, idx) => {
        const v =
          idx === defaultSplitIds.length - 1
            ? roundCents(proposal.amount - running)
            : base;
        running = roundCents(running + v);
        exactSeed[id] = v.toFixed(2);
      });
    }

    const itemSeed: ReviewDraftItem[] =
      hasItems && proposal.items
        ? proposal.items.map((it, idx) => ({
            id: `rev-it-${idx}-${Date.now().toString(36)}`,
            name: it.name,
            amountText: it.amount.toFixed(2),
            assignedToIds:
              it.assignedToIds && it.assignedToIds.length > 0
                ? it.assignedToIds
                : defaultSplitIds,
          }))
        : [
            {
              id: `rev-it-0-${Date.now().toString(36)}`,
              name: proposal.title || 'Item',
              amountText: proposal.amount.toFixed(2),
              assignedToIds: defaultSplitIds,
            },
          ];

    setReviewTitle(proposal.title);
    setReviewAmount(proposal.amount.toFixed(2));
    setReviewPaidById(proposal.paidById);
    setReviewSplitMode(initialMode);
    setReviewSplitIds(defaultSplitIds);
    setReviewExactDraft(exactSeed);
    setReviewItems(itemSeed);
    setReviewNotes(proposal.notes ?? '');
    setReviewContext({ messageId, proposal });
  };

  const toggleReviewSplitMember = (memberId: string) => {
    setReviewSplitIds((prev) => {
      if (prev.includes(memberId)) {
        return prev.length > 1 ? prev.filter((id) => id !== memberId) : prev;
      }
      return [...prev, memberId];
    });
  };

  const toggleReviewItemMember = (itemId: string, memberId: string) => {
    setReviewItems((prev) =>
      prev.map((it) => {
        if (it.id !== itemId) return it;
        const exists = it.assignedToIds.includes(memberId);
        const nextIds = exists
          ? it.assignedToIds.length > 1
            ? it.assignedToIds.filter((id) => id !== memberId)
            : it.assignedToIds
          : [...it.assignedToIds, memberId];
        return { ...it, assignedToIds: nextIds };
      })
    );
  };

  const updateReviewItem = (
    itemId: string,
    patch: Partial<Pick<ReviewDraftItem, 'name' | 'amountText'>>
  ) => {
    setReviewItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it))
    );
  };

  const addReviewItemRow = () => {
    setReviewItems((prev) => [
      ...prev,
      {
        id: `rev-it-${Date.now().toString(36)}`,
        name: '',
        amountText: '',
        assignedToIds: draftTrip.members.map((m) => m.id),
      },
    ]);
  };

  const removeReviewItemRow = (itemId: string) => {
    setReviewItems((prev) =>
      prev.length > 1 ? prev.filter((it) => it.id !== itemId) : prev
    );
  };

  const fillReviewExactEvenly = () => {
    const total = parseFloat(reviewAmount);
    if (!Number.isFinite(total) || total <= 0 || draftTrip.members.length === 0) return;
    const base = roundCents(total / draftTrip.members.length);
    const next: Record<string, string> = {};
    let sum = 0;
    draftTrip.members.forEach((m, idx) => {
      const val = idx === draftTrip.members.length - 1 ? roundCents(total - sum) : base;
      sum = roundCents(sum + val);
      next[m.id] = val.toFixed(2);
    });
    setReviewExactDraft(next);
  };

  const reviewPreviewShares = useMemo<Record<string, number>>(() => {
    if (!reviewContext) return {};
    const members = draftTrip.members;
    const allIds = members.map((m) => m.id);
    const parsedTotal = parseFloat(reviewAmount);

    if (reviewSplitMode === 'itemized') {
      const validItems: ExpenseLineItem[] = reviewItems
        .map((it) => ({
          name: it.name.trim() || 'Item',
          amount: roundCents(parseFloat(it.amountText) || 0),
          assignedToIds: it.assignedToIds,
        }))
        .filter((it) => it.amount > 0);
      if (validItems.length === 0) return {};
      const itemsSum = roundCents(validItems.reduce((s, it) => s + it.amount, 0));
      const grandTotal =
        Number.isFinite(parsedTotal) && parsedTotal > 0 ? roundCents(parsedTotal) : itemsSum;
      return computeCustomSharesFromItems(validItems, grandTotal, allIds);
    }

    if (reviewSplitMode === 'exact') {
      const shares: Record<string, number> = {};
      for (const m of members) {
        const val = parseFloat(reviewExactDraft[m.id] ?? '');
        if (Number.isFinite(val) && val > 0) {
          shares[m.id] = roundCents(val);
        }
      }
      return shares;
    }

    const total = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : 0;
    const activeIds = reviewSplitIds.length > 0 ? reviewSplitIds : allIds;
    if (total <= 0 || activeIds.length === 0) return {};
    const shares: Record<string, number> = {};
    const base = roundCents(total / activeIds.length);
    let running = 0;
    activeIds.forEach((id, idx) => {
      const v = idx === activeIds.length - 1 ? roundCents(total - running) : base;
      running = roundCents(running + v);
      shares[id] = v;
    });
    return shares;
  }, [
    reviewContext,
    draftTrip.members,
    reviewAmount,
    reviewSplitMode,
    reviewItems,
    reviewExactDraft,
    reviewSplitIds,
  ]);

  const confirmExpenseReview = () => {
    if (!reviewContext) return;
    const { messageId, proposal } = reviewContext;
    const title = reviewTitle.trim() || proposal.title || 'Shared Expense';
    let finalAmount = parseFloat(reviewAmount);
    let customShares: Record<string, number> | undefined;
    let finalItems: ExpenseLineItem[] | undefined;
    let finalSplitIds = reviewSplitIds.length > 0
      ? reviewSplitIds
      : draftTrip.members.map((m) => m.id);

    if (reviewSplitMode === 'exact') {
      const shares: Record<string, number> = {};
      for (const m of draftTrip.members) {
        const val = parseFloat(reviewExactDraft[m.id] ?? '');
        if (Number.isFinite(val) && val > 0) {
          shares[m.id] = roundCents(val);
        }
      }
      const shareSum = roundCents(Object.values(shares).reduce((a, b) => a + b, 0));
      if (shareSum <= 0) {
        Alert.alert('Enter amounts', 'Enter at least one member share greater than 0.');
        return;
      }
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        finalAmount = shareSum;
      }
      if (Math.abs(shareSum - finalAmount) > 0.05) {
        Alert.alert(
          'Amounts do not match',
          `Entered shares sum to ${formatMoney(shareSum, proposal.currency)}, but total is ${formatMoney(finalAmount, proposal.currency)}.`
        );
        return;
      }
      customShares = shares;
      finalSplitIds = Object.keys(shares);
    } else if (reviewSplitMode === 'itemized') {
      const validItems: ExpenseLineItem[] = reviewItems
        .map((it) => ({
          name: it.name.trim() || 'Item',
          amount: roundCents(parseFloat(it.amountText) || 0),
          assignedToIds: it.assignedToIds,
        }))
        .filter((it) => it.amount > 0);
      if (validItems.length === 0) {
        Alert.alert('Add an item', 'Enter at least one item with a price greater than 0.');
        return;
      }
      const itemsSum = roundCents(validItems.reduce((sum, it) => sum + it.amount, 0));
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        finalAmount = itemsSum;
      }
      finalItems = validItems;
      customShares = computeCustomSharesFromItems(
        validItems,
        roundCents(finalAmount),
        draftTrip.members.map((m) => m.id)
      );
      finalSplitIds = Object.keys(customShares);
    } else {
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        Alert.alert('Enter amount', 'Enter a valid expense total.');
        return;
      }
    }

    applyExpenseProposal(messageId, {
      ...proposal,
      title,
      amount: roundCents(finalAmount),
      paidById: reviewPaidById,
      splitBetweenIds: finalSplitIds,
      customShares,
      items: finalItems,
      notes: reviewNotes.trim() || undefined,
    });
    setReviewContext(null);
  };

  const addSingleSuggestedStop = (
    messageId: string,
    proposal: ItineraryProposal,
    stopIndex: number
  ) => {
    const chosen = proposal.stops[stopIndex];
    if (!chosen) return;

    const already = addedStopIndicesByMsg[messageId] ?? [];
    if (already.includes(stopIndex)) return;

    if (activeTrip) {
      appendStops([chosen]);
    } else {
      createTrip({
        name: proposal.tripName?.trim() || chosen.placeName || 'New Trip',
        destinationSummary:
          proposal.destinationSummary?.trim() || chosen.country || '1 stop',
        stops: [chosen],
      });
    }

    const nextAdded = [...already, stopIndex];
    setAddedStopIndicesByMsg((prev) => ({
      ...prev,
      [messageId]: nextAdded,
    }));

    if (nextAdded.length >= proposal.stops.length) {
      markProposalApplied(messageId);
    }
  };

  const addRemainingSuggestedStops = (
    messageId: string,
    proposal: ItineraryProposal
  ) => {
    const already = new Set(addedStopIndicesByMsg[messageId] ?? []);
    const remainingStops = proposal.stops.filter((_, idx) => !already.has(idx));
    if (remainingStops.length === 0) {
      setActiveTab('journey');
      return;
    }

    if (activeTrip) {
      const firstNewIndex = activeTrip.stops.length;
      appendStops(remainingStops);
      setAddedStopIndicesByMsg((prev) => ({
        ...prev,
        [messageId]: proposal.stops.map((_, idx) => idx),
      }));
      markProposalApplied(messageId);
      setFocusedStopIndex(firstNewIndex);
      setActiveTab('journey');
      return;
    }

    applyItineraryProposal(messageId, { ...proposal, stops: remainingStops }, 'new');
  };

  const applyItineraryProposal = (
    messageId: string,
    proposal: ItineraryProposal,
    mode: 'new' | 'replace' | 'append'
  ) => {
    if (mode === 'append' && activeTrip) {
      const firstNewIndex = activeTrip.stops.length;
      appendStops(proposal.stops);
      markProposalApplied(messageId);
      setFocusedStopIndex(firstNewIndex);
      setActiveTab('journey');
      return;
    }

    if (mode === 'new' || !activeTrip) {
      createTrip({
        name:
          proposal.tripName?.trim() ||
          proposal.stops[0]?.placeName ||
          'New Trip',
        destinationSummary:
          proposal.destinationSummary?.trim() ||
          proposal.stops[0]?.country ||
          `${proposal.stops.length} stops`,
        stops: proposal.stops,
      });
      markProposalApplied(messageId);
      launchAnimatedJourney();
      return;
    }

    replaceItinerary(proposal.stops, {
      tripName: proposal.tripName,
      destinationSummary: proposal.destinationSummary,
    });
    markProposalApplied(messageId);
    launchAnimatedJourney();
  };

  return (
    <View
      ref={containerRef}
      style={[
        styles.screen,
        keyboardInset > 0 ? { paddingBottom: keyboardInset } : null,
      ]}
      onLayout={syncKeyboardInset}
    >
      {/* Minimal Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Assistant</Text>
          <View style={styles.statusInline}>
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isLiveGemini ? COLORS.success : COLORS.inkMuted },
              ]}
            />
            <Text style={styles.statusText}>
              {isLiveGemini
                ? settings.useEdgeFunction && !settings.geminiApiKey
                  ? 'Crew Gemini'
                  : 'Gemini live'
                : cloudStatus.configured && settings.useEdgeFunction
                  ? 'Sign in for live AI'
                  : 'Demo mode'}
            </Text>
          </View>
        </View>

        {hasUserMessages ? (
          <TouchableOpacity
            style={styles.resetBtn}
            onPress={clearChat}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.resetText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Messages Feed */}
      <ScrollView
        ref={scrollRef}
        style={styles.feed}
        contentContainerStyle={styles.feedContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {!hasUserMessages ? (
          <View style={styles.welcomeContainer}>
            <Text style={styles.welcomeHeading}>How can I help with this trip?</Text>
            <Text style={styles.welcomeSub}>
              Attach a receipt to split, import an itinerary document, or describe what you want to add.
            </Text>

            <View style={styles.starterCard}>
              <TouchableOpacity
                style={[styles.starterRow, styles.rowDivider]}
                onPress={() => setShowReceiptSourceModal(true)}
                activeOpacity={0.7}
              >
                <Ionicons name="camera-outline" size={18} color={COLORS.inkSecondary} />
                <Text style={styles.starterText}>Scan a receipt or payment screenshot</Text>
                <Ionicons name="chevron-forward" size={15} color={COLORS.inkMuted} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.starterRow, styles.rowDivider]}
                onPress={pickTripDocument}
                activeOpacity={0.7}
              >
                <Ionicons name="document-text-outline" size={18} color={COLORS.inkSecondary} />
                <Text style={styles.starterText}>Import an itinerary document</Text>
                <Ionicons name="chevron-forward" size={15} color={COLORS.inkMuted} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.starterRow, styles.rowDivider]}
                onPress={() => handleSend('Plan a 4-day Swiss Alps & Amalfi Coast trip')}
                activeOpacity={0.7}
              >
                <Ionicons name="compass-outline" size={18} color={COLORS.inkSecondary} />
                <Text style={styles.starterText}>Draft a 4-day Alps & Amalfi itinerary</Text>
                <Ionicons name="chevron-forward" size={15} color={COLORS.inkMuted} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.starterRow}
                onPress={() => handleSend('I paid $60 for airport taxi split equally')}
                activeOpacity={0.7}
              >
                <Ionicons name="receipt-outline" size={18} color={COLORS.inkSecondary} />
                <Text style={styles.starterText}>Log an expense from a quick message</Text>
                <Ionicons name="chevron-forward" size={15} color={COLORS.inkMuted} />
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          chatMessages
            .filter((m) => m.id !== 'msg-welcome')
            .map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <View
                  key={msg.id}
                  style={[
                    styles.bubbleWrapper,
                    isUser ? styles.bubbleRight : styles.bubbleLeft,
                  ]}
                >
                  <View
                    style={[
                      styles.bubble,
                      isUser ? styles.userBubble : styles.assistantBubble,
                    ]}
                  >
                    {msg.attachment ? (
                      msg.attachment.type === 'image' ? (
                        <View style={styles.attachPreviewBox}>
                          <Image
                            source={{ uri: msg.attachment.uri }}
                            style={styles.attachImage}
                            resizeMode="cover"
                          />
                          <Text style={styles.attachName} numberOfLines={1}>
                            {msg.attachment.name}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.docBadge}>
                          <Ionicons
                            name="document-text-outline"
                            size={15}
                            color={isUser ? COLORS.onPrimary : COLORS.ink}
                          />
                          <Text
                            style={[
                              styles.docBadgeText,
                              isUser && { color: COLORS.onPrimary },
                            ]}
                            numberOfLines={1}
                          >
                            {msg.attachment.name}
                          </Text>
                        </View>
                      )
                    ) : null}

                    <Text
                      style={[
                        styles.bubbleText,
                        isUser ? styles.userText : styles.assistantText,
                      ]}
                    >
                      {msg.text}
                    </Text>

                    {/* Expense Action Card */}
                    {msg.proposal?.kind === 'add_expense' ? (
                      <View style={styles.proposalCard}>
                        <View style={styles.proposalHeader}>
                          <Text style={styles.proposalCategory}>
                            {CATEGORY_META[msg.proposal.category]?.label ?? 'Expense'}
                          </Text>
                          <Text style={styles.proposalAmount}>
                            {formatMoney(msg.proposal.amount, msg.proposal.currency)}
                          </Text>
                        </View>
                        <Text style={styles.proposalTitle}>{msg.proposal.title}</Text>
                        <Text style={styles.proposalSub}>
                          Paid by {memberById(msg.proposal.paidById)?.name} ·{' '}
                          {msg.proposal.customShares &&
                          Object.keys(msg.proposal.customShares).length > 0
                            ? 'Custom split ready'
                            : `${msg.proposal.splitBetweenIds.length} ways (${formatMoney(
                                msg.proposal.amount /
                                  Math.max(1, msg.proposal.splitBetweenIds.length),
                                msg.proposal.currency
                              )}/ea)`}
                        </Text>

                        {msg.proposal.customShares &&
                        Object.keys(msg.proposal.customShares).length > 0 ? (
                          <View style={styles.proposalSharesRow}>
                            {Object.entries(msg.proposal.customShares).map(([mId, amt]) => (
                              <View key={mId} style={styles.proposalSharePill}>
                                <Text style={styles.proposalSharePillText}>
                                  {memberById(mId)?.name}:{' '}
                                  {formatMoney(
                                    amt,
                                    msg.proposal?.kind === 'add_expense'
                                      ? msg.proposal.currency
                                      : draftTrip.currency
                                  )}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ) : null}

                        {msg.proposal.items && msg.proposal.items.length > 0 ? (
                          <View style={styles.proposalItems}>
                            {msg.proposal.items.slice(0, 5).map((it, idx) => (
                              <View key={idx} style={styles.proposalItemRow}>
                                <Text style={styles.proposalItemName} numberOfLines={1}>
                                  {it.name}
                                </Text>
                                <Text style={styles.proposalItemAmt}>
                                  {formatMoney(
                                    it.amount,
                                    msg.proposal?.kind === 'add_expense'
                                      ? msg.proposal.currency
                                      : draftTrip.currency
                                  )}
                                </Text>
                              </View>
                            ))}
                            {msg.proposal.items.length > 5 ? (
                              <Text style={styles.proposalMoreItems}>
                                +{msg.proposal.items.length - 5} more items
                              </Text>
                            ) : null}
                          </View>
                        ) : null}

                        {msg.proposal.applied ? (
                          <TouchableOpacity
                            style={styles.appliedBtn}
                            onPress={() => setActiveTab('splits')}
                          >
                            <Ionicons
                              name="checkmark"
                              size={15}
                              color={COLORS.success}
                            />
                            <Text style={styles.appliedBtnText}>
                              Added · View expenses
                            </Text>
                          </TouchableOpacity>
                        ) : (
                          <View style={styles.proposalActionStack}>
                            <TouchableOpacity
                              style={styles.applyBtn}
                              onPress={() =>
                                openExpenseReview(
                                  msg.id,
                                  msg.proposal as ExpenseProposal
                                )
                              }
                            >
                              <Text style={styles.applyBtnText}>
                                {msg.proposal.items && msg.proposal.items.length > 0
                                  ? 'Split by item & add'
                                  : 'Review & add to expenses'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.replaceSubtleBtn}
                              onPress={() =>
                                applyExpenseProposal(
                                  msg.id,
                                  msg.proposal as ExpenseProposal
                                )
                              }
                            >
                              <Text style={styles.replaceSubtleText}>
                                {msg.proposal.customShares &&
                                Object.keys(msg.proposal.customShares).length > 0
                                  ? 'Add as proposed'
                                  : 'Quick add equal split'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    ) : null}

                    {/* Itinerary Action Card */}
                    {msg.proposal &&
                    (msg.proposal.kind === 'replace_itinerary' ||
                      msg.proposal.kind === 'append_stops') ? (() => {
                      const itinProposal = msg.proposal as ItineraryProposal;
                      const isSuggestions = itinProposal.kind === 'append_stops';
                      const addedIndices = addedStopIndicesByMsg[msg.id] ?? [];
                      const allSuggestionsAdded =
                        Boolean(itinProposal.applied) ||
                        (isSuggestions &&
                          itinProposal.stops.length > 0 &&
                          addedIndices.length >= itinProposal.stops.length);
                      const remainingCount = Math.max(
                        0,
                        itinProposal.stops.length - addedIndices.length
                      );

                      return (
                        <View style={styles.proposalCard}>
                          <View style={styles.proposalHeader}>
                            <Text style={styles.proposalCategory}>
                              {isSuggestions ? 'Suggested options' : 'Itinerary draft'}
                            </Text>
                            <Text style={styles.proposalCount}>
                              {itinProposal.stops.length}{' '}
                              {itinProposal.stops.length === 1 ? 'option' : 'options'}
                            </Text>
                          </View>
                          <Text style={styles.proposalTitle}>
                            {isSuggestions && activeTrip
                              ? `Pick spots for ${activeTrip.name}`
                              : itinProposal.tripName || draftTrip.name}
                          </Text>

                          {isSuggestions ? (
                            <View style={styles.optionCardsList}>
                              {itinProposal.stops.map((st, idx) => {
                                const isAdded =
                                  Boolean(itinProposal.applied) ||
                                  addedIndices.includes(idx);
                                return (
                                  <View
                                    key={idx}
                                    style={[
                                      styles.optionCard,
                                      isAdded && styles.optionCardAdded,
                                    ]}
                                  >
                                    <View style={styles.optionCardTop}>
                                      <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text
                                          style={styles.optionCardTitle}
                                          numberOfLines={2}
                                        >
                                          {st.title}
                                        </Text>
                                        <Text
                                          style={styles.optionCardMeta}
                                          numberOfLines={1}
                                        >
                                          Day {st.day} · {st.placeName}
                                          {st.estimatedCost && st.estimatedCost > 0
                                            ? ` · ~${formatMoney(
                                                st.estimatedCost,
                                                draftTrip.currency
                                              )}`
                                            : ''}
                                        </Text>
                                      </View>
                                      <TouchableOpacity
                                        style={[
                                          styles.optionAddBtn,
                                          isAdded && styles.optionAddBtnDone,
                                        ]}
                                        disabled={isAdded}
                                        activeOpacity={0.75}
                                        onPress={() =>
                                          addSingleSuggestedStop(
                                            msg.id,
                                            itinProposal,
                                            idx
                                          )
                                        }
                                      >
                                        {isAdded ? (
                                          <>
                                            <Ionicons
                                              name="checkmark"
                                              size={13}
                                              color={COLORS.success}
                                            />
                                            <Text style={styles.optionAddBtnDoneText}>
                                              Added
                                            </Text>
                                          </>
                                        ) : (
                                          <>
                                            <Ionicons
                                              name="add"
                                              size={14}
                                              color={COLORS.onPrimary}
                                            />
                                            <Text style={styles.optionAddBtnText}>
                                              Add
                                            </Text>
                                          </>
                                        )}
                                      </TouchableOpacity>
                                    </View>
                                    {st.notes ? (
                                      <Text style={styles.optionCardNotes}>
                                        {st.notes}
                                      </Text>
                                    ) : null}
                                  </View>
                                );
                              })}
                            </View>
                          ) : (
                            <View style={styles.stopPreviewList}>
                              {itinProposal.stops.slice(0, 5).map((st, idx) => (
                                <Text
                                  key={idx}
                                  style={styles.stopPreviewLine}
                                  numberOfLines={1}
                                >
                                  Day {st.day} · {st.placeName} — {st.title}
                                </Text>
                              ))}
                            </View>
                          )}

                          {allSuggestionsAdded ? (
                            <TouchableOpacity
                              style={styles.appliedBtn}
                              onPress={() => setActiveTab('journey')}
                            >
                              <Ionicons name="checkmark" size={15} color={COLORS.ink} />
                              <Text
                                style={[styles.appliedBtnText, { color: COLORS.ink }]}
                              >
                                {isSuggestions
                                  ? 'Added · Open trip'
                                  : 'Applied · Open trip'}
                              </Text>
                            </TouchableOpacity>
                          ) : isSuggestions ? (
                            <View style={styles.proposalActionStack}>
                              {addedIndices.length > 0 ? (
                                <TouchableOpacity
                                  style={styles.applyBtn}
                                  onPress={() => setActiveTab('journey')}
                                >
                                  <Text style={styles.applyBtnText}>
                                    Open trip ({addedIndices.length} added)
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                              {remainingCount > 1 ? (
                                <TouchableOpacity
                                  style={styles.replaceSubtleBtn}
                                  onPress={() =>
                                    addRemainingSuggestedStops(msg.id, itinProposal)
                                  }
                                >
                                  <Text style={styles.replaceSubtleText}>
                                    {addedIndices.length > 0
                                      ? `Add remaining ${remainingCount} options`
                                      : activeTrip
                                        ? `Add all ${itinProposal.stops.length} to ${activeTrip.name}`
                                        : `Create trip with all ${itinProposal.stops.length}`}
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          ) : !activeTrip ? (
                            <TouchableOpacity
                              style={styles.applyBtn}
                              onPress={() =>
                                applyItineraryProposal(msg.id, itinProposal, 'new')
                              }
                            >
                              <Text style={styles.applyBtnText}>Create trip & apply</Text>
                            </TouchableOpacity>
                          ) : activeTrip.stops.length > 0 ? (
                            <View style={styles.proposalActionStack}>
                              <TouchableOpacity
                                style={styles.applyBtn}
                                onPress={() =>
                                  applyItineraryProposal(msg.id, itinProposal, 'new')
                                }
                              >
                                <Text style={styles.applyBtnText}>Save as new trip</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.replaceSubtleBtn}
                                onPress={() =>
                                  applyItineraryProposal(msg.id, itinProposal, 'replace')
                                }
                              >
                                <Text style={styles.replaceSubtleText} numberOfLines={1}>
                                  Replace {activeTrip.name} instead
                                </Text>
                              </TouchableOpacity>
                            </View>
                          ) : (
                            <View style={styles.proposalActionStack}>
                              <TouchableOpacity
                                style={styles.applyBtn}
                                onPress={() =>
                                  applyItineraryProposal(msg.id, itinProposal, 'replace')
                                }
                              >
                                <Text style={styles.applyBtnText}>
                                  Apply to {activeTrip.name}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.replaceSubtleBtn}
                                onPress={() =>
                                  applyItineraryProposal(msg.id, itinProposal, 'new')
                                }
                              >
                                <Text style={styles.replaceSubtleText}>
                                  Save as separate new trip
                                </Text>
                              </TouchableOpacity>
                            </View>
                          )}
                        </View>
                      );
                    })() : null}
                  </View>
                </View>
              );
            })
        )}

        {isSending ? (
          <View style={[styles.bubbleWrapper, styles.bubbleLeft]}>
            <View style={[styles.bubble, styles.assistantBubble, styles.loadingBubble]}>
              <ActivityIndicator size="small" color={COLORS.inkSecondary} />
              <Text style={styles.loadingText}>Thinking...</Text>
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* Expandable Attachment Tray */}
      {showAttachMenu ? (
        <View style={styles.attachTray}>
          <TouchableOpacity
            style={styles.attachTrayItem}
            onPress={() => void captureBillPhoto(0)}
          >
            <Ionicons name="camera-outline" size={17} color={COLORS.ink} />
            <Text style={styles.attachTrayText}>Camera</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.attachTrayItem}
            onPress={() => void pickImageFromGallery(0)}
          >
            <Ionicons name="image-outline" size={17} color={COLORS.ink} />
            <Text style={styles.attachTrayText}>Photo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.attachTrayItem} onPress={pickTripDocument}>
            <Ionicons name="document-text-outline" size={17} color={COLORS.ink} />
            <Text style={styles.attachTrayText}>Document</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Staged Attachment Bar */}
      {staged ? (
        <View style={styles.stagedBar}>
          <Ionicons
            name={staged.type === 'image' ? 'image-outline' : 'document-text-outline'}
            size={15}
            color={COLORS.inkSecondary}
          />
          <Text style={styles.stagedText} numberOfLines={1}>
            {staged.name}
          </Text>
          <TouchableOpacity onPress={() => setStaged(null)}>
            <Ionicons name="close" size={16} color={COLORS.inkSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Minimal Composer */}
      <View style={styles.composer}>
        <TouchableOpacity
          style={[styles.plusBtn, showAttachMenu && styles.plusBtnActive]}
          onPress={() => setShowAttachMenu((v) => !v)}
          activeOpacity={0.75}
        >
          <Ionicons
            name={showAttachMenu ? 'close' : 'add'}
            size={20}
            color={showAttachMenu ? COLORS.onPrimary : COLORS.ink}
          />
        </TouchableOpacity>

        <TextInput
          style={styles.textInput}
          placeholder="Message, receipt, or trip note..."
          placeholderTextColor={COLORS.inkMuted}
          value={input}
          onChangeText={setInput}
          onFocus={() => {
            setTimeout(() => {
              scrollRef.current?.scrollToEnd({ animated: true });
            }, 140);
          }}
          onSubmitEditing={() => handleSend()}
          returnKeyType="send"
        />

        <TouchableOpacity
          style={[
            styles.sendBtn,
            !input.trim() && !staged && styles.sendBtnDisabled,
          ]}
          onPress={() => handleSend()}
          disabled={(!input.trim() && !staged) || isSending}
        >
          <Ionicons name="arrow-up" size={17} color={COLORS.onPrimary} />
        </TouchableOpacity>
      </View>

      {/* Camera vs Library Chooser Modal for scanning receipts */}
      <AnimatedSheetModal
        visible={showReceiptSourceModal}
        onClose={() => setShowReceiptSourceModal(false)}
      >
        <Text style={styles.sourceSheetTitle}>Scan receipt</Text>
        <TouchableOpacity
          style={styles.sourceOptionBtn}
          onPress={() => {
            setShowReceiptSourceModal(false);
            void captureBillPhoto(180);
          }}
        >
          <Ionicons name="camera-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sourceOptionText}>Take photo with camera</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.sourceOptionBtn}
          onPress={() => {
            setShowReceiptSourceModal(false);
            void pickImageFromGallery(180);
          }}
        >
          <Ionicons name="image-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sourceOptionText}>Choose from photo library</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.sourceCancelBtn}
          onPress={() => setShowReceiptSourceModal(false)}
        >
          <Text style={styles.sourceCancelText}>Cancel</Text>
        </TouchableOpacity>
      </AnimatedSheetModal>

      {/* Interactive Review & Split Modal before adding expense from chat */}
      <AnimatedSheetModal
        visible={Boolean(reviewContext)}
        onClose={() => setReviewContext(null)}
        sheetStyle={{ maxHeight: '88%' }}
      >
        {reviewContext ? (
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: 11 }}
          >
            <View style={styles.reviewHeaderRow}>
              <Text style={styles.sourceSheetTitle}>Review & Split</Text>
              <Text style={styles.reviewSubHint}>
                Finalize before saving & emailing crew
              </Text>
            </View>

            {reviewContext.proposal.receiptUri ? (
              <View style={styles.reviewReceiptRow}>
                <Image
                  source={{ uri: reviewContext.proposal.receiptUri }}
                  style={styles.reviewReceiptThumb}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.reviewReceiptTitle}>Receipt photo attached</Text>
                  <Text style={styles.reviewReceiptSub}>
                    Will upload & attach to split emails
                  </Text>
                </View>
              </View>
            ) : null}

            <TextInput
              style={styles.reviewInput}
              placeholder="Expense name"
              placeholderTextColor={COLORS.inkMuted}
              value={reviewTitle}
              onChangeText={setReviewTitle}
            />
            <TextInput
              style={styles.reviewInput}
              placeholder={`Grand total incl. tax/tip (${reviewContext.proposal.currency})`}
              placeholderTextColor={COLORS.inkMuted}
              keyboardType="decimal-pad"
              value={reviewAmount}
              onChangeText={setReviewAmount}
            />

            <Text style={styles.reviewFieldLabel}>Paid by</Text>
            <View style={styles.reviewWrapRow}>
              {draftTrip.members.map((m) => {
                const active = reviewPaidById === m.id;
                return (
                  <TouchableOpacity
                    key={m.id}
                    style={[styles.reviewChip, active && styles.reviewChipActive]}
                    onPress={() => setReviewPaidById(m.id)}
                  >
                    <Text
                      style={[
                        styles.reviewChipText,
                        active && styles.reviewChipTextActive,
                      ]}
                    >
                      {m.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.reviewFieldLabel}>Split method</Text>
            <View style={styles.reviewModeBar}>
              {(['equal', 'exact', 'itemized'] as ReviewSplitMode[]).map((mode) => {
                const active = reviewSplitMode === mode;
                return (
                  <TouchableOpacity
                    key={mode}
                    style={[
                      styles.reviewModeBtn,
                      active && styles.reviewModeBtnActive,
                    ]}
                    onPress={() => setReviewSplitMode(mode)}
                  >
                    <Text
                      style={[
                        styles.reviewModeText,
                        active && styles.reviewModeTextActive,
                      ]}
                    >
                      {mode === 'equal'
                        ? 'Equal'
                        : mode === 'exact'
                          ? 'Exact'
                          : 'By item'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {reviewSplitMode === 'equal' ? (
              <View style={styles.reviewWrapRow}>
                {draftTrip.members.map((m) => {
                  const active = reviewSplitIds.includes(m.id);
                  return (
                    <TouchableOpacity
                      key={m.id}
                      style={[styles.reviewChip, active && styles.reviewChipActive]}
                      onPress={() => toggleReviewSplitMember(m.id)}
                    >
                      <Text
                        style={[
                          styles.reviewChipText,
                          active && styles.reviewChipTextActive,
                        ]}
                      >
                        {m.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : reviewSplitMode === 'exact' ? (
              <View style={{ gap: 8 }}>
                <View style={styles.reviewExactHeader}>
                  <Text style={styles.reviewSubHint}>Enter each person's share</Text>
                  <TouchableOpacity onPress={fillReviewExactEvenly}>
                    <Text style={styles.reviewActionLink}>Fill evenly</Text>
                  </TouchableOpacity>
                </View>
                {draftTrip.members.map((m) => (
                  <View key={m.id} style={styles.reviewExactRow}>
                    <Text style={styles.reviewExactName}>{m.name}</Text>
                    <TextInput
                      style={styles.reviewExactInput}
                      placeholder="0.00"
                      placeholderTextColor={COLORS.inkMuted}
                      keyboardType="decimal-pad"
                      value={reviewExactDraft[m.id] ?? ''}
                      onChangeText={(txt) =>
                        setReviewExactDraft((prev) => ({ ...prev, [m.id]: txt }))
                      }
                    />
                  </View>
                ))}
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                <Text style={styles.reviewSubHint}>
                  Tap who shared each item. Tax, tip & delivery scale proportionally to match the grand total.
                </Text>
                {reviewItems.map((it) => (
                  <View key={it.id} style={styles.reviewItemCard}>
                    <View style={styles.reviewItemTop}>
                      <TextInput
                        style={[styles.reviewInput, { flex: 1, minWidth: 0, paddingVertical: 8 }]}
                        placeholder="Item name"
                        placeholderTextColor={COLORS.inkMuted}
                        value={it.name}
                        onChangeText={(name) => updateReviewItem(it.id, { name })}
                      />
                      <TextInput
                        style={[
                          styles.reviewInput,
                          { width: 84, paddingVertical: 8, textAlign: 'right' },
                        ]}
                        placeholder="0.00"
                        placeholderTextColor={COLORS.inkMuted}
                        keyboardType="decimal-pad"
                        value={it.amountText}
                        onChangeText={(amountText) =>
                          updateReviewItem(it.id, { amountText })
                        }
                      />
                      {reviewItems.length > 1 ? (
                        <TouchableOpacity
                          onPress={() => removeReviewItemRow(it.id)}
                          style={{ padding: 4 }}
                        >
                          <Ionicons name="close" size={16} color={COLORS.inkMuted} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    <View style={styles.reviewWrapRow}>
                      {draftTrip.members.map((m) => (
                        <MemberSelectAvatar
                          key={m.id}
                          member={m}
                          selected={it.assignedToIds.includes(m.id)}
                          size={30}
                          onPress={() => toggleReviewItemMember(it.id, m.id)}
                        />
                      ))}
                    </View>
                  </View>
                ))}

                <TouchableOpacity onPress={addReviewItemRow} style={{ alignSelf: 'flex-end' }}>
                  <Text style={styles.reviewActionLink}>+ Add item</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Live per-person final shares preview */}
            {Object.keys(reviewPreviewShares).length > 0 ? (
              <View style={styles.reviewPreviewBox}>
                <Text style={styles.reviewFieldLabel}>Final split preview</Text>
                <View style={styles.proposalSharesRow}>
                  {Object.entries(reviewPreviewShares).map(([mId, amt]) => (
                    <View key={mId} style={styles.proposalSharePill}>
                      <Text style={styles.proposalSharePillText}>
                        {memberById(mId)?.name}:{' '}
                        {formatMoney(amt, reviewContext.proposal.currency)}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <TextInput
              style={styles.reviewInput}
              placeholder="Notes (optional)"
              placeholderTextColor={COLORS.inkMuted}
              value={reviewNotes}
              onChangeText={setReviewNotes}
            />

            <View style={styles.reviewActionsRow}>
              <TouchableOpacity
                style={styles.reviewCancelBtn}
                onPress={() => setReviewContext(null)}
              >
                <Text style={styles.sourceCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.reviewConfirmBtn}
                onPress={confirmExpenseReview}
              >
                <Text style={styles.applyBtnText}>Confirm & add split</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        ) : null}
      </AnimatedSheetModal>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
    backgroundColor: 'rgba(251,248,243,0.88)',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.3,
  },
  statusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  resetBtn: {
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  resetText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  feed: {
    flex: 1,
  },
  feedContent: {
    padding: 18,
    gap: 12,
    flexGrow: 1,
  },
  welcomeContainer: {
    marginTop: 18,
    gap: 10,
  },
  welcomeHeading: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.3,
  },
  welcomeSub: {
    fontSize: 13.5,
    color: COLORS.inkSecondary,
    lineHeight: 20,
    marginBottom: 8,
  },
  starterCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  starterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  starterText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  bubbleWrapper: {
    flexDirection: 'row',
  },
  bubbleRight: {
    justifyContent: 'flex-end',
  },
  bubbleLeft: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '86%',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 8,
  },
  userBubble: {
    backgroundColor: COLORS.primary,
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    backgroundColor: COLORS.surface,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  bubbleText: {
    fontSize: 14,
    lineHeight: 20,
  },
  userText: {
    color: COLORS.onPrimary,
  },
  assistantText: {
    color: COLORS.ink,
  },
  attachPreviewBox: {
    gap: 5,
  },
  attachImage: {
    width: 200,
    height: 130,
    borderRadius: 10,
    backgroundColor: COLORS.navyCard,
  },
  attachName: {
    fontSize: 11.5,
    color: 'rgba(255,255,255,0.82)',
  },
  docBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
  },
  docBadgeText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.ink,
    flexShrink: 1,
  },
  proposalCard: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 6,
    marginTop: 2,
  },
  proposalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  proposalCategory: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  proposalAmount: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.ink,
    fontVariant: ['tabular-nums'],
  },
  proposalCount: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  proposalTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  proposalSub: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    lineHeight: 17,
  },
  proposalItems: {
    backgroundColor: COLORS.surface,
    borderRadius: 8,
    padding: 9,
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.border,
  },
  proposalItemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  proposalItemName: {
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  proposalItemAmt: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.ink,
    fontVariant: ['tabular-nums'],
  },
  stopPreviewList: {
    gap: 4,
    marginVertical: 2,
  },
  stopPreviewLine: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
  },
  applyBtn: {
    marginTop: 4,
    backgroundColor: COLORS.primary,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  applyBtnText: {
    color: COLORS.onPrimary,
    fontWeight: '600',
    fontSize: 13,
  },
  appliedBtn: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  appliedBtnText: {
    color: COLORS.success,
    fontWeight: '600',
    fontSize: 12.5,
  },
  loadingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  attachTray: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  attachTrayItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  attachTrayText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  stagedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  stagedText: {
    flex: 1,
    fontSize: 12.5,
    color: COLORS.ink,
    fontWeight: '500',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },
  plusBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusBtnActive: {
    backgroundColor: COLORS.primary,
  },
  textInput: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14,
    color: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: COLORS.border,
  },
  sourceBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(23,22,20,0.42)',
    justifyContent: 'flex-end',
  },
  sourceSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 10,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
  },
  sourceSheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.ink,
    marginBottom: 4,
  },
  sourceOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sourceOptionText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  sourceCancelBtn: {
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    marginTop: 2,
  },
  sourceCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  proposalActionStack: {
    gap: 6,
  },
  replaceSubtleBtn: {
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  replaceSubtleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  proposalSharesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  proposalSharePill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  proposalSharePillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  proposalMoreItems: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    marginTop: 2,
  },
  reviewHeaderRow: {
    gap: 2,
  },
  reviewSubHint: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    lineHeight: 16,
  },
  reviewReceiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 9,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewReceiptThumb: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceMuted,
  },
  reviewReceiptTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.ink,
  },
  reviewReceiptSub: {
    fontSize: 11.5,
    color: COLORS.inkSecondary,
  },
  reviewInput: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewFieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.inkSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  reviewWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  reviewChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  reviewChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  reviewChipTextActive: {
    color: COLORS.onPrimary,
  },
  reviewModeBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewModeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  reviewModeBtnActive: {
    backgroundColor: COLORS.primary,
  },
  reviewModeText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  reviewModeTextActive: {
    color: COLORS.onPrimary,
  },
  reviewExactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  reviewActionLink: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.accent,
  },
  reviewExactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  reviewExactName: {
    fontSize: 14,
    fontWeight: '500',
    color: COLORS.ink,
    flex: 1,
  },
  reviewExactInput: {
    width: 96,
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
    color: COLORS.ink,
    textAlign: 'right',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewItemCard: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reviewAssigneePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reviewAssigneeText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  reviewPreviewBox: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: COLORS.surfaceMuted,
    gap: 7,
  },
  reviewActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  reviewCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 11,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewConfirmBtn: {
    flex: 2,
    paddingVertical: 12,
    borderRadius: 11,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionCardsList: {
    gap: 8,
  },
  optionCard: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 10,
    gap: 5,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  optionCardAdded: {
    borderColor: COLORS.success,
    backgroundColor: COLORS.successSoft,
  },
  optionCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  optionCardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.ink,
    lineHeight: 18,
  },
  optionCardMeta: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  optionCardNotes: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    lineHeight: 17,
  },
  optionAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: COLORS.primary,
  },
  optionAddBtnDone: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.success,
  },
  optionAddBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.onPrimary,
  },
  optionAddBtnDoneText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.success,
  },
});
