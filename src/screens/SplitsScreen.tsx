import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { AnimatedSheetModal } from '../components/AnimatedSheetModal';
import { MemberAvatar } from '../components/MemberAvatar';
import { CATEGORY_META, COLORS } from '../theme/colors';
import {
  calculateMemberBalances,
  computeCustomSharesFromItems,
  computeMinimalTransfers,
  formatMoney,
  roundCents,
} from '../utils/settlements';
import { getReceiptSignedUrl } from '../services/supabase';
import { pickOrCaptureReceiptImage } from '../utils/cameraPicker';
import { Expense, ExpenseCategory, ExpenseLineItem } from '../types';

const CATEGORY_KEYS = Object.keys(CATEGORY_META) as ExpenseCategory[];

type SplitMode = 'equal' | 'exact' | 'itemized';

interface DraftLineItem {
  id: string;
  name: string;
  amountText: string;
  assignedToIds: string[];
}

interface DraftReceipt {
  uri: string;
  base64?: string | null;
  mimeType: string;
}

export const SplitsScreen: React.FC = () => {
  const {
    activeTrip,
    settings,
    cloudStatus,
    addExpense,
    updateExpense,
    removeExpense,
    recordSettlement,
    setActiveTab,
    setPendingAiIntent,
    pendingSpends,
    openSpendPrompt,
  } = useApp();

  const [subTab, setSubTab] = useState<'expenses' | 'balances'>('expenses');
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'all'>('all');
  const [expandedExpenseId, setExpandedExpenseId] = useState<string | null>(null);
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);

  // Add Expense form state
  const [titleInput, setTitleInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<ExpenseCategory>('food');
  const [paidById, setPaidById] = useState(settings.currentUserId);
  const [splitMode, setSplitMode] = useState<SplitMode>('equal');
  const [splitIds, setSplitIds] = useState<string[]>(
    activeTrip?.members.map((m) => m.id) ?? []
  );
  const [exactDraft, setExactDraft] = useState<Record<string, string>>({});
  const [draftItems, setDraftItems] = useState<DraftLineItem[]>([]);
  const [notesInput, setNotesInput] = useState('');
  const [draftReceipt, setDraftReceipt] = useState<DraftReceipt | null>(null);

  // Receipt Lightbox viewer state
  const [viewerExpenseId, setViewerExpenseId] = useState<string | null>(null);
  const [viewerTitle, setViewerTitle] = useState('');
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerVisible, setViewerVisible] = useState(false);

  // Camera vs Library chooser for attaching a receipt to an existing expense
  const [receiptPickerExpenseId, setReceiptPickerExpenseId] = useState<string | null>(null);

  const balances = useMemo(
    () =>
      activeTrip
        ? calculateMemberBalances(
            activeTrip.members,
            activeTrip.expenses,
            activeTrip.settlements
          )
        : [],
    [activeTrip]
  );

  const currentMemberId = useMemo(() => {
    if (!activeTrip) return settings.currentUserId;
    if (cloudStatus.userId) {
      const linked = activeTrip.members.find((m) => m.userId === cloudStatus.userId);
      if (linked) return linked.id;
    }
    return settings.currentUserId;
  }, [activeTrip, cloudStatus.userId, settings.currentUserId]);

  const transfers = useMemo(() => computeMinimalTransfers(balances), [balances]);

  const myTransfers = useMemo(
    () =>
      transfers.filter(
        (t) => t.fromId === currentMemberId || t.toId === currentMemberId
      ),
    [transfers, currentMemberId]
  );

  const totalTripSpend = useMemo(
    () => (activeTrip ? activeTrip.expenses.reduce((sum, e) => sum + e.amount, 0) : 0),
    [activeTrip]
  );

  const myBalance = balances.find((b) => b.memberId === currentMemberId) ?? {
    memberId: currentMemberId,
    totalPaid: 0,
    totalOwed: 0,
    netBalance: 0,
  };

  const memberById = (id: string) =>
    activeTrip?.members.find((m) => m.id === id) ?? {
      id,
      name: 'Friend',
      avatarEmoji: '🙂',
      color: COLORS.inkSecondary,
      avatarUrl: undefined,
    };

  const usedCategories = useMemo(() => {
    if (!activeTrip) return [];
    const set = new Set(activeTrip.expenses.map((e) => e.category));
    return CATEGORY_KEYS.filter((k) => set.has(k));
  }, [activeTrip]);

  const filteredExpenses = useMemo(() => {
    if (!activeTrip) return [];
    return categoryFilter === 'all'
      ? activeTrip.expenses
      : activeTrip.expenses.filter((e) => e.category === categoryFilter);
  }, [activeTrip, categoryFilter]);

  // Computed exact & itemized sums for live form feedback (must stay above early return!)
  const exactTotalEntered = useMemo(() => {
    return roundCents(
      Object.values(exactDraft).reduce((sum, txt) => {
        const n = parseFloat(txt);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0)
    );
  }, [exactDraft]);

  const itemizedSubtotal = useMemo(() => {
    return roundCents(
      draftItems.reduce((sum, it) => {
        const n = parseFloat(it.amountText);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0)
    );
  }, [draftItems]);

  if (!activeTrip) {
    return (
      <View style={[styles.screen, styles.noTripContainer]}>
        <Ionicons name="receipt-outline" size={28} color={COLORS.inkMuted} />
        <Text style={styles.noTripTitle}>No trip yet</Text>
        <Text style={styles.noTripSub}>
          Create or join a trip first to log shared expenses and split bills with your crew.
        </Text>
        <TouchableOpacity
          style={styles.noTripBtn}
          onPress={() => setActiveTab('journey')}
          activeOpacity={0.8}
        >
          <Text style={styles.noTripBtnText}>Go to Trip</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const openAddModal = () => {
    const allIds = activeTrip.members.map((m) => m.id);
    setEditingExpenseId(null);
    setTitleInput('');
    setAmountInput('');
    setCategoryInput('food');
    setNotesInput('');
    setPaidById(
      activeTrip.members.some((m) => m.id === settings.currentUserId)
        ? settings.currentUserId
        : activeTrip.members[0]?.id ?? 'u-you'
    );
    setSplitIds(allIds);
    setSplitMode('equal');
    setExactDraft({});
    setDraftItems([
      { id: 'it-1', name: '', amountText: '', assignedToIds: allIds },
    ]);
    setDraftReceipt(null);
    setAddModalVisible(true);
  };

  const openEditModal = (exp: Expense) => {
    const allIds = activeTrip.members.map((m) => m.id);
    const activeSplitIds =
      exp.splitBetweenIds.length > 0 ? exp.splitBetweenIds : allIds;
    const hasItems = Boolean(exp.items && exp.items.length > 0);
    const hasCustom = Boolean(
      exp.customShares && Object.keys(exp.customShares).length > 0
    );

    const mode: SplitMode = hasItems
      ? 'itemized'
      : hasCustom
        ? 'exact'
        : 'equal';

    const exactSeed: Record<string, string> = {};
    if (hasCustom && exp.customShares) {
      for (const m of activeTrip.members) {
        const val = exp.customShares[m.id];
        if (val && val > 0) exactSeed[m.id] = val.toFixed(2);
      }
    } else if (activeSplitIds.length > 0) {
      const base = roundCents(exp.amount / activeSplitIds.length);
      let running = 0;
      activeSplitIds.forEach((id, idx) => {
        const v =
          idx === activeSplitIds.length - 1
            ? roundCents(exp.amount - running)
            : base;
        running = roundCents(running + v);
        exactSeed[id] = v.toFixed(2);
      });
    }

    const itemSeed: DraftLineItem[] =
      hasItems && exp.items
        ? exp.items.map((it, idx) => ({
            id: `edit-it-${idx}-${Date.now().toString(36)}`,
            name: it.name,
            amountText: it.amount.toFixed(2),
            assignedToIds:
              it.assignedToIds && it.assignedToIds.length > 0
                ? it.assignedToIds
                : activeSplitIds,
          }))
        : [
            {
              id: `edit-it-0-${Date.now().toString(36)}`,
              name: exp.title || '',
              amountText: exp.amount > 0 ? exp.amount.toFixed(2) : '',
              assignedToIds: activeSplitIds,
            },
          ];

    setEditingExpenseId(exp.id);
    setTitleInput(exp.title);
    setAmountInput(exp.amount.toFixed(2));
    setCategoryInput(exp.category);
    setPaidById(exp.paidById);
    setSplitIds(activeSplitIds);
    setSplitMode(mode);
    setExactDraft(exactSeed);
    setDraftItems(itemSeed);
    setNotesInput(exp.notes ?? '');
    setDraftReceipt(null);
    setAddModalVisible(true);
  };

  const toggleSplitMember = (memberId: string) => {
    setSplitIds((prev) => {
      if (prev.includes(memberId)) {
        return prev.length > 1 ? prev.filter((id) => id !== memberId) : prev;
      }
      return [...prev, memberId];
    });
  };

  const fillExactEvenly = () => {
    const total = parseFloat(amountInput);
    if (!Number.isFinite(total) || total <= 0 || activeTrip.members.length === 0) return;
    const base = roundCents(total / activeTrip.members.length);
    const next: Record<string, string> = {};
    let sum = 0;
    activeTrip.members.forEach((m, idx) => {
      const val =
        idx === activeTrip.members.length - 1 ? roundCents(total - sum) : base;
      sum = roundCents(sum + val);
      next[m.id] = val.toFixed(2);
    });
    setExactDraft(next);
  };

  const addDraftItemRow = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        id: `it-${Date.now().toString(36)}`,
        name: '',
        amountText: '',
        assignedToIds: activeTrip.members.map((m) => m.id),
      },
    ]);
  };

  const updateDraftItem = (
    itemId: string,
    patch: Partial<Pick<DraftLineItem, 'name' | 'amountText' | 'assignedToIds'>>
  ) => {
    setDraftItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it))
    );
  };

  const toggleDraftItemMember = (itemId: string, memberId: string) => {
    setDraftItems((prev) =>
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

  const removeDraftItem = (itemId: string) => {
    setDraftItems((prev) => (prev.length > 1 ? prev.filter((it) => it.id !== itemId) : prev));
  };

  const handleAttachDraftReceipt = async (source: 'camera' | 'library') => {
    const picked = await pickOrCaptureReceiptImage(source);
    if (picked) {
      setDraftReceipt({
        uri: picked.uri,
        base64: picked.base64,
        mimeType: picked.mimeType,
      });
    }
  };

  const handleAttachExistingReceipt = async (
    expId: string,
    source: 'camera' | 'library'
  ) => {
    setReceiptPickerExpenseId(null);
    const picked = await pickOrCaptureReceiptImage(source, { delayNativeMs: 180 });
    if (!picked) return;
    updateExpense(
      expId,
      { receiptUri: picked.uri },
      { uri: picked.uri, base64: picked.base64, mimeType: picked.mimeType }
    );
  };

  const isLocalFileUnreadableOnWeb = (uri?: string) =>
    Platform.OS === 'web' && Boolean(uri && uri.startsWith('file://'));

  const handleOpenReceiptViewer = async (exp: Expense) => {
    setViewerExpenseId(exp.id);
    setViewerTitle(exp.title);
    setViewerVisible(true);
    setViewerUrl(
      exp.receiptUri && !isLocalFileUnreadableOnWeb(exp.receiptUri)
        ? exp.receiptUri
        : null
    );

    if (exp.receiptStoragePath) {
      setViewerLoading(true);
      const { url } = await getReceiptSignedUrl(exp.receiptStoragePath);
      setViewerLoading(false);
      if (url) {
        setViewerUrl(url);
      }
    }
  };

  /**
   * Lets any user tap member initials directly on an existing itemized expense
   * to toggle who shared that item, recomputing customShares live.
   */
  const handleToggleExistingItemAssignee = (
    exp: Expense,
    itemIndex: number,
    memberId: string
  ) => {
    if (!exp.items) return;
    const allIds = activeTrip.members.map((m) => m.id);
    const updatedItems: ExpenseLineItem[] = exp.items.map((item, idx) => {
      if (idx !== itemIndex) return item;
      const current =
        item.assignedToIds && item.assignedToIds.length > 0
          ? item.assignedToIds
          : exp.splitBetweenIds.length > 0
            ? exp.splitBetweenIds
            : allIds;
      const exists = current.includes(memberId);
      const nextIds = exists
        ? current.length > 1
          ? current.filter((id) => id !== memberId)
          : current
        : [...current, memberId];
      return { ...item, assignedToIds: nextIds };
    });

    const customShares = computeCustomSharesFromItems(
      updatedItems,
      exp.amount,
      exp.splitBetweenIds.length > 0 ? exp.splitBetweenIds : allIds
    );
    const splitBetweenIds = Object.keys(customShares).filter(
      (id) => (customShares[id] ?? 0) > 0
    );

    updateExpense(exp.id, {
      items: updatedItems,
      customShares,
      splitBetweenIds: splitBetweenIds.length > 0 ? splitBetweenIds : exp.splitBetweenIds,
    });
  };

  const handleSaveExpense = () => {
    if (!titleInput.trim()) return;

    let finalAmount = parseFloat(amountInput);
    let customShares: Record<string, number> | undefined;
    let finalItems: ExpenseLineItem[] | undefined;
    let finalSplitIds = splitIds;

    if (splitMode === 'exact') {
      const shares: Record<string, number> = {};
      for (const m of activeTrip.members) {
        const val = parseFloat(exactDraft[m.id] ?? '');
        if (Number.isFinite(val) && val > 0) {
          shares[m.id] = roundCents(val);
        }
      }
      const shareSum = roundCents(
        Object.values(shares).reduce((a, b) => a + b, 0)
      );
      if (shareSum <= 0) return;
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        finalAmount = shareSum;
      }
      if (Math.abs(shareSum - finalAmount) > 0.05) {
        Alert.alert(
          'Amounts do not match',
          `Entered shares sum to ${formatMoney(shareSum, activeTrip.currency)}, but total is ${formatMoney(finalAmount, activeTrip.currency)}.`
        );
        return;
      }
      customShares = shares;
      finalSplitIds = Object.keys(shares);
    } else if (splitMode === 'itemized') {
      const validItems: ExpenseLineItem[] = draftItems
        .map((it) => ({
          name: it.name.trim() || 'Item',
          amount: roundCents(parseFloat(it.amountText) || 0),
          assignedToIds: it.assignedToIds,
        }))
        .filter((it) => it.amount > 0);

      if (validItems.length === 0) return;
      const itemsTotal = roundCents(
        validItems.reduce((sum, it) => sum + it.amount, 0)
      );
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        finalAmount = itemsTotal;
      }
      finalItems = validItems;
      customShares = computeCustomSharesFromItems(
        validItems,
        finalAmount,
        activeTrip.members.map((m) => m.id)
      );
      finalSplitIds = Object.keys(customShares);
    } else {
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) return;
    }

    if (editingExpenseId) {
      updateExpense(
        editingExpenseId,
        {
          title: titleInput.trim(),
          amount: roundCents(finalAmount),
          category: categoryInput,
          paidById,
          splitBetweenIds: finalSplitIds,
          customShares: splitMode === 'equal' ? undefined : customShares,
          items: splitMode === 'itemized' ? finalItems : undefined,
          notes: notesInput.trim() || undefined,
          ...(draftReceipt ? { receiptUri: draftReceipt.uri } : {}),
        },
        draftReceipt
          ? {
              uri: draftReceipt.uri,
              base64: draftReceipt.base64,
              mimeType: draftReceipt.mimeType,
            }
          : undefined
      );
    } else {
      addExpense(
        {
          title: titleInput.trim(),
          amount: roundCents(finalAmount),
          currency: activeTrip.currency,
          category: categoryInput,
          paidById,
          splitBetweenIds: finalSplitIds,
          customShares,
          items: finalItems,
          receiptUri: draftReceipt?.uri,
          date: new Date().toISOString().slice(0, 10),
          notes: notesInput.trim() || undefined,
          source: 'manual',
        },
        draftReceipt
          ? {
              uri: draftReceipt.uri,
              base64: draftReceipt.base64,
              mimeType: draftReceipt.mimeType,
            }
          : undefined
      );
    }

    setEditingExpenseId(null);
    setTitleInput('');
    setAmountInput('');
    setNotesInput('');
    setDraftReceipt(null);
    setAddModalVisible(false);
  };

  const handleScanBill = () => {
    setPendingAiIntent('bill');
    setActiveTab('ai');
  };

  const isOwedToMe = myBalance.netBalance > 0.01;
  const iOwe = myBalance.netBalance < -0.01;
  const numericAmountInput = parseFloat(amountInput);
  const exactRemaining =
    Number.isFinite(numericAmountInput) && numericAmountInput > 0
      ? roundCents(numericAmountInput - exactTotalEntered)
      : 0;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Clean Editorial Summary */}
      <View style={styles.summaryBlock}>
        <Text style={styles.summaryLabel}>Total spent · {activeTrip.name}</Text>
        <Text style={styles.summaryTotal}>
          {formatMoney(totalTripSpend, activeTrip.currency)}
        </Text>

        <View style={styles.summaryStatusRow}>
          <Text
            style={[
              styles.summaryNet,
              isOwedToMe && { color: COLORS.success },
              iOwe && { color: COLORS.danger },
            ]}
          >
            {isOwedToMe
              ? `You're owed ${formatMoney(myBalance.netBalance, activeTrip.currency)}`
              : iOwe
                ? `You owe ${formatMoney(-myBalance.netBalance, activeTrip.currency)}`
                : 'All settled up'}
          </Text>
          <Text style={styles.summaryDivider}>·</Text>
          <Text style={styles.summarySub}>
            Share {formatMoney(myBalance.totalOwed, activeTrip.currency)}
          </Text>
        </View>

        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.primaryActionBtn}
            onPress={openAddModal}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={17} color={COLORS.onPrimary} />
            <Text style={styles.primaryActionText}>Add expense</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={handleScanBill}
            activeOpacity={0.75}
          >
            <Ionicons name="camera-outline" size={16} color={COLORS.ink} />
            <Text style={styles.secondaryActionText}>Scan receipt</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Pending Detected Spends Banner */}
      {pendingSpends.length > 0 ? (
        <TouchableOpacity
          style={styles.pendingBanner}
          onPress={() => openSpendPrompt(pendingSpends[0])}
          activeOpacity={0.75}
        >
          <View style={styles.pendingBannerLeft}>
            <Ionicons name="notifications-outline" size={16} color={COLORS.primary} />
            <Text style={styles.pendingBannerText} numberOfLines={1}>
              {pendingSpends.length === 1
                ? `${pendingSpends[0].merchant} · ${formatMoney(
                    pendingSpends[0].amount,
                    pendingSpends[0].currency
                  )}`
                : `${pendingSpends.length} detected spends waiting`}
            </Text>
          </View>
          <Text style={styles.pendingBannerAction}>Review</Text>
        </TouchableOpacity>
      ) : null}

      {/* Segmented Control */}
      <View style={styles.segmented}>
        <TouchableOpacity
          style={[styles.segBtn, subTab === 'expenses' && styles.segBtnActive]}
          onPress={() => setSubTab('expenses')}
          activeOpacity={0.8}
        >
          <Text
            style={[styles.segText, subTab === 'expenses' && styles.segTextActive]}
          >
            Expenses ({activeTrip.expenses.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.segBtn, subTab === 'balances' && styles.segBtnActive]}
          onPress={() => setSubTab('balances')}
          activeOpacity={0.8}
        >
          <Text
            style={[styles.segText, subTab === 'balances' && styles.segTextActive]}
          >
            Balances{myTransfers.length > 0 ? ` (${myTransfers.length})` : ''}
          </Text>
        </TouchableOpacity>
      </View>

      {subTab === 'expenses' ? (
        <View style={styles.sectionStack}>
          {usedCategories.length > 1 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  categoryFilter === 'all' && styles.filterChipActive,
                ]}
                onPress={() => setCategoryFilter('all')}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    categoryFilter === 'all' && styles.filterChipTextActive,
                  ]}
                >
                  All
                </Text>
              </TouchableOpacity>

              {usedCategories.map((cat) => {
                const meta = CATEGORY_META[cat];
                const active = categoryFilter === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() => setCategoryFilter(cat)}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        active && styles.filterChipTextActive,
                      ]}
                    >
                      {meta.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}

          {filteredExpenses.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>No expenses recorded yet.</Text>
            </View>
          ) : (
            <View style={styles.groupCard}>
              {filteredExpenses.map((exp, idx) => {
                const catMeta = CATEGORY_META[exp.category] ?? CATEGORY_META.other;
                const payer = memberById(exp.paidById);
                const hasCustom =
                  Boolean(exp.customShares) &&
                  Object.keys(exp.customShares ?? {}).length > 0;
                const perPerson =
                  exp.splitBetweenIds.length > 0
                    ? exp.amount / exp.splitBetweenIds.length
                    : exp.amount;
                const expanded = expandedExpenseId === exp.id;
                const isLast = idx === filteredExpenses.length - 1;
                const hasReceipt = Boolean(
                  exp.receiptStoragePath ||
                    (exp.receiptUri && !isLocalFileUnreadableOnWeb(exp.receiptUri))
                );

                return (
                  <TouchableOpacity
                    key={exp.id}
                    activeOpacity={0.75}
                    onPress={() =>
                      setExpandedExpenseId(expanded ? null : exp.id)
                    }
                    style={[
                      styles.ledgerRow,
                      !isLast && styles.rowDivider,
                    ]}
                  >
                    <View style={styles.ledgerMain}>
                      <View
                        style={[styles.catIconCircle, { backgroundColor: catMeta.bg }]}
                      >
                        <Ionicons
                          name={catMeta.icon as keyof typeof Ionicons.glyphMap}
                          size={17}
                          color={catMeta.color}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <View style={styles.titleRowInline}>
                          <Text style={styles.expenseTitle} numberOfLines={1}>
                            {exp.title}
                          </Text>
                          {hasReceipt ? (
                            <Ionicons
                              name="image-outline"
                              size={13}
                              color={COLORS.inkMuted}
                            />
                          ) : null}
                        </View>
                        <Text style={styles.expenseSub} numberOfLines={1}>
                          {payer.name} paid ·{' '}
                          {hasCustom
                            ? exp.items && exp.items.length > 0
                              ? 'Itemized split'
                              : 'Custom split'
                            : `${formatMoney(perPerson, exp.currency)}/ea`}
                        </Text>
                      </View>

                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={styles.expenseAmount}>
                          {formatMoney(exp.amount, exp.currency)}
                        </Text>
                        <Text style={styles.expenseSplitCount}>
                          {exp.splitBetweenIds.length} ways
                        </Text>
                      </View>
                    </View>

                    {expanded ? (
                      <View style={styles.expandedDetails}>
                        {/* Interactive Itemized Assignment */}
                        {exp.items && exp.items.length > 0 ? (
                          <View style={styles.itemsList}>
                            <Text style={styles.miniCaption}>
                              Tap initials to assign items
                            </Text>
                            {exp.items.map((item, itemIdx) => {
                              const assignees =
                                item.assignedToIds && item.assignedToIds.length > 0
                                  ? item.assignedToIds
                                  : exp.splitBetweenIds;
                              return (
                                <View
                                  key={`${exp.id}-it-${itemIdx}`}
                                  style={styles.itemBlock}
                                >
                                  <View style={styles.itemRow}>
                                    <Text style={styles.itemName}>{item.name}</Text>
                                    <Text style={styles.itemAmt}>
                                      {formatMoney(item.amount, exp.currency)}
                                    </Text>
                                  </View>
                                  <View style={styles.assigneeRow}>
                                    {activeTrip.members.map((m) => {
                                      const on = assignees.includes(m.id);
                                      return (
                                        <TouchableOpacity
                                          key={m.id}
                                          style={[
                                            styles.miniAvatarBtn,
                                            on
                                              ? { backgroundColor: m.color }
                                              : styles.miniAvatarOff,
                                          ]}
                                          onPress={() =>
                                            handleToggleExistingItemAssignee(
                                              exp,
                                              itemIdx,
                                              m.id
                                            )
                                          }
                                        >
                                          <Text
                                            style={[
                                              styles.miniAvatarText,
                                              !on && { color: COLORS.inkMuted },
                                            ]}
                                          >
                                            {m.name.slice(0, 1).toUpperCase()}
                                          </Text>
                                        </TouchableOpacity>
                                      );
                                    })}
                                  </View>
                                </View>
                              );
                            })}
                          </View>
                        ) : null}

                        {/* Per-person custom shares summary */}
                        {hasCustom ? (
                          <View style={styles.sharesRow}>
                            {Object.entries(exp.customShares ?? {}).map(
                              ([mId, amt]) => (
                                <View key={mId} style={styles.sharePill}>
                                  <Text style={styles.sharePillText}>
                                    {memberById(mId).name}:{' '}
                                    {formatMoney(amt, exp.currency)}
                                  </Text>
                                </View>
                              )
                            )}
                          </View>
                        ) : null}

                        {exp.notes ? (
                          <Text style={styles.expenseNotes}>{exp.notes}</Text>
                        ) : null}

                        <View style={styles.expandedFooter}>
                          <Text style={styles.expenseMetaDate}>
                            {exp.date}
                            {exp.source === 'notification'
                              ? ' · Detected spend'
                              : exp.source && exp.source !== 'manual'
                                ? ' · Scanned'
                                : ''}
                          </Text>

                          <View style={styles.footerActions}>
                            <TouchableOpacity
                              style={styles.footerLinkBtn}
                              onPress={() => openEditModal(exp)}
                            >
                              <Ionicons
                                name="create-outline"
                                size={14}
                                color={COLORS.ink}
                              />
                              <Text style={styles.footerLinkText}>Edit</Text>
                            </TouchableOpacity>

                            {hasReceipt ? (
                              <TouchableOpacity
                                style={styles.footerLinkBtn}
                                onPress={() => handleOpenReceiptViewer(exp)}
                              >
                                <Ionicons
                                  name="receipt-outline"
                                  size={13}
                                  color={COLORS.ink}
                                />
                                <Text style={styles.footerLinkText}>
                                  View receipt
                                </Text>
                              </TouchableOpacity>
                            ) : (
                              <TouchableOpacity
                                style={styles.footerLinkBtn}
                                onPress={() => setReceiptPickerExpenseId(exp.id)}
                              >
                                <Ionicons
                                  name="attach-outline"
                                  size={14}
                                  color={COLORS.inkSecondary}
                                />
                                <Text style={styles.footerMutedLinkText}>
                                  Attach receipt
                                </Text>
                              </TouchableOpacity>
                            )}

                            <TouchableOpacity
                              onPress={() => removeExpense(exp.id)}
                              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            >
                              <Text style={styles.deleteText}>Delete</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>
      ) : (
        <View style={styles.sectionStack}>
          <Text style={styles.groupHeading}>Suggested settlements</Text>
          <View style={styles.groupCard}>
            {myTransfers.length === 0 ? (
              <View style={styles.settledRow}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={18}
                  color={COLORS.success}
                />
                <Text style={styles.settledText}>
                  You're all squared up.
                </Text>
              </View>
            ) : (
              myTransfers.map((t, idx) => {
                const from = memberById(t.fromId);
                const to = memberById(t.toId);
                const isPaying = t.fromId === currentMemberId;
                const isLast = idx === myTransfers.length - 1;
                return (
                  <View
                    key={`${t.fromId}-${t.toId}-${idx}`}
                    style={[styles.transferRow, !isLast && styles.rowDivider]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.transferNames}>
                        {isPaying ? `You owe ${to.name}` : `${from.name} owes you`}
                      </Text>
                      <Text
                        style={[
                          styles.transferAmt,
                          { color: isPaying ? COLORS.danger : COLORS.success },
                        ]}
                      >
                        {formatMoney(t.amount, activeTrip.currency)}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.settleBtn}
                      onPress={() => recordSettlement(t.fromId, t.toId, t.amount)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.settleBtnText}>Settle</Text>
                    </TouchableOpacity>
                  </View>
                );
              })
            )}
          </View>

          <Text style={styles.groupHeading}>Crew breakdown</Text>
          <View style={styles.groupCard}>
            {balances.map((b, idx) => {
              const member = memberById(b.memberId);
              const positive = b.netBalance > 0.01;
              const negative = b.netBalance < -0.01;
              const isLast = idx === balances.length - 1;

              return (
                <View
                  key={b.memberId}
                  style={[styles.balanceRow, !isLast && styles.rowDivider]}
                >
                  <MemberAvatar
                    name={member.name}
                    avatarUrl={member.avatarUrl}
                    color={member.color}
                    size={32}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.memberName}>{member.name}</Text>
                    <Text style={styles.memberPaidSub}>
                      Paid {formatMoney(b.totalPaid, activeTrip.currency)}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.memberNetAmt,
                      positive && { color: COLORS.success },
                      negative && { color: COLORS.danger },
                    ]}
                  >
                    {positive
                      ? `+${formatMoney(b.netBalance, activeTrip.currency)}`
                      : negative
                        ? `-${formatMoney(-b.netBalance, activeTrip.currency)}`
                        : formatMoney(0, activeTrip.currency)}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {/* Add / Edit Expense Modal (Equal / Exact / Itemized + Cloud Receipt Photo) */}
      <AnimatedSheetModal
        visible={addModalVisible}
        onClose={() => {
          setEditingExpenseId(null);
          setAddModalVisible(false);
        }}
        sheetStyle={{ maxHeight: '88%' }}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 11 }}
        >
              <Text style={styles.modalTitle}>
                {editingExpenseId ? 'Edit Expense' : 'Add Expense'}
              </Text>
              <TextInput
                style={styles.input}
                placeholder="Description (e.g. Dinner at Single Fin)"
                placeholderTextColor={COLORS.inkMuted}
                value={titleInput}
                onChangeText={setTitleInput}
              />
              <TextInput
                style={styles.input}
                placeholder={
                  splitMode === 'itemized'
                    ? `Grand total incl. tax/tip (optional, ${activeTrip.currency})`
                    : `Amount (${activeTrip.currency})`
                }
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="decimal-pad"
                value={amountInput}
                onChangeText={setAmountInput}
              />

              <Text style={styles.fieldLabel}>Category</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 7 }}
              >
                {CATEGORY_KEYS.map((cat) => {
                  const meta = CATEGORY_META[cat];
                  const active = categoryInput === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[styles.choiceChip, active && styles.choiceChipActive]}
                      onPress={() => setCategoryInput(cat)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {meta.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={styles.fieldLabel}>Paid by</Text>
              <View style={styles.wrapRow}>
                {activeTrip.members.map((m) => {
                  const active = paidById === m.id;
                  return (
                    <TouchableOpacity
                      key={m.id}
                      style={[styles.choiceChip, active && styles.choiceChipActive]}
                      onPress={() => setPaidById(m.id)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {m.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Split Mode Switcher */}
              <Text style={styles.fieldLabel}>Split method</Text>
              <View style={styles.splitModeBar}>
                {(['equal', 'exact', 'itemized'] as SplitMode[]).map((mode) => {
                  const active = splitMode === mode;
                  return (
                    <TouchableOpacity
                      key={mode}
                      style={[
                        styles.splitModeBtn,
                        active && styles.splitModeBtnActive,
                      ]}
                      onPress={() => setSplitMode(mode)}
                    >
                      <Text
                        style={[
                          styles.splitModeText,
                          active && styles.splitModeTextActive,
                        ]}
                      >
                        {mode === 'equal'
                          ? 'Equal'
                          : mode === 'exact'
                            ? 'Exact amounts'
                            : 'By item'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {splitMode === 'equal' ? (
                <View style={styles.wrapRow}>
                  {activeTrip.members.map((m) => {
                    const active = splitIds.includes(m.id);
                    return (
                      <TouchableOpacity
                        key={m.id}
                        style={[styles.choiceChip, active && styles.choiceChipActive]}
                        onPress={() => toggleSplitMember(m.id)}
                      >
                        <Text
                          style={[
                            styles.choiceChipText,
                            active && styles.choiceChipTextActive,
                          ]}
                        >
                          {m.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : splitMode === 'exact' ? (
                <View style={{ gap: 8 }}>
                  <View style={styles.exactHeader}>
                    <Text style={styles.exactHint}>
                      {Number.isFinite(numericAmountInput) && numericAmountInput > 0
                        ? Math.abs(exactRemaining) <= 0.01
                          ? 'Balanced'
                          : `${
                              exactRemaining > 0 ? 'Remaining' : 'Over by'
                            } ${formatMoney(
                              Math.abs(exactRemaining),
                              activeTrip.currency
                            )}`
                        : `Total entered: ${formatMoney(
                            exactTotalEntered,
                            activeTrip.currency
                          )}`}
                    </Text>
                    <TouchableOpacity onPress={fillExactEvenly}>
                      <Text style={styles.fillEvenLink}>Fill evenly</Text>
                    </TouchableOpacity>
                  </View>
                  {activeTrip.members.map((m) => (
                    <View key={m.id} style={styles.exactMemberRow}>
                      <Text style={styles.exactMemberName}>{m.name}</Text>
                      <TextInput
                        style={styles.exactInput}
                        placeholder="0.00"
                        placeholderTextColor={COLORS.inkMuted}
                        keyboardType="decimal-pad"
                        value={exactDraft[m.id] ?? ''}
                        onChangeText={(txt) =>
                          setExactDraft((prev) => ({ ...prev, [m.id]: txt }))
                        }
                      />
                    </View>
                  ))}
                </View>
              ) : (
                <View style={{ gap: 8 }}>
                  {draftItems.map((it) => (
                    <View key={it.id} style={styles.draftItemCard}>
                      <View style={styles.draftItemTop}>
                        <TextInput
                          style={[styles.input, { flex: 1, minWidth: 0, paddingVertical: 8 }]}
                          placeholder="Item (e.g. Ramen)"
                          placeholderTextColor={COLORS.inkMuted}
                          value={it.name}
                          onChangeText={(name) => updateDraftItem(it.id, { name })}
                        />
                        <TextInput
                          style={[styles.input, { width: 88, paddingVertical: 8, textAlign: 'right' }]}
                          placeholder="0.00"
                          placeholderTextColor={COLORS.inkMuted}
                          keyboardType="decimal-pad"
                          value={it.amountText}
                          onChangeText={(amountText) =>
                            updateDraftItem(it.id, { amountText })
                          }
                        />
                        {draftItems.length > 1 ? (
                          <TouchableOpacity
                            onPress={() => removeDraftItem(it.id)}
                            style={{ padding: 4 }}
                          >
                            <Ionicons name="close" size={16} color={COLORS.inkMuted} />
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <View style={styles.assigneeRow}>
                        {activeTrip.members.map((m) => {
                          const on = it.assignedToIds.includes(m.id);
                          return (
                            <TouchableOpacity
                              key={m.id}
                              style={[
                                styles.miniAvatarBtn,
                                on
                                  ? { backgroundColor: m.color }
                                  : styles.miniAvatarOff,
                              ]}
                              onPress={() => toggleDraftItemMember(it.id, m.id)}
                            >
                              <Text
                                style={[
                                  styles.miniAvatarText,
                                  !on && { color: COLORS.inkMuted },
                                ]}
                              >
                                {m.name.slice(0, 1).toUpperCase()}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  ))}

                  <View style={styles.exactHeader}>
                    <Text style={styles.exactHint}>
                      Items subtotal: {formatMoney(itemizedSubtotal, activeTrip.currency)}
                    </Text>
                    <TouchableOpacity onPress={addDraftItemRow}>
                      <Text style={styles.fillEvenLink}>+ Add item</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* Cloud Receipt Attachment */}
              <View style={styles.receiptPickerRow}>
                {draftReceipt ? (
                  <View style={styles.draftReceiptPreview}>
                    <Image
                      source={{ uri: draftReceipt.uri }}
                      style={styles.draftReceiptThumb}
                    />
                    <Text style={styles.draftReceiptLabel}>
                      Receipt attached (uploads to cloud)
                    </Text>
                    <TouchableOpacity onPress={() => setDraftReceipt(null)}>
                      <Ionicons name="close" size={16} color={COLORS.inkSecondary} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.receiptActionPair}>
                    <TouchableOpacity
                      style={[styles.attachReceiptBtn, { flex: 1 }]}
                      onPress={() => handleAttachDraftReceipt('camera')}
                    >
                      <Ionicons
                        name="camera-outline"
                        size={16}
                        color={COLORS.ink}
                      />
                      <Text style={styles.attachReceiptText}>Take photo</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.attachReceiptBtn, { flex: 1 }]}
                      onPress={() => handleAttachDraftReceipt('library')}
                    >
                      <Ionicons
                        name="image-outline"
                        size={16}
                        color={COLORS.inkSecondary}
                      />
                      <Text style={styles.attachReceiptText}>Photo library</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <TextInput
                style={styles.input}
                placeholder="Notes (optional)"
                placeholderTextColor={COLORS.inkMuted}
                value={notesInput}
                onChangeText={setNotesInput}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  onPress={() => {
                    setEditingExpenseId(null);
                    setAddModalVisible(false);
                  }}
                >
                  <Text style={styles.modalCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalSaveBtn}
                  onPress={handleSaveExpense}
                >
                  <Text style={styles.modalSaveText}>
                    {editingExpenseId ? 'Save changes' : 'Save'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
      </AnimatedSheetModal>

      {/* Receipt Photo Lightbox Modal */}
      <AnimatedSheetModal
        visible={viewerVisible}
        onClose={() => setViewerVisible(false)}
        variant="lightbox"
      >
        <View style={styles.lightboxHeader}>
          <Text style={styles.lightboxTitle} numberOfLines={1}>
            {viewerTitle}
          </Text>
          <TouchableOpacity
            onPress={() => setViewerVisible(false)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <View style={styles.lightboxBody}>
          {viewerLoading && !viewerUrl ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : viewerUrl ? (
            <Image
              source={{ uri: viewerUrl }}
              style={styles.lightboxImage}
              resizeMode="contain"
            />
          ) : (
            <View style={{ alignItems: 'center', gap: 12, paddingHorizontal: 24 }}>
              <Text style={[styles.lightboxEmpty, { textAlign: 'center' }]}>
                Receipt photo wasn't synced to cloud storage yet.
              </Text>
              {viewerExpenseId ? (
                <TouchableOpacity
                  style={styles.lightboxReplaceBtn}
                  onPress={() => {
                    const targetId = viewerExpenseId;
                    setViewerVisible(false);
                    setTimeout(() => setReceiptPickerExpenseId(targetId), 180);
                  }}
                >
                  <Text style={styles.lightboxReplaceText}>Upload receipt photo</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </View>
      </AnimatedSheetModal>

      {/* Camera vs Library Chooser Modal for existing expense */}
      <AnimatedSheetModal
        visible={Boolean(receiptPickerExpenseId)}
        onClose={() => setReceiptPickerExpenseId(null)}
      >
        <Text style={styles.sourceSheetTitle}>Attach receipt</Text>
        <TouchableOpacity
          style={styles.sourceOptionBtn}
          onPress={() => {
            if (receiptPickerExpenseId) {
              void handleAttachExistingReceipt(receiptPickerExpenseId, 'camera');
            }
          }}
        >
          <Ionicons name="camera-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sourceOptionText}>Take photo with camera</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.sourceOptionBtn}
          onPress={() => {
            if (receiptPickerExpenseId) {
              void handleAttachExistingReceipt(receiptPickerExpenseId, 'library');
            }
          }}
        >
          <Ionicons name="image-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sourceOptionText}>Choose from photo library</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.sourceCancelBtn}
          onPress={() => setReceiptPickerExpenseId(null)}
        >
          <Text style={styles.modalCancelText}>Cancel</Text>
        </TouchableOpacity>
      </AnimatedSheetModal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 32,
    gap: 18,
  },
  summaryBlock: {
    gap: 4,
  },
  summaryLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  summaryTotal: {
    fontSize: 34,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  summaryStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  summaryNet: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  summaryDivider: {
    color: COLORS.inkMuted,
  },
  summarySub: {
    fontSize: 13,
    color: COLORS.inkSecondary,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  primaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.primary,
    paddingVertical: 11,
    borderRadius: 11,
  },
  primaryActionText: {
    color: COLORS.onPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    paddingVertical: 11,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryActionText: {
    color: COLORS.ink,
    fontSize: 13.5,
    fontWeight: '600',
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: '#F4D3BE',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 10,
  },
  pendingBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  pendingBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.ink,
    flex: 1,
  },
  pendingBannerAction: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.primary,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 11,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
  },
  segText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  segTextActive: {
    color: COLORS.ink,
    fontWeight: '600',
  },
  sectionStack: {
    gap: 12,
  },
  filterRow: {
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'transparent',
  },
  filterChipActive: {
    backgroundColor: COLORS.primary,
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  filterChipTextActive: {
    color: COLORS.onPrimary,
    fontWeight: '600',
  },
  groupHeading: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 4,
    marginLeft: 2,
  },
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  ledgerRow: {
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  ledgerMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  catIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRowInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  expenseTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
    flexShrink: 1,
  },
  expenseSub: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  expenseAmount: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
    fontVariant: ['tabular-nums'],
  },
  expenseSplitCount: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    marginTop: 2,
  },
  expandedDetails: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.borderSubtle,
    gap: 10,
  },
  miniCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.inkMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  itemsList: {
    gap: 8,
  },
  itemBlock: {
    gap: 5,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  itemName: {
    fontSize: 13,
    color: COLORS.ink,
  },
  itemAmt: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.ink,
    fontVariant: ['tabular-nums'],
  },
  assigneeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  miniAvatarBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniAvatarOff: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  miniAvatarText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  sharesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  sharePill: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  sharePillText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  expenseNotes: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
  },
  expandedFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  expenseMetaDate: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  footerLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  footerLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  footerMutedLinkText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  deleteText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.danger,
  },
  settledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 16,
  },
  settledText: {
    fontSize: 13.5,
    color: COLORS.inkSecondary,
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  transferNames: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  transferAmt: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  settleBtn: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  settleBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  memberAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberInitial: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  memberName: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  memberPaidSub: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    marginTop: 1,
  },
  memberNetAmt: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  emptyBox: {
    padding: 28,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13.5,
    color: COLORS.inkMuted,
  },
  noTripContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  noTripTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
    marginTop: 4,
  },
  noTripSub: {
    fontSize: 13.5,
    color: COLORS.inkSecondary,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 280,
  },
  noTripBtn: {
    marginTop: 10,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
  },
  noTripBtnText: {
    color: COLORS.onPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(23,22,20,0.46)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '88%',
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  choiceChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  choiceChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  choiceChipText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  choiceChipTextActive: {
    color: COLORS.onPrimary,
  },
  splitModeBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 10,
    padding: 3,
  },
  splitModeBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: 'center',
  },
  splitModeBtnActive: {
    backgroundColor: COLORS.surface,
  },
  splitModeText: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  splitModeTextActive: {
    color: COLORS.ink,
    fontWeight: '600',
  },
  exactHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  exactHint: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  fillEvenLink: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.primary,
  },
  exactMemberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  exactMemberName: {
    fontSize: 13.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  exactInput: {
    width: 104,
    backgroundColor: COLORS.bg,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 14,
    color: COLORS.ink,
    textAlign: 'right',
    borderWidth: 1,
    borderColor: COLORS.border,
    fontVariant: ['tabular-nums'],
  },
  draftItemCard: {
    backgroundColor: COLORS.bg,
    borderRadius: 11,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 8,
  },
  draftItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  receiptPickerRow: {
    marginTop: 2,
  },
  attachReceiptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  attachReceiptText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  draftReceiptPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  draftReceiptThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
  },
  draftReceiptLabel: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
  },
  modalCancelText: {
    fontWeight: '600',
    color: COLORS.inkSecondary,
    fontSize: 14,
  },
  modalSaveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
  },
  modalSaveText: {
    fontWeight: '600',
    color: COLORS.onPrimary,
    fontSize: 14,
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,14,12,0.88)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  lightboxCard: {
    width: '100%',
    maxWidth: 430,
    height: '78%',
    gap: 12,
  },
  lightboxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  lightboxTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  lightboxBody: {
    flex: 1,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#1B1917',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImage: {
    width: '100%',
    height: '100%',
  },
  lightboxEmpty: {
    fontSize: 13.5,
    color: 'rgba(255,255,255,0.7)',
  },
  lightboxReplaceBtn: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  lightboxReplaceText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.ink,
  },
  receiptActionPair: {
    flexDirection: 'row',
    gap: 8,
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
});
