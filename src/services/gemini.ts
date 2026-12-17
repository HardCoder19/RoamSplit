import {
  AIActionProposal,
  AppSettings,
  ChatMessage,
  DestinationTheme,
  ExpenseCategory,
  ExpenseProposal,
  Friend,
  ItineraryProposal,
  ItineraryStop,
  TransportMode,
  Trip,
} from '../types';
import { LoadedAttachmentData } from '../utils/fileHelpers';
import { computeCustomSharesFromItems, roundCents } from '../utils/settlements';
import { supabase } from './supabase';

const VALID_THEMES: DestinationTheme[] = [
  'beach',
  'mountain',
  'city',
  'culture',
  'food',
  'flight',
  'nature',
  'nightlife',
  'roadtrip',
  'snow',
];

const VALID_TRANSPORTS: TransportMode[] = ['flight', 'train', 'car', 'ferry', 'walk'];

const VALID_CATEGORIES: ExpenseCategory[] = [
  'food',
  'stay',
  'transport',
  'activity',
  'shopping',
  'other',
];

export interface AssistantRequest {
  prompt: string;
  trip: Trip;
  settings: AppSettings;
  history?: ChatMessage[];
  attachment?: {
    type: 'image' | 'document';
    name: string;
    uri: string;
    data: LoadedAttachmentData;
  };
}

export interface AssistantResult {
  reply: string;
  proposal?: AIActionProposal;
  isDemoResponse: boolean;
}

function buildSystemInstruction(trip: Trip, currentUserId: string): string {
  const memberList = trip.members
    .map((m) => `- ${m.name} (id: "${m.id}"${m.id === currentUserId ? ', current user' : ''})`)
    .join('\n');

  const stopSummary =
    trip.stops.length > 0
      ? trip.stops
          .slice(0, 12)
          .map((s) => `Day ${s.day}: ${s.placeName} (${s.title})`)
          .join('; ')
      : 'None yet';

  return `You are RoamSplit AI, a concise, accurate trip planning and cost-splitting assistant for a group of friends.

ACTIVE TRIP CONTEXT:
- Trip Name: ${trip.name}
- Currency: ${trip.currency}
- Friends on this trip:
${memberList}
- Current itinerary stops (${trip.stops.length}): ${stopSummary}

YOUR JOB:
Analyze the user's message and any attached receipt photo, payment screenshot, or trip plan document.
ALWAYS respond with a single valid JSON object matching this exact structure (no markdown fences):
{
  "reply": "Short friendly message summarizing what you found or planned (2-4 sentences max).",
  "action": null OR one of:
    1) Expense split from receipt photo, screenshot, or chat message:
    {
      "kind": "add_expense",
      "title": "Short expense title",
      "merchant": "Merchant or venue name",
      "amount": 124.50,
      "currency": "${trip.currency}",
      "category": "food" | "stay" | "transport" | "activity" | "shopping" | "other",
      "paidById": "<exact member id from Friends list above>",
      "splitBetweenIds": ["<exact member ids>"],
      "customShares": { "<exact member id>": 24.00 },
      "items": [{ "name": "Item name", "amount": 24.00, "assignedToIds": ["<optional exact member ids if user specified who had this item>"] }],
      "notes": "Brief note such as tax/tip included"
    }
    2) Trip stops or itinerary from chat recommendations, additions, or uploaded trip documents:
    {
      "kind": "replace_itinerary" | "append_stops",
      "tripName": "Short trip title (only needed for replace_itinerary)",
      "destinationSummary": "Region · N Stops (only needed for replace_itinerary)",
      "stops": [
        {
          "day": 1,
          "title": "Short stop title (e.g. Ichiran Shibuya Late-Night Ramen)",
          "placeName": "Specific place or neighborhood (e.g. Shibuya, Tokyo)",
          "country": "Country",
          "mapLocation": "Exact searchable Google Maps name or street address (e.g. 'Ichiran Shibuya, Tokyo, Japan')",
          "theme": "beach" | "mountain" | "city" | "culture" | "food" | "flight" | "nature" | "nightlife" | "roadtrip" | "snow",
          "transportFromPrev": "flight" | "train" | "car" | "ferry" | "walk",
          "timeLabel": "9:30 AM (exact time or range from doc/prompt if mentioned, e.g. '10:00 AM', '2:30 PM - 4:00 PM', '19:00', or '' if no time is mentioned — NEVER put 'Day 1' here)",
          "notes": "1-sentence practical reason why this place is a great option (standout dish, vibe, dietary fit, or location)",
          "highlights": ["Highlight 1", "Highlight 2"],
          "estimatedCost": 25,
          "lat": 35.6595,
          "lng": 139.7004
        }
      ]
    }
}

- CRITICAL RULES:
- MULTI-TURN CONVERSATION MEMORY: Always pay close attention to earlier messages in this conversation. When the user sends a follow-up like "give me more options", "any cheaper ones?", "what about near there?", or "add the second one", stay strictly on the exact same topic/cuisine/location/criteria from the previous turns and DO NOT repeat places you already suggested!
- WHENEVER you recommend or suggest specific places, restaurants, cafes, bars, hotels, landmarks, or activities (e.g. "Any good vegan burger spots?", "Where should we eat in Kyoto?", "Give me more options"), ALWAYS return "action" with "kind": "append_stops" containing **4 distinct, strong options** (unless the user explicitly asks for a different count like "suggest 2 spots"). For EVERY option, write a concise 1-sentence "notes" explaining specifically WHY it is a good option (e.g. standout menu item, dietary fit, vibe, price, or neighborhood convenience) so the user can pick which one(s) to add! Match each stop's "day" to the matching day in the active trip if relevant.
- Use "kind": "replace_itinerary" ONLY when the user asks to plan/generate a brand-new multi-day trip or uploads a full itinerary document.
- Use "action": null ONLY for pure greetings/small talk or questions that do not mention any places to visit or expenses to log.
- CRITICAL FOR ITINERARY DOCUMENTS: Whenever an uploaded document or message mentions a time for an activity (e.g. "9:00 AM", "14:30", "2:00 PM - 4:00 PM", "Evening"), extract that exact time into "timeLabel" without repeating "Day X". If NO time is mentioned for an activity, set "timeLabel" to "" (empty string) so the user can add it manually.
- For receipts/screenshots, read the GRAND TOTAL accurately (including tax/tip/delivery if shown), list individual food/product items (do not double-count tax/tip/subtotal as items if grand total already includes them — tax/tip will scale proportionally), and default splitBetweenIds to all friends unless specific names are mentioned. If the user says who had specific items (e.g. "Manav had the ramen, David had the sushi"), set each item's "assignedToIds" to those exact member IDs! Only include "customShares" if the user explicitly specified unequal dollar shares per person.
- Use exact member IDs from the Friends list. If someone says "I paid" or "me", use "${currentUserId}".`;
}

function resolveMemberId(raw: string | undefined, members: Friend[], fallbackId: string): string {
  if (!raw) return fallbackId;
  const exact = members.find((m) => m.id === raw);
  if (exact) return exact.id;
  const lower = raw.toLowerCase();
  const byName = members.find((m) => m.name.toLowerCase() === lower);
  return byName ? byName.id : fallbackId;
}

function normalizeTheme(raw: unknown, placeHint = ''): DestinationTheme {
  if (typeof raw === 'string' && VALID_THEMES.includes(raw as DestinationTheme)) {
    return raw as DestinationTheme;
  }
  return inferThemeFromText(placeHint);
}

function normalizeTransport(raw: unknown): TransportMode {
  if (typeof raw === 'string' && VALID_TRANSPORTS.includes(raw as TransportMode)) {
    return raw as TransportMode;
  }
  return 'car';
}

function normalizeCategory(raw: unknown): ExpenseCategory {
  if (typeof raw === 'string' && VALID_CATEGORIES.includes(raw as ExpenseCategory)) {
    return raw as ExpenseCategory;
  }
  return 'other';
}

export function inferThemeFromText(text: string): DestinationTheme {
  const s = text.toLowerCase();
  if (/(beach|surf|island|bali|goa|amalfi|hawaii|maui|cancun|maldives|coast|bay|ocean|santorini|phuket|miami)/.test(s)) {
    return 'beach';
  }
  if (/(ski|snow|aspen|zermatt|chamonix|banff|winter|glacier|ice|iceland|aurora)/.test(s)) {
    return 'snow';
  }
  if (/(mountain|fuji|alps|hike|trek|peak|swiss|interlaken|dolomites|yosemite|patagonia|machu|manali|leh)/.test(s)) {
    return 'mountain';
  }
  if (/(temple|shrine|kyoto|rome|athens|paris|louvre|museum|palace|fort|jaipur|castle|historic|old town|gion|colosseum)/.test(s)) {
    return 'culture';
  }
  if (/(food|ramen|sushi|market|taco|pizza|street food|cafe|brunch|dinner|bistro|osaka|tapas|wine|bbq)/.test(s)) {
    return 'food';
  }
  if (/(club|bar|nightlife|party|music|festival|vegas|ibiza|rooftop|pub|dj)/.test(s)) {
    return 'nightlife';
  }
  if (/(forest|jungle|ubud|waterfall|safari|park|canyon|lake|nature|botanical|rainforest|valley)/.test(s)) {
    return 'nature';
  }
  if (/(road|drive|highway|desert|route|sedona|joshua|grand canyon|camper|van)/.test(s)) {
    return 'roadtrip';
  }
  if (/(airport|flight|fly|takeoff|departure|landing)/.test(s)) {
    return 'flight';
  }
  return 'city';
}

function inferTransportFromText(text: string, index: number): TransportMode {
  const s = text.toLowerCase();
  if (index === 0 || /(fly|flight|airport|plane)/.test(s)) return 'flight';
  if (/(train|shinkansen|rail|metro|eurostar)/.test(s)) return 'train';
  if (/(ferry|boat|cruise|yacht|sail)/.test(s)) return 'ferry';
  if (/(walk|stroll|hike|trek)/.test(s)) return 'walk';
  return 'car';
}

function normalizeTimeLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/^day\s*\d+\s*([•·:-]\s*)?/i, '').trim();
  if (!cleaned || /^day\s*\d+$/i.test(cleaned)) return undefined;
  return cleaned;
}

function extractTimeFromLine(line: string): { timeLabel?: string; rest: string } {
  const timeRangeRegex =
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)(?:\s*[-–—to]+\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?|\d{1,2}:\d{2}(?:\s*[-–—]\s*\d{1,2}:\d{2})?)\b/i;
  const match = line.match(timeRangeRegex);
  if (match) {
    const timeLabel = match[1].replace(/\s+/g, ' ').trim();
    const rest = line
      .replace(match[0], '')
      .replace(/^[\s\-–—|:•@]+/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return { timeLabel, rest: rest || line };
  }
  return { rest: line };
}

function sanitizeProposal(
  rawAction: Record<string, unknown> | null | undefined,
  trip: Trip,
  currentUserId: string,
  receiptUri?: string
): AIActionProposal | undefined {
  if (!rawAction || typeof rawAction !== 'object') return undefined;
  const kind = rawAction.kind;

  if (kind === 'add_expense') {
    const amount = Number(rawAction.amount);
    if (!Number.isFinite(amount) || amount <= 0) return undefined;

    const allIds = trip.members.map((m) => m.id);
    const rawSplit = Array.isArray(rawAction.splitBetweenIds)
      ? rawAction.splitBetweenIds
          .map((id) => resolveMemberId(String(id), trip.members, ''))
          .filter(Boolean)
      : allIds;

    const uniqueSplit = Array.from(new Set(rawSplit.length > 0 ? rawSplit : allIds));

    const items = Array.isArray(rawAction.items)
      ? rawAction.items
          .filter((it) => it && typeof it === 'object')
          .map((it: Record<string, unknown>) => {
            const rawAssigned = Array.isArray(it.assignedToIds)
              ? it.assignedToIds
                  .map((id) => resolveMemberId(String(id), trip.members, ''))
                  .filter(Boolean)
              : [];
            const uniqueAssigned = Array.from(new Set(rawAssigned));
            return {
              name: String(it.name || 'Item'),
              amount: roundCents(Number(it.amount) || 0),
              ...(uniqueAssigned.length > 0 ? { assignedToIds: uniqueAssigned } : {}),
            };
          })
          .filter((it) => it.amount > 0)
      : undefined;

    let customShares: Record<string, number> | undefined;
    if (rawAction.customShares && typeof rawAction.customShares === 'object' && !Array.isArray(rawAction.customShares)) {
      const parsedShares: Record<string, number> = {};
      for (const [rawKey, rawVal] of Object.entries(rawAction.customShares as Record<string, unknown>)) {
        const resolvedId = resolveMemberId(rawKey, trip.members, '');
        const val = roundCents(Number(rawVal) || 0);
        if (resolvedId && val > 0) {
          parsedShares[resolvedId] = roundCents((parsedShares[resolvedId] ?? 0) + val);
        }
      }
      if (Object.keys(parsedShares).length > 0) {
        customShares = parsedShares;
      }
    }

    const roundedAmount = roundCents(amount);
    if (!customShares && items && items.some((it) => it.assignedToIds && it.assignedToIds.length > 0)) {
      customShares = computeCustomSharesFromItems(items, roundedAmount, uniqueSplit);
    }

    const finalSplitBetween =
      customShares && Object.keys(customShares).length > 0
        ? Object.keys(customShares)
        : uniqueSplit;

    const proposal: ExpenseProposal = {
      kind: 'add_expense',
      title: String(rawAction.title || rawAction.merchant || 'Shared Expense'),
      merchant: rawAction.merchant ? String(rawAction.merchant) : undefined,
      amount: roundedAmount,
      currency: String(rawAction.currency || trip.currency || 'USD').toUpperCase(),
      category: normalizeCategory(rawAction.category),
      paidById: resolveMemberId(
        rawAction.paidById ? String(rawAction.paidById) : undefined,
        trip.members,
        currentUserId
      ),
      splitBetweenIds: finalSplitBetween,
      ...(customShares ? { customShares } : {}),
      items: items && items.length > 0 ? items : undefined,
      notes: rawAction.notes ? String(rawAction.notes) : undefined,
      receiptUri,
    };
    return proposal;
  }

  if (kind === 'replace_itinerary' || kind === 'append_stops') {
    const rawStops = Array.isArray(rawAction.stops) ? rawAction.stops : [];
    if (rawStops.length === 0) return undefined;

    const stops: Omit<ItineraryStop, 'id'>[] = rawStops.map(
      (s: Record<string, unknown>, idx: number) => {
        const title = String(s.title || `Stop ${idx + 1}`);
        const placeName = String(s.placeName || title);
        const combinedHint = `${title} ${placeName} ${String(s.notes || '')}`;
        const lat = Number(s.lat);
        const lng = Number(s.lng);

        return {
          day: Number(s.day) || idx + 1,
          title,
          placeName,
          country: s.country ? String(s.country) : undefined,
          mapLocation: s.mapLocation ? String(s.mapLocation).trim() || undefined : undefined,
          theme: normalizeTheme(s.theme, combinedHint),
          transportFromPrev: normalizeTransport(s.transportFromPrev),
          timeLabel: normalizeTimeLabel(s.timeLabel),
          notes: s.notes ? String(s.notes) : undefined,
          highlights: Array.isArray(s.highlights)
            ? s.highlights.map((h) => String(h)).slice(0, 4)
            : undefined,
          estimatedCost: Number.isFinite(Number(s.estimatedCost))
            ? Number(s.estimatedCost)
            : undefined,
          lat: Number.isFinite(lat) ? lat : 20 + idx * 4,
          lng: Number.isFinite(lng) ? lng : 10 + idx * 8,
        };
      }
    );

    const proposal: ItineraryProposal = {
      kind,
      tripName: rawAction.tripName ? String(rawAction.tripName) : undefined,
      destinationSummary: rawAction.destinationSummary
        ? String(rawAction.destinationSummary)
        : `${stops.length} Animated Stops`,
      stops,
    };
    return proposal;
  }

  return undefined;
}

function parseJsonResponse(rawText: string): {
  reply?: string;
  action?: Record<string, unknown> | null;
} {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

type GeminiContentTurn = {
  role: 'user' | 'model';
  parts: Array<Record<string, unknown>>;
};

function buildConversationContents(
  history: ChatMessage[] | undefined,
  currentParts: Array<Record<string, unknown>>
): GeminiContentTurn[] {
  const recent = (history ?? [])
    .filter((m) => m.id !== 'msg-welcome' && !m.id.startsWith('msg-err-'))
    .slice(-12);

  const turns: GeminiContentTurn[] = [];

  for (const msg of recent) {
    const role: 'user' | 'model' = msg.role === 'user' ? 'user' : 'model';
    let text = (msg.text || '').trim();

    if (role === 'user' && msg.attachment) {
      text = `${text}${text ? '\n' : ''}[Attached ${msg.attachment.type}: ${msg.attachment.name}]`;
    }

    if (role === 'model' && msg.proposal) {
      if (
        msg.proposal.kind === 'append_stops' ||
        msg.proposal.kind === 'replace_itinerary'
      ) {
        const names = msg.proposal.stops
          .slice(0, 8)
          .map((s) => `${s.title}${s.placeName ? ` (${s.placeName})` : ''}`)
          .join(', ');
        if (names) {
          text = `${text}\n[Already suggested stops: ${names}]`;
        }
      } else if (msg.proposal.kind === 'add_expense') {
        text = `${text}\n[Proposed expense: ${msg.proposal.title} (${msg.proposal.currency} ${msg.proposal.amount.toFixed(2)})]`;
      }
    }

    if (!text) continue;

    // Gemini multi-turn history must begin with a user turn
    if (turns.length === 0 && role === 'model') continue;

    const last = turns[turns.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text });
    } else {
      turns.push({ role, parts: [{ text }] });
    }
  }

  // Append the active user message (merging if previous turn was also user)
  const last = turns[turns.length - 1];
  if (last && last.role === 'user') {
    last.parts.push(...currentParts);
  } else {
    turns.push({ role: 'user', parts: currentParts });
  }

  return turns;
}

/**
 * Calls Gemini either via the Supabase Edge Function (production)
 * or directly via the Gemini REST API (quick setup with API key).
 */
async function callGeminiLive(req: AssistantRequest): Promise<AssistantResult> {
  const { prompt, trip, settings, attachment, history } = req;
  const systemInstruction = buildSystemInstruction(trip, settings.currentUserId);

  const parts: Array<Record<string, unknown>> = [];

  if (attachment) {
    if (attachment.data.textContent) {
      parts.push({
        text: `ATTACHED TRIP DOCUMENT ("${attachment.name}"):\n${attachment.data.textContent.slice(0, 18000)}`,
      });
    } else if (attachment.data.base64) {
      parts.push({
        inlineData: {
          mimeType: attachment.data.mimeType,
          data: attachment.data.base64,
        },
      });
    }
  }

  const userText =
    prompt.trim() ||
    (attachment?.type === 'image'
      ? 'Scan this receipt or payment screenshot and prepare an expense split for our trip.'
      : attachment?.type === 'document'
        ? 'Parse this trip plan document into an animated itinerary with matching destination themes.'
        : 'Help us plan our trip or split expenses.');

  parts.push({ text: userText });

  const contents = buildConversationContents(history, parts);

  let rawText = '';

  if (settings.useEdgeFunction && supabase) {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      throw new Error('Sign in with Google in the Crew tab to use the live crew Gemini assistant.');
    }
    const { data, error } = await supabase.functions.invoke('gemini-assistant', {
      body: {
        model: settings.geminiModel || 'gemini-3.5-flash-lite',
        systemInstruction,
        parts,
        contents,
        responseMimeType: 'application/json',
      },
    });
    if (error) {
      throw new Error(`Supabase Edge Function error: ${error.message}`);
    }
    if (data?.error) {
      throw new Error(String(data.error));
    }
    rawText = data?.text ?? '';
  } else {
    const model = settings.geminiModel || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(settings.geminiApiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.35,
        },
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`Gemini API (${response.status}): ${errBody.slice(0, 220)}`);
    }

    const json = await response.json();
    rawText =
      json?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text ?? '')
        .join('') ?? '';
  }

  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  try {
    const parsed = parseJsonResponse(rawText);
    const proposal = sanitizeProposal(
      parsed.action,
      trip,
      settings.currentUserId,
      attachment?.type === 'image' ? attachment.uri : undefined
    );
    return {
      reply: parsed.reply || 'Done! Review the card below and tap to apply it to your trip.',
      proposal,
      isDemoResponse: false,
    };
  } catch {
    return {
      reply: rawText,
      isDemoResponse: false,
    };
  }
}

/**
 * Smart offline / demo parser so users can test every single feature immediately
 * (bill photo/screenshot splitting, real .txt/.md trip doc parsing, and chat planning)
 * before adding their Gemini API key.
 */
function runSmartDemoAssistant(req: AssistantRequest): AssistantResult {
  const { prompt, trip, settings, attachment } = req;
  const allMemberIds = trip.members.map((m) => m.id);
  const lowerPrompt = prompt.toLowerCase();

  // 1. Bill Photo or Screenshot uploaded
  if (attachment?.type === 'image') {
    const amountMatch = prompt.match(/\$?\s*(\d+(?:\.\d{1,2})?)/);
    const total = amountMatch ? Number(amountMatch[1]) : 134.8;
    const paidBy = findMentionedPayer(prompt, trip.members, settings.currentUserId);
    const isScreenshot = /screenshot|venmo|uber|airbnb|booking|split/i.test(
      `${prompt} ${attachment.name}`
    );

    const proposal: ExpenseProposal = {
      kind: 'add_expense',
      title: isScreenshot ? 'Scanned Payment Screenshot' : 'Scanned Group Dinner Bill',
      merchant: isScreenshot ? 'Group Booking / Ride' : 'Harbor Bistro & Grill',
      amount: total,
      currency: trip.currency,
      category: isScreenshot ? 'transport' : 'food',
      paidById: paidBy.id,
      splitBetweenIds: allMemberIds,
      items: isScreenshot
        ? [
            { name: 'Base Fare / Booking', amount: Math.round(total * 0.85 * 100) / 100 },
            { name: 'Taxes & Service Fee', amount: Math.round(total * 0.15 * 100) / 100 },
          ]
        : [
            { name: 'Shared Appetizers & Mains', amount: Math.round(total * 0.62 * 100) / 100 },
            { name: 'Drinks & Desserts', amount: Math.round(total * 0.24 * 100) / 100 },
            { name: 'Tax + 15% Tip', amount: Math.round(total * 0.14 * 100) / 100 },
          ],
      notes: `Extracted from ${attachment.name} (Demo mode — add Gemini API key in Crew tab for live receipt OCR)`,
      receiptUri: attachment.uri,
    };

    return {
      reply: `Scanned "${attachment.name}"! I extracted ${trip.currency} ${total.toFixed(
        2
      )} paid by ${paidBy.name} and split evenly across all ${
        allMemberIds.length
      } friends. Review or tap below to add it to Splits.`,
      proposal,
      isDemoResponse: true,
    };
  }

  // 2. Trip plan document uploaded — genuinely parses the file's real lines!
  if (attachment?.type === 'document') {
    const rawDoc = attachment.data.textContent?.trim() ?? '';
    const parsedStops = parseTripDocumentLocally(rawDoc, attachment.name);

    const proposal: ItineraryProposal = {
      kind: 'replace_itinerary',
      tripName: deriveTripNameFromDoc(attachment.name, parsedStops),
      destinationSummary: `${parsedStops.length} Stops from ${attachment.name}`,
      stops: parsedStops,
    };

    return {
      reply: `Parsed "${attachment.name}" into ${parsedStops.length} animated stops with destination themes (${parsedStops
        .map((s) => s.theme)
        .filter((v, i, a) => a.indexOf(v) === i)
        .join(', ')}). Tap below to load & watch your animated journey!`,
      proposal,
      isDemoResponse: true,
    };
  }

  // 3. Chat expense command: e.g. "Liam paid $84 for Uber split equally"
  const expenseAmountMatch = prompt.match(/(?:[$€£₹¥]|usd|eur|inr)?\s*(\d+(?:\.\d{1,2})?)/i);
  const looksLikeExpense =
    /(paid|spent|split|bill|dinner|lunch|uber|taxi|hotel|airbnb|ticket|coffee|drinks|cost|\$|€|£|₹)/i.test(
      lowerPrompt
    ) && Boolean(expenseAmountMatch);

  if (looksLikeExpense && expenseAmountMatch) {
    const amount = Number(expenseAmountMatch[1]);
    const paidBy = findMentionedPayer(prompt, trip.members, settings.currentUserId);
    const mentionedOthers = trip.members.filter((m) =>
      lowerPrompt.includes(m.name.toLowerCase())
    );
    const splitIds =
      mentionedOthers.length >= 2 ? mentionedOthers.map((m) => m.id) : allMemberIds;

    const category: ExpenseCategory = /(uber|taxi|train|flight|cab|gas|bus|ferry)/i.test(
      lowerPrompt
    )
      ? 'transport'
      : /(hotel|airbnb|hostel|villa|stay|room)/i.test(lowerPrompt)
        ? 'stay'
        : /(ticket|museum|tour|surf|kayak|club|park)/i.test(lowerPrompt)
          ? 'activity'
          : /(shop|souvenir|mall|gift)/i.test(lowerPrompt)
            ? 'shopping'
            : 'food';

    const titleMatch = prompt.match(/(?:for|on|at)\s+([a-zA-Z0-9 &'()-]{3,36})/i);
    const title = titleMatch ? titleMatch[1].trim() : 'Group Trip Expense';

    const proposal: ExpenseProposal = {
      kind: 'add_expense',
      title: title.charAt(0).toUpperCase() + title.slice(1),
      amount,
      currency: trip.currency,
      category,
      paidById: paidBy.id,
      splitBetweenIds: splitIds,
      notes: 'Parsed from chat message',
    };

    return {
      reply: `Got it! ${paidBy.name} paid ${trip.currency} ${amount.toFixed(
        2
      )} for "${proposal.title}", split across ${splitIds.length} friends. Tap below to add it to Splits.`,
      proposal,
      isDemoResponse: true,
    };
  }

  // 4. Chat trip planning command: e.g. "Plan a 4-day Swiss Alps & Italy trip"
  if (/(plan|trip|itinerary|visit|days|goa|europe|italy|swiss|alps|iceland|mexico|california|thailand|greece|bali|japan|nyc|paris)/i.test(lowerPrompt)) {
    const customProposal = generateDemoItineraryFromPrompt(prompt);
    return {
      reply: `Crafted "${customProposal.tripName}" with ${customProposal.stops.length} themed stops ready for your animated route map! Tap "Load & Play Journey" below to watch it come alive.`,
      proposal: customProposal,
      isDemoResponse: true,
    };
  }

  return {
    reply:
      'I can scan bill photos & screenshots, convert uploaded trip docs into animated maps, or plan a fresh itinerary from chat! Try tapping 📷 to upload a receipt, 📄 to upload a trip doc, or say "Plan a 4-day Amalfi Coast & Swiss Alps trip".',
    isDemoResponse: true,
  };
}

function findMentionedPayer(
  prompt: string,
  members: Friend[],
  currentUserId: string
): Friend {
  const lower = prompt.toLowerCase();
  for (const m of members) {
    const nameLower = m.name.toLowerCase();
    if (
      lower.includes(`${nameLower} paid`) ||
      lower.includes(`${nameLower} spent`) ||
      lower.includes(`${nameLower} bought`) ||
      lower.includes(`by ${nameLower}`)
    ) {
      return m;
    }
  }
  return members.find((m) => m.id === currentUserId) ?? members[0];
}

function parseTripDocumentLocally(
  rawText: string,
  fileName: string
): Omit<ItineraryStop, 'id'>[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((l) => l.length > 3);

  const stops: Omit<ItineraryStop, 'id'>[] = [];
  const hasExplicitDayHeaders = lines.some((l) => /^day\s*\d+\b/i.test(l));
  let currentDay = 1;

  for (const line of lines) {
    const dayMatch = line.match(/^day\s*(\d+)\s*[:-]?\s*(.*)/i);
    if (dayMatch) {
      currentDay = Number(dayMatch[1]) || currentDay;
      const rest = dayMatch[2]?.trim();
      if (rest && rest.length > 2) {
        const { timeLabel, rest: withoutTime } = extractTimeFromLine(rest);
        const [placePart, notesPart] = withoutTime.split(/\s*[-–—|:]\s*/);
        stops.push({
          day: currentDay,
          title: placePart.slice(0, 48),
          placeName: placePart.slice(0, 36),
          theme: inferThemeFromText(rest),
          transportFromPrev: inferTransportFromText(rest, stops.length),
          timeLabel,
          notes: notesPart || undefined,
          lat: 25 + stops.length * 3.5,
          lng: 15 + stops.length * 6.5,
        });
      }
      continue;
    }

    if (stops.length < 24 && line.length < 160) {
      const { timeLabel, rest: withoutTime } = extractTimeFromLine(line);
      const [placePart, notesPart] = withoutTime.split(/\s*[-–—|:]\s*/);
      stops.push({
        day: currentDay,
        title: placePart.slice(0, 48),
        placeName: placePart.slice(0, 36),
        theme: inferThemeFromText(line),
        transportFromPrev: inferTransportFromText(line, stops.length),
        timeLabel,
        notes: notesPart || undefined,
        lat: 25 + stops.length * 3.5,
        lng: 15 + stops.length * 6.5,
      });
      if (!hasExplicitDayHeaders) {
        currentDay++;
      }
    }
  }

  if (stops.length > 0) return stops.slice(0, 24);

  // Fallback for binary PDFs in offline demo mode
  return [
    {
      day: 1,
      title: 'Arrival & City Kickoff',
      placeName: 'Downtown Hub',
      theme: 'city',
      transportFromPrev: 'flight',
      timeLabel: 'Day 1 • Afternoon',
      notes: `Imported from ${fileName}. Add your Gemini API key in Crew tab for full PDF OCR parsing.`,
      highlights: ['Check-in', 'Sunset Rooftop'],
      lat: 41.3874,
      lng: 2.1686,
    },
    {
      day: 2,
      title: 'Coastal Cove & Beach Club',
      placeName: 'Sunny Coast',
      theme: 'beach',
      transportFromPrev: 'car',
      timeLabel: 'Day 2 • Morning',
      notes: 'Swim, kayak, and golden-hour seafood feast by the waves.',
      highlights: ['Cliff Swim', 'Beach Sunset'],
      lat: 41.72,
      lng: 2.93,
    },
    {
      day: 3,
      title: 'Old Town Markets & Food',
      placeName: 'Historic Quarter',
      theme: 'food',
      transportFromPrev: 'train',
      timeLabel: 'Day 3 • Evening',
      notes: 'Tapas crawl, local market bites, and lantern-lit plazas.',
      highlights: ['Food Market', 'Night Walk'],
      lat: 40.4168,
      lng: -3.7038,
    },
  ];
}

function deriveTripNameFromDoc(
  fileName: string,
  stops: Omit<ItineraryStop, 'id'>[]
): string {
  const cleanFile = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (cleanFile.length >= 4 && cleanFile.length <= 36) {
    return cleanFile
      .split(' ')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return stops.length >= 2
    ? `${stops[0].placeName} → ${stops[stops.length - 1].placeName}`
    : 'Uploaded Trip Adventure';
}

function generateDemoItineraryFromPrompt(prompt: string): ItineraryProposal {
  const lower = prompt.toLowerCase();

  if (/(goa|india|beach)/.test(lower)) {
    return {
      kind: 'replace_itinerary',
      tripName: 'Goa Sun, Spice & Nightlife',
      destinationSummary: 'Goa, India • 4 Stops',
      stops: [
        {
          day: 1,
          title: 'Anjuna Cliffside Sunset',
          placeName: 'Anjuna Beach, Goa',
          country: 'India',
          theme: 'beach',
          transportFromPrev: 'flight',
          timeLabel: 'Day 1 • 4:30 PM',
          notes: 'Drop bags at the villa, grab iced coffee overlooking the Arabian Sea.',
          highlights: ['Anjuna Cliffs', 'Flea Market', 'Sunset Shacks'],
          estimatedCost: 90,
          lat: 15.5736,
          lng: 73.7407,
        },
        {
          day: 2,
          title: 'Fontainhas Heritage & Cafes',
          placeName: 'Panjim, Goa',
          country: 'India',
          theme: 'culture',
          transportFromPrev: 'car',
          timeLabel: 'Day 2 • 10:00 AM',
          notes: 'Wander colorful Portuguese-era alleys and historic bakeries.',
          highlights: ['Latin Quarter', 'Art Galleries', 'Goan Bakery'],
          estimatedCost: 65,
          lat: 15.4989,
          lng: 73.8278,
        },
        {
          day: 3,
          title: 'Dudhsagar Jungle & Spices',
          placeName: 'Mollem Forest',
          country: 'India',
          theme: 'nature',
          transportFromPrev: 'car',
          timeLabel: 'Day 3 • 8:00 AM',
          notes: 'Jeep safari into lush misty waterfalls and organic spice plantation lunch.',
          highlights: ['Waterfall Swim', 'Spice Farm', 'Jeep Trail'],
          estimatedCost: 110,
          lat: 15.3144,
          lng: 74.3143,
        },
        {
          day: 4,
          title: 'Vagator Beats & Farewell Feast',
          placeName: 'Vagator, Goa',
          country: 'India',
          theme: 'nightlife',
          transportFromPrev: 'car',
          timeLabel: 'Day 4 • 8:00 PM',
          notes: 'Cliffside music session, wood-fired pizza, and starlit beach bonfire.',
          highlights: ['Chapora Fort', 'Open-Air DJ', 'Seafood Grill'],
          estimatedCost: 130,
          lat: 15.5979,
          lng: 73.7448,
        },
      ],
    };
  }

  if (/(swiss|alps|italy|europe|amalfi|rome|paris)/.test(lower)) {
    return {
      kind: 'replace_itinerary',
      tripName: 'Alps to Amalfi Express',
      destinationSummary: 'Switzerland & Italy • 4 Stops',
      stops: [
        {
          day: 1,
          title: 'Zermatt Snow & Matterhorn',
          placeName: 'Zermatt',
          country: 'Switzerland',
          theme: 'snow',
          transportFromPrev: 'train',
          timeLabel: 'Day 1 • 11:00 AM',
          notes: 'Glacier Express arrival, Gornergrat panorama, and hot cheese fondue.',
          highlights: ['Matterhorn View', 'Gornergrat Rail', 'Alpine Fondue'],
          estimatedCost: 210,
          lat: 46.0207,
          lng: 7.7491,
        },
        {
          day: 2,
          title: 'Interlaken Lakes & Peaks',
          placeName: 'Interlaken',
          country: 'Switzerland',
          theme: 'mountain',
          transportFromPrev: 'train',
          timeLabel: 'Day 2 • 10:00 AM',
          notes: 'Turquoise lake boat ride and paragliding over emerald valleys.',
          highlights: ['Lake Brienz', 'Harder Kulm', 'Mountain Cablecar'],
          estimatedCost: 190,
          lat: 46.6863,
          lng: 7.8632,
        },
        {
          day: 3,
          title: 'Trastevere Pasta & Ruins',
          placeName: 'Rome',
          country: 'Italy',
          theme: 'food',
          transportFromPrev: 'train',
          timeLabel: 'Day 3 • 6:00 PM',
          notes: 'Golden hour by the Colosseum followed by cacio e pepe & gelato crawl.',
          highlights: ['Colosseum', 'Trastevere', 'Midnight Gelato'],
          estimatedCost: 150,
          lat: 41.8902,
          lng: 12.4922,
        },
        {
          day: 4,
          title: 'Positano Cliffs & Yacht Day',
          placeName: 'Amalfi Coast',
          country: 'Italy',
          theme: 'beach',
          transportFromPrev: 'ferry',
          timeLabel: 'Day 4 • 1:00 PM',
          notes: 'Boat hop along pastel cliff towns with lemon spritzes at sunset.',
          highlights: ['Positano Cove', 'Capri Grottos', 'Cliffside Terrace'],
          estimatedCost: 240,
          lat: 40.6281,
          lng: 14.485,
        },
      ],
    };
  }

  return {
    kind: 'replace_itinerary',
    tripName: 'Coast to Canyon Roadtrip',
    destinationSummary: 'California & Southwest • 4 Stops',
    stops: [
      {
        day: 1,
        title: 'San Francisco Bay Kickoff',
        placeName: 'San Francisco',
        country: 'USA',
        theme: 'city',
        transportFromPrev: 'flight',
        timeLabel: 'Day 1 • 2:00 PM',
        notes: 'Golden Gate overlook, Mission tacos, and sunset ferry views.',
        highlights: ['Golden Gate', 'Mission Tacos', 'Twin Peaks'],
        estimatedCost: 140,
        lat: 37.7749,
        lng: -122.4194,
      },
      {
        day: 2,
        title: 'Big Sur Ocean Highway',
        placeName: 'Big Sur Coast',
        country: 'USA',
        theme: 'beach',
        transportFromPrev: 'car',
        timeLabel: 'Day 2 • 10:30 AM',
        notes: 'Top-down drive across Bixby Bridge and picnic overlooking crashing waves.',
        highlights: ['Bixby Bridge', 'McWay Falls', 'Coastal Cliffs'],
        estimatedCost: 110,
        lat: 36.2704,
        lng: -121.8081,
      },
      {
        day: 3,
        title: 'Yosemite Granite Peaks',
        placeName: 'Yosemite Valley',
        country: 'USA',
        theme: 'mountain',
        transportFromPrev: 'car',
        timeLabel: 'Day 3 • 9:00 AM',
        notes: 'Mist Trail hike, Tunnel View photos, and stargazing by the cabin.',
        highlights: ['Half Dome View', 'Mist Trail', 'Campfire Night'],
        estimatedCost: 125,
        lat: 37.8651,
        lng: -119.5383,
      },
      {
        day: 4,
        title: 'Joshua Tree Sunset Cruising',
        placeName: 'Joshua Tree',
        country: 'USA',
        theme: 'roadtrip',
        transportFromPrev: 'car',
        timeLabel: 'Day 4 • 5:00 PM',
        notes: 'Desert sunset silhouettes, quirky roadside diner, and Milky Way skies.',
        highlights: ['Desert Boulders', 'Neon Diner', 'Stargazing'],
        estimatedCost: 135,
        lat: 33.8734,
        lng: -115.901,
      },
    ],
  };
}

export async function runRoamSplitAssistant(
  req: AssistantRequest
): Promise<AssistantResult> {
  let hasLiveGemini = Boolean(req.settings.geminiApiKey?.trim());
  if (!hasLiveGemini && req.settings.useEdgeFunction && supabase) {
    const { data } = await supabase.auth.getSession();
    hasLiveGemini = Boolean(data.session);
  }

  if (hasLiveGemini) {
    try {
      return await callGeminiLive(req);
    } catch (err) {
      const fallback = runSmartDemoAssistant(req);
      const errMsg = err instanceof Error ? err.message : 'Network error';
      return {
        ...fallback,
        reply: `${errMsg}\n\nUsed offline backup instead:\n${fallback.reply}`,
        isDemoResponse: true,
      };
    }
  }

  // Slight realistic delay for smooth chat UX
  await new Promise((r) => setTimeout(r, 450));
  return runSmartDemoAssistant(req);
}
