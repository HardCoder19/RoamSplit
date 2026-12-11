import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  ChatMessage,
  ExpenseProposal,
  ItineraryProposal,
  Trip,
} from '../types';
import { DEFAULT_USER } from '../utils/seedData';
import { CATEGORY_META, COLORS } from '../theme/colors';
import { formatMoney } from '../utils/settlements';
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
                          {msg.proposal.splitBetweenIds.length} ways (
                          {formatMoney(
                            msg.proposal.amount /
                              Math.max(1, msg.proposal.splitBetweenIds.length),
                            msg.proposal.currency
                          )}
                          /ea)
                        </Text>

                        {msg.proposal.items && msg.proposal.items.length > 0 ? (
                          <View style={styles.proposalItems}>
                            {msg.proposal.items.slice(0, 4).map((it, idx) => (
                              <View key={idx} style={styles.proposalItemRow}>
                                <Text style={styles.proposalItemName}>{it.name}</Text>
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
                          <TouchableOpacity
                            style={styles.applyBtn}
                            onPress={() =>
                              applyExpenseProposal(
                                msg.id,
                                msg.proposal as ExpenseProposal
                              )
                            }
                          >
                            <Text style={styles.applyBtnText}>Add to expenses</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : null}

                    {/* Itinerary Action Card */}
                    {msg.proposal &&
                    (msg.proposal.kind === 'replace_itinerary' ||
                      msg.proposal.kind === 'append_stops') ? (
                      <View style={styles.proposalCard}>
                        <View style={styles.proposalHeader}>
                          <Text style={styles.proposalCategory}>
                            {msg.proposal.kind === 'append_stops'
                              ? 'Suggested stops'
                              : 'Itinerary draft'}
                          </Text>
                          <Text style={styles.proposalCount}>
                            {msg.proposal.stops.length}{' '}
                            {msg.proposal.stops.length === 1 ? 'stop' : 'stops'}
                          </Text>
                        </View>
                        <Text style={styles.proposalTitle}>
                          {msg.proposal.kind === 'append_stops' && activeTrip
                            ? `Add to ${activeTrip.name}`
                            : msg.proposal.tripName || draftTrip.name}
                        </Text>

                        <View style={styles.stopPreviewList}>
                          {msg.proposal.stops.slice(0, 5).map((st, idx) => (
                            <Text
                              key={idx}
                              style={styles.stopPreviewLine}
                              numberOfLines={1}
                            >
                              Day {st.day} · {st.placeName} — {st.title}
                            </Text>
                          ))}
                        </View>

                        {msg.proposal.applied ? (
                          <TouchableOpacity
                            style={styles.appliedBtn}
                            onPress={() => setActiveTab('journey')}
                          >
                            <Ionicons name="checkmark" size={15} color={COLORS.ink} />
                            <Text
                              style={[styles.appliedBtnText, { color: COLORS.ink }]}
                            >
                              {msg.proposal.kind === 'append_stops'
                                ? 'Added · Open trip'
                                : 'Applied · Open trip'}
                            </Text>
                          </TouchableOpacity>
                        ) : msg.proposal.kind === 'append_stops' && activeTrip ? (
                          <TouchableOpacity
                            style={styles.applyBtn}
                            onPress={() =>
                              applyItineraryProposal(
                                msg.id,
                                msg.proposal as ItineraryProposal,
                                'append'
                              )
                            }
                          >
                            <Text style={styles.applyBtnText}>
                              Add to {activeTrip.name}
                            </Text>
                          </TouchableOpacity>
                        ) : !activeTrip ? (
                          <TouchableOpacity
                            style={styles.applyBtn}
                            onPress={() =>
                              applyItineraryProposal(
                                msg.id,
                                msg.proposal as ItineraryProposal,
                                'new'
                              )
                            }
                          >
                            <Text style={styles.applyBtnText}>Create trip & apply</Text>
                          </TouchableOpacity>
                        ) : activeTrip.stops.length > 0 ? (
                          <View style={styles.proposalActionStack}>
                            <TouchableOpacity
                              style={styles.applyBtn}
                              onPress={() =>
                                applyItineraryProposal(
                                  msg.id,
                                  msg.proposal as ItineraryProposal,
                                  'new'
                                )
                              }
                            >
                              <Text style={styles.applyBtnText}>Save as new trip</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.replaceSubtleBtn}
                              onPress={() =>
                                applyItineraryProposal(
                                  msg.id,
                                  msg.proposal as ItineraryProposal,
                                  'replace'
                                )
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
                                applyItineraryProposal(
                                  msg.id,
                                  msg.proposal as ItineraryProposal,
                                  'replace'
                                )
                              }
                            >
                              <Text style={styles.applyBtnText}>
                                Apply to {activeTrip.name}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.replaceSubtleBtn}
                              onPress={() =>
                                applyItineraryProposal(
                                  msg.id,
                                  msg.proposal as ItineraryProposal,
                                  'new'
                                )
                              }
                            >
                              <Text style={styles.replaceSubtleText}>
                                Save as separate new trip
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    ) : null}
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
});
