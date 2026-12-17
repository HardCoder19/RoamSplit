import {
  Expense,
  ExpenseLineItem,
  Friend,
  MemberBalance,
  SettlementRecord,
  SuggestedTransfer,
} from '../types';
import { CURRENCY_SYMBOLS } from '../theme/colors';

export function formatMoney(amount: number, currency = 'USD'): string {
  const symbol = CURRENCY_SYMBOLS[currency.toUpperCase()] ?? `${currency} `;
  const abs = Math.abs(amount);
  const formatted =
    currency.toUpperCase() === 'JPY'
      ? Math.round(abs).toLocaleString('en-US')
      : abs.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  return amount < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

function toCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Largest-remainder (Hamilton) integer-cent allocation.
 * Guarantees sum of allocated cents equals targetCents exactly with zero penny drift.
 */
function allocateCentsByWeights(
  weights: Array<{ id: string; weight: number }>,
  targetCents: number
): Record<string, number> {
  const positive = weights.filter((w) => w.weight > 0);
  if (positive.length === 0 || targetCents <= 0) return {};

  const weightSum = positive.reduce((sum, w) => sum + w.weight, 0);
  const entries = positive.map((w, index) => {
    const exact = (w.weight / weightSum) * targetCents;
    const floor = Math.floor(exact);
    return {
      id: w.id,
      floor,
      remainder: exact - floor,
      index,
    };
  });

  let allocated = entries.reduce((sum, e) => sum + e.floor, 0);
  let leftover = targetCents - allocated;

  // Give remaining pennies to whoever has the largest fractional remainder
  const byRemainder = [...entries].sort(
    (a, b) => b.remainder - a.remainder || a.index - b.index
  );
  for (let i = 0; i < leftover && i < byRemainder.length; i++) {
    byRemainder[i].floor += 1;
    allocated += 1;
  }

  const result: Record<string, number> = {};
  for (const e of entries) {
    result[e.id] = e.floor;
  }
  return result;
}

/**
 * Calculates exact integer-cent balances for all active trip members.
 * Preserves the strict zero-sum invariant (sum(netBalance) === 0):
 * - Deduplicates participants on equal splits and allocates exact cents (no $0.01 drift)
 * - Credits the payer only for shares owed by active crew members (preventing
 *   orphaned balances when a past member leaves or is removed from the trip)
 * - Only applies settlements where both members are active
 */
export function calculateMemberBalances(
  members: Friend[],
  expenses: Expense[],
  settlements: SettlementRecord[]
): MemberBalance[] {
  const paidCents: Record<string, number> = {};
  const owedCents: Record<string, number> = {};
  const netCents: Record<string, number> = {};

  for (const m of members) {
    paidCents[m.id] = 0;
    owedCents[m.id] = 0;
    netCents[m.id] = 0;
  }

  for (const exp of expenses) {
    const expTotalCents = toCents(exp.amount);
    if (expTotalCents <= 0) continue;

    const payerActive = paidCents[exp.paidById] !== undefined;
    if (!payerActive) continue;

    let activeOwedTotalCents = 0;

    if (exp.customShares && Object.keys(exp.customShares).length > 0) {
      for (const [memberId, share] of Object.entries(exp.customShares)) {
        const shareCents = toCents(share);
        if (owedCents[memberId] !== undefined && shareCents > 0) {
          owedCents[memberId] += shareCents;
          netCents[memberId] -= shareCents;
          activeOwedTotalCents += shareCents;
        }
      }
    } else {
      const participants = Array.from(
        new Set(exp.splitBetweenIds.filter((id) => owedCents[id] !== undefined))
      );
      if (participants.length > 0) {
        const perMemberCents = allocateCentsByWeights(
          participants.map((id) => ({ id, weight: 1 })),
          expTotalCents
        );
        for (const [id, shareCents] of Object.entries(perMemberCents)) {
          owedCents[id] += shareCents;
          netCents[id] -= shareCents;
          activeOwedTotalCents += shareCents;
        }
      }
    }

    if (activeOwedTotalCents > 0) {
      paidCents[exp.paidById] += expTotalCents;
      // Credit net balance by activeOwedTotalCents so sum(netCents) is strictly 0
      // even if an expense previously included a member who has since been removed.
      netCents[exp.paidById] += activeOwedTotalCents;
    }
  }

  // Apply recorded settlements between active members
  for (const s of settlements) {
    const amountCents = toCents(s.amount);
    if (amountCents <= 0) continue;
    if (netCents[s.fromId] !== undefined && netCents[s.toId] !== undefined) {
      netCents[s.fromId] += amountCents;
      netCents[s.toId] -= amountCents;
    }
  }

  return members.map((m) => ({
    memberId: m.id,
    totalPaid: fromCents(paidCents[m.id] ?? 0),
    totalOwed: fromCents(owedCents[m.id] ?? 0),
    netBalance: fromCents(netCents[m.id] ?? 0),
  }));
}

/**
 * Exact-cent debt-simplification algorithm that minimizes transfer count:
 * 1. Exact 1-to-1 pair matches (debtor === creditor) settle directly
 * 2. Exact 2-to-1 and 1-to-2 subset matches settle without unnecessary splits
 * 3. Largest-first greedy resolves remaining balances cleanly to the exact cent
 */
export function computeMinimalTransfers(
  balances: MemberBalance[]
): SuggestedTransfer[] {
  const debtors = balances
    .map((b) => ({ id: b.memberId, remaining: toCents(-b.netBalance) }))
    .filter((d) => d.remaining >= 1)
    .sort((a, b) => b.remaining - a.remaining);

  const creditors = balances
    .map((b) => ({ id: b.memberId, remaining: toCents(b.netBalance) }))
    .filter((c) => c.remaining >= 1)
    .sort((a, b) => b.remaining - a.remaining);

  const transfers: SuggestedTransfer[] = [];

  // Pass 1: Exact 1-to-1 pair matches
  for (const d of debtors) {
    if (d.remaining < 1) continue;
    const exactCreditor = creditors.find(
      (c) => c.remaining >= 1 && c.remaining === d.remaining
    );
    if (exactCreditor) {
      transfers.push({
        fromId: d.id,
        toId: exactCreditor.id,
        amount: fromCents(d.remaining),
      });
      d.remaining = 0;
      exactCreditor.remaining = 0;
    }
  }

  // Pass 2: Exact 2-debtors -> 1-creditor and 1-debtor -> 2-creditors matches
  if (debtors.length <= 16 && creditors.length <= 16) {
    let matched = true;
    while (matched) {
      matched = false;

      // 2 debtors sum exactly to 1 creditor
      for (const c of creditors) {
        if (c.remaining < 1) continue;
        let foundPair: [number, number] | null = null;
        for (let i = 0; i < debtors.length && !foundPair; i++) {
          if (debtors[i].remaining < 1) continue;
          for (let j = i + 1; j < debtors.length; j++) {
            if (debtors[j].remaining < 1) continue;
            if (debtors[i].remaining + debtors[j].remaining === c.remaining) {
              foundPair = [i, j];
              break;
            }
          }
        }
        if (foundPair) {
          const [i, j] = foundPair;
          transfers.push({
            fromId: debtors[i].id,
            toId: c.id,
            amount: fromCents(debtors[i].remaining),
          });
          transfers.push({
            fromId: debtors[j].id,
            toId: c.id,
            amount: fromCents(debtors[j].remaining),
          });
          debtors[i].remaining = 0;
          debtors[j].remaining = 0;
          c.remaining = 0;
          matched = true;
        }
      }

      // 1 debtor equals sum of 2 creditors
      for (const d of debtors) {
        if (d.remaining < 1) continue;
        let foundPair: [number, number] | null = null;
        for (let i = 0; i < creditors.length && !foundPair; i++) {
          if (creditors[i].remaining < 1) continue;
          for (let j = i + 1; j < creditors.length; j++) {
            if (creditors[j].remaining < 1) continue;
            if (creditors[i].remaining + creditors[j].remaining === d.remaining) {
              foundPair = [i, j];
              break;
            }
          }
        }
        if (foundPair) {
          const [i, j] = foundPair;
          transfers.push({
            fromId: d.id,
            toId: creditors[i].id,
            amount: fromCents(creditors[i].remaining),
          });
          transfers.push({
            fromId: d.id,
            toId: creditors[j].id,
            amount: fromCents(creditors[j].remaining),
          });
          creditors[i].remaining = 0;
          creditors[j].remaining = 0;
          d.remaining = 0;
          matched = true;
        }
      }
    }
  }

  // Pass 3: Largest-first greedy for remaining balances
  const remDebtors = debtors
    .filter((d) => d.remaining >= 1)
    .sort((a, b) => b.remaining - a.remaining);
  const remCreditors = creditors
    .filter((c) => c.remaining >= 1)
    .sort((a, b) => b.remaining - a.remaining);

  let i = 0;
  let j = 0;
  while (i < remDebtors.length && j < remCreditors.length) {
    const debtor = remDebtors[i];
    const creditor = remCreditors[j];
    const amountCents = Math.min(debtor.remaining, creditor.remaining);

    if (amountCents >= 1) {
      transfers.push({
        fromId: debtor.id,
        toId: creditor.id,
        amount: fromCents(amountCents),
      });
    }

    debtor.remaining -= amountCents;
    creditor.remaining -= amountCents;

    if (debtor.remaining < 1) i++;
    if (creditor.remaining < 1) j++;
  }

  return transfers;
}

/**
 * Computes exact per-member shares from itemized receipt rows, scaling
 * proportionally if the bill grand total includes tax/tip beyond item subtotals.
 * Uses largest-remainder integer-cent allocation so shares always sum to target exactly.
 */
export function computeCustomSharesFromItems(
  items: ExpenseLineItem[],
  totalAmount: number,
  fallbackMemberIds: string[]
): Record<string, number> {
  const rawTotals: Record<string, number> = {};
  let itemsSum = 0;

  const uniqueFallback = Array.from(new Set(fallbackMemberIds));

  for (const item of items) {
    if (!Number.isFinite(item.amount) || item.amount <= 0) continue;
    const assignees =
      item.assignedToIds && item.assignedToIds.length > 0
        ? Array.from(new Set(item.assignedToIds))
        : uniqueFallback;
    if (assignees.length === 0) continue;

    const perPerson = item.amount / assignees.length;
    for (const id of assignees) {
      rawTotals[id] = (rawTotals[id] ?? 0) + perPerson;
    }
    itemsSum += item.amount;
  }

  const memberIds = Object.keys(rawTotals);
  if (memberIds.length === 0) return {};

  const targetCents = toCents(totalAmount > 0 ? totalAmount : itemsSum);
  const allocatedCents = allocateCentsByWeights(
    memberIds.map((id) => ({ id, weight: rawTotals[id] })),
    targetCents
  );

  const shares: Record<string, number> = {};
  for (const [id, cents] of Object.entries(allocatedCents)) {
    shares[id] = fromCents(cents);
  }
  return shares;
}
