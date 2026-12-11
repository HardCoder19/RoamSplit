export type DestinationTheme =
  | 'beach'
  | 'mountain'
  | 'city'
  | 'culture'
  | 'food'
  | 'flight'
  | 'nature'
  | 'nightlife'
  | 'roadtrip'
  | 'snow';

export type TransportMode = 'flight' | 'train' | 'car' | 'ferry' | 'walk';

export type ExpenseCategory =
  | 'food'
  | 'stay'
  | 'transport'
  | 'activity'
  | 'shopping'
  | 'other';

export interface Friend {
  id: string;
  name: string;
  avatarEmoji: string;
  color: string;
  email?: string;
  userId?: string;
  avatarUrl?: string;
}

export interface ItineraryStop {
  id: string;
  day: number;
  title: string;
  placeName: string;
  country?: string;
  mapLocation?: string;
  theme: DestinationTheme;
  transportFromPrev: TransportMode;
  timeLabel?: string;
  notes?: string;
  highlights?: string[];
  estimatedCost?: number;
  imageUrl?: string;
  lat: number;
  lng: number;
}

export interface ExpenseLineItem {
  name: string;
  amount: number;
  assignedToIds?: string[];
}

export interface Expense {
  id: string;
  tripId: string;
  title: string;
  merchant?: string;
  amount: number;
  currency: string;
  category: ExpenseCategory;
  paidById: string;
  splitBetweenIds: string[];
  customShares?: Record<string, number>;
  items?: ExpenseLineItem[];
  receiptUri?: string;
  receiptStoragePath?: string;
  date: string;
  notes?: string;
  source?: 'manual' | 'ai-receipt' | 'ai-chat' | 'notification';
}

export interface PendingSpendAlert {
  id: string;
  merchant: string;
  amount: number;
  currency: string;
  category: ExpenseCategory;
  sourceApp: string;
  rawText: string;
  detectedAt: string;
}

export interface SettlementRecord {
  id: string;
  tripId: string;
  fromId: string;
  toId: string;
  amount: number;
  currency: string;
  settledAt: string;
}

export interface Trip {
  id: string;
  name: string;
  destinationSummary: string;
  startDate: string;
  endDate: string;
  currency: string;
  inviteCode: string;
  ownerUserId?: string;
  ownerMemberId?: string;
  members: Friend[];
  stops: ItineraryStop[];
  expenses: Expense[];
  settlements: SettlementRecord[];
  deletedExpenseIds?: string[];
  deletedStopIds?: string[];
  deletedMemberIds?: string[];
  itineraryVersion?: number;
  updatedAt: string;
}

export interface SuggestedTransfer {
  fromId: string;
  toId: string;
  amount: number;
}

export interface MemberBalance {
  memberId: string;
  totalPaid: number;
  totalOwed: number;
  netBalance: number; // positive => others owe this person; negative => owes others
}

export interface ExpenseProposal {
  kind: 'add_expense';
  title: string;
  merchant?: string;
  amount: number;
  currency: string;
  category: ExpenseCategory;
  paidById: string;
  splitBetweenIds: string[];
  customShares?: Record<string, number>;
  items?: ExpenseLineItem[];
  notes?: string;
  receiptUri?: string;
  receiptStoragePath?: string;
  applied?: boolean;
}

export interface ItineraryProposal {
  kind: 'replace_itinerary' | 'append_stops';
  tripName?: string;
  destinationSummary?: string;
  stops: Omit<ItineraryStop, 'id'>[];
  applied?: boolean;
}

export type AIActionProposal = ExpenseProposal | ItineraryProposal;

export interface ChatAttachment {
  type: 'image' | 'document';
  name: string;
  uri: string;
  mimeType: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  attachment?: ChatAttachment;
  proposal?: AIActionProposal;
  isDemoResponse?: boolean;
}

export interface AppSettings {
  currentUserId: string;
  geminiApiKey: string;
  geminiModel: string;
  useEdgeFunction: boolean;
}

export type ActiveTab = 'journey' | 'splits' | 'ai' | 'crew';
