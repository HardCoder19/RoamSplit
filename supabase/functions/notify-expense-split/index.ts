// Supabase Edge Function: notify-expense-split
// Triggered server-side via Postgres pg_net whenever a new expense (or newly added split member)
// is saved to public.trip_snapshots. Works automatically for both Android APK and Vercel web app.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { Buffer } from 'node:buffer';
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6';

const APP_URL = 'https://roamsplit.vercel.app';
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024; // 8 MB safety cap for email attachments

interface Friend {
  id: string;
  name: string;
  email?: string;
  userId?: string;
}

interface ExpenseLineItem {
  name: string;
  amount: number;
  assignedToIds?: string[];
}

interface Expense {
  id: string;
  tripId: string;
  title: string;
  merchant?: string;
  amount: number;
  currency: string;
  category?: string;
  paidById: string;
  splitBetweenIds: string[];
  customShares?: Record<string, number>;
  items?: ExpenseLineItem[];
  receiptUri?: string;
  receiptStoragePath?: string;
  date?: string;
  notes?: string;
}

interface TripPayload {
  id: string;
  name: string;
  currency?: string;
  members: Friend[];
  expenses: Expense[];
}

interface ExpenseEvent {
  expenseId: string;
  isNewExpense: boolean;
  addedMemberIds?: string[];
}

interface WebhookBody {
  tripId?: string;
  actorUserId?: string | null;
  events?: ExpenseEvent[];
  testToEmail?: string;
  testToSelf?: boolean;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount: number, currency = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency || 'USD'} ${safe.toFixed(2)}`;
  }
}

function computeMemberShares(expense: Expense, members: Friend[]): Record<string, number> {
  const memberIds = new Set(members.map((m) => m.id));
  const shares: Record<string, number> = {};

  if (expense.customShares && Object.keys(expense.customShares).length > 0) {
    for (const [memberId, share] of Object.entries(expense.customShares)) {
      if (memberIds.has(memberId) && Number.isFinite(Number(share))) {
        shares[memberId] = Number(share);
      }
    }
    return shares;
  }

  const participants = (expense.splitBetweenIds ?? []).filter((id) => memberIds.has(id));
  if (participants.length === 0) return shares;
  const equalShare = (Number(expense.amount) || 0) / participants.length;
  for (const id of participants) {
    shares[id] = equalShare;
  }
  return shares;
}

function getSplitTypeLabel(expense: Expense, participantCount: number): string {
  if (expense.items && expense.items.some((it) => it.assignedToIds && it.assignedToIds.length > 0)) {
    return `Itemized (${participantCount} ${participantCount === 1 ? 'person' : 'people'})`;
  }
  if (expense.customShares && Object.keys(expense.customShares).length > 0) {
    return `Custom split (${participantCount} ${participantCount === 1 ? 'person' : 'people'})`;
  }
  return `Equal (${participantCount} ${participantCount === 1 ? 'person' : 'people'})`;
}

function decodeDataImageUri(
  uri: string
): { bytes: Uint8Array; contentType: string; ext: string } | null {
  const match = uri.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  const b64 = match[2].replace(/\s+/g, '');
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0 || buf.length > MAX_RECEIPT_BYTES) return null;
    const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return { bytes: new Uint8Array(buf), contentType, ext };
  } catch {
    return null;
  }
}

function guessImageContentType(path: string, blobType?: string): { contentType: string; ext: string } {
  if (blobType && blobType.startsWith('image/')) {
    const ext = blobType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return { contentType: blobType, ext };
  }
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return { contentType: 'image/png', ext: 'png' };
  if (lower.endsWith('.webp')) return { contentType: 'image/webp', ext: 'webp' };
  if (lower.endsWith('.heic')) return { contentType: 'image/heic', ext: 'heic' };
  return { contentType: 'image/jpeg', ext: 'jpg' };
}

function buildEmailHtml(params: {
  role: 'creator' | 'participant';
  recipientMemberId: string;
  recipientName: string;
  creatorName: string;
  payerName: string;
  tripName: string;
  expense: Expense;
  recipientShare: number;
  shares: Record<string, number>;
  membersById: Map<string, Friend>;
  hasReceiptImage: boolean;
}): string {
  const {
    role,
    recipientMemberId,
    recipientName,
    creatorName,
    payerName,
    tripName,
    expense,
    recipientShare,
    shares,
    membersById,
    hasReceiptImage,
  } = params;

  const currency = expense.currency || 'USD';
  const totalFormatted = formatMoney(expense.amount, currency);
  const shareFormatted = formatMoney(recipientShare, currency);
  const participantIds = Object.keys(shares);
  const splitTypeLabel = getSplitTypeLabel(expense, participantIds.length);
  const title = expense.title || expense.merchant || 'Trip Expense';

  const headline =
    role === 'creator'
      ? `You created a split: ${escapeHtml(title)}`
      : `You were added to a split: ${escapeHtml(title)}`;

  const intro =
    role === 'creator'
      ? `Your split has been saved to <strong>${escapeHtml(tripName)}</strong> and your crew has been notified.`
      : `<strong>${escapeHtml(creatorName)}</strong> added you to <strong>${escapeHtml(title)}</strong> on <strong>${escapeHtml(tripName)}</strong>.`;

  const heroLabel = role === 'creator' ? 'TOTAL SPLIT AMOUNT' : 'AMOUNT UNDER YOUR NAME';
  const heroAmount = role === 'creator' ? totalFormatted : shareFormatted;
  const heroSub =
    role === 'creator' && recipientShare > 0
      ? `Your share: ${escapeHtml(shareFormatted)} &middot; Paid by ${escapeHtml(payerName)}`
      : `Out of ${escapeHtml(totalFormatted)} total &middot; Paid by ${escapeHtml(payerName)}`;

  // Build breakdown rows (for creator, show everyone; for participant, show assigned items if itemized)
  let extraSectionHtml = '';
  if (role === 'creator' && participantIds.length > 0) {
    const rows = participantIds
      .map((id) => {
        const m = membersById.get(id);
        const name = escapeHtml(m?.name || 'Member');
        const amt = escapeHtml(formatMoney(shares[id] ?? 0, currency));
        return `<tr>
          <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#2E2A25;font-size:14px;">${name}</td>
          <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:14px;font-weight:600;text-align:right;">${amt}</td>
        </tr>`;
      })
      .join('');

    extraSectionHtml = `
      <div style="margin-top:20px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#8A8175;margin-bottom:8px;">Split Breakdown</div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          ${rows}
        </table>
      </div>`;
  } else if (role === 'participant' && expense.items && expense.items.length > 0) {
    const assignedItems = expense.items.filter(
      (it) =>
        !it.assignedToIds ||
        it.assignedToIds.length === 0 ||
        it.assignedToIds.includes(recipientMemberId)
    );
    if (assignedItems.length > 0) {
      const itemRows = assignedItems
        .slice(0, 12)
        .map(
          (it) => `<tr>
            <td style="padding:6px 0;border-bottom:1px solid #EFEAE1;color:#2E2A25;font-size:13px;">${escapeHtml(it.name)}</td>
            <td style="padding:6px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(formatMoney(it.amount, currency))}</td>
          </tr>`
        )
        .join('');

      extraSectionHtml = `
        <div style="margin-top:20px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#8A8175;margin-bottom:8px;">Bill Items</div>
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            ${itemRows}
          </table>
        </div>`;
    }
  }

  const receiptHtml = hasReceiptImage
    ? `
      <div style="margin-top:22px;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:#8A8175;margin-bottom:10px;">Attached Receipt</div>
        <div style="border:1px solid #E8E1D5;border-radius:14px;overflow:hidden;background:#FBF8F3;text-align:center;">
          <img src="cid:roamsplit-receipt" alt="Receipt photo" style="max-width:100%;max-height:460px;display:block;margin:0 auto;object-fit:contain;" />
        </div>
      </div>`
    : '';

  const notesHtml = expense.notes
    ? `<div style="margin-top:14px;padding:10px 12px;border-radius:10px;background:#FBF8F3;color:#5E574E;font-size:13px;"><strong>Note:</strong> ${escapeHtml(expense.notes)}</div>`
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#FBF8F3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171614;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#FBF8F3;padding:28px 14px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background-color:#FFFFFF;border:1px solid #EAE3D7;border-radius:20px;overflow:hidden;">
          <tr>
            <td style="background-color:#171614;padding:20px 24px;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <span style="display:inline-block;width:28px;height:28px;line-height:28px;text-align:center;border-radius:8px;background-color:#D9531E;color:#FFFFFF;font-weight:800;font-size:15px;margin-right:10px;vertical-align:middle;">R</span>
                    <span style="color:#FFFFFF;font-size:17px;font-weight:700;vertical-align:middle;">RoamSplit</span>
                  </td>
                  <td align="right" style="color:#C9C1B6;font-size:13px;">${escapeHtml(tripName)}</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 28px 24px;">
              <p style="margin:0 0 8px 0;font-size:14px;color:#7A7267;">Hi ${escapeHtml(recipientName)},</p>
              <h1 style="margin:0 0 10px 0;font-size:21px;line-height:1.3;color:#171614;font-weight:700;">${headline}</h1>
              <p style="margin:0 0 20px 0;font-size:14px;line-height:1.55;color:#4E4840;">${intro}</p>

              <div style="background-color:#FBF8F3;border:1px solid #EAE3D7;border-radius:16px;padding:18px 20px;text-align:center;">
                <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:#D9531E;margin-bottom:6px;">${heroLabel}</div>
                <div style="font-size:32px;font-weight:800;color:#171614;line-height:1.1;">${escapeHtml(heroAmount)}</div>
                <div style="margin-top:6px;font-size:13px;color:#6E665C;">${heroSub}</div>
              </div>

              <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;border-collapse:collapse;">
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#7A7267;font-size:13px;">Split name</td>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(title)}</td>
                </tr>
                ${
                  expense.merchant && expense.merchant !== title
                    ? `<tr>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#7A7267;font-size:13px;">Merchant</td>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(expense.merchant)}</td>
                </tr>`
                    : ''
                }
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#7A7267;font-size:13px;">Total bill</td>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(totalFormatted)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#7A7267;font-size:13px;">Paid by</td>
                  <td style="padding:8px 0;border-bottom:1px solid #EFEAE1;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(payerName)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;color:#7A7267;font-size:13px;">Split type</td>
                  <td style="padding:8px 0;color:#171614;font-size:13px;font-weight:600;text-align:right;">${escapeHtml(splitTypeLabel)}</td>
                </tr>
              </table>

              ${notesHtml}
              ${extraSectionHtml}
              ${receiptHtml}

              <div style="margin-top:26px;text-align:center;">
                <a href="${APP_URL}" style="display:inline-block;background-color:#171614;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:12px;">Open RoamSplit &rarr;</a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background-color:#FBF8F3;border-top:1px solid #EFEAE1;text-align:center;font-size:12px;color:#8A8175;">
              Sent automatically by RoamSplit for your trip "${escapeHtml(tripName)}".
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildEmailText(params: {
  role: 'creator' | 'participant';
  recipientName: string;
  creatorName: string;
  payerName: string;
  tripName: string;
  expense: Expense;
  recipientShare: number;
  shares: Record<string, number>;
  membersById: Map<string, Friend>;
  hasReceiptImage: boolean;
}): string {
  const {
    role,
    recipientName,
    creatorName,
    payerName,
    tripName,
    expense,
    recipientShare,
    shares,
    membersById,
    hasReceiptImage,
  } = params;
  const currency = expense.currency || 'USD';
  const title = expense.title || expense.merchant || 'Trip Expense';
  const totalFormatted = formatMoney(expense.amount, currency);
  const shareFormatted = formatMoney(recipientShare, currency);

  const lines: string[] = [`Hi ${recipientName},`, ''];
  if (role === 'creator') {
    lines.push(`You created the split "${title}" on ${tripName}.`);
    lines.push(`Total bill: ${totalFormatted} (Paid by ${payerName})`);
    if (recipientShare > 0) {
      lines.push(`Your share: ${shareFormatted}`);
    }
    lines.push('', 'Split breakdown:');
    for (const [id, amt] of Object.entries(shares)) {
      const name = membersById.get(id)?.name || 'Member';
      lines.push(`- ${name}: ${formatMoney(amt, currency)}`);
    }
  } else {
    lines.push(`${creatorName} added you to the split "${title}" on ${tripName}.`);
    lines.push(`Amount under your name: ${shareFormatted}`);
    lines.push(`Total bill: ${totalFormatted} (Paid by ${payerName})`);
  }

  if (expense.notes) {
    lines.push('', `Note: ${expense.notes}`);
  }
  if (hasReceiptImage) {
    lines.push('', 'Receipt photo attached.');
  }
  lines.push('', `Open RoamSplit: ${APP_URL}`);
  return lines.join('\n');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Supabase env missing' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify internal webhook secret stored in Postgres Vault
    const incomingSecret = req.headers.get('x-webhook-secret') ?? '';
    const { data: verified, error: verifyErr } = await supabaseAdmin.rpc(
      'verify_notify_webhook_secret',
      { p_secret: incomingSecret }
    );
    if (verifyErr || verified !== true) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const gmailUser = (Deno.env.get('GMAIL_USER') || Deno.env.get('gmail_user'))?.trim();
    const gmailAppPassword = (
      Deno.env.get('GMAIL_APP_PASSWORD') || Deno.env.get('gmail_app_password')
    )?.replace(/\s+/g, '');
    if (!gmailUser || !gmailAppPassword) {
      console.warn(
        JSON.stringify({
          event: 'notify_skipped_missing_gmail_secrets',
          hasUser: Boolean(gmailUser),
          hasPass: Boolean(gmailAppPassword),
        })
      );
      return new Response(
        JSON.stringify({ skipped: true, reason: 'GMAIL_USER or GMAIL_APP_PASSWORD not set yet.' }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = (await req.json()) as WebhookBody;

    // Create Gmail SMTP transport over port 465 (SMTPS - allowed on Supabase Edge Runtime)
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: gmailUser,
        pass: gmailAppPassword,
      },
    });

    // Optional smoke-test hook for verifying Gmail SMTP credentials
    const smokeTarget = body.testToEmail || (body.testToSelf ? gmailUser : undefined);
    if (smokeTarget) {
      await transporter.sendMail({
        from: `RoamSplit <${gmailUser}>`,
        to: smokeTarget,
        subject: 'RoamSplit email notifications are live!',
        text: 'Your RoamSplit split email notifications are configured and working.',
        html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:20px;background:#FBF8F3;color:#171614;">
          <div style="max-width:480px;margin:0 auto;background:#FFFFFF;border:1px solid #EAE3D7;border-radius:16px;padding:24px;">
            <h2 style="margin:0 0 8px 0;">RoamSplit emails are live!</h2>
            <p style="margin:0;color:#4E4840;font-size:14px;">Whenever anyone creates a split or adds a friend to a split on the Android APK or Vercel web app, RoamSplit will send them an automatic email with their share and attached receipt.</p>
          </div>
        </div>`,
      });
      return new Response(JSON.stringify({ ok: true, testSentTo: smokeTarget }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const { tripId, actorUserId, events } = body;
    if (!tripId || !Array.isArray(events) || events.length === 0) {
      return new Response(JSON.stringify({ skipped: true, reason: 'No expense events' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const fetchTrip = async (): Promise<TripPayload | null> => {
      const { data, error } = await supabaseAdmin
        .from('trip_snapshots')
        .select('payload')
        .eq('id', tripId)
        .maybeSingle();
      if (error || !data?.payload) return null;
      return data.payload as TripPayload;
    };

    let trip = await fetchTrip();
    if (!trip) {
      return new Response(JSON.stringify({ skipped: true, reason: 'Trip not found' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Wait briefly only if an expense has a non-data local receiptUri (e.g. file:// on mobile)
    // and neither receiptStoragePath nor a Storage object under receipts/<tripId>/<expenseId>.* exists yet.
    const findStorageReceiptPath = async (expenseId: string): Promise<string | null> => {
      const { data: files, error } = await supabaseAdmin.storage
        .from('receipts')
        .list(tripId, { search: expenseId, limit: 10 });
      if (error || !files || files.length === 0) return null;
      const match = files.find(
        (f) => f.name === expenseId || f.name.startsWith(`${expenseId}.`)
      );
      return match ? `${tripId}/${match.name}` : null;
    };

    const resolvedStoragePaths = new Map<string, string>();
    const resolveReceiptPathsOnce = async (t: TripPayload): Promise<boolean> => {
      let stillWaiting = false;
      for (const ev of events) {
        const exp = (t.expenses ?? []).find((e) => e.id === ev.expenseId);
        if (!exp) continue;
        if (exp.receiptStoragePath) {
          resolvedStoragePaths.set(exp.id, exp.receiptStoragePath);
          continue;
        }
        if (resolvedStoragePaths.has(exp.id)) continue;

        // Check Storage directly first (often lands before trip_snapshots updates receiptStoragePath)
        const directPath = await findStorageReceiptPath(exp.id);
        if (directPath) {
          resolvedStoragePaths.set(exp.id, directPath);
          continue;
        }

        // If receiptUri is an inline data:image URI, we already have the image bytes — no wait needed
        if (exp.receiptUri && !exp.receiptUri.startsWith('data:image/')) {
          stillWaiting = true;
        }
      }
      return stillWaiting;
    };

    for (let attempt = 0; attempt < 6; attempt++) {
      const waiting = await resolveReceiptPathsOnce(trip);
      if (!waiting) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const refreshed = await fetchTrip();
      if (refreshed) trip = refreshed;
    }

    const members = trip.members ?? [];
    const membersById = new Map<string, Friend>();
    for (const m of members) {
      membersById.set(m.id, m);
    }

    // Helper to resolve member email (from payload.members first, then auth.users by userId)
    const emailCache = new Map<string, string | null>();
    const resolveMemberEmail = async (member: Friend | undefined): Promise<string | null> => {
      if (!member) return null;
      if (emailCache.has(member.id)) return emailCache.get(member.id) ?? null;

      if (member.email && member.email.includes('@')) {
        const clean = member.email.trim().toLowerCase();
        emailCache.set(member.id, clean);
        return clean;
      }

      if (member.userId) {
        const { data } = await supabaseAdmin.auth.admin.getUserById(member.userId);
        const authEmail = data?.user?.email?.trim().toLowerCase() ?? null;
        emailCache.set(member.id, authEmail);
        return authEmail;
      }

      emailCache.set(member.id, null);
      return null;
    };

    const sentLog: Array<{
      expenseId: string;
      memberId: string;
      role: string;
      to: string;
      hasReceipt: boolean;
      receiptBytes: number;
    }> = [];

    for (const ev of events) {
      const expense = (trip.expenses ?? []).find((e) => e.id === ev.expenseId);
      if (!expense) continue;

      const shares = computeMemberShares(expense, members);
      const payerMember = membersById.get(expense.paidById);
      const actorMember = actorUserId
        ? members.find((m) => m.userId === actorUserId)
        : undefined;
      const creatorMember = actorMember ?? payerMember;
      const creatorName = creatorMember?.name || payerMember?.name || 'Someone';
      const payerName = payerMember?.name || creatorName;

      // Download receipt image once per expense (Tier 1: Storage path, Tier 2: direct Storage scan, Tier 3: inline data:image URI)
      let receiptAttachment: {
        filename: string;
        content: Buffer;
        contentType: string;
        cid: string;
      } | null = null;

      const safeSlug = (expense.title || 'receipt')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32);

      const storagePath = expense.receiptStoragePath || resolvedStoragePaths.get(expense.id);
      if (storagePath) {
        try {
          const { data: blob, error: dlErr } = await supabaseAdmin.storage
            .from('receipts')
            .download(storagePath);
          if (!dlErr && blob && blob.size > 0 && blob.size <= MAX_RECEIPT_BYTES) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const { contentType, ext } = guessImageContentType(storagePath, blob.type);
            receiptAttachment = {
              filename: `${safeSlug || 'receipt'}.${ext}`,
              content: Buffer.from(bytes),
              contentType,
              cid: 'roamsplit-receipt',
            };
          } else if (dlErr) {
            console.warn(
              JSON.stringify({
                event: 'receipt_download_failed',
                path: storagePath,
                error: dlErr.message,
              })
            );
          }
        } catch (err) {
          console.warn(
            JSON.stringify({
              event: 'receipt_download_exception',
              path: storagePath,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      }

      if (!receiptAttachment && expense.receiptUri?.startsWith('data:image/')) {
        const decoded = decodeDataImageUri(expense.receiptUri);
        if (decoded) {
          receiptAttachment = {
            filename: `${safeSlug || 'receipt'}.${decoded.ext}`,
            content: Buffer.from(decoded.bytes),
            contentType: decoded.contentType,
            cid: 'roamsplit-receipt',
          };
        }
      }

      // Build list of recipients to email for this event
      const deliveries: Array<{ member: Friend; role: 'creator' | 'participant' }> = [];

      if (ev.isNewExpense) {
        if (creatorMember) {
          deliveries.push({ member: creatorMember, role: 'creator' });
        }
        const participantIds = Array.from(
          new Set([
            ...(expense.splitBetweenIds ?? []),
            ...Object.keys(shares),
          ])
        );
        for (const memberId of participantIds) {
          if (creatorMember && memberId === creatorMember.id) continue;
          const m = membersById.get(memberId);
          if (m) {
            deliveries.push({ member: m, role: 'participant' });
          }
        }
      } else if (Array.isArray(ev.addedMemberIds)) {
        for (const memberId of ev.addedMemberIds) {
          if (creatorMember && memberId === creatorMember.id) continue;
          const m = membersById.get(memberId);
          if (m) {
            deliveries.push({ member: m, role: 'participant' });
          }
        }
      }

      const title = expense.title || expense.merchant || 'Trip Expense';
      const currency = expense.currency || trip.currency || 'USD';

      for (const delivery of deliveries) {
        const toEmail = await resolveMemberEmail(delivery.member);
        if (!toEmail) continue;

        // Deduplicate: claim (trip_id, expense_id, member_id) before sending
        const { error: claimErr } = await supabaseAdmin
          .from('expense_email_notifications')
          .insert({
            trip_id: tripId,
            expense_id: expense.id,
            member_id: delivery.member.id,
            recipient_email: toEmail,
            role: delivery.role,
          });

        if (claimErr) {
          // 23505 = unique violation (already emailed this person for this split)
          if (claimErr.code === '23505') continue;
          console.warn(
            JSON.stringify({
              event: 'notify_claim_error',
              code: claimErr.code,
              message: claimErr.message,
            })
          );
          continue;
        }

        const memberShare = shares[delivery.member.id] ?? 0;
        const subject =
          delivery.role === 'creator'
            ? `RoamSplit: You created a split "${title}" (${formatMoney(expense.amount, currency)})`
            : `RoamSplit: You were added to "${title}" (${formatMoney(memberShare, currency)})`;

        const html = buildEmailHtml({
          role: delivery.role,
          recipientMemberId: delivery.member.id,
          recipientName: delivery.member.name,
          creatorName,
          payerName,
          tripName: trip.name,
          expense,
          recipientShare: memberShare,
          shares,
          membersById,
          hasReceiptImage: Boolean(receiptAttachment),
        });

        const text = buildEmailText({
          role: delivery.role,
          recipientName: delivery.member.name,
          creatorName,
          payerName,
          tripName: trip.name,
          expense,
          recipientShare: memberShare,
          shares,
          membersById,
          hasReceiptImage: Boolean(receiptAttachment),
        });

        try {
          await transporter.sendMail({
            from: `RoamSplit <${gmailUser}>`,
            to: toEmail,
            subject,
            text,
            html,
            attachments: receiptAttachment
              ? [
                  {
                    filename: receiptAttachment.filename,
                    content: receiptAttachment.content,
                    contentType: receiptAttachment.contentType,
                    cid: receiptAttachment.cid,
                  },
                ]
              : undefined,
          });
          sentLog.push({
            expenseId: expense.id,
            memberId: delivery.member.id,
            role: delivery.role,
            to: toEmail,
            hasReceipt: Boolean(receiptAttachment),
            receiptBytes: receiptAttachment?.content.length ?? 0,
          });
        } catch (sendErr) {
          // Roll back claim so a retry can succeed later
          await supabaseAdmin
            .from('expense_email_notifications')
            .delete()
            .eq('trip_id', tripId)
            .eq('expense_id', expense.id)
            .eq('member_id', delivery.member.id);

          console.error(
            JSON.stringify({
              event: 'notify_send_failed',
              to: toEmail,
              error: sendErr instanceof Error ? sendErr.message : String(sendErr),
            })
          );
        }
      }
    }

    console.log(
      JSON.stringify({
        event: 'notify_expense_split_done',
        tripId,
        sentCount: sentLog.length,
        deliveries: sentLog,
      })
    );

    return new Response(JSON.stringify({ ok: true, sentCount: sentLog.length }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'notify_expense_split_error',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
