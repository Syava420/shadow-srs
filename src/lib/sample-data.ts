import { Folder, Deck, FlashCard } from '@/types';
import { createNewFSRSCard } from './fsrs';
import liveSpeedyData from '@/data/live-speedy-100.json';

interface RawSeedCard {
  id: string;
  deckId: string;
  front: string;
  back: string;
  transcription?: string;
  gloss?: string;
  audioUrl?: string;
  createdAt: number;
  timeSpentSeconds?: number;
}

export const INITIAL_FOLDERS: Folder[] = [
  {
    ...liveSpeedyData.folder,
    createdAt: Date.now() - 100000,
  },
];

export const INITIAL_DECKS: Deck[] = [
  {
    ...liveSpeedyData.deck,
    createdAt: Date.now() - 90000,
  },
];

export const INITIAL_CARDS: FlashCard[] = (liveSpeedyData.cards as RawSeedCard[]).map((c) => ({
  id: c.id,
  deckId: c.deckId,
  front: c.front,
  back: c.back,
  transcription: c.transcription,
  gloss: c.gloss,
  audioUrl: c.audioUrl,
  fsrsCard: createNewFSRSCard(),
  createdAt: c.createdAt,
  timeSpentSeconds: c.timeSpentSeconds ?? 0,
}));
