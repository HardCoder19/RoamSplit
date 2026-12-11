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

export function calculateMemberBalances(
  members: Friend[],
  expenses: Expense[],
  settlements: SettlementRecord[]
): MemberBalance[] {
  const paidMap: Record<string, number> = {};
  const owedMap: Record<string, number> = {};
  const netMap: Record<string, number> = {};

  for (const m of members) {
    paidMap[m.id] = 0;
    owedMap[m.id] = 0;
    netMap[m.id] = 0;
  }

  for (const exp of expenses) {
    if (exp.amount <= 0) continue;

    if (paidMap[exp.paidById] !== undefined) {
      paidMap[exp.paidById] += exp.amount;
      netMap[exp.paidById] += exp.amount;
    }

    if (exp.customShares && Object.keys(exp.customShares).length > 0) {
      for (const [memberId, share] of Object.entries(exp.customShares)) {
        if (owedMap[memberId] !== undefined) {
          owedMap[memberId] += share;
          netMap[memberId] -= share;
        }
      }
    } else {
      const participants = exp.splitBetweenIds.filter(
        (id) => owedMap[id] !== undefined
      );
      if (participants.length > 0) {
        const share = exp.amount / participants.length;
        for (const id of participants) {
          owedMap[id] += share;
          netMap[id] -= share;
        }
      }
    }
  }

  // Apply recorded settlements: if A pays B $X, A's net increases by X and B's decreases by X
  for (const s of settlements) {
    if (netMap[s.fromId] !== undefined) {
      netMap[s.fromId] += s.amount;
    }
    if (netMap[s.toId] !== undefined) {
      netMap[s.toId] -= s.amount;
    }
  }

  return members.map((m) => ({
    memberId: m.id,
    totalPaid: roundCents(paidMap[m.id] ?? 0),
    totalOwed: roundCents(owedMap[m.id] ?? 0),
    netBalance: roundCents(netMap[m.id] ?? 0),
  }));
}

/**
 * Greedy debt-simplification algorithm that minimizes the number of transfers
 * needed for all friends to settle up cleanly.
 */
export function computeMinimalTransfers(
  balances: MemberBalance[]
): SuggestedTransfer[] {
  const debtors = balances
    .filter((b) => b.netBalance < -0.01)
    .map((b) => ({ id: b.memberId, remaining: roundCents(-b.netBalance) }))
    .sort((a, b) => b.remaining - a.remaining);

  const creditors = balances
    .filter((b) => b.netBalance > 0.01)
    .map((b) => ({ id: b.memberId, remaining: roundCents(b.netBalance) }))
    .sort((a, b) => b.remaining - a.remaining);

  const transfers: SuggestedTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const amount = roundCents(Math.min(debtor.remaining, creditor.remaining));

    if (amount > 0.01) {
      transfers.push({
        fromId: debtor.id,
        toId: creditor.id,
        amount,
      });
    }

    debtor.remaining = roundCents(debtor.remaining - amount);
    creditor.remaining = roundCents(creditor.remaining - amount);

    if (debtor.remaining <= 0.01) i++;
    if (creditor.remaining <= 0.01) j++;
  }

  return transfers;
}

export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes exact per-member shares from itemized receipt rows, scaling
 * proportionally if the bill grand total includes tax/tip beyond item subtotals.
 */
export function computeCustomSharesFromItems(
  items: ExpenseLineItem[],
  totalAmount: number,
  fallbackMemberIds: string[]
): Record<string, number> {
  const rawTotals: Record<string, number> = {};
  let itemsSum = 0;

  for (const item of items) {
    if (!Number.isFinite(item.amount) || item.amount <= 0) continue;
    const assignees =
      item.assignedToIds && item.assignedToIds.length > 0
        ? item.assignedToIds
        : fallbackMemberIds;
    if (assignees.length === 0) continue;

    const perPerson = item.amount / assignees.length;
    for (const id of assignees) {
      rawTotals[id] = (rawTotals[id] ?? 0) + perPerson;
    }
    itemsSum += item.amount;
  }

  const memberIds = Object.keys(rawTotals);
  if (memberIds.length === 0) return {};

  const target = totalAmount > 0 ? totalAmount : itemsSum;
  const scale = itemsSum > 0 ? target / itemsSum : 1;

  const shares: Record<string, number> = {};
  let running = 0;
  let largestId = memberIds[0];
  let largestVal = -1;

  for (const id of memberIds) {
    const val = roundCents(rawTotals[id] * scale);
    shares[id] = val;
    running = roundCents(running + val);
    if (val > largestVal) {
      largestVal = val;
      largestId = id;
    }
  }

  const diff = roundCents(target - running);
  if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.1 && largestId) {
    shares[largestId] = roundCents(shares[largestId] + diff);
  }

  return shares;
}
