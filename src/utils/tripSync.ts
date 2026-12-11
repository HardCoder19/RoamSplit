import { Expense, Friend, ItineraryStop, SettlementRecord, Trip } from '../types';

function unionStrings(a?: string[], b?: string[], cap = 200): string[] | undefined {
  const merged = Array.from(new Set([...(a ?? []), ...(b ?? [])]));
  if (merged.length === 0) return undefined;
  return merged.slice(-cap);
}

function mergeExpenseRecord(older: Expense, newer: Expense): Expense {
  return {
    ...older,
    ...newer,
    // Preserve cloud receipt path / local URI if only one side uploaded it
    receiptStoragePath: newer.receiptStoragePath ?? older.receiptStoragePath,
    receiptUri: newer.receiptUri ?? older.receiptUri,
    // Preserve itemized breakdown if the other side didn't touch it
    items: newer.items ?? older.items,
    customShares: newer.customShares ?? older.customShares,
  };
}

function mergeExpenses(
  olderList: Expense[],
  newerList: Expense[],
  deletedIds: Set<string>
): Expense[] {
  const map = new Map<string, Expense>();
  for (const exp of olderList) {
    if (!deletedIds.has(exp.id)) {
      map.set(exp.id, exp);
    }
  }
  for (const exp of newerList) {
    if (deletedIds.has(exp.id)) continue;
    const prev = map.get(exp.id);
    map.set(exp.id, prev ? mergeExpenseRecord(prev, exp) : exp);
  }
  // Keep newest expenses first (preserving newerList ordering for items in newerList)
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const exp of newerList) {
    if (map.has(exp.id) && !seen.has(exp.id)) {
      seen.add(exp.id);
      orderedIds.push(exp.id);
    }
  }
  for (const exp of olderList) {
    if (map.has(exp.id) && !seen.has(exp.id)) {
      seen.add(exp.id);
      orderedIds.push(exp.id);
    }
  }
  return orderedIds.map((id) => map.get(id)!);
}

function mergeSettlements(
  olderList: SettlementRecord[],
  newerList: SettlementRecord[]
): SettlementRecord[] {
  const map = new Map<string, SettlementRecord>();
  for (const s of olderList) map.set(s.id, s);
  for (const s of newerList) map.set(s.id, s);
  return Array.from(map.values()).sort((a, b) =>
    b.settledAt.localeCompare(a.settledAt)
  );
}

function mergeMembers(
  olderList: Friend[],
  newerList: Friend[],
  deletedIds: Set<string>
): Friend[] {
  const map = new Map<string, Friend>();
  const userIdToMemberId = new Map<string, string>();

  const upsertMember = (m: Friend, preferIncoming: boolean) => {
    if (deletedIds.has(m.id)) return;
    const existingId =
      (m.userId && userIdToMemberId.get(m.userId)) ||
      (map.has(m.id) ? m.id : undefined);

    if (existingId && map.has(existingId)) {
      const prev = map.get(existingId)!;
      const merged: Friend = preferIncoming
        ? {
            ...prev,
            ...m,
            id: prev.id,
            email: m.email ?? prev.email,
            userId: m.userId ?? prev.userId,
            avatarUrl: m.avatarUrl ?? prev.avatarUrl,
          }
        : {
            ...m,
            ...prev,
            email: prev.email ?? m.email,
            userId: prev.userId ?? m.userId,
            avatarUrl: prev.avatarUrl ?? m.avatarUrl,
          };
      map.set(prev.id, merged);
      if (merged.userId) userIdToMemberId.set(merged.userId, merged.id);
      return;
    }

    map.set(m.id, m);
    if (m.userId) userIdToMemberId.set(m.userId, m.id);
  };

  for (const m of newerList) upsertMember(m, true);
  for (const m of olderList) upsertMember(m, false);
  return Array.from(map.values());
}

function mergeStops(
  olderTrip: Trip,
  newerTrip: Trip,
  deletedStopIds: Set<string>
): ItineraryStop[] {
  const olderVer = olderTrip.itineraryVersion ?? 0;
  const newerVer = newerTrip.itineraryVersion ?? 0;
  if (newerVer > olderVer) {
    return newerTrip.stops.filter((s) => !deletedStopIds.has(s.id));
  }
  if (olderVer > newerVer) {
    return olderTrip.stops.filter((s) => !deletedStopIds.has(s.id));
  }

  const map = new Map<string, ItineraryStop>();
  const order: string[] = [];
  for (const s of olderTrip.stops) {
    if (deletedStopIds.has(s.id)) continue;
    map.set(s.id, s);
    order.push(s.id);
  }
  for (const s of newerTrip.stops) {
    if (deletedStopIds.has(s.id)) continue;
    const prev = map.get(s.id);
    if (prev) {
      map.set(s.id, {
        ...prev,
        ...s,
        imageUrl: s.imageUrl ?? prev.imageUrl,
      });
    } else {
      map.set(s.id, s);
      order.push(s.id);
    }
  }
  return order.map((id) => map.get(id)!).filter(Boolean);
}

/**
 * Merges two snapshots of the same trip without losing concurrent expenses,
 * settlements, crew additions, avatar updates, or stops made by different crewmates.
 * Explicit deletions are honored via tombstone ID lists.
 */
export function mergeTripSnapshots(local: Trip, remote: Trip): Trip {
  if (local.id !== remote.id) return remote;

  const remoteIsNewer = remote.updatedAt >= local.updatedAt;
  const newer = remoteIsNewer ? remote : local;
  const older = remoteIsNewer ? local : remote;

  const deletedExpenseIds = unionStrings(
    local.deletedExpenseIds,
    remote.deletedExpenseIds
  );
  const deletedStopIds = unionStrings(local.deletedStopIds, remote.deletedStopIds);
  const deletedMemberIds = unionStrings(
    local.deletedMemberIds,
    remote.deletedMemberIds
  );

  const deletedExpSet = new Set(deletedExpenseIds ?? []);
  const deletedStopSet = new Set(deletedStopIds ?? []);
  const deletedMemberSet = new Set(deletedMemberIds ?? []);

  return {
    ...older,
    ...newer,
    ownerUserId: remote.ownerUserId ?? local.ownerUserId,
    ownerMemberId: newer.ownerMemberId ?? older.ownerMemberId,
    itineraryVersion: Math.max(
      local.itineraryVersion ?? 0,
      remote.itineraryVersion ?? 0
    ),
    members: mergeMembers(older.members, newer.members, deletedMemberSet),
    stops: mergeStops(older, newer, deletedStopSet),
    expenses: mergeExpenses(older.expenses, newer.expenses, deletedExpSet),
    settlements: mergeSettlements(older.settlements, newer.settlements),
    deletedExpenseIds,
    deletedStopIds,
    deletedMemberIds,
    updatedAt: newer.updatedAt,
  };
}
