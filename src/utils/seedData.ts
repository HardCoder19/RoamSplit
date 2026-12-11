import { ChatMessage, Friend, Trip } from '../types';

export const DEFAULT_USER: Friend = {
  id: 'u-you',
  name: 'You',
  avatarEmoji: '🧭',
  color: '#D9531E',
};

export const INITIAL_TRIPS: Trip[] = [];

export const INITIAL_CHAT_MESSAGES: ChatMessage[] = [
  {
    id: 'msg-welcome',
    role: 'assistant',
    text: "Drop a receipt photo, upload a trip itinerary document, or describe a plan or expense and I'll organize it into your trip.",
    createdAt: new Date().toISOString(),
  },
];
