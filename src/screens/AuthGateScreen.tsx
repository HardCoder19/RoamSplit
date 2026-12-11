import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { BrandLogo } from '../components/BrandLogo';
import { COLORS } from '../theme/colors';

export const AuthGateScreen: React.FC = () => {
  const { signInGoogle, signInCloud, signUpCloud, signedOutNotice } = useApp();

  const [googleBusy, setGoogleBusy] = useState(false);
  const [showEmailAuth, setShowEmailAuth] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setFeedback(null);
    setGoogleBusy(true);
    const err = await signInGoogle();
    setGoogleBusy(false);
    if (err) setFeedback(err);
  };

  const handleEmailAuth = async () => {
    if (!email.trim() || !password) {
      setFeedback('Enter your email and password.');
      return;
    }
    setFeedback(null);
    setEmailBusy(true);
    const err =
      authMode === 'signin'
        ? await signInCloud(email.trim(), password)
        : await signUpCloud(email.trim(), password, displayName.trim() || 'Traveler');
    setEmailBusy(false);
    if (err) {
      setFeedback(err);
    } else if (authMode === 'signup') {
      setFeedback('Account created. Check your email if confirmation is enabled.');
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brandBlock}>
          <BrandLogo size={62} />
          <Text style={styles.brandTitle}>RoamSplit</Text>
          <Text style={styles.brandSub}>
            Sign in to sync your trips, shared bills, and itinerary across your crew.
          </Text>
        </View>

        {signedOutNotice ? (
          <View style={styles.noticeBanner}>
            <Ionicons name="checkmark-circle" size={16} color={COLORS.success} />
            <Text style={styles.noticeText}>{signedOutNotice}</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <TouchableOpacity
            style={[styles.googleBtn, googleBusy && styles.btnDisabled]}
            onPress={handleGoogleSignIn}
            disabled={googleBusy || emailBusy}
            activeOpacity={0.82}
          >
            {googleBusy ? (
              <ActivityIndicator size="small" color={COLORS.onPrimary} />
            ) : (
              <Ionicons name="logo-google" size={17} color={COLORS.onPrimary} />
            )}
            <Text style={styles.googleBtnText}>
              {googleBusy ? 'Opening Google...' : 'Continue with Google'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.toggleLink}
            onPress={() => {
              setShowEmailAuth((v) => !v);
              setFeedback(null);
            }}
            activeOpacity={0.7}
          >
            <Text style={styles.toggleLinkText}>
              {showEmailAuth ? 'Hide email sign-in' : 'Or continue with email'}
            </Text>
          </TouchableOpacity>

          {showEmailAuth ? (
            <View style={styles.emailForm}>
              {authMode === 'signup' ? (
                <TextInput
                  style={styles.input}
                  placeholder="Your name"
                  placeholderTextColor={COLORS.inkMuted}
                  value={displayName}
                  onChangeText={setDisplayName}
                  autoCapitalize="words"
                />
              ) : null}

              <TextInput
                style={styles.input}
                placeholder="Email"
                placeholderTextColor={COLORS.inkMuted}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
              />

              <TextInput
                style={styles.input}
                placeholder="Password"
                placeholderTextColor={COLORS.inkMuted}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                onSubmitEditing={handleEmailAuth}
              />

              <View style={styles.emailActions}>
                <TouchableOpacity
                  style={[styles.primaryBtn, emailBusy && styles.btnDisabled]}
                  onPress={handleEmailAuth}
                  disabled={emailBusy || googleBusy}
                  activeOpacity={0.82}
                >
                  {emailBusy ? (
                    <ActivityIndicator size="small" color={COLORS.onPrimary} />
                  ) : (
                    <Text style={styles.primaryBtnText}>
                      {authMode === 'signin' ? 'Sign in' : 'Create account'}
                    </Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => {
                    setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                    setFeedback(null);
                  }}
                >
                  <Text style={styles.secondaryBtnText}>
                    {authMode === 'signin' ? 'Sign up' : 'Sign in'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {feedback ? <Text style={styles.feedbackText}>{feedback}</Text> : null}
        </View>

        <Text style={styles.footerNote}>
          Your trips & receipt photos stay synced in the cloud and clear automatically when
          you sign out.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingVertical: 36,
    gap: 20,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 10,
  },
  brandTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.6,
    marginTop: 4,
  },
  brandSub: {
    fontSize: 14,
    color: COLORS.inkSecondary,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 300,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.successSoft,
    borderWidth: 1,
    borderColor: '#C5E5D9',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  noticeText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.success,
    lineHeight: 17,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 18,
    gap: 12,
    shadowColor: '#171614',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.04,
    shadowRadius: 14,
    elevation: 2,
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    backgroundColor: COLORS.primary,
    paddingVertical: 13.5,
    borderRadius: 12,
  },
  googleBtnText: {
    color: COLORS.onPrimary,
    fontSize: 14.5,
    fontWeight: '600',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  toggleLink: {
    alignSelf: 'center',
    paddingVertical: 4,
  },
  toggleLinkText: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  emailForm: {
    gap: 10,
    marginTop: 2,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.ink,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  emailActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: COLORS.onPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: 15,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: {
    color: COLORS.ink,
    fontSize: 13.5,
    fontWeight: '600',
  },
  feedbackText: {
    fontSize: 12.5,
    color: COLORS.danger,
    textAlign: 'center',
    lineHeight: 18,
  },
  footerNote: {
    fontSize: 12,
    color: COLORS.inkMuted,
    textAlign: 'center',
    lineHeight: 17,
    paddingHorizontal: 12,
  },
});
