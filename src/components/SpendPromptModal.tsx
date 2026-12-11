import React, { useEffect, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { AnimatedSheetModal } from './AnimatedSheetModal';
import { CATEGORY_META, COLORS } from '../theme/colors';
import { ExpenseCategory, PendingSpendAlert } from '../types';
import { formatMoney } from '../utils/settlements';

const CATEGORY_KEYS = Object.keys(CATEGORY_META) as ExpenseCategory[];

export const SpendPromptModal: React.FC = () => {
  const {
    activeTrip,
    settings,
    activeSpendPrompt,
    dismissSpendPrompt,
    acceptSpendAlert,
  } = useApp();

  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('food');
  const [paidById, setPaidById] = useState(settings.currentUserId);
  const [splitIds, setSplitIds] = useState<string[]>([]);
  const lastPromptRef = useRef<PendingSpendAlert | null>(null);

  if (activeSpendPrompt) {
    lastPromptRef.current = activeSpendPrompt;
  }

  useEffect(() => {
    if (!activeSpendPrompt || !activeTrip) return;
    setTitle(activeSpendPrompt.merchant);
    setAmount(activeSpendPrompt.amount.toFixed(2));
    setCategory(activeSpendPrompt.category);
    setPaidById(
      activeTrip.members.some((m) => m.id === settings.currentUserId)
        ? settings.currentUserId
        : activeTrip.members[0]?.id ?? 'u-you'
    );
    setSplitIds(activeTrip.members.map((m) => m.id));
  }, [activeSpendPrompt, activeTrip, settings.currentUserId]);

  const displayPrompt = activeSpendPrompt ?? lastPromptRef.current;
  if (!displayPrompt || !activeTrip) return null;

  const isVisible = Boolean(activeSpendPrompt);
  const numericAmount = parseFloat(amount);
  const validAmount = Number.isFinite(numericAmount) && numericAmount > 0;
  const perPerson =
    validAmount && splitIds.length > 0 ? numericAmount / splitIds.length : 0;

  const toggleMember = (id: string) => {
    setSplitIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleConfirm = () => {
    if (!validAmount || !activeSpendPrompt) return;
    acceptSpendAlert(activeSpendPrompt.id, {
      title: title.trim() || activeSpendPrompt.merchant,
      amount: Math.round(numericAmount * 100) / 100,
      currency: activeSpendPrompt.currency || activeTrip.currency,
      category,
      paidById,
      splitBetweenIds: splitIds,
    });
  };

  return (
    <AnimatedSheetModal
      visible={isVisible}
      onClose={() => dismissSpendPrompt(displayPrompt.id, false)}
    >
      <View style={styles.headerRow}>
        <View style={styles.sourceBadge}>
          <Ionicons name="notifications-outline" size={14} color={COLORS.primary} />
          <Text style={styles.sourceText}>
            {displayPrompt.sourceApp} · Spend detected
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => dismissSpendPrompt(displayPrompt.id, false)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="close" size={19} color={COLORS.inkSecondary} />
        </TouchableOpacity>
      </View>

      <Text style={styles.question}>
        Add this spend to {activeTrip.name}?
      </Text>

      <View style={styles.amountRow}>
        <TextInput
          style={[styles.input, { flex: 1.5 }]}
          value={title}
          onChangeText={setTitle}
          placeholder="Merchant or description"
          placeholderTextColor={COLORS.inkMuted}
        />
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder={displayPrompt.currency}
          placeholderTextColor={COLORS.inkMuted}
        />
      </View>

      <Text style={styles.fieldLabel}>Category</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 7 }}
      >
        {CATEGORY_KEYS.map((cat) => {
          const active = category === cat;
          return (
            <TouchableOpacity
              key={cat}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => setCategory(cat)}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {CATEGORY_META[cat].label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <Text style={styles.fieldLabel}>
        Split between ({splitIds.length})
        {perPerson > 0
          ? ` · ${formatMoney(perPerson, displayPrompt.currency)}/ea`
          : ''}
      </Text>
      <View style={styles.wrapRow}>
        {activeTrip.members.map((m) => {
          const active = splitIds.includes(m.id);
          return (
            <TouchableOpacity
              key={m.id}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => toggleMember(m.id)}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {m.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.ignoreBtn}
          onPress={() => dismissSpendPrompt(displayPrompt.id, true)}
        >
          <Text style={styles.ignoreBtnText}>Ignore</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.addBtn, !validAmount && styles.addBtnDisabled]}
          onPress={handleConfirm}
          disabled={!validAmount}
        >
          <Text style={styles.addBtnText}>Add to split</Text>
        </TouchableOpacity>
      </View>
    </AnimatedSheetModal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(23,22,20,0.46)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  sourceText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.primary,
  },
  question: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  amountRow: {
    flexDirection: 'row',
    gap: 10,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 12,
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
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  chipTextActive: {
    color: COLORS.onPrimary,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  ignoreBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
  },
  ignoreBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  addBtn: {
    flex: 1.4,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
  },
  addBtnDisabled: {
    backgroundColor: COLORS.border,
  },
  addBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.onPrimary,
  },
});
