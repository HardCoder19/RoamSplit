import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { AnimatedJourneyTheater } from '../components/AnimatedJourneyTheater';
import { AnimatedSheetModal } from '../components/AnimatedSheetModal';
import { BrandLogo } from '../components/BrandLogo';
import { MemberAvatar } from '../components/MemberAvatar';
import { COLORS, DESTINATION_THEMES } from '../theme/colors';
import { DestinationTheme, ItineraryStop, TransportMode, Trip } from '../types';
import { inferThemeFromText } from '../services/gemini';
import { formatMoney } from '../utils/settlements';
import {
  buildGoogleMapsDayRouteUrl,
  buildGoogleMapsNavigationUrl,
  buildGoogleMapsPlaceUrl,
  getStopMapDisplayLabel,
  openGoogleMapsUrl,
} from '../utils/googleMaps';

const THEME_KEYS = Object.keys(DESTINATION_THEMES) as DestinationTheme[];
const QUICK_TIME_PRESETS = [
  '8:30 AM',
  '10:00 AM',
  '12:30 PM',
  '3:00 PM',
  '6:30 PM',
  '8:00 PM',
];

function extractCleanTime(timeLabel?: string): string {
  if (!timeLabel) return '';
  return timeLabel.replace(/^day\s*\d+\s*([•·:-]\s*)?/i, '').trim();
}
const TRANSPORT_OPTIONS: {
  mode: TransportMode;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { mode: 'flight', label: 'Flight', icon: 'airplane-outline' },
  { mode: 'train', label: 'Train', icon: 'train-outline' },
  { mode: 'car', label: 'Car', icon: 'car-outline' },
  { mode: 'ferry', label: 'Ferry', icon: 'boat-outline' },
  { mode: 'walk', label: 'Walk', icon: 'walk-outline' },
];

export const JourneyScreen: React.FC = () => {
  const {
    trips,
    activeTrip,
    canDeleteTrip,
    selectTrip,
    createTrip,
    deleteTrip,
    joinTripByCode,
    addStop,
    updateStop,
    removeStop,
    focusedStopIndex,
    setFocusedStopIndex,
    autoPlayTrigger,
    setActiveTab,
    setPendingAiIntent,
    cloudStatus,
    signInGoogle,
  } = useApp();

  const [tripSwitcherModal, setTripSwitcherModal] = useState(false);
  const [tripPendingDelete, setTripPendingDelete] = useState<Trip | null>(null);
  const [deleteTripBusy, setDeleteTripBusy] = useState(false);
  const [deleteTripError, setDeleteTripError] = useState<string | null>(null);
  const [newTripModal, setNewTripModal] = useState(false);
  const [tripNameInput, setTripNameInput] = useState('');
  const [tripSummaryInput, setTripSummaryInput] = useState('');
  const [tripCurrencyInput, setTripCurrencyInput] = useState('USD');

  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinFeedback, setJoinFeedback] = useState<string | null>(null);
  const [showJoinInput, setShowJoinInput] = useState(false);

  const [addStopModal, setAddStopModal] = useState(false);
  const [stopTitle, setStopTitle] = useState('');
  const [stopPlace, setStopPlace] = useState('');
  const [stopMapLocation, setStopMapLocation] = useState('');
  const [stopDay, setStopDay] = useState('1');
  const [stopTime, setStopTime] = useState('');
  const [stopNotes, setStopNotes] = useState('');
  const [stopTheme, setStopTheme] = useState<DestinationTheme>('beach');
  const [stopTransport, setStopTransport] = useState<TransportMode>('car');

  // Edit Activity / Time modal state
  const [editingStop, setEditingStop] = useState<ItineraryStop | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPlace, setEditPlace] = useState('');
  const [editMapLocation, setEditMapLocation] = useState('');
  const [editDay, setEditDay] = useState('1');
  const [editTime, setEditTime] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const uniqueDays = useMemo(() => {
    const stops = activeTrip?.stops ?? [];
    if (stops.length === 0) return [];
    return Array.from(new Set(stops.map((s) => s.day))).sort((a, b) => a - b);
  }, [activeTrip?.stops]);

  const [selectedDay, setSelectedDay] = useState<number>(1);

  // Keep selected Day pill synced with focused stop (from hero prev/next/play or adding stops)
  useEffect(() => {
    const stops = activeTrip?.stops ?? [];
    if (stops.length === 0) {
      setSelectedDay(1);
      return;
    }
    const safeIdx = Math.min(Math.max(focusedStopIndex, 0), stops.length - 1);
    const focusedDay = stops[safeIdx]?.day;
    if (focusedDay !== undefined) {
      setSelectedDay(focusedDay);
    }
  }, [activeTrip?.id, activeTrip?.stops, focusedStopIndex]);

  const stopsForSelectedDay = useMemo(() => {
    const stops = activeTrip?.stops ?? [];
    return stops
      .map((stop, idx) => ({ stop, originalIndex: idx }))
      .filter((entry) => entry.stop.day === selectedDay);
  }, [activeTrip?.stops, selectedDay]);

  const handleSelectDayTab = (day: number) => {
    setSelectedDay(day);
    const firstIdx = (activeTrip?.stops ?? []).findIndex((s) => s.day === day);
    if (firstIdx >= 0) {
      setFocusedStopIndex(firstIdx);
    }
  };

  const openEditStopModal = (stop: ItineraryStop) => {
    setEditingStop(stop);
    setEditTitle(stop.title);
    setEditPlace(stop.placeName);
    setEditMapLocation(stop.mapLocation ?? '');
    setEditDay(String(stop.day));
    setEditTime(extractCleanTime(stop.timeLabel));
    setEditNotes(stop.notes ?? '');
  };

  const handleSaveEditedStop = () => {
    if (!editingStop) return;
    const nextDay = Math.max(1, Number(editDay) || editingStop.day);
    const cleanTime = editTime.trim();
    updateStop(editingStop.id, {
      title: editTitle.trim() || editingStop.title,
      placeName: editPlace.trim() || editingStop.placeName,
      mapLocation: editMapLocation.trim() || undefined,
      day: nextDay,
      timeLabel: cleanTime || undefined,
      notes: editNotes.trim() || undefined,
    });
    setSelectedDay(nextDay);
    setEditingStop(null);
  };

  const handleOpenAiForDoc = () => {
    setPendingAiIntent('doc');
    setActiveTab('ai');
  };

  const handleOpenAiForNewTripDoc = () => {
    setTripSwitcherModal(false);
    setNewTripModal(false);
    setPendingAiIntent('new-trip-doc');
    setActiveTab('ai');
  };

  const handleConfirmDeleteTrip = async () => {
    if (!tripPendingDelete) return;
    setDeleteTripError(null);
    setDeleteTripBusy(true);
    const err = await deleteTrip(tripPendingDelete.id);
    setDeleteTripBusy(false);
    if (err) {
      setDeleteTripError(err);
    } else {
      setTripPendingDelete(null);
    }
  };

  const handleCreateTrip = () => {
    if (!tripNameInput.trim()) return;
    createTrip({
      name: tripNameInput.trim(),
      destinationSummary: tripSummaryInput.trim() || 'Group Trip',
      currency: tripCurrencyInput.trim().toUpperCase() || 'USD',
    });
    setTripNameInput('');
    setTripSummaryInput('');
    setNewTripModal(false);
  };

  const handleJoinCode = async () => {
    if (!joinCodeInput.trim()) return;
    setJoinFeedback(null);
    const err = await joinTripByCode(joinCodeInput.trim());
    if (err) {
      setJoinFeedback(err);
    } else {
      setJoinCodeInput('');
      setShowJoinInput(false);
    }
  };

  const handleAddStop = () => {
    if (!stopTitle.trim() && !stopPlace.trim()) return;
    const place = stopPlace.trim() || stopTitle.trim();
    const title = stopTitle.trim() || place;
    const nextIdx = activeTrip?.stops.length ?? 0;
    const dayNum = Math.max(1, Number(stopDay) || selectedDay || 1);
    addStop({
      day: dayNum,
      title,
      placeName: place,
      mapLocation: stopMapLocation.trim() || undefined,
      theme: stopTheme,
      transportFromPrev: stopTransport,
      timeLabel: stopTime.trim() || undefined,
      notes: stopNotes.trim() || undefined,
      lat: 20 + nextIdx * 4,
      lng: 15 + nextIdx * 6,
    });
    setSelectedDay(dayNum);
    setFocusedStopIndex(nextIdx);
    setStopTitle('');
    setStopPlace('');
    setStopMapLocation('');
    setStopTime('');
    setStopNotes('');
    setAddStopModal(false);
  };

  // Clean, zero-dummy-data welcome state until the user creates, imports, or joins a trip
  if (!activeTrip) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.emptyWrap}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brandBlock}>
          <BrandLogo size={54} />
          <Text style={styles.brandTitle}>RoamSplit</Text>
          <Text style={styles.brandSub}>
            Plan your itinerary, invite your crew, and split trip expenses in one calm place.
          </Text>
        </View>

        <View style={styles.starterCard}>
          <TouchableOpacity
            style={[styles.starterRow, styles.rowDivider]}
            onPress={() => setNewTripModal(true)}
            activeOpacity={0.7}
          >
            <View style={styles.starterIconWrap}>
              <Ionicons name="add" size={18} color={COLORS.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.starterTitle}>Create a trip</Text>
              <Text style={styles.starterSub}>
                Name your trip, set currency, and add stops manually
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={COLORS.inkMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.starterRow, styles.rowDivider]}
            onPress={handleOpenAiForDoc}
            activeOpacity={0.7}
          >
            <View style={styles.starterIconWrap}>
              <Ionicons name="document-text-outline" size={17} color={COLORS.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.starterTitle}>Upload itinerary document</Text>
              <Text style={styles.starterSub}>
                Turn a .txt, .md, or PDF plan into stops automatically
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={COLORS.inkMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.starterRow, styles.rowDivider]}
            onPress={() => setActiveTab('ai')}
            activeOpacity={0.7}
          >
            <View style={styles.starterIconWrap}>
              <Ionicons name="chatbubble-ellipses-outline" size={17} color={COLORS.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.starterTitle}>Plan with Assistant</Text>
              <Text style={styles.starterSub}>
                Describe where you're going and build a draft route
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={COLORS.inkMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.starterRow}
            onPress={() => setShowJoinInput((v) => !v)}
            activeOpacity={0.7}
          >
            <View style={styles.starterIconWrap}>
              <Ionicons name="people-outline" size={17} color={COLORS.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.starterTitle}>Join with invite code</Text>
              <Text style={styles.starterSub}>
                Enter a friend's ROAM code to sync into their trip
              </Text>
            </View>
            <Ionicons
              name={showJoinInput ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={COLORS.inkMuted}
            />
          </TouchableOpacity>

          {showJoinInput ? (
            <View style={styles.joinInlineBox}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Invite code (e.g. ROAM-8421)"
                placeholderTextColor={COLORS.inkMuted}
                autoCapitalize="characters"
                value={joinCodeInput}
                onChangeText={setJoinCodeInput}
                onSubmitEditing={handleJoinCode}
              />
              <TouchableOpacity style={styles.joinInlineBtn} onPress={handleJoinCode}>
                <Text style={styles.joinInlineBtnText}>Join</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {joinFeedback ? (
          <Text style={styles.feedbackText}>{joinFeedback}</Text>
        ) : null}

        {cloudStatus.configured && !cloudStatus.authenticated ? (
          <TouchableOpacity
            style={styles.googleBanner}
            onPress={() => void signInGoogle()}
            activeOpacity={0.8}
          >
            <Ionicons name="logo-google" size={16} color={COLORS.onPrimary} />
            <Text style={styles.googleBannerText}>
              Sign in with Google to sync trips
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* New Trip Modal */}
        <AnimatedSheetModal
          visible={newTripModal}
          onClose={() => setNewTripModal(false)}
        >
          <Text style={styles.modalTitle}>New Trip</Text>
          <TextInput
            style={styles.input}
            placeholder="Trip name (e.g. Amalfi Coast)"
            placeholderTextColor={COLORS.inkMuted}
            value={tripNameInput}
            onChangeText={setTripNameInput}
          />
          <TextInput
            style={styles.input}
            placeholder="Destinations (e.g. Rome, Positano, Capri)"
            placeholderTextColor={COLORS.inkMuted}
            value={tripSummaryInput}
            onChangeText={setTripSummaryInput}
          />
          <TextInput
            style={styles.input}
            placeholder="Currency (USD, EUR, INR, JPY)"
            placeholderTextColor={COLORS.inkMuted}
            value={tripCurrencyInput}
            onChangeText={setTripCurrencyInput}
            autoCapitalize="characters"
          />
          <View style={styles.modalActions}>
            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setNewTripModal(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalSaveBtn} onPress={handleCreateTrip}>
              <Text style={styles.modalSaveText}>Create</Text>
            </TouchableOpacity>
          </View>
        </AnimatedSheetModal>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Minimal Editorial Header with Brand Emblem */}
      <View style={styles.headerRow}>
        <BrandLogo size={32} />
        <TouchableOpacity
          style={styles.tripPickerBtn}
          onPress={() => setTripSwitcherModal(true)}
          activeOpacity={0.7}
        >
          <View style={styles.titleLine}>
            <Text style={styles.title} numberOfLines={1}>
              {activeTrip.name}
            </Text>
            <Ionicons name="chevron-down" size={17} color={COLORS.inkSecondary} />
          </View>
          <Text style={styles.subtitle} numberOfLines={1}>
            {(() => {
              const cleaned = activeTrip.destinationSummary
                .replace(/\s*[•·]?\s*\d+\s+(?:animated\s+)?stops?/gi, '')
                .trim();
              const stopCountText = `${activeTrip.stops.length} ${
                activeTrip.stops.length === 1 ? 'stop' : 'stops'
              }`;
              return cleaned ? `${cleaned} · ${stopCountText}` : stopCountText;
            })()}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.avatarStack}
          onPress={() => setActiveTab('crew')}
          activeOpacity={0.75}
        >
          {activeTrip.members.slice(0, 4).map((m, i) => (
            <MemberAvatar
              key={m.id}
              name={m.name}
              avatarUrl={m.avatarUrl}
              color={m.color}
              size={30}
              borderWidth={2}
              borderColor={COLORS.bg}
              style={{ marginLeft: i === 0 ? 0 : -8 }}
            />
          ))}
        </TouchableOpacity>
      </View>

      {/* Journey Stage + Interactive Route Rail */}
      <AnimatedJourneyTheater
        stops={activeTrip.stops}
        currency={activeTrip.currency}
        activeIndex={focusedStopIndex}
        onSelectIndex={setFocusedStopIndex}
        autoPlayTrigger={autoPlayTrigger}
        onAskAiPlan={() => setActiveTab('ai')}
      />

      {/* Itinerary Section */}
      <View style={styles.itinerarySection}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Itinerary</Text>
          <View style={styles.sectionActions}>
            <TouchableOpacity
              style={styles.subtleTextBtn}
              onPress={handleOpenAiForDoc}
              activeOpacity={0.7}
            >
              <Ionicons name="document-text-outline" size={14} color={COLORS.inkSecondary} />
              <Text style={styles.subtleTextBtnLabel}>Import</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.addBtn}
              onPress={() => {
                setStopDay(String(uniqueDays.length > 0 ? selectedDay : 1));
                setStopTime('');
                setStopMapLocation('');
                setAddStopModal(true);
              }}
              activeOpacity={0.75}
            >
              <Ionicons name="add" size={15} color={COLORS.ink} />
              <Text style={styles.addBtnText}>Add stop</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Clean Pill-shaped Day Tabs */}
        {uniqueDays.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.dayTabsScroll}
            contentContainerStyle={styles.dayTabsRow}
          >
            {uniqueDays.map((day) => {
              const active = day === selectedDay;
              return (
                <TouchableOpacity
                  key={`day-tab-${day}`}
                  style={[styles.dayPillTab, active && styles.dayPillTabActive]}
                  onPress={() => handleSelectDayTab(day)}
                  activeOpacity={0.75}
                >
                  <Text
                    style={[
                      styles.dayPillTabText,
                      active && styles.dayPillTabTextActive,
                    ]}
                  >
                    Day {day}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}

        {/* Connected Clean Timeline Card (Filtered to Selected Day) */}
        {activeTrip.stops.length === 0 ? (
          <View style={styles.emptyTimelineBox}>
            <Text style={styles.emptyTimelineText}>
              No stops yet. Add a stop manually or import your itinerary document.
            </Text>
          </View>
        ) : (
          <View style={styles.timelineCard}>
            <View style={styles.dayCardHeader}>
              <View style={styles.dayCardHeaderLeft}>
                <Text style={styles.dayCardHeaderTitle}>Day {selectedDay}</Text>
                <Text style={styles.dayCardHeaderCount}>
                  · {stopsForSelectedDay.length}{' '}
                  {stopsForSelectedDay.length === 1 ? 'activity' : 'activities'}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.letsGoDayBtn}
                onPress={() => {
                  const url = buildGoogleMapsDayRouteUrl(
                    stopsForSelectedDay.map((e) => e.stop)
                  );
                  void openGoogleMapsUrl(url);
                }}
                activeOpacity={0.8}
              >
                <Ionicons name="navigate" size={12} color={COLORS.onPrimary} />
                <Text style={styles.letsGoDayText}>Let's go</Text>
              </TouchableOpacity>
            </View>
            {stopsForSelectedDay.map(({ stop, originalIndex }, idx) => {
            const isSelected = originalIndex === focusedStopIndex;
            const isLast = idx === stopsForSelectedDay.length - 1;
            const cleanTime = extractCleanTime(stop.timeLabel);
            const mapLabel = getStopMapDisplayLabel(stop);
            return (
              <TouchableOpacity
                key={stop.id}
                activeOpacity={0.75}
                onPress={() => {
                  if (isSelected) {
                    openEditStopModal(stop);
                  } else {
                    setFocusedStopIndex(originalIndex);
                  }
                }}
                style={[
                  styles.stopRow,
                  !isLast && styles.stopRowDivider,
                  isSelected && styles.stopRowActive,
                ]}
              >
                <View style={styles.dayCol}>
                  <View
                    style={[
                      styles.timelineDot,
                      isSelected && styles.timelineDotActive,
                    ]}
                  />
                  {!isLast ? <View style={styles.connectorLine} /> : null}
                </View>

                <View style={styles.stopBody}>
                  <View style={styles.stopHeaderLine}>
                    <Text style={styles.stopTitle} numberOfLines={1}>
                      {stop.title}
                    </Text>
                    {stop.estimatedCost ? (
                      <Text style={styles.stopCost}>
                        {formatMoney(stop.estimatedCost, activeTrip.currency)}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.stopSubLine}>
                    <View style={styles.mapPinRow}>
                      <Ionicons
                        name="location-outline"
                        size={13}
                        color={COLORS.inkMuted}
                      />
                      <Text style={styles.stopPlace} numberOfLines={1}>
                        {mapLabel}
                      </Text>
                    </View>

                    <TouchableOpacity
                      style={[
                        styles.timeBadge,
                        !cleanTime && styles.timeBadgeEmpty,
                      ]}
                      onPress={() => {
                        setFocusedStopIndex(originalIndex);
                        openEditStopModal(stop);
                      }}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name="time-outline"
                        size={11.5}
                        color={cleanTime ? COLORS.inkSecondary : COLORS.accent}
                      />
                      <Text
                        style={[
                          styles.timeBadgeText,
                          !cleanTime && styles.timeBadgeTextEmpty,
                        ]}
                      >
                        {cleanTime || 'Add time'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {isSelected && stop.notes ? (
                    <Text style={styles.stopNotes}>{stop.notes}</Text>
                  ) : null}

                  {isSelected ? (
                    <View style={styles.selectedFooter}>
                      <View style={styles.selectedMapActions}>
                        <TouchableOpacity
                          style={styles.letsGoStopBtn}
                          onPress={() =>
                            void openGoogleMapsUrl(buildGoogleMapsNavigationUrl(stop))
                          }
                          activeOpacity={0.8}
                        >
                          <Ionicons name="navigate-outline" size={12.5} color={COLORS.onPrimary} />
                          <Text style={styles.letsGoStopText}>Let's go</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.openPinBtn}
                          onPress={() =>
                            void openGoogleMapsUrl(buildGoogleMapsPlaceUrl(stop))
                          }
                          activeOpacity={0.75}
                        >
                          <Ionicons
                            name="location-outline"
                            size={12.5}
                            color={COLORS.ink}
                          />
                          <Text style={styles.openPinText}>Map</Text>
                        </TouchableOpacity>
                      </View>

                      <View style={styles.selectedFooterActions}>
                        <TouchableOpacity
                          onPress={() => openEditStopModal(stop)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text style={styles.editLink}>
                            {cleanTime ? 'Edit' : 'Set time'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => removeStop(stop.id)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Text style={styles.removeLink}>Remove</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
          </View>
        )}
      </View>

      {/* Trip Switcher Sheet */}
      <AnimatedSheetModal
        visible={tripSwitcherModal}
        onClose={() => setTripSwitcherModal(false)}
      >
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>Trips ({trips.length})</Text>
          <TouchableOpacity
            onPress={() => setTripSwitcherModal(false)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
          </TouchableOpacity>
        </View>

        <View style={styles.tripList}>
          {trips.map((t) => {
            const selected = t.id === activeTrip.id;
            const isHost = canDeleteTrip(t);
            return (
              <View
                key={t.id}
                style={[styles.tripOption, selected && styles.tripOptionActive]}
              >
                <TouchableOpacity
                  style={styles.tripOptionMain}
                  onPress={() => {
                    selectTrip(t.id);
                    setTripSwitcherModal(false);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.tripOptionName}>{t.name}</Text>
                    <Text style={styles.tripOptionSub}>
                      {t.destinationSummary} · {t.stops.length}{' '}
                      {t.stops.length === 1 ? 'stop' : 'stops'} · {t.currency}
                    </Text>
                  </View>
                  {selected ? (
                    <Ionicons name="checkmark" size={18} color={COLORS.primary} />
                  ) : null}
                </TouchableOpacity>

                {isHost ? (
                  <TouchableOpacity
                    style={styles.tripDeleteIconBtn}
                    onPress={() => {
                      setTripSwitcherModal(false);
                      setDeleteTripError(null);
                      setTimeout(() => setTripPendingDelete(t), 160);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                    accessibilityLabel={`Delete ${t.name}`}
                  >
                    <Ionicons name="trash-outline" size={16} color={COLORS.danger} />
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
        </View>

        <View style={styles.tripSwitcherActions}>
          <TouchableOpacity
            style={styles.switcherPrimaryBtn}
            onPress={() => {
              setTripSwitcherModal(false);
              setNewTripModal(true);
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={16} color={COLORS.onPrimary} />
            <Text style={styles.switcherPrimaryText}>New trip</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.switcherSecondaryBtn}
            onPress={handleOpenAiForNewTripDoc}
            activeOpacity={0.75}
          >
            <Ionicons name="document-text-outline" size={15} color={COLORS.ink} />
            <Text style={styles.switcherSecondaryText}>Upload itinerary</Text>
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* New Trip Modal */}
      <AnimatedSheetModal
        visible={newTripModal}
        onClose={() => setNewTripModal(false)}
      >
        <Text style={styles.modalTitle}>New Trip</Text>

        <TouchableOpacity
          style={styles.uploadDocShortcut}
          onPress={handleOpenAiForNewTripDoc}
          activeOpacity={0.75}
        >
          <View style={styles.uploadDocIconWrap}>
            <Ionicons name="document-text-outline" size={17} color={COLORS.ink} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.uploadDocTitle}>Create from uploaded itinerary</Text>
            <Text style={styles.uploadDocSub}>
              Import a .txt, .md, or PDF plan automatically
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={COLORS.inkMuted} />
        </TouchableOpacity>

        <Text style={styles.orManualLabel}>Or enter manually</Text>

        <TextInput
          style={styles.input}
          placeholder="Trip name (e.g. Amalfi Coast)"
          placeholderTextColor={COLORS.inkMuted}
          value={tripNameInput}
          onChangeText={setTripNameInput}
        />
        <TextInput
          style={styles.input}
          placeholder="Destinations (e.g. Rome, Positano, Capri)"
          placeholderTextColor={COLORS.inkMuted}
          value={tripSummaryInput}
          onChangeText={setTripSummaryInput}
        />
        <TextInput
          style={styles.input}
          placeholder="Currency (USD, EUR, INR, JPY)"
          placeholderTextColor={COLORS.inkMuted}
          value={tripCurrencyInput}
          onChangeText={setTripCurrencyInput}
          autoCapitalize="characters"
        />
        <View style={styles.modalActions}>
          <TouchableOpacity
            style={styles.modalCancelBtn}
            onPress={() => setNewTripModal(false)}
          >
            <Text style={styles.modalCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.modalSaveBtn} onPress={handleCreateTrip}>
            <Text style={styles.modalSaveText}>Create</Text>
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* Add Stop Modal */}
      <AnimatedSheetModal
        visible={addStopModal}
        onClose={() => setAddStopModal(false)}
      >
        <Text style={styles.modalTitle}>Add Stop</Text>
        <TextInput
          style={styles.input}
          placeholder="Place (e.g. Santorini)"
          placeholderTextColor={COLORS.inkMuted}
          value={stopPlace}
          onChangeText={(txt) => {
            setStopPlace(txt);
            setStopTheme(inferThemeFromText(txt));
          }}
        />
        <TextInput
          style={styles.input}
          placeholder="Activity or title"
          placeholderTextColor={COLORS.inkMuted}
          value={stopTitle}
          onChangeText={setStopTitle}
        />
        <TextInput
          style={styles.input}
          placeholder="Google Maps address or link (optional)"
          placeholderTextColor={COLORS.inkMuted}
          value={stopMapLocation}
          onChangeText={setStopMapLocation}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TextInput
            style={[styles.input, { width: 82 }]}
            placeholder="Day"
            placeholderTextColor={COLORS.inkMuted}
            keyboardType="numeric"
            value={stopDay}
            onChangeText={setStopDay}
          />
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="Time (e.g. 10:30 AM)"
            placeholderTextColor={COLORS.inkMuted}
            value={stopTime}
            onChangeText={setStopTime}
          />
        </View>
        <TextInput
          style={styles.input}
          placeholder="Notes (optional)"
          placeholderTextColor={COLORS.inkMuted}
          value={stopNotes}
          onChangeText={setStopNotes}
        />

        <Text style={styles.fieldLabel}>Atmosphere</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScroll}
        >
          {THEME_KEYS.map((key) => {
            const info = DESTINATION_THEMES[key];
            const active = stopTheme === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.choiceChip, active && styles.choiceChipActive]}
                onPress={() => setStopTheme(key)}
              >
                <Text
                  style={[
                    styles.choiceChipText,
                    active && styles.choiceChipTextActive,
                  ]}
                >
                  {info.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={styles.fieldLabel}>Getting there</Text>
        <View style={styles.transportRow}>
          {TRANSPORT_OPTIONS.map((t) => {
            const active = stopTransport === t.mode;
            return (
              <TouchableOpacity
                key={t.mode}
                style={[styles.choiceChip, active && styles.choiceChipActive]}
                onPress={() => setStopTransport(t.mode)}
              >
                <Ionicons
                  name={t.icon}
                  size={13}
                  color={active ? COLORS.onPrimary : COLORS.inkSecondary}
                />
                <Text
                  style={[
                    styles.choiceChipText,
                    active && styles.choiceChipTextActive,
                  ]}
                >
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.modalActions}>
          <TouchableOpacity
            style={styles.modalCancelBtn}
            onPress={() => setAddStopModal(false)}
          >
            <Text style={styles.modalCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.modalSaveBtn} onPress={handleAddStop}>
            <Text style={styles.modalSaveText}>Add stop</Text>
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* Edit Activity & Time Modal */}
      <AnimatedSheetModal
        visible={Boolean(editingStop)}
        onClose={() => setEditingStop(null)}
      >
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>Activity details</Text>
          <TouchableOpacity
            onPress={() => setEditingStop(null)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
          </TouchableOpacity>
        </View>

        <Text style={styles.fieldLabel}>Time</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TextInput
            style={[styles.input, { width: 82 }]}
            placeholder="Day"
            placeholderTextColor={COLORS.inkMuted}
            keyboardType="numeric"
            value={editDay}
            onChangeText={setEditDay}
          />
          <TextInput
            style={[styles.input, { flex: 1 }]}
            placeholder="e.g. 9:30 AM or 2:00 PM - 4:00 PM"
            placeholderTextColor={COLORS.inkMuted}
            value={editTime}
            onChangeText={setEditTime}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipScroll}
        >
          {QUICK_TIME_PRESETS.map((preset) => {
            const active = editTime.trim().toLowerCase() === preset.toLowerCase();
            return (
              <TouchableOpacity
                key={preset}
                style={[styles.choiceChip, active && styles.choiceChipActive]}
                onPress={() => setEditTime(preset)}
              >
                <Text
                  style={[
                    styles.choiceChipText,
                    active && styles.choiceChipTextActive,
                  ]}
                >
                  {preset}
                </Text>
              </TouchableOpacity>
            );
          })}
          {editTime.trim() ? (
            <TouchableOpacity
              style={styles.choiceChip}
              onPress={() => setEditTime('')}
            >
              <Text style={styles.choiceChipText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>

        <View style={styles.fieldHeaderRow}>
          <Text style={styles.fieldLabel}>Activity & Google Maps location</Text>
          {editingStop ? (
            <TouchableOpacity
              onPress={() =>
                void openGoogleMapsUrl(
                  buildGoogleMapsPlaceUrl({
                    title: editTitle || editingStop.title,
                    placeName: editPlace || editingStop.placeName,
                    country: editingStop.country,
                    mapLocation: editMapLocation.trim() || undefined,
                  })
                )
              }
            >
              <Text style={styles.openMapsInlineLink}>Open in Maps</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        <TextInput
          style={styles.input}
          placeholder="Activity title"
          placeholderTextColor={COLORS.inkMuted}
          value={editTitle}
          onChangeText={setEditTitle}
        />
        <TextInput
          style={styles.input}
          placeholder="Place"
          placeholderTextColor={COLORS.inkMuted}
          value={editPlace}
          onChangeText={setEditPlace}
        />
        <TextInput
          style={styles.input}
          placeholder="Google Maps address or link (optional)"
          placeholderTextColor={COLORS.inkMuted}
          value={editMapLocation}
          onChangeText={setEditMapLocation}
        />
        <TextInput
          style={styles.input}
          placeholder="Notes (optional)"
          placeholderTextColor={COLORS.inkMuted}
          value={editNotes}
          onChangeText={setEditNotes}
        />

        <View style={styles.modalActions}>
          <TouchableOpacity
            style={styles.modalCancelBtn}
            onPress={() => setEditingStop(null)}
          >
            <Text style={styles.modalCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.modalSaveBtn}
            onPress={handleSaveEditedStop}
          >
            <Text style={styles.modalSaveText}>Save</Text>
          </TouchableOpacity>
        </View>
      </AnimatedSheetModal>

      {/* Delete Hosted Trip Confirmation Sheet */}
      <AnimatedSheetModal
        visible={Boolean(tripPendingDelete)}
        onClose={() => {
          if (!deleteTripBusy) setTripPendingDelete(null);
        }}
      >
        <Text style={styles.modalTitle}>Delete trip?</Text>
        <Text style={styles.deleteTripBody}>
          This permanently deletes{' '}
          <Text style={styles.deleteTripBold}>
            {tripPendingDelete?.name || 'this trip'}
          </Text>
          , including all stops, expenses, and receipts for everyone in the crew.
        </Text>
        {deleteTripError ? (
          <Text style={styles.feedbackText}>{deleteTripError}</Text>
        ) : null}
        <View style={styles.modalActions}>
          <TouchableOpacity
            style={styles.modalCancelBtn}
            onPress={() => setTripPendingDelete(null)}
            disabled={deleteTripBusy}
          >
            <Text style={styles.modalCancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modalDangerBtn, deleteTripBusy && { opacity: 0.65 }]}
            onPress={() => void handleConfirmDeleteTrip()}
            disabled={deleteTripBusy}
          >
            {deleteTripBusy ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.modalDangerText}>Delete trip</Text>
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
    paddingTop: 16,
    paddingBottom: 32,
    gap: 18,
  },
  emptyWrap: {
    paddingHorizontal: 18,
    paddingTop: 34,
    paddingBottom: 36,
    gap: 22,
  },
  brandBlock: {
    gap: 8,
  },
  brandTitle: {
    fontSize: 26,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.6,
    marginTop: 4,
  },
  brandSub: {
    fontSize: 14,
    color: COLORS.inkSecondary,
    lineHeight: 20,
  },
  starterCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  starterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  starterIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starterTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  starterSub: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  joinInlineBox: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.borderSubtle,
    backgroundColor: '#F6F1E9',
  },
  joinInlineBtn: {
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    justifyContent: 'center',
  },
  joinInlineBtnText: {
    color: COLORS.onPrimary,
    fontSize: 13.5,
    fontWeight: '600',
  },
  feedbackText: {
    fontSize: 12.5,
    color: COLORS.danger,
    marginTop: -12,
    marginLeft: 2,
  },
  googleBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.primary,
    paddingVertical: 13,
    borderRadius: 12,
  },
  googleBannerText: {
    color: COLORS.onPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  tripPickerBtn: {
    flex: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: -0.4,
    flexShrink: 1,
  },
  subtitle: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    marginTop: 1,
  },
  avatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: COLORS.bg,
  },
  avatarInitial: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  subtleTextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  subtleTextBtnLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  itinerarySection: {
    gap: 12,
  },
  addBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  dayTabsScroll: {
    flexGrow: 0,
  },
  dayTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  dayPillTab: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dayPillTabActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  dayPillTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.ink,
    lineHeight: 16,
  },
  dayPillTabTextActive: {
    color: COLORS.onPrimary,
  },
  dayCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: '#F6F1E9',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  dayCardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  dayCardHeaderTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.ink,
    letterSpacing: 0.1,
  },
  dayCardHeaderCount: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  letsGoDayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  letsGoDayText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.onPrimary,
  },
  mapPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
    flex: 1,
    minWidth: 0,
  },
  selectedMapActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  letsGoStopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  letsGoStopText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.onPrimary,
  },
  openPinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 999,
  },
  openPinText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  openMapsInlineLink: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.accent,
  },
  emptyTimelineBox: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 20,
    alignItems: 'center',
  },
  emptyTimelineText: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  timelineCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  stopRow: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
  },
  stopRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.borderSubtle,
  },
  stopRowActive: {
    backgroundColor: '#FAF4EC',
  },
  dayCol: {
    width: 18,
    alignItems: 'center',
    paddingTop: 6,
  },
  timelineDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.border,
  },
  timelineDotActive: {
    backgroundColor: COLORS.accent,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  connectorLine: {
    flex: 1,
    width: 1,
    backgroundColor: COLORS.borderSubtle,
    marginTop: 6,
    minHeight: 14,
  },
  stopBody: {
    flex: 1,
    gap: 4,
  },
  stopHeaderLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  stopTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
    flex: 1,
  },
  stopCost: {
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkSecondary,
  },
  stopSubLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stopPlace: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    flex: 1,
  },
  timeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  timeBadgeEmpty: {
    backgroundColor: COLORS.accentSoft,
    borderColor: '#F5D3BF',
  },
  timeBadgeText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  timeBadgeTextEmpty: {
    color: COLORS.accent,
    fontWeight: '600',
  },
  stopNotes: {
    fontSize: 12.5,
    color: COLORS.inkSecondary,
    lineHeight: 18,
    marginTop: 4,
  },
  selectedFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
  },
  selectedFooterActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  selectedMeta: {
    fontSize: 11.5,
    color: COLORS.inkMuted,
    textTransform: 'capitalize',
  },
  editLink: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.ink,
  },
  removeLink: {
    fontSize: 12,
    fontWeight: '500',
    color: COLORS.danger,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(23,22,20,0.42)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
    width: '100%',
    maxWidth: 430,
    alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.ink,
  },
  tripList: {
    gap: 6,
  },
  tripOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    overflow: 'hidden',
  },
  tripOptionMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 8,
  },
  tripDeleteIconBtn: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    justifyContent: 'center',
    alignItems: 'center',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: COLORS.borderSubtle,
  },
  deleteTripBody: {
    fontSize: 13.5,
    color: COLORS.inkSecondary,
    lineHeight: 20,
  },
  deleteTripBold: {
    fontWeight: '700',
    color: COLORS.ink,
  },
  modalDangerBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDangerText: {
    fontWeight: '600',
    color: '#FFFFFF',
    fontSize: 14,
  },
  tripOptionActive: {
    backgroundColor: COLORS.bg,
    borderColor: COLORS.border,
  },
  tripOptionName: {
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  tripOptionSub: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  tripSwitcherActions: {
    flexDirection: 'row',
    gap: 9,
    marginTop: 4,
  },
  switcherPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.primary,
    paddingVertical: 11,
    borderRadius: 11,
  },
  switcherPrimaryText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.onPrimary,
  },
  switcherSecondaryBtn: {
    flex: 1.15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 11,
    borderRadius: 11,
  },
  switcherSecondaryText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  uploadDocShortcut: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 12,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  uploadDocIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadDocTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.ink,
  },
  uploadDocSub: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    marginTop: 1,
  },
  orManualLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.inkMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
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
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  chipScroll: {
    gap: 7,
    paddingVertical: 2,
  },
  transportRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  choiceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  choiceChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  choiceChipText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: COLORS.ink,
  },
  choiceChipTextActive: {
    color: COLORS.onPrimary,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
  },
  modalCancelText: {
    fontWeight: '600',
    color: COLORS.inkSecondary,
    fontSize: 14,
  },
  modalSaveBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
  },
  modalSaveText: {
    fontWeight: '600',
    color: COLORS.onPrimary,
    fontSize: 14,
  },
});
