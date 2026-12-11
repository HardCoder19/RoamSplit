import { DestinationTheme, ExpenseCategory } from '../types';

export const COLORS = {
  bg: '#FBF8F3',
  surface: '#FFFFFF',
  surfaceMuted: '#F3ECE1',
  ink: '#171614',
  inkSecondary: '#6B645C',
  inkMuted: '#9A9187',
  border: '#EAE2D6',
  borderSubtle: '#F1EAE0',
  primary: '#171614',
  primaryDark: '#0F0E0D',
  primarySoft: '#F3ECE1',
  onPrimary: '#FFFFFF',
  accent: '#D9531E',
  accentSoft: '#FFF1E8',
  success: '#1A7A5A',
  successSoft: '#EBF6F1',
  danger: '#C93B2B',
  dangerSoft: '#FDEEEB',
  warning: '#C97A10',
  warningSoft: '#FEF6E6',
  purple: '#7C4DBA',
  purpleSoft: '#F4EEFB',
  navy: '#171614',
  navyCard: '#292522',
};

export interface ThemeSceneConfig {
  label: string;
  emoji: string;
  icon: string;
  skyColors: [string, string, string];
  accentColor: string;
  badgeBg: string;
  tagline: string;
}

export const DESTINATION_THEMES: Record<DestinationTheme, ThemeSceneConfig> = {
  beach: {
    label: 'Coastal',
    emoji: '🏖️',
    icon: 'sunny-outline',
    skyColors: ['#1C5D7A', '#3B8EA5', '#D99B66'],
    accentColor: '#D99B66',
    badgeBg: 'rgba(23, 22, 20, 0.36)',
    tagline: 'Ocean breeze & coastal light',
  },
  mountain: {
    label: 'Alpine',
    emoji: '🏔️',
    icon: 'trail-sign-outline',
    skyColors: ['#1E2F47', '#3B587A', '#8FA5BF'],
    accentColor: '#8FA5BF',
    badgeBg: 'rgba(23, 22, 20, 0.36)',
    tagline: 'High altitude & crisp air',
  },
  city: {
    label: 'City',
    emoji: '🌆',
    icon: 'business-outline',
    skyColors: ['#0F172A', '#1E3A5F', '#3B82F6'],
    accentColor: '#3B82F6',
    badgeBg: 'rgba(15, 23, 42, 0.42)',
    tagline: 'Skyline views & city streets',
  },
  culture: {
    label: 'Heritage',
    emoji: '⛩️',
    icon: 'compass-outline',
    skyColors: ['#4F2316', '#8C3F25', '#CE8A5C'],
    accentColor: '#E09A6B',
    badgeBg: 'rgba(23, 22, 20, 0.38)',
    tagline: 'Historic alleys & lantern light',
  },
  food: {
    label: 'Dining',
    emoji: '🍜',
    icon: 'restaurant-outline',
    skyColors: ['#4A2816', '#8F5023', '#D49A53'],
    accentColor: '#D49A53',
    badgeBg: 'rgba(23, 22, 20, 0.38)',
    tagline: 'Local markets & shared plates',
  },
  flight: {
    label: 'Transit',
    emoji: '✈️',
    icon: 'airplane-outline',
    skyColors: ['#1D3E5E', '#3A6F94', '#8EB6CE'],
    accentColor: '#8EB6CE',
    badgeBg: 'rgba(23, 22, 20, 0.36)',
    tagline: 'En route to the next stop',
  },
  nature: {
    label: 'Nature',
    emoji: '🌿',
    icon: 'leaf-outline',
    skyColors: ['#16362B', '#285E4B', '#6FA38A'],
    accentColor: '#6FA38A',
    badgeBg: 'rgba(23, 22, 20, 0.38)',
    tagline: 'Quiet trails & green valleys',
  },
  nightlife: {
    label: 'Evening',
    emoji: '🎶',
    icon: 'moon-outline',
    skyColors: ['#1A1726', '#3A233D', '#753852'],
    accentColor: '#D07A8C',
    badgeBg: 'rgba(23, 22, 20, 0.42)',
    tagline: 'Late nights & live music',
  },
  roadtrip: {
    label: 'Roadtrip',
    emoji: '🚗',
    icon: 'car-outline',
    skyColors: ['#5E2B19', '#A34D28', '#DB9B4B'],
    accentColor: '#DB9B4B',
    badgeBg: 'rgba(23, 22, 20, 0.38)',
    tagline: 'Open roads & wide horizons',
  },
  snow: {
    label: 'Winter',
    emoji: '❄️',
    icon: 'snow-outline',
    skyColors: ['#1A273B', '#334E73', '#8CA9C9'],
    accentColor: '#A9C2DE',
    badgeBg: 'rgba(23, 22, 20, 0.38)',
    tagline: 'Snowy peaks & warm lodges',
  },
};

export const CATEGORY_META: Record<
  ExpenseCategory,
  { label: string; emoji: string; icon: string; color: string; bg: string }
> = {
  food: { label: 'Food', emoji: '🍽️', icon: 'restaurant-outline', color: '#D9531E', bg: '#FFF1E8' },
  stay: { label: 'Stays', emoji: '🏨', icon: 'bed-outline', color: '#2B6CB0', bg: '#EEF5FB' },
  transport: { label: 'Transit', emoji: '🚆', icon: 'train-outline', color: '#1A7A5A', bg: '#EBF6F1' },
  activity: { label: 'Activities', emoji: '🎟️', icon: 'ticket-outline', color: '#C97A10', bg: '#FEF6E6' },
  shopping: { label: 'Shopping', emoji: '🛍️', icon: 'bag-outline', color: '#7C4DBA', bg: '#F4EEFB' },
  other: { label: 'Other', emoji: '🧾', icon: 'receipt-outline', color: '#6B645C', bg: '#F3ECE1' },
};

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  INR: '₹',
  AUD: 'A$',
  CAD: 'C$',
  SGD: 'S$',
};

export const MEMBER_PALETTE = [
  '#D9531E',
  '#1A7A5A',
  '#2B6CB0',
  '#8B5CF6',
  '#C97A10',
  '#BE3455',
  '#475569',
];
