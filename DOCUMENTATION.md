# RoamSplit — Technical & Architecture Documentation

This document catalogs every module, exported function, backend component, native plugin, and engineering/security measure implemented in **RoamSplit**.

---

## 1. System Architecture Overview

RoamSplit is a cross-platform travel itinerary and group expense-splitting application built with **Expo SDK 58 / React Native 0.88 / TypeScript**, deployed simultaneously as:
- **Production Web App / PWA** on Vercel (`https://roamsplit.vercel.app`) for iPhone Safari, Android Chrome, and desktop browsers.
- **Native Android APK** via Expo Application Services (EAS Build, `preview` profile) with a custom Kotlin `NotificationListenerService` for automatic background payment notification capture.
- **Supabase Backend** providing PostgreSQL persistence, Row Level Security (RLS), Realtime WebSocket sync, Google OAuth, private/public Storage buckets, and a JWT-verified Deno Edge Function proxying the Gemini API.

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          RoamSplit Clients                              │
│  Web / iOS PWA (Vercel)                 Android Native APK (EAS)        │
│  • Apple Pay Shortcuts (?spend=1...)    • Kotlin NotificationListener   │
│  • HTML5 Canvas Circular Cropper        • Native 1:1 ImagePicker Crop   │
│  • visualViewport Keyboard Handling     • measureInWindow Keyboard Pad  │
└──────────────────┬───────────────────────────────────┬──────────────────┘
                   │ Supabase JS SDK (HTTPS + WSS)     │
                   ▼                                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                          Supabase Platform                              │
│  • Auth: Google OAuth (Web redirect + Native PKCE via roamsplit://)     │
│  • Postgres: profiles, trip_snapshots (Realtime), trip_memberships      │
│  • RPC: join_trip_by_invite_code(p_invite_code)                         │
│  • Storage: receipts (private, signed URLs), avatars (public, scoped)   │
│  • Edge Function: gemini-assistant (JWT-verified, shared Gemini key)    │
└──────────────────┬──────────────────────────────────────────────────────┘
                   │
                   ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  External APIs: Google Gemini API • Wikimedia/Wikipedia • Google Maps   │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Core Data Model (`src/types/index.ts`)

| Type / Interface | Purpose |
| --- | --- |
| `Trip` | Complete trip snapshot: metadata (`id`, `name`, `destinationSummary`, `startDate`, `endDate`, `currency`, `inviteCode`), ownership (`ownerUserId`, `ownerMemberId`), collections (`members`, `stops`, `expenses`, `settlements`), sync tombstones (`deletedExpenseIds`, `deletedStopIds`, `deletedMemberIds`), `itineraryVersion`, and `updatedAt`. |
| `Friend` | Crew member record (`id`, `name`, `avatarEmoji`, `color`, optional `email`, `userId`, `avatarUrl`). |
| `ItineraryStop` | Activity stop (`id`, `day`, `title`, `placeName`, `country`, `mapLocation`, `theme`, `transportFromPrev`, `timeLabel`, `notes`, `highlights`, `estimatedCost`, `imageUrl`, `lat`, `lng`). |
| `Expense` | Shared expense (`id`, `tripId`, `title`, `merchant`, `amount`, `currency`, `category`, `paidById`, `splitBetweenIds`, optional `customShares`, `items`, `receiptUri`, `receiptStoragePath`, `date`, `notes`, `source`). |
| `ExpenseLineItem` | Individual receipt item (`name`, `amount`, `assignedToIds`) used for itemized splits. |
| `SettlementRecord` | Recorded debt repayment (`id`, `tripId`, `fromId`, `toId`, `amount`, `currency`, `settledAt`). |
| `PendingSpendAlert` | Parsed payment notification queued for user confirmation (`id`, `merchant`, `amount`, `currency`, `category`, `sourceApp`, `rawText`, `detectedAt`). |
| `AIActionProposal` | Discriminated union of `ExpenseProposal` (`add_expense`) and `ItineraryProposal` (`replace_itinerary` \| `append_stops`). |
| `AppSettings` | Persisted user preferences (`currentUserId`, `geminiApiKey`, `geminiModel`, `useEdgeFunction`). |

---

## 3. Application Shell & State Management

### `App.tsx`
- Renders `<SafeAreaProvider>` → `<AppProvider>` → `<RoamSplitShell />` + global `<SpendPromptModal />`.
- **Directional Tab Transitions:** Lazy-mounts visited tabs and keeps them mounted (`visitedTabs`) to preserve scroll position and loaded location photography. Switching tabs runs a `185 ms` directional `16 px` cross-slide + opacity fade paired with a spring-driven `26 px` sliding top indicator bar.
- **Responsive Mobile Web Viewport:** On screens `<= 500 px`, strips the desktop `430 px` card frame and tracks `window.visualViewport` so the Assistant composer rises cleanly above the iOS Safari virtual keyboard (using `flexGrow: 0, flexShrink: 0, flexBasis: 'auto'` to avoid React Native Web's `flex: 0` → `flex-basis: 0%` height collapse).
- **Keyboard Tab-Bar Hiding:** Automatically hides the bottom tab bar while typing in the Assistant tab on Android, iOS, and mobile web.

### `src/context/AppContext.tsx`
Exports `AppProvider` and `useApp()`. Manages all local (`AsyncStorage`) and cloud (`Supabase`) state.

| Function / Value | Description |
| --- | --- |
| `selectTrip(tripId)` | Switches active trip and resets focused stop index. |
| `createTrip(input)` | Creates a new trip with a generated `ROAM-XXXX` invite code, stamps `ownerUserId` & `ownerMemberId`, prepends it to `trips`, selects it, and syncs to Supabase. |
| `addStop(stop)` / `updateStop(stopId, patch)` / `removeStop(stopId)` | Mutates stops on the active trip; `removeStop` records a tombstone in `deletedStopIds`. Auto-creates a trip if called from an empty state. |
| `replaceItinerary(stops, meta)` / `appendStops(stops)` | Replaces an itinerary (incrementing `itineraryVersion`) or appends stops to the current trip. |
| `addExpense(expense, receiptUpload)` / `updateExpense(id, patch, receiptUpload)` / `removeExpense(id)` | Logs, edits, or deletes expenses (recording `deletedExpenseIds` tombstones). Automatically uploads attached receipt photos to Supabase Storage in the background and patches `receiptStoragePath`. |
| `recordSettlement(fromId, toId, amount)` | Appends a settlement payment record to the active trip. |
| `addFriend(name, avatarEmoji)` / `removeFriend(friendId)` | Adds or removes crew members. `removeFriend` enforces `isTripOwner`, prevents removing the host or oneself, and records a `deletedMemberIds` tombstone. |
| `updateMyAvatar(picked)` / `removeMyAvatar()` | Optimistically updates the current user's profile picture across all trips, uploads to Supabase `avatars` Storage, persists on `profiles.avatar_url`, and syncs live to the crew. |
| `signInGoogle()` / `signInCloud()` / `signUpCloud()` / `signOut()` | Handles Google OAuth and email/password authentication and profile/trip hydration. |
| `syncNow()` / `pullCloudTripsQuietly()` | Manual and automatic foreground/online cloud pull using `mergeTripSnapshots`. |
| `joinTripByCode(code)` | Calls Supabase RPC `join_trip_by_invite_code`, auto-links the signed-in Google user (including name, email, and avatar) into the trip's Crew, and switches to the joined trip. |
| `queueSpendAlert` / `openSpendPrompt` / `dismissSpendPrompt` / `acceptSpendAlert` | Manages the pending detected-spend queue and global confirmation modal. |
| `isTripOwner` | Computed boolean derived from `trip.ownerUserId === cloudStatus.userId` (with offline `ownerMemberId` fallback). |

---

## 4. Screens (`src/screens/`)

### `JourneyScreen.tsx` (Trip Tab)
- **Zero-Dummy-Data Onboarding:** Shows `<BrandLogo />` and four starter actions (**Create a trip**, **Upload itinerary document**, **Plan with Assistant**, **Join with invite code**) plus Google Sign-In when no trips exist.
- **Trips Switcher & New Trip Modals:** Displays all user trips (`Trips (N)`), allows switching without losing old trips, and offers both **+ New trip** and **Upload itinerary** directly inside the dropdown and New Trip modal.
- **Pill-Shaped Day Tabs:** Horizontal scrollable `Day 1`, `Day 2`, … pills synced bi-directionally with `AnimatedJourneyTheater`. Displays a clean Day card header (`Day N · X activities`) with a Day-level **`Let's go`** multi-stop route button.
- **Activity Timeline & Time Editing:** Displays each stop's title, non-interactive location pin line (preventing scroll/tap misclicks), and time badge (`9:30 AM` or `Add time`). Selecting a stop reveals **`Let's go`** (single-stop navigation), **`Map`** (place pin), **`Edit` / `Set time`**, and **`Remove`**. Tapping edit opens an `AnimatedSheetModal` with quick time presets (`8:30 AM`–`8:00 PM`), custom time input, and Google Maps address/link field.

### `SplitsScreen.tsx` (Expenses Tab)
- **Editorial Summary & Segmented Control:** Shows total trip spend, net balance (`You're owed` / `You owe` / `All settled up`), pending detected-spend banner, and `Expenses | Balances` segmented view.
- **Equal, Exact, and Itemized Splits:** Supports 3 split modes in the `Add Expense` sheet. Expanded itemized expenses let any crew member tap member initials per line item to recompute proportional tax/tip shares live.
- **Cloud Receipt Photos:** Side-by-side **Take photo** and **Photo library** buttons in `Add Expense`, camera/library chooser on existing expenses, and a zoom-pop **View receipt** lightbox backed by cached Supabase signed URLs.

### `AIChatScreen.tsx` (Assistant Tab)
- **Live Crew Gemini Status:** Shows green status dot (`Crew Gemini` / `Gemini live` / `Sign in for live AI`).
- **Multimodal Attachments:** Supports Camera photo, Photo library, and Document picker (`.txt`, `.md`, `.pdf`, `.csv`, `.json`).
- **Smart Proposal Cards:** Renders interactive **Add to expenses** cards and itinerary cards. When a non-empty trip already exists, full itinerary drafts default to **`Save as new trip`** (preserving old trips in the Trips dropdown) with a secondary **`Replace <Trip> instead`** option; place recommendations default to **`Add to <Trip>`**.
- **Measured Keyboard Avoidance:** Uses `Keyboard` listeners + `containerRef.measureInWindow` to compute exact overlap (`y + h - keyboardTopY`), preventing both Android edge-to-edge covering and `adjustResize` double-padding.

### `CrewSettingsScreen.tsx` (Crew Tab)
- **Account & Sync Card:** Google Sign-In, collapsible email auth, `Sync now` / `Sign out`, and interactive `46×46` profile avatar with camera badge opening the **Profile photo** sheet and `<AvatarCropModal />`.
- **Members List:** Non-clickable member rows (perspective switching removed), **You** and **Host** badges, tappable camera badge on your own avatar, and creator-only (`isTripOwner`) member removal (`×`).
- **Join Trip & Collapsible Automations:** Invite code entry, collapsible **Spend notifications** (Android Notification Access button / iPhone Apple Pay Shortcut URL template / text parser / simulator), and collapsible **Gemini Assistant** (Fast / Balanced / Smart model presets).

---

## 5. UI Components (`src/components/`)

| Component | Responsibility |
| --- | --- |
| `AnimatedTabIcon.tsx` | Zero-dependency custom multi-layer SVG tab icons driven by `Animated`: magnetic swinging **Compass** (Trip), unfurling **Receipt Scroll** with cascading ink lines (Expenses), waving **3-dot Speech Bubble** (Assistant), and position-swapping **Crew Silhouettes** (Crew). |
| `AnimatedSheetModal.tsx` | Reusable modal wrapper with decoupled backdrop fade (`160 ms`) + critically damped spring sheet lift (`variant="sheet"`, drag handle pill) or zoom-pop reveal (`variant="lightbox"`), completing dismiss animations before unmount. |
| `AvatarCropModal.tsx` | Interactive circular profile photo cropper (`260×260` stage with `244 px` even-odd SVG circular cutout mask, 1-finger `PanResponder` drag clamped to cover bounds, `1×–3×` zoom slider, pixel-exact `512×512` HTML5 Canvas JPEG export). |
| `LocationPhotoBackdrop.tsx` | Full-bleed location photography stage with atmospheric gradient base, fade-in transition, native custom `User-Agent` headers, fallback fetch on error, and progressive bottom blur (CSS `backdrop-filter` + gradient mask on web; aligned `blurRadius={16}` slice on native). |
| `AnimatedJourneyTheater.tsx` | Hero location photo card + animated curved SVG route rail (horizontally scrollable for large stop counts) + prev/play/next controls + live stop prefetching. |
| `MemberAvatar.tsx` | Circular avatar component displaying `avatarUrl` with automatic fallback to a colored monogram initial on load failure or missing photo. |
| `SpendPromptModal.tsx` | Global confirmation sheet triggered when a payment notification or Apple Pay Shortcut URL arrives, allowing quick edits to title, amount, category, and split members. |
| `BrandLogo.tsx` | Displays the bespoke sculptural split-route `R` emblem (`assets/icon.png`). |
| `DestinationSceneBackdrop.tsx` | Atmospheric gradient/vector scene backdrop helper for destination themes. |

---

## 6. Services (`src/services/`)

### `src/services/supabase.ts`
| Function | Description |
| --- | --- |
| `extractUserDisplay(user)` | Extracts `userId`, `userEmail`, `userName`, and `userAvatarUrl` from Supabase auth metadata. |
| `syncUserProfile(user)` | Upserts `profiles` while preserving any custom uploaded `avatar_url` instead of overwriting it with the default Google avatar. |
| `fetchUserProfileAvatar(userId)` | Reads persisted `profiles.avatar_url` on session restore. |
| `uploadProfileAvatar(params)` / `clearProfileAvatar()` | Uploads cropped avatar bytes (`Uint8Array` via pure-JS base64 decoder or `Blob`) to `avatars/{userId}/avatar.{ext}`, updates `profiles.avatar_url` with a `?v=` cache-buster, or clears it. |
| `signInWithGoogle()` | Uses `signInWithOAuth` redirect on web and `WebBrowser.openAuthSessionAsync` + `Linking.createURL('auth/callback')` (PKCE code exchange + implicit token fallback) on Android/iOS. |
| `signInWithEmail` / `signUpWithEmail` / `signOutCloud` / `getCurrentSession` / `subscribeAuthState` | Email auth and session lifecycle helpers. |
| `upsertTripToCloud(trip)` | **Read-Merge-Write:** Fetches existing `trip_snapshots` row (if any), runs `mergeTripSnapshots(trip, cloudTrip)`, and updates or inserts with `owner_id`. Returns the merged trip. |
| `fetchTripByInviteCode(code)` | Calls `join_trip_by_invite_code` RPC and ensures `ownerUserId` is attached from `trip_snapshots.owner_id`. |
| `fetchCloudTrips()` | Loads all trips visible to the user via RLS, attaching `owner_id` to `trip.ownerUserId`. |
| `subscribeToTripRealtime(tripId, onUpdate)` | Subscribes to `postgres_changes` on `trip_snapshots` filtered by `id=eq.${tripId}`. |
| `uploadReceiptPhoto(params)` / `getReceiptSignedUrl(path)` | Uploads receipts to private `receipts/{tripId}/{expenseId}.{ext}` and generates signed URLs cached for 45 minutes. |

### `src/services/gemini.ts`
| Function | Description |
| --- | --- |
| `runRoamSplitAssistant(req)` | Entry point: routes to live Gemini (via Supabase Edge Function or personal API key) or falls back to the offline parser (`runSmartDemoAssistant`). |
| `inferThemeFromText(text)` | Classifies place/activity text into one of 10 `DestinationTheme` values (`beach`, `snow`, `mountain`, `culture`, `food`, `nightlife`, `nature`, `roadtrip`, `flight`, `city`). |
| Internal: `buildSystemInstruction` | Instructs Gemini to always return strict JSON, generate `append_stops` for place recommendations, extract exact activity times into `timeLabel`, and populate searchable Google Maps queries in `mapLocation`. |
| Internal: `sanitizeProposal` | Validates and normalizes AI JSON proposals, strips redundant `"Day X"` prefixes from `timeLabel`, resolves member IDs/names, and attaches `receiptUri`. |
| Internal: `parseTripDocumentLocally` | Offline itinerary parser that groups activities under explicit `Day N` headers and extracts time expressions (`9:30 AM`, `14:00`, `2:00 PM - 4:00 PM`) via regex. |

### `src/services/spendNotifications.ts`
| Function | Description |
| --- | --- |
| `getSpendCaptureCapability()` | Detects runtime capability: `'android-native'`, `'android-dev-build-required'`, `'ios-apple-pay-shortcut'`, or `'web-manual'`. |
| `isAndroidNotificationAccessGranted()` / `openAndroidNotificationSettings()` | Bridges to the native Kotlin `RoamSplitNotificationModule` to check/open Android Notification Access settings. |
| `getApplePayShortcutUrlTemplate()` | Returns the Apple Pay Shortcut Automation URL template (`https://roamsplit.vercel.app/?spend=1&amount=AMOUNT&merchant=MERCHANT&source=Apple%20Pay` on web, `roamsplit://spend?...` on iOS native). |
| `subscribeToSpendAlerts(currency, onAlert)` | Unified listener handling: (1) Web `/?spend=1&...` URL params (stripping query params via `history.replaceState` after capture), (2) Native `roamsplit://spend?...` deep links, and (3) Android `RoamSplitNotificationModule` live event emitter + background queue drain on app foreground. |

---

## 7. Utilities (`src/utils/`)

| File | Key Exported Functions & Purpose |
| --- | --- |
| `tripSync.ts` | `mergeTripSnapshots(local, remote)` — Tombstone-aware CRDT-style merger that unions expenses, settlements, crew members (preserving avatars/emails), and stops (`itineraryVersion`-aware) so concurrent edits never overwrite each other. |
| `settlements.ts` | `formatMoney`, `roundCents`, `calculateMemberBalances` (handles equal & `customShares` + settlements), `computeMinimalTransfers` (greedy min-cash-flow debt simplifier), `computeCustomSharesFromItems` (scales tax/tip proportionally onto assigned line items with cent-exact remainder adjustment). |
| `googleMaps.ts` | `getStopMapQuery` (combines non-generic `title` + `placeName` + `country` or explicit `mapLocation`), `getStopMapDisplayLabel`, `buildGoogleMapsPlaceUrl`, `buildGoogleMapsNavigationUrl` (`dir_action=navigate`), `buildGoogleMapsDayRouteUrl` (starts from live GPS location through `%7C`-encoded waypoints to final stop in `driving`/`walking` mode), `openGoogleMapsUrl`. |
| `locationPhoto.ts` | `fetchLocationPhoto`, `getCachedLocationPhoto`, `prefetchLocationPhotos`, `WIKIMEDIA_USER_AGENT`, `NATIVE_PHOTO_HEADERS` — Queries Wikipedia `pageimages` + Wikimedia Commons + country fallback with in-memory caching, in-flight deduplication, and custom `User-Agent` headers to prevent Android `403` blocks. |
| `cameraPicker.ts` | `pickOrCaptureReceiptImage(source, options)` — Uses synchronous `<input type="file" accept="image/*" capture="environment">` on mobile web (satisfying iOS Safari's user-gesture requirement) and `expo-image-picker` with permission + Settings fallback + optional `allowsEditing` 1:1 crop on Android/iOS native. |
| `spendParser.ts` | `parseSpendNotificationText`, `parseSpendDeepLink`, `inferExpenseCategory`, `SAMPLE_SPEND_NOTIFICATIONS` — Parses currency amounts (`$`, `€`, `£`, `₹`, `¥`, `USD`, `INR`, etc.), merchant names, and categories from bank, credit card, GPay, Apple Pay, and UPI notifications while filtering out OTPs and credit/refund alerts. |
| `fileHelpers.ts` | `isPlainTextMime`, `readAttachmentPayload` — Reads picked documents/images across Web (`fetch` + `FileReader`) and Native (`expo-file-system`) into either UTF-8 text or base64 inline payloads for Gemini. |
| `seedData.ts` | `DEFAULT_USER`, `INITIAL_TRIPS = []`, `INITIAL_CHAT_MESSAGES` — Clean zero-dummy-data defaults. |

---

## 8. Backend, Native Plugin & Build Tooling

### Supabase Database & Edge Function
- **`supabase/schema.sql`** (mirrored by live migrations `init_roamsplit_schema`, `harden_function_grants`, `fix_trip_memberships_rls_recursion`, `crew_scoped_receipt_storage`, `add_avatars_storage_bucket`):
  - **`profiles`**: Authenticated user display names and custom avatar URLs.
  - **`trip_snapshots`**: Stores trip JSON payloads with `owner_id`, `invite_code`, Realtime publication enabled, and RLS restricting reads/updates to owners and members.
  - **`trip_memberships`**: Maps `(trip_id, user_id)` with non-recursive RLS (`user_id = (select auth.uid())`) avoiding PostgreSQL `42P17` self-recursion.
  - **`join_trip_by_invite_code(text)`**: `SECURITY DEFINER` RPC (explicitly revoked from `public` and `anon`, granted only to `authenticated`) that enrolls the caller into `trip_memberships` and returns the trip snapshot.
  - **`receipts` bucket (private)**: RLS policies verify trip membership against the first path segment (`receipts/{tripId}/{expenseId}.{ext}`).
  - **`avatars` bucket (public read, owner-scoped write)**: RLS restricts `INSERT`/`UPDATE`/`DELETE` to `(storage.foldername(name))[1] = (select auth.uid())::text` with 5 MB image-only limits.
- **`supabase/functions/gemini-assistant/index.ts`**:
  - Deployed with `verify_jwt: true` so only signed-in users can call it.
  - Keeps `GEMINI_API_KEY` exclusively server-side.
  - Uses `gemini-3.5-flash-lite` by default with `thinkingConfig: { thinkingLevel: 'LOW' }` (~1s latency) and automatic failover across `['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash']` on transient `429`/`503` errors.

### Android Native Config Plugin (`plugins/withSpendNotificationListener.js`)
- Expo Continuous Native Generation (CNG) config plugin (never hand-editing `android/`).
- Generates three Kotlin files during `expo prebuild` / EAS Build:
  - `RoamSplitSpendNotificationService.kt`: Android `NotificationListenerService` filtering payment/bank/card/UPI packages & keywords, emitting live JS events when active or persisting alerts into `SharedPreferences` when backgrounded.
  - `RoamSplitNotificationModule.kt`: React Native native module exposing `isNotificationAccessGranted()`, `openNotificationAccessSettings()`, and `drainPendingNotifications()`.
  - `RoamSplitNotificationPackage.kt`: Registers the native module in `MainApplication.kt` and binds the service in `AndroidManifest.xml`.

### Web PWA Post-Export Script (`scripts/post-export-web.js` & `vercel.json`)
- Copies static assets from `public/` (`manifest.json`, `apple-touch-icon.png` 180×180, `icon-192.png`, `icon-512.png`, `favicon-32.png`, `privacy.html`, `terms.html`) into `dist/`.
- Injects PWA & Apple Home Screen `<link>` and `<meta>` tags into `dist/index.html`.
- `vercel.json` excludes static/PWA files and `_expo`/`assets` from the SPA rewrite to `/index.html`.

---

## 9. Engineering, Security & Compatibility Measures Taken

| Area | Issue / Requirement | Measure Implemented |
| --- | --- | --- |
| **Database Security** | RLS infinite recursion (`42P17`) & overly broad `SECURITY DEFINER` grants | Flattened `trip_memberships` SELECT policy to `user_id = (select auth.uid())`; revoked `public`/`anon` execute grants on trigger & RPC functions; scoped `receipts` Storage RLS by trip membership and `avatars` Storage RLS by `auth.uid()`. |
| **Crew Permissions** | Any member could impersonate others or kick crewmates | Removed "tap to switch perspective"; stamped `ownerUserId`/`ownerMemberId` synced from Supabase `owner_id`; enforced `isTripOwner` in both UI and `AppContext.removeFriend`. |
| **Concurrent Sync** | Two friends logging expenses simultaneously could overwrite each other | Implemented `mergeTripSnapshots` + Read-Merge-Write in `upsertTripToCloud` with deletion tombstones (`deletedExpenseIds`, `deletedStopIds`, `deletedMemberIds`) and automatic pull-on-foreground (`AppState` / `visibilitychange` / `online`). |
| **AI Latency & Reliability** | `gemini-3.8-flash` default thinking caused ~14s latency and `503` spikes | Switched default to `gemini-3.5-flash-lite` with `ThinkingLevel.LOW` and 3-model failover in the Edge Function, cutting responses to ~1 second. |
| **Android Location Photos** | Wikimedia returned HTTP `403` to Android's default `okhttp` User-Agent; cached images could stall at `opacity: 0` | Added compliant `RoamSplit/1.0` `User-Agent` headers on native `fetch` and `<Image>` sources, fixed `fadeAnim` URL-change tracking, and added country fallback queries. |
| **Cross-Platform Keyboard** | Android edge-to-edge and iOS Safari covered the Assistant chat input | Enabled `softwareKeyboardLayoutMode: "resize"`, replaced `KeyboardAvoidingView` with `Keyboard` + `measureInWindow` overlap calculation on native, tracked `window.visualViewport` on mobile web, and hid the tab bar while typing in Assistant. |
| **Mobile Web Rendering** | `flex: 0` compiled to `flex: 0 1 0%` on RN Web, collapsing mobile height to `0px` | Replaced with explicit `flexGrow: 0, flexShrink: 0, flexBasis: 'auto'` + `height`/`maxHeight` on mobile viewports. |
| **Camera & Cropping** | Web camera button fell back to gallery; profile photos needed circular framing | Used synchronous `<input type="file" accept="image/*" capture="environment">` on web + custom circular Canvas cropper (`AvatarCropModal`), and `expo-image-picker` with `allowsEditing: true, aspect: [1, 1]` on Android/iOS native. |
| **Google Maps Multi-Stop** | Same-city stops collapsed into duplicates; `transit` dropped waypoints | Combined non-generic `title` + `placeName` + `country` in `getStopMapQuery`, encoded waypoints with `%7C` in `driving`/`walking` mode starting from live GPS location, and moved map pin links into the selected activity footer to eliminate scroll misclicks. |
| **PWA Home Screen Icon** | Home Screen installs stretched low-res `favicon.ico` | Generated `180×180` Apple Touch icon + `192×192` / `512×512` PNG manifest icons from the `1024×1024` master icon and injected them via `scripts/post-export-web.js`. |
| **Multi-Trip Safety** | Applying a new Assistant itinerary overwrote the active trip | Defaulted full itinerary proposals on non-empty trips to **Save as new trip** (keeping old trips in the Trips dropdown) and added **Upload itinerary** directly in the Trips dropdown and New Trip modal. |
| **Node.js Runtime** | Expo SDK 58 required Node `>= 22` (`URL.parse` missing on Node 20.14) | Upgraded local environment to Node.js LTS `v26.15.0`. |
