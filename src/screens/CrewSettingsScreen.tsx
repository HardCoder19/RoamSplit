import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { AnimatedSheetModal } from '../components/AnimatedSheetModal';
import { AvatarCropModal, CroppedAvatarResult } from '../components/AvatarCropModal';
import { MemberAvatar } from '../components/MemberAvatar';
import { COLORS } from '../theme/colors';
import { pickOrCaptureReceiptImage } from '../utils/cameraPicker';
import {
  getApplePayShortcutUrlTemplate,
  getSpendCaptureCapability,
  isAndroidNotificationAccessGranted,
  openAndroidNotificationSettings,
} from '../services/spendNotifications';
import {
  parseSpendNotificationText,
  SAMPLE_SPEND_NOTIFICATIONS,
} from '../utils/spendParser';

const MODEL_PRESETS = [
  { id: 'gemini-3.5-flash-lite', label: 'Fast', sub: '3.5 Flash-Lite' },
  { id: 'gemini-3.1-flash-lite', label: 'Ultra-Lite', sub: '3.1 Flash-Lite' },
  { id: 'gemini-4-hydrogen', label: 'Smart', sub: 'Gemini 4 Hydrogen' },
];

export const CrewSettingsScreen: React.FC = () => {
  const {
    activeTrip,
    isTripOwner,
    addFriend,
    removeFriend,
    leaveTrip,
    deleteTrip,
    updateMyAvatar,
    removeMyAvatar,
    settings,
    updateSettings,
    cloudStatus,
    isSigningOut,
    isDeletingAccount,
    signInGoogle,
    signInCloud,
    signUpCloud,
    signOut,
    deleteAccount,
    syncNow,
    joinTripByCode,
    queueSpendAlert,
  } = useApp();

  const [friendName, setFriendName] = useState('');
  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);

  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authFeedback, setAuthFeedback] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);

  const [avatarSheetVisible, setAvatarSheetVisible] = useState(false);
  const [pendingCropUri, setPendingCropUri] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState<string | null>(null);

  const [leaveTripConfirm, setLeaveTripConfirm] = useState(false);
  const [deleteTripConfirm, setDeleteTripConfirm] = useState(false);
  const [deleteAccountConfirm, setDeleteAccountConfirm] = useState(false);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);

  const [openSection, setOpenSection] = useState<'spends' | 'ai' | null>(null);

  const [apiKeyDraft, setApiKeyDraft] = useState(settings.geminiApiKey);
  const [modelDraft, setModelDraft] = useState(settings.geminiModel);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setModelDraft(settings.geminiModel);
  }, [settings.geminiModel]);

  const [androidGranted, setAndroidGranted] = useState(false);
  const [pasteAlertText, setPasteAlertText] = useState('');
  const [spendFeedback, setSpendFeedback] = useState<string | null>(null);
  const [sampleCursor, setSampleCursor] = useState(0);

  const spendCapability = getSpendCaptureCapability();

  useEffect(() => {
    if (Platform.OS === 'android') {
      isAndroidNotificationAccessGranted().then(setAndroidGranted);
    }
  }, []);

  const myTripMember = activeTrip?.members.find((m) => m.id === settings.currentUserId);
  const myAvatarUrl = cloudStatus.userAvatarUrl ?? myTripMember?.avatarUrl ?? null;

  const handlePickAvatar = async (source: 'camera' | 'library') => {
    setAvatarSheetVisible(false);
    setAvatarFeedback(null);
    const picked = await pickOrCaptureReceiptImage(source, {
      delayNativeMs: 180,
      allowsEditing: Platform.OS !== 'web',
      aspect: [1, 1],
    });
    if (!picked) return;

    // On web, open our interactive circular crop modal before uploading
    if (Platform.OS === 'web') {
      setPendingCropUri(picked.uri);
      return;
    }

    setAvatarBusy(true);
    const err = await updateMyAvatar({
      uri: picked.uri,
      base64: picked.base64,
      mimeType: picked.mimeType,
    });
    setAvatarBusy(false);
    if (err) {
      setAvatarFeedback(err);
    }
  };

  const handleConfirmCroppedAvatar = async (cropped: CroppedAvatarResult) => {
    setPendingCropUri(null);
    setAvatarBusy(true);
    setAvatarFeedback(null);
    const err = await updateMyAvatar({
      uri: cropped.uri,
      base64: cropped.base64,
      mimeType: cropped.mimeType,
    });
    setAvatarBusy(false);
    if (err) {
      setAvatarFeedback(err);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarSheetVisible(false);
    setAvatarFeedback(null);
    await removeMyAvatar();
  };

  const handleAddFriend = () => {
    if (!friendName.trim()) return;
    addFriend(friendName.trim(), '🙂');
    setFriendName('');
  };

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setAuthFeedback(null);
    const err = await signInGoogle();
    setGoogleBusy(false);
    if (err) {
      setAuthFeedback(err);
    }
  };

  const handleCloudAuth = async () => {
    if (!authEmail.trim() || !authPassword.trim()) return;
    setAuthFeedback(null);
    const err =
      authMode === 'signin'
        ? await signInCloud(authEmail, authPassword)
        : await signUpCloud(authEmail, authPassword, 'Traveler');
    setAuthFeedback(
      err ??
        (authMode === 'signup'
          ? 'Account created. Check your email if confirmation is enabled.'
          : 'Signed in.')
    );
  };

  const handleJoinCode = async () => {
    if (!inviteCodeInput.trim()) return;
    const err = await joinTripByCode(inviteCodeInput.trim());
    setInviteFeedback(err ? err : 'Joined trip.');
    if (!err) setInviteCodeInput('');
  };

  const handleSaveAiConfig = () => {
    updateSettings({
      geminiApiKey: apiKeyDraft.trim(),
      geminiModel: modelDraft.trim() || 'gemini-3.5-flash-lite',
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleParsePastedNotification = () => {
    const parsed = parseSpendNotificationText({
      body: pasteAlertText,
      sourceApp: 'Bank Alert',
      fallbackCurrency: activeTrip?.currency || 'USD',
    });
    if (!parsed) {
      setSpendFeedback(
        'Could not find a spend amount. Try pasting text like "You spent $42.50 at Shake Shack".'
      );
      return;
    }
    setSpendFeedback(null);
    setPasteAlertText('');
    queueSpendAlert(parsed, true);
  };

  const handleTestSpendAlert = () => {
    const sample =
      SAMPLE_SPEND_NOTIFICATIONS[sampleCursor % SAMPLE_SPEND_NOTIFICATIONS.length];
    setSampleCursor((n) => n + 1);
    const parsed = parseSpendNotificationText({
      title: sample.title,
      body: sample.body,
      sourceApp: sample.sourceApp,
      fallbackCurrency: activeTrip?.currency || 'USD',
    });
    if (parsed) {
      queueSpendAlert(parsed, true);
    }
  };

  const handleConfirmLeaveTrip = async () => {
    setDangerError(null);
    setDangerBusy(true);
    const err = await leaveTrip();
    setDangerBusy(false);
    if (err) {
      setDangerError(err);
    } else {
      setLeaveTripConfirm(false);
    }
  };

  const handleConfirmDeleteTrip = async () => {
    setDangerError(null);
    setDangerBusy(true);
    const err = await deleteTrip();
    setDangerBusy(false);
    if (err) {
      setDangerError(err);
    } else {
      setDeleteTripConfirm(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDangerError(null);
    const err = await deleteAccount();
    if (err) {
      setDangerError(err);
    } else {
      setDeleteAccountConfirm(false);
    }
  };

  const toggleSection = (key: 'spends' | 'ai') => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Page Header */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.pageTitle}>Crew</Text>
          <Text style={styles.pageSub}>
            {activeTrip ? activeTrip.name : 'No active trip yet'}
          </Text>
        </View>
        {activeTrip ? (
          <View style={styles.codePill}>
            <Text style={styles.codePillText}>{activeTrip.inviteCode}</Text>
          </View>
        ) : null}
      </View>

      {/* Account & Live Cloud Sync */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>Account & Sync</Text>
        <View style={styles.groupCard}>
          {!cloudStatus.configured ? (
            <View style={styles.cardPad}>
              <Text style={styles.helperText}>
                Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to
                .env to enable live sync and Google Sign-In.
              </Text>
            </View>
          ) : cloudStatus.authenticated ? (
            <View style={styles.cardPad}>
              <View style={styles.accountSignedRow}>
                <TouchableOpacity
                  style={styles.avatarEditWrap}
                  onPress={() => setAvatarSheetVisible(true)}
                  activeOpacity={0.8}
                  disabled={avatarBusy}
                >
                  <MemberAvatar
                    name={cloudStatus.userName || cloudStatus.userEmail || 'U'}
                    avatarUrl={myAvatarUrl}
                    color={COLORS.primaryDark}
                    size={46}
                  />
                  <View style={styles.avatarCameraBadge}>
                    {avatarBusy ? (
                      <ActivityIndicator size="small" color={COLORS.onPrimary} />
                    ) : (
                      <Ionicons name="camera" size={11} color={COLORS.onPrimary} />
                    )}
                  </View>
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {cloudStatus.userName || 'Signed in'}
                  </Text>
                  <Text style={styles.accordionSub} numberOfLines={1}>
                    {cloudStatus.userEmail}
                    {cloudStatus.lastSyncedAt
                      ? ` · Synced ${new Date(
                          cloudStatus.lastSyncedAt
                        ).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : ''}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setAvatarSheetVisible(true)}
                    hitSlop={{ top: 4, bottom: 4, left: 0, right: 8 }}
                  >
                    <Text style={styles.changePhotoLink}>
                      {avatarBusy
                        ? 'Updating photo...'
                        : myAvatarUrl
                          ? 'Change profile photo'
                          : 'Add profile photo'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {avatarFeedback ? (
                <Text style={styles.errorText}>{avatarFeedback}</Text>
              ) : null}

              {cloudStatus.syncError ? (
                <Text style={styles.errorText}>{cloudStatus.syncError}</Text>
              ) : null}

              <View style={styles.inlineRow}>
                <TouchableOpacity
                  style={[styles.fullBtn, { flex: 1, marginTop: 0 }]}
                  onPress={syncNow}
                  disabled={isSigningOut || isDeletingAccount}
                >
                  <Text style={styles.fullBtnText}>Sync now</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.secondaryBtn,
                    { flex: 1, opacity: isSigningOut ? 0.65 : 1 },
                  ]}
                  onPress={signOut}
                  disabled={isSigningOut || isDeletingAccount}
                >
                  <Text style={styles.secondaryBtnText}>
                    {isSigningOut ? 'Syncing...' : 'Sign out'}
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.dangerLinkBtn}
                onPress={() => {
                  setDangerError(null);
                  setDeleteAccountConfirm(true);
                }}
                disabled={isSigningOut || isDeletingAccount}
                activeOpacity={0.7}
              >
                <Text style={styles.dangerLinkText}>Delete account</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.cardPad}>
              <Text style={styles.helperText}>
                Sign in to sync expenses live with your crew and use the shared Gemini
                assistant.
              </Text>

              <TouchableOpacity
                style={styles.googleBtn}
                onPress={handleGoogleSignIn}
                disabled={googleBusy}
                activeOpacity={0.8}
              >
                <Ionicons name="logo-google" size={16} color={COLORS.onPrimary} />
                <Text style={styles.googleBtnText}>
                  {googleBusy ? 'Opening Google...' : 'Continue with Google'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.textLinkBtn}
                onPress={() => setShowEmailAuth((v) => !v)}
              >
                <Text style={styles.textLinkLabel}>
                  {showEmailAuth ? 'Hide email sign-in' : 'Or sign in with email'}
                </Text>
              </TouchableOpacity>

              {showEmailAuth ? (
                <View style={{ gap: 9 }}>
                  <TextInput
                    style={styles.input}
                    placeholder="Email"
                    placeholderTextColor={COLORS.inkMuted}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    value={authEmail}
                    onChangeText={setAuthEmail}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Password"
                    placeholderTextColor={COLORS.inkMuted}
                    secureTextEntry
                    value={authPassword}
                    onChangeText={setAuthPassword}
                  />
                  <View style={styles.inlineRow}>
                    <TouchableOpacity
                      style={[styles.fullBtn, { flex: 1, marginTop: 0 }]}
                      onPress={handleCloudAuth}
                    >
                      <Text style={styles.fullBtnText}>
                        {authMode === 'signin' ? 'Sign in' : 'Create account'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() =>
                        setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'))
                      }
                    >
                      <Text style={styles.secondaryBtnText}>
                        {authMode === 'signin' ? 'Sign up' : 'Sign in'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {authFeedback ? (
                <Text style={styles.feedbackText}>{authFeedback}</Text>
              ) : null}
            </View>
          )}
        </View>
      </View>

      {/* Members List */}
      {activeTrip ? (
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>
            Members ({activeTrip.members.length})
          </Text>

          <View style={styles.groupCard}>
            {activeTrip.members.map((m, idx) => {
              const isMe = m.id === settings.currentUserId;
              const isOwnerMember =
                (activeTrip.ownerUserId && m.userId === activeTrip.ownerUserId) ||
                (!activeTrip.ownerUserId &&
                  (activeTrip.ownerMemberId
                    ? m.id === activeTrip.ownerMemberId
                    : idx === 0));
              const canRemove =
                isTripOwner && activeTrip.members.length > 1 && !isMe && !isOwnerMember;
              const isLast = idx === activeTrip.members.length - 1;
              return (
                <View
                  key={m.id}
                  style={[styles.memberRow, !isLast && styles.rowDivider]}
                >
                  <View style={styles.memberLeft}>
                    {isMe ? (
                      <TouchableOpacity
                        style={styles.avatarEditWrap}
                        onPress={() => setAvatarSheetVisible(true)}
                        activeOpacity={0.8}
                      >
                        <MemberAvatar
                          name={m.name}
                          avatarUrl={m.avatarUrl ?? myAvatarUrl}
                          color={m.color}
                          size={34}
                        />
                        <View style={styles.memberMiniCamBadge}>
                          <Ionicons name="camera" size={8.5} color={COLORS.onPrimary} />
                        </View>
                      </TouchableOpacity>
                    ) : (
                      <MemberAvatar
                        name={m.name}
                        avatarUrl={m.avatarUrl}
                        color={m.color}
                        size={34}
                      />
                    )}
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                        <Text style={styles.memberName}>{m.name}</Text>
                        {isMe ? (
                          <View style={styles.meBadge}>
                            <Text style={styles.meBadgeText}>You</Text>
                          </View>
                        ) : null}
                        {isOwnerMember ? (
                          <View style={styles.hostBadge}>
                            <Text style={styles.hostBadgeText}>Host</Text>
                          </View>
                        ) : null}
                      </View>
                      {m.email ? (
                        <Text style={styles.accordionSub} numberOfLines={1}>
                          {m.email}
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {canRemove ? (
                    <TouchableOpacity
                      onPress={() => removeFriend(m.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close" size={17} color={COLORS.inkMuted} />
                    </TouchableOpacity>
                  ) : isMe && !isTripOwner ? (
                    <TouchableOpacity
                      onPress={() => {
                        setDangerError(null);
                        setLeaveTripConfirm(true);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityLabel="Leave trip"
                    >
                      <Ionicons name="close" size={17} color={COLORS.danger} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}

            <View style={[styles.inlineAddRow, styles.topDivider]}>
              <TextInput
                style={styles.bareInput}
                placeholder="Add a friend by name..."
                placeholderTextColor={COLORS.inkMuted}
                value={friendName}
                onChangeText={setFriendName}
                onSubmitEditing={handleAddFriend}
                returnKeyType="done"
              />
              <TouchableOpacity
                style={[
                  styles.inlineAddBtn,
                  !friendName.trim() && styles.inlineAddBtnDisabled,
                ]}
                onPress={handleAddFriend}
                disabled={!friendName.trim()}
              >
                <Text
                  style={[
                    styles.inlineAddBtnText,
                    !friendName.trim() && styles.inlineAddBtnTextDisabled,
                  ]}
                >
                  Add
                </Text>
              </TouchableOpacity>
            </View>
            {isTripOwner ? (
              <TouchableOpacity
                style={[styles.deleteTripRow, styles.topDivider]}
                onPress={() => {
                  setDangerError(null);
                  setDeleteTripConfirm(true);
                }}
                activeOpacity={0.75}
              >
                <Ionicons name="trash-outline" size={16} color={COLORS.danger} />
                <Text style={styles.deleteTripRowText}>Delete trip</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Join Trip by Code */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>Join another trip</Text>
        <View style={styles.groupCard}>
          <View style={styles.inlineAddRow}>
            <TextInput
              style={styles.bareInput}
              placeholder="Invite code (e.g. ROAM-8421)"
              placeholderTextColor={COLORS.inkMuted}
              autoCapitalize="characters"
              value={inviteCodeInput}
              onChangeText={setInviteCodeInput}
              onSubmitEditing={handleJoinCode}
            />
            <TouchableOpacity
              style={[
                styles.inlineAddBtn,
                !inviteCodeInput.trim() && styles.inlineAddBtnDisabled,
              ]}
              onPress={handleJoinCode}
              disabled={!inviteCodeInput.trim()}
            >
              <Text
                style={[
                  styles.inlineAddBtnText,
                  !inviteCodeInput.trim() && styles.inlineAddBtnTextDisabled,
                ]}
              >
                Join
              </Text>
            </TouchableOpacity>
          </View>
        </View>
        {inviteFeedback ? (
          <Text style={styles.feedbackText}>{inviteFeedback}</Text>
        ) : null}
      </View>

      {/* Collapsible Automations & AI */}
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionLabel}>Automations & AI</Text>

        <View style={styles.groupCard}>
          {/* Spend Notifications Accordion */}
          <TouchableOpacity
            style={[styles.accordionHeader, styles.rowDivider]}
            onPress={() => toggleSection('spends')}
            activeOpacity={0.7}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.accordionTitle}>Spend notifications</Text>
              <Text style={styles.accordionSub}>
                {spendCapability === 'android-native'
                  ? androidGranted
                    ? 'Listening for payment alerts'
                    : 'Tap to enable Notification Access'
                  : spendCapability === 'ios-apple-pay-shortcut'
                    ? 'Apple Pay Shortcut deep link ready'
                    : spendCapability === 'android-dev-build-required'
                      ? 'Ready for EAS Android dev build · test below'
                      : 'Detect card & payment spends · test below'}
              </Text>
            </View>
            <Ionicons
              name={openSection === 'spends' ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={COLORS.inkMuted}
            />
          </TouchableOpacity>

          {openSection === 'spends' ? (
            <View style={[styles.accordionBody, styles.rowDivider]}>
              {Platform.OS === 'android' ? (
                <View style={{ gap: 8 }}>
                  <Text style={styles.helperText}>
                    On Android (EAS Development Build), RoamSplit listens to incoming
                    bank, card, Google Pay, and UPI notifications and prompts you to
                    add spends to your trip split.
                  </Text>
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => openAndroidNotificationSettings()}
                  >
                    <Text style={styles.secondaryBtnText}>
                      Open Android Notification Access
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>iPhone (Apple Pay Automation)</Text>
                  <Text style={styles.helperText}>
                    Open Apple Shortcuts → Automation → New → Transaction → Open URL:
                  </Text>
                  <View style={styles.codeBox}>
                    <Text style={styles.codeText} selectable>
                      {getApplePayShortcutUrlTemplate()}
                    </Text>
                  </View>
                  <Text style={styles.helperText}>
                    Replace AMOUNT and MERCHANT with the Shortcut Transaction
                    variables. On Android, an EAS Dev Build reads bank & UPI
                    notifications automatically.
                  </Text>
                </View>
              )}

              <Text style={styles.fieldLabel}>Parse a bank or payment alert</Text>
              <View style={styles.inlineRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder='e.g. "Spent $42.50 at Shake Shack"'
                  placeholderTextColor={COLORS.inkMuted}
                  value={pasteAlertText}
                  onChangeText={setPasteAlertText}
                  onSubmitEditing={handleParsePastedNotification}
                />
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={handleParsePastedNotification}
                >
                  <Text style={styles.secondaryBtnText}>Parse</Text>
                </TouchableOpacity>
              </View>

              {spendFeedback ? (
                <Text style={styles.feedbackText}>{spendFeedback}</Text>
              ) : null}

              <TouchableOpacity
                style={styles.fullBtn}
                onPress={handleTestSpendAlert}
              >
                <Text style={styles.fullBtnText}>Simulate spend notification</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Gemini Assistant Accordion */}
          <TouchableOpacity
            style={styles.accordionHeader}
            onPress={() => toggleSection('ai')}
            activeOpacity={0.7}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.accordionTitle}>Gemini Assistant</Text>
              <Text style={styles.accordionSub}>
                {settings.useEdgeFunction && cloudStatus.configured
                  ? 'Shared crew key via Supabase'
                  : settings.geminiApiKey
                    ? 'Personal API key set'
                    : 'Offline demo'}
              </Text>
            </View>
            <Ionicons
              name={openSection === 'ai' ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={COLORS.inkMuted}
            />
          </TouchableOpacity>

          {openSection === 'ai' ? (
            <View style={[styles.accordionBody, styles.topDivider]}>
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>Use shared crew key (Supabase)</Text>
                  <Text style={styles.switchSub}>
                    Recommended — friends sign in with Google and never need a key
                  </Text>
                </View>
                <Switch
                  value={settings.useEdgeFunction}
                  onValueChange={(v) => updateSettings({ useEdgeFunction: v })}
                />
              </View>

              <Text style={styles.fieldLabel}>Speed & Model</Text>
              <View style={styles.modelRow}>
                {MODEL_PRESETS.map((preset) => {
                  const active = modelDraft === preset.id;
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      style={[styles.modelChip, active && styles.modelChipActive]}
                      onPress={() => {
                        setModelDraft(preset.id);
                        updateSettings({ geminiModel: preset.id });
                      }}
                    >
                      <Text
                        style={[
                          styles.modelChipLabel,
                          active && styles.modelChipLabelActive,
                        ]}
                      >
                        {preset.label}
                      </Text>
                      <Text
                        style={[
                          styles.modelChipSub,
                          active && styles.modelChipSubActive,
                        ]}
                      >
                        {preset.sub}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {!settings.useEdgeFunction ? (
                <>
                  <Text style={styles.fieldLabel}>Personal Gemini API Key (optional)</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="AIza..."
                    placeholderTextColor={COLORS.inkMuted}
                    value={apiKeyDraft}
                    onChangeText={setApiKeyDraft}
                    secureTextEntry
                    autoCapitalize="none"
                  />
                </>
              ) : null}

              <TouchableOpacity style={styles.fullBtn} onPress={handleSaveAiConfig}>
                <Text style={styles.fullBtnText}>
                  {savedNotice ? 'Saved' : 'Save settings'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </View>

      {/* Profile Photo Picker Sheet */}
      <AnimatedSheetModal
        visible={avatarSheetVisible}
        onClose={() => setAvatarSheetVisible(false)}
      >
        <Text style={styles.sheetTitle}>Profile photo</Text>
        <TouchableOpacity
          style={styles.sheetOptionBtn}
          onPress={() => void handlePickAvatar('camera')}
        >
          <Ionicons name="camera-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sheetOptionText}>Take photo with camera</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.sheetOptionBtn}
          onPress={() => void handlePickAvatar('library')}
        >
          <Ionicons name="image-outline" size={18} color={COLORS.ink} />
          <Text style={styles.sheetOptionText}>Choose from photo library</Text>
        </TouchableOpacity>
        {myAvatarUrl ? (
          <TouchableOpacity
            style={styles.sheetOptionBtn}
            onPress={() => void handleRemoveAvatar()}
          >
            <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
            <Text style={[styles.sheetOptionText, { color: COLORS.danger }]}>
              Remove photo
            </Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={styles.sheetCancelBtn}
          onPress={() => setAvatarSheetVisible(false)}
        >
          <Text style={styles.sheetCancelText}>Cancel</Text>
        </TouchableOpacity>
      </AnimatedSheetModal>

      {/* Interactive Circular Profile Photo Cropper (Web) */}
      <AvatarCropModal
        visible={Boolean(pendingCropUri)}
        imageUri={pendingCropUri}
        onCancel={() => setPendingCropUri(null)}
        onConfirm={(res) => void handleConfirmCroppedAvatar(res)}
      />

      {/* Leave Trip Confirmation Sheet */}
      <AnimatedSheetModal
        visible={leaveTripConfirm}
        onClose={() => {
          if (!dangerBusy) setLeaveTripConfirm(false);
        }}
      >
        <Text style={styles.sheetTitle}>Leave trip?</Text>
        <Text style={styles.confirmBody}>
          You'll be removed from{' '}
          <Text style={styles.confirmBold}>{activeTrip?.name || 'this trip'}</Text>{' '}
          and it will no longer appear in your trips list. You can rejoin later with the
          invite code.
        </Text>
        {dangerError ? <Text style={styles.errorText}>{dangerError}</Text> : null}
        <View style={styles.confirmActions}>
          <TouchableOpacity
            style={styles.confirmCancelBtn}
            onPress={() => setLeaveTripConfirm(false)}
            disabled={dangerBusy}
          >
            <Text style={styles.sheetCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.confirmDangerBtn, dangerBusy && { opacity: 0.65 }]}
            onPress={() => void handleConfirmLeaveTrip()}
            disabled={dangerBusy}
          >
            {dangerBusy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmDangerText}>Leave trip</Text>
            )}
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* Delete Hosted Trip Confirmation Sheet */}
      <AnimatedSheetModal
        visible={deleteTripConfirm}
        onClose={() => {
          if (!dangerBusy) setDeleteTripConfirm(false);
        }}
      >
        <Text style={styles.sheetTitle}>Delete trip?</Text>
        <Text style={styles.confirmBody}>
          This permanently deletes{' '}
          <Text style={styles.confirmBold}>{activeTrip?.name || 'this trip'}</Text>,
          including all stops, expenses, and receipt photos for everyone in the crew.
        </Text>
        {dangerError ? <Text style={styles.errorText}>{dangerError}</Text> : null}
        <View style={styles.confirmActions}>
          <TouchableOpacity
            style={styles.confirmCancelBtn}
            onPress={() => setDeleteTripConfirm(false)}
            disabled={dangerBusy}
          >
            <Text style={styles.sheetCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.confirmDangerBtn, dangerBusy && { opacity: 0.65 }]}
            onPress={() => void handleConfirmDeleteTrip()}
            disabled={dangerBusy}
          >
            {dangerBusy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmDangerText}>Delete trip</Text>
            )}
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* Delete Account Confirmation Sheet */}
      <AnimatedSheetModal
        visible={deleteAccountConfirm}
        onClose={() => {
          if (!isDeletingAccount) setDeleteAccountConfirm(false);
        }}
      >
        <Text style={styles.sheetTitle}>Delete account permanently?</Text>
        <Text style={styles.confirmBody}>
          This permanently deletes your RoamSplit account, profile photo, and any trips
          you created, and removes you from trips you joined. This cannot be undone.
        </Text>
        {dangerError ? <Text style={styles.errorText}>{dangerError}</Text> : null}
        <View style={styles.confirmActions}>
          <TouchableOpacity
            style={styles.confirmCancelBtn}
            onPress={() => setDeleteAccountConfirm(false)}
            disabled={isDeletingAccount}
          >
            <Text style={styles.sheetCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.confirmDangerBtn, isDeletingAccount && { opacity: 0.65 }]}
            onPress={() => void handleConfirmDeleteAccount()}
            disabled={isDeletingAccount}
          >
            {isDeletingAccount ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmDangerText}>Delete account</Text>
            )}
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 36,
    gap: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.4,
  },
  pageSub: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  codePill: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  codePillText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.ink,
    letterSpacing: 0.4,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginLeft: 2,
  },
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  cardPad: {
    padding: 14,
    gap: 10,
  },
  accountSignedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  accountAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarEditWrap: {
    position: 'relative',
  },
  avatarCameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    borderWidth: 2,
    borderColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberMiniCamBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    backgroundColor: COLORS.primary,
    borderWidth: 1.5,
    borderColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  changePhotoLink: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.accent,
    marginTop: 2,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.ink,
    marginBottom: 4,
  },
  sheetOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  sheetOptionText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  sheetCancelBtn: {
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    marginTop: 2,
  },
  sheetCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  dangerLinkBtn: {
    alignSelf: 'center',
    paddingVertical: 4,
    marginTop: 2,
  },
  dangerLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.danger,
  },
  deleteTripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  deleteTripRowText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.danger,
  },
  confirmBody: {
    fontSize: 13.5,
    color: COLORS.inkSecondary,
    lineHeight: 20,
  },
  confirmBold: {
    fontWeight: '700',
    color: COLORS.ink,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  confirmCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmDangerBtn: {
    flex: 1.2,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmDangerText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: 11,
  },
  googleBtnText: {
    color: COLORS.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  textLinkBtn: {
    alignSelf: 'center',
    paddingVertical: 2,
  },
  textLinkLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  topDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.borderSubtle,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  memberLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  memberName: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  meBadge: {
    backgroundColor: COLORS.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  meBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  hostBadge: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  hostBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.accent,
  },
  inlineAddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 10,
  },
  bareInput: {
    flex: 1,
    fontSize: 14,
    color: COLORS.ink,
    paddingVertical: 4,
  },
  inlineAddBtn: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  inlineAddBtnDisabled: {
    backgroundColor: COLORS.surfaceMuted,
  },
  inlineAddBtnText: {
    color: COLORS.onPrimary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  inlineAddBtnTextDisabled: {
    color: COLORS.inkMuted,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  accordionTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  accordionSub: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  accordionBody: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 10,
    gap: 10,
    backgroundColor: '#F6F1E9',
  },
  codeBox: {
    backgroundColor: COLORS.surface,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 10,
  },
  codeText: {
    fontSize: 11.5,
    color: COLORS.ink,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  modelRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modelChip: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    gap: 2,
  },
  modelChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  modelChipLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.ink,
  },
  modelChipLabelActive: {
    color: COLORS.onPrimary,
  },
  modelChipSub: {
    fontSize: 10.5,
    color: COLORS.inkSecondary,
  },
  modelChipSubActive: {
    color: 'rgba(255,255,255,0.82)',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  input: {
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 2,
  },
  switchTitle: {
    fontSize: 13.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  switchSub: {
    fontSize: 12,
    color: COLORS.inkSecondary,
  },
  fullBtn: {
    backgroundColor: COLORS.primary,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 2,
  },
  fullBtnText: {
    color: COLORS.onPrimary,
    fontWeight: '600',
    fontSize: 13.5,
  },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: {
    color: COLORS.ink,
    fontWeight: '600',
    fontSize: 13.5,
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  helperText: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    lineHeight: 18,
  },
  feedbackText: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginLeft: 2,
  },
  errorText: {
    fontSize: 12.5,
    color: COLORS.danger,
  },
});
