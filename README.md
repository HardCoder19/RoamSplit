# RoamSplit

**Plan your itinerary, invite your crew, and split trip expenses in one calm place.**

Live Web App (iPhone & Desktop): **[roamsplit.vercel.app](https://roamsplit.vercel.app)**  
Full Technical Reference: **[DOCUMENTATION.md](./DOCUMENTATION.md)**

---

## Features

- **Visual Trip Itinerary**
  - Live destination photography fetched from Wikipedia/Wikimedia Commons with progressive bottom blur and an animated curved route rail.
  - Pill-shaped **Day tabs** (`Day 1`, `Day 2`, …) synced with the hero stage, activity time badges (auto-extracted from uploaded itinerary documents or editable on tap), and multi-trip management via the **Trips** dropdown.
  - **Google Maps Integration:** One-tap Day-level **Let's go** launches a multi-stop route from your live GPS location through all stops of the day, plus per-activity **Let's go** turn-by-turn navigation and **Map** pins.
- **Group Expense Splitting & Cloud Receipts**
  - **Equal**, **Exact amounts**, and **Itemized** splits (proportional tax/tip scaling + tap member initials on expanded receipt items to assign dishes live).
  - Automatic minimal-transfer debt settlement (**Balances** view).
  - **Cloud Receipt Photos:** Capture with camera or pick from library; stored privately in Supabase Storage and viewable across all crew devices via signed URLs.
- **Shared Crew Gemini Assistant**
  - Powered by a single server-side `GEMINI_API_KEY` via a JWT-verified Supabase Edge Function (`gemini-3.5-flash-lite` with low-latency thinking and 3-model failover) so friends never need API keys.
  - Scan receipts/screenshots into itemized splits, import `.txt` / `.md` / `.pdf` itinerary documents into structured stops with extracted times and addresses, or ask for place recommendations with one-tap **Add to trip** / **Save as new trip** cards.
- **Automatic Spend Detection**
  - **Android APK:** Custom Kotlin `NotificationListenerService` listens for bank, credit card, Google Pay, and UPI payment alerts and prompts *"Add this spend to your trip?"*.
  - **iPhone (Web App / PWA):** Supports **Apple Shortcuts → Automation → Transaction → Open URL** for one-tap Apple Pay spend prompts.
- **Live Crew Sync & Profiles**
  - Google Sign-In + `ROAM-XXXX` invite codes with creator-only (**Host**) member removal permissions.
  - Real-time sync via Supabase Realtime + automatic pull-on-foreground + **Read-Merge-Write with tombstones** so concurrent expense updates never overwrite each other.
  - Custom profile pictures with an interactive **circular pan-and-zoom cropper** synced via Supabase Storage.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | Expo SDK 58, React Native 0.88, React 19, TypeScript |
| UI & Animations | Custom editorial theme, `react-native-svg`, `Animated` (custom SVG tab icons, directional transitions, spring sheet modals) |
| Backend & Auth | Supabase (PostgreSQL, Row Level Security, Realtime, Google OAuth, Storage, Deno Edge Functions) |
| AI | Google Gemini (`gemini-3.5-flash-lite` / `3.6-flash` / `3.8-flash`) via Supabase Edge Function |
| Native Android | Expo CNG Config Plugin (`NotificationListenerService` in Kotlin) built via EAS Build |
| Web / PWA Hosting | Vercel (`expo export --platform web` + PWA manifest & high-res Apple Touch icons) |

---

## Project Structure

```text
roamsplit/
├── App.tsx                                 # Shell, directional tab transitions, sliding indicator, mobile viewport
├── app.json                                # Expo app config, permissions, scheme (roamsplit://), plugins
├── eas.json                                # EAS Build profiles (preview Android APK, development, production)
├── vercel.json                             # Vercel build command and SPA/PWA rewrite rules
├── plugins/
│   └── withSpendNotificationListener.js    # Expo config plugin generating Android Kotlin spend listener
├── scripts/
│   └── post-export-web.js                  # Copies public/ assets & injects PWA/Apple Touch icon tags into dist/
├── public/                                 # manifest.json, high-res PWA/Apple icons, privacy.html, terms.html
├── supabase/
│   ├── schema.sql                          # Tables, RLS policies, invite RPC, receipts & avatars Storage buckets
│   └── functions/gemini-assistant/index.ts # JWT-verified Gemini proxy Edge Function with model failover
├── src/
│   ├── components/                         # AnimatedTabIcon, AnimatedSheetModal, AvatarCropModal, MemberAvatar, etc.
│   ├── context/AppContext.tsx              # App state, AsyncStorage, Supabase sync, foreground auto-pull
│   ├── screens/                            # JourneyScreen, SplitsScreen, AIChatScreen, CrewSettingsScreen
│   ├── services/                           # supabase.ts, gemini.ts, spendNotifications.ts
│   ├── theme/colors.ts                     # Saffron Sunset & Warm Ivory palette & destination/category metadata
│   ├── types/index.ts                      # TypeScript domain models
│   └── utils/                              # tripSync, settlements, googleMaps, locationPhoto, cameraPicker, spendParser
├── DOCUMENTATION.md                        # Deep technical reference of all functions & engineering measures
└── README.md
```

---

## Getting Started

### Prerequisites
- **Node.js 22+ LTS** (tested on Node `v26.15.0`)
- A **Supabase** project (with Google OAuth enabled)
- A **Google AI Studio** Gemini API key (free tier is sufficient for a small travel group)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your Supabase credentials:

```env
EXPO_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<your-publishable-or-anon-key>
EXPO_PUBLIC_GEMINI_MODEL=gemini-3.5-flash-lite
```

### 3. Set Up Supabase
1. Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor (creates `profiles`, `trip_snapshots`, `trip_memberships`, RLS policies, `join_trip_by_invite_code` RPC, and `receipts` / `avatars` Storage buckets).
2. Enable **Google** under **Authentication → Providers**, and add your redirect URLs (`http://localhost:8081`, your Vercel URL, and `roamsplit://auth/callback`).
3. Deploy the Edge Function and set the server-side Gemini secret:
   ```bash
   supabase functions deploy gemini-assistant
   supabase secrets set GEMINI_API_KEY=your_gemini_api_key
   ```

### 4. Run Locally
```bash
npx expo start --web     # Web dev server (http://localhost:8081)
npx tsc --noEmit         # TypeScript check
```

---

## Deployment

### Web App / PWA (Vercel)
```bash
npx expo export --platform web --clear
node scripts/post-export-web.js
npx vercel deploy --prod
```

### Android APK (EAS Build)
```bash
npx eas-cli@latest build --profile preview --platform android
```
Once installed on Android, enable **Crew → Automations & AI → Spend notifications → Open Android Notification Access** (on Android 13+, first enable **Allow restricted settings** in **Settings → Apps → RoamSplit → ⋮**) so incoming payment alerts trigger split prompts automatically.

---

## Security & Privacy

- **Row Level Security (RLS)** on all tables ensures trips and memberships are only accessible to their creator and invited crewmates.
- **Private receipt storage:** Receipt images live in a private bucket scoped by trip membership and are served exclusively via short-lived signed URLs.
- **Owner-scoped avatars:** Users can only upload, update, or delete profile photos under their own `auth.uid()` prefix.
- **Server-side AI key:** `GEMINI_API_KEY` is stored solely as a Supabase Edge Function secret behind JWT verification and is never bundled into the client app.

---

## License

See [LICENSE](./LICENSE).
