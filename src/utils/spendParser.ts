import { ExpenseCategory, PendingSpendAlert } from '../types';

const SYMBOL_TO_CURRENCY: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  'A$': 'AUD',
  'C$': 'CAD',
  'S$': 'SGD',
};

const IGNORE_PATTERN =
  /\b(otp|verification code|one[- ]time password|login code|received|credited|refunded|cashback|reward points|statement ready|payment due|bill due|declined|failed)\b/i;

const SPEND_SIGNAL_PATTERN =
  /\b(spent|paid|charged|purchase|transaction|debited|debit|authorized|sent|payment of|apple pay|google pay|gpay|tap to pay|card ending|upi|venmo|cash app|zomato|swiggy|uber|grab)\b/i;

export function inferExpenseCategory(text: string): ExpenseCategory {
  const s = text.toLowerCase();
  if (
    /(restaurant|cafe|coffee|starbucks|blue bottle|ramen|pizza|burger|shake shack|sushi|bar|grill|bistro|bakery|diner|swiggy|zomato|doordash|ubereats|izakaya|kitchen|taco|pub|gelato|tea|food)/.test(
      s
    )
  ) {
    return 'food';
  }
  if (/(airbnb|hotel|hostel|resort|marriott|hilton|hyatt|inn|villa|stay|booking\.com|agoda|lodge)/.test(s)) {
    return 'stay';
  }
  if (
    /(uber|lyft|grab|ola|taxi|cab|airline|airways|delta|united|ana|jal|train|shinkansen|rail|metro|subway|ferry|transit|shell|chevron|bp|fuel|gas|parking|toll|suica|pasmo)/.test(
      s
    )
  ) {
    return 'transport';
  }
  if (
    /(ticket|museum|park|sky|tour|surf|dive|kayak|spa|onsen|cinema|concert|club|entry|pass|klook|viator|getyourguide)/.test(
      s
    )
  ) {
    return 'activity';
  }
  if (/(uniqlo|zara|apple store|amazon|mall|shop|store|mart|7-eleven|lawson|familymart|don quijote|duty free|souvenir)/.test(s)) {
    return 'shopping';
  }
  return 'other';
}

function cleanMerchant(raw: string): string {
  return raw
    .replace(/\b(with|using|on|via|from)\s+(card|visa|mastercard|amex|apple pay|google pay|upi|account).*$/i, '')
    .replace(/\bending\s+in\s+\d{4}.*$/i, '')
    .replace(/\s*\*+\s*/g, ' ')
    .replace(/[.,;:!?\-]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function parseSpendNotificationText(input: {
  title?: string;
  body: string;
  sourceApp?: string;
  fallbackCurrency?: string;
}): PendingSpendAlert | null {
  const combined = `${input.title ? `${input.title} ` : ''}${input.body}`.trim();
  if (!combined) return null;

  if (IGNORE_PATTERN.test(combined)) return null;

  // Match currency symbol or ISO code + amount (e.g. $42.50, ₹850, EUR 64.20, JPY 4,500)
  const symbolMatch = combined.match(
    /(A\$|C\$|S\$|\$|€|£|¥|₹)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/
  );
  const codeMatch = combined.match(
    /\b(USD|EUR|GBP|JPY|INR|AUD|CAD|SGD|Rs\.?)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i
  );

  let amount = 0;
  let currency = (input.fallbackCurrency || 'USD').toUpperCase();

  if (symbolMatch) {
    currency = SYMBOL_TO_CURRENCY[symbolMatch[1]] ?? currency;
    amount = parseFloat(symbolMatch[2].replace(/,/g, ''));
  } else if (codeMatch) {
    const rawCode = codeMatch[1].toUpperCase().replace('.', '');
    currency = rawCode === 'RS' ? 'INR' : rawCode;
    amount = parseFloat(codeMatch[2].replace(/,/g, ''));
  }

  if (!Number.isFinite(amount) || amount <= 0) return null;

  // Require either a known payment app or a spend keyword so random messages with "$" aren't flagged
  const knownSource =
    /(wallet|apple pay|google pay|gpay|paytm|phonepe|venmo|cash app|chase|amex|citi|capital one|bank|revolut|monzo|wise|hdfc|icici|sbi|axis)/i.test(
      input.sourceApp || ''
    );

  if (!knownSource && !SPEND_SIGNAL_PATTERN.test(combined)) {
    return null;
  }

  // Extract merchant name
  let merchant = '';
  const merchantPatterns = [
    /\b(?:at|to|from)\s+([A-Za-z0-9&'’.*\- ]{2,42}?)(?:\s+(?:on|via|with|using|for|ending|card|was|approved|authorized)\b|[.,!?\n]|$)/i,
    /\bpaid\s+([A-Za-z0-9&'’.*\- ]{2,36}?)\s+(?:A\$|C\$|S\$|\$|€|£|¥|₹|USD|EUR|INR)/i,
  ];

  for (const regex of merchantPatterns) {
    const m = combined.match(regex);
    if (m?.[1]) {
      const candidate = cleanMerchant(m[1]);
      if (candidate.length >= 2) {
        merchant = candidate;
        break;
      }
    }
  }

  if (!merchant && input.title && !/\d/.test(input.title)) {
    merchant = cleanMerchant(input.title);
  }
  if (!merchant) {
    merchant = 'Card Purchase';
  }

  return {
    id: `spend-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    merchant,
    amount: Math.round(amount * 100) / 100,
    currency,
    category: inferExpenseCategory(`${merchant} ${combined}`),
    sourceApp: input.sourceApp || 'Payment Alert',
    rawText: combined,
    detectedAt: new Date().toISOString(),
  };
}

/**
 * Parses both:
 * - Native deep link: `roamsplit://spend?amount=42.50&merchant=Shake%20Shack&currency=USD&source=Apple%20Pay`
 * - Web app URL:      `https://roamsplit.app/?spend=1&amount=42.50&merchant=Shake%20Shack&source=Apple%20Pay`
 */
export function parseSpendDeepLink(
  url: string,
  fallbackCurrency = 'USD'
): PendingSpendAlert | null {
  try {
    const parsed = new URL(url);
    const hostOrPath = `${parsed.host}${parsed.pathname}`.toLowerCase();
    const hasSpendFlag =
      parsed.searchParams.has('spend') ||
      (parsed.searchParams.has('amount') && parsed.searchParams.has('merchant'));

    if (!hostOrPath.includes('spend') && !hasSpendFlag) return null;

    const rawText = parsed.searchParams.get('text') || parsed.searchParams.get('body');
    const rawAmount = parsed.searchParams.get('amount') || '';
    const rawMerchant =
      parsed.searchParams.get('merchant') || parsed.searchParams.get('name') || '';
    const rawCurrency = (
      parsed.searchParams.get('currency') || fallbackCurrency
    ).toUpperCase();
    const sourceApp = parsed.searchParams.get('source') || 'Apple Pay';

    if (rawText && !rawAmount) {
      return parseSpendNotificationText({
        body: rawText,
        sourceApp,
        fallbackCurrency: rawCurrency,
      });
    }

    const numeric = parseFloat(rawAmount.replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(numeric) || numeric <= 0) return null;

    const merchant = cleanMerchant(rawMerchant) || 'Apple Pay Purchase';
    return {
      id: `spend-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      merchant,
      amount: Math.round(numeric * 100) / 100,
      currency: rawCurrency,
      category: inferExpenseCategory(merchant),
      sourceApp,
      rawText: rawText || `${sourceApp}: ${rawCurrency} ${numeric} at ${merchant}`,
      detectedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export const SAMPLE_SPEND_NOTIFICATIONS = [
  {
    sourceApp: 'Apple Pay',
    title: 'Chase Sapphire',
    body: 'You spent $68.40 at Blue Bottle Coffee & Pastries with card ending in 4821.',
  },
  {
    sourceApp: 'Google Pay',
    title: 'Transaction Alert',
    body: 'Paid $44.00 to Uber Trip via Google Pay.',
  },
  {
    sourceApp: 'Amex',
    title: 'Card Charge',
    body: 'A purchase of $132.50 at Nonbei Yokocho Izakaya was authorized.',
  },
];
