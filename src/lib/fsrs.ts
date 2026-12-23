import { fsrs, createEmptyCard, Rating, Card as FSRSCard, State } from 'ts-fsrs';
import { FlashCard } from '@/types';
import { getLocalDateString } from './date-utils';

/**
 * Safely converts Date | string | number | corrupted legacy value into a valid Date.
 */
function toValidDate(value: unknown, fallback: Date): Date {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return fallback;
}

// Instantiate FSRS engine with optimal parameters
// enable_short_term: false removes annoying intraday 10-minute traps so cards graduate directly to >= 1 day
// enable_fuzz: false ensures deterministic, stable intervals without random day jumping
const f = fsrs({
  request_retention: 0.9, // Target 90% retention rate
  maximum_interval: 36500, // Up to 100 years
  enable_fuzz: false,     // Deterministic intervals without random jumping
  enable_short_term: false, // Cards sleep until tomorrow or future days after daily session
});

/**
 * Creates a fresh FSRS card state for a new flashcard
 */
export function createNewFSRSCard(): FSRSCard {
  return createEmptyCard(new Date());
}

/**
 * Schedules the next review for a card based on 2-button choice:
 * @param isRemembered true = "Вспомнил" (Rating.Good), false = "Забыл" (Rating.Again)
 * @param activeSeconds Time spent actively studying this card (capped)
 */
export function scheduleCardReview(
  card: FlashCard, 
  isRemembered: boolean,
  activeSeconds: number = 0
): FlashCard {
  const now = new Date();
  
  // Clean up date objects from serialized JSON if needed (safeguards against corrupted due: {})
  const currentFSRSCard: FSRSCard = {
    ...card.fsrsCard,
    due: toValidDate(card.fsrsCard?.due, now),
    last_review: card.fsrsCard?.last_review ? toValidDate(card.fsrsCard.last_review, now) : undefined,
  };

  const rating = isRemembered ? Rating.Good : Rating.Again;
  const schedulingRecord = f.repeat(currentFSRSCard, now);
  const updatedFSRSCard = schedulingRecord[rating].card;

  // If user forgot the card, it is NOT learned!
  // ts-fsrs with enable_short_term:false schedules Again for +1 day,
  // which wrongly hides forgotten cards until tomorrow.
  // We keep due = now so it remains due right now and prioritizes in the queue:
  if (!isRemembered) {
    updatedFSRSCard.due = now;
  }

  const currentSeconds = card.timeSpentSeconds || 0;
  const clampedSeconds = Math.min(45, Math.max(1, activeSeconds));

  return {
    ...card,
    fsrsCard: updatedFSRSCard,
    lastStudiedAt: now.getTime(),
    timeSpentSeconds: currentSeconds + clampedSeconds,
  };
}

/**
 * Determines if a card is new (has never been studied before)
 */
export function isCardNew(card: FlashCard): boolean {
  return !card.fsrsCard || (card.fsrsCard.state ?? State.New) === State.New;
}

/**
 * Determines if an already learned card is due for review today.
 * If a non-new card has a corrupted/unparseable `due` field (e.g. legacy `{}`),
 * treat it as due so it is never silently trapped out of the queue.
 */
export function isCardDue(card: FlashCard): boolean {
  if (!card.fsrsCard) return false;
  if ((card.fsrsCard.state ?? State.New) === State.New) return false;
  if (!card.fsrsCard.due) return true;
  const dueDate = toValidDate(card.fsrsCard.due, new Date(0));
  return dueDate.getTime() <= Date.now();
}

/**
 * Returns true if this card was studied for the very first time on `todayStr`
 * (even if the user forgot it once and recalled it later in the same session).
 */
export function wasFirstStudiedToday(card: FlashCard, todayStr: string): boolean {
  if (isCardNew(card) || !card.lastStudiedAt) return false;
  if (getLocalDateString(new Date(card.lastStudiedAt)) !== todayStr) return false;
  return (card.fsrsCard?.elapsed_days || 0) === 0;
}

/**
 * Calculates Mastery Percent (0 - 100%) based on FSRS stability and repetition count.
 * 100% means information has successfully settled into long-term memory (S >= 25 days).
 */
export function calculateMasteryPercent(card: FlashCard): number {
  const state = card.fsrsCard?.state ?? State.New;
  if (state === State.New || !card.fsrsCard?.stability) return 0;

  const stability = card.fsrsCard.stability;
  const reps = card.fsrsCard.reps || 0;

  if (stability >= 30 && reps >= 3) return 100;
  if (stability >= 20) return 90;
  if (stability >= 10) return 75;
  if (stability >= 5) return 60;
  if (stability >= 2) return 45;
  if (stability >= 1) return 30;
  return 15;
}

/**
 * Calculates current Retrievability % (how freshly it is remembered right now, decays over time)
 */
export function calculateRetrievability(card: FlashCard): number {
  const state = card.fsrsCard?.state ?? State.New;
  if (state === State.New) return 0;
  // If card was recently forgotten (Learning or Relearning), memory retrievability is 0%
  if (state === State.Learning || state === State.Relearning) return 0;
  if (!card.fsrsCard?.last_review || !card.fsrsCard?.stability) return 50;

  const lastReviewTime = toValidDate(card.fsrsCard.last_review, new Date()).getTime();
  const elapsedDays = Math.max(0, (Date.now() - lastReviewTime) / (1000 * 60 * 60 * 24));
  const stability = Math.max(0.1, card.fsrsCard.stability);

  // FSRS Retrievability formula: R = (1 + factor * t / S)^(-0.5)
  const factor = 19 / 81; // standard FSRS factor for 90% retention at t = S
  const r = Math.pow(1 + (factor * elapsedDays) / stability, -0.5);
  return Math.round(Math.min(100, Math.max(0, r * 100)));
}

/**
 * Returns formatted human-friendly interval string (e.g. "В этой сессии", "Завтра", "3 дн", "1 мес")
 */
export function getNextIntervalText(card: FlashCard, isRemembered: boolean): string {
  if (!isRemembered) return 'В этой сессии';
  try {
    const now = new Date();
    const currentFSRSCard: FSRSCard = card.fsrsCard ? {
      ...card.fsrsCard,
      due: toValidDate(card.fsrsCard.due, now),
      last_review: card.fsrsCard.last_review ? toValidDate(card.fsrsCard.last_review, now) : undefined,
    } : createNewFSRSCard();
    const nextCard = f.repeat(currentFSRSCard, now)[Rating.Good].card;
    const diffMs = new Date(nextCard.due).getTime() - now.getTime();
    
    const days = Math.round(diffMs / (1000 * 60 * 60 * 24));
    if (days <= 1) return 'Завтра';
    if (days < 30) return `${days} дн`;
    const months = Math.round(days / 30);
    return `${months} мес`;
  } catch {
    return 'Завтра';
  }
}

/**
 * Returns number of lapses (how many times this card was forgotten)
 */
export function getCardLapses(card: FlashCard): number {
  return card.fsrsCard?.lapses || 0;
}

/**
 * Determines if a card is a "leech" / difficult card (forgotten 3+ times)
 */
export function isCardDifficult(card: FlashCard): boolean {
  return (card.fsrsCard?.lapses || 0) >= 3;
}

/**
 * Calculates statistics for a collection of cards
 */
export function calculateDeckStats(cards: FlashCard[]) {
  let newCount = 0;
  let dueCount = 0;
  let masteredCount = 0;
  let difficultCount = 0;

  for (const card of cards) {
    if (isCardDifficult(card)) {
      difficultCount++;
    }

    if (isCardNew(card)) {
      newCount++;
    } else {
      if (isCardDue(card)) {
        dueCount++;
      }
      if (calculateMasteryPercent(card) >= 75) {
        masteredCount++;
      }
    }
  }

  // Active count: cards that user has already started studying (non-decreasing progress metric)
  const activeCount = Math.max(0, cards.length - newCount);

  return {
    total: cards.length,
    newCount,
    dueCount,
    difficultCount,
    activeCount,
    masteredCount,
    learnedCount: activeCount, // Backward compatibility alias
    totalNeedReview: newCount + dueCount,
  };
}

export interface StageReadiness {
  deckId: string;
  deckName: string;
  total: number;
  activeCount: number;        // seen at least once (state !== New)
  masteredCount: number;      // truly learned: mastery >= 75% (stability >= 10 days)
  newCount: number;           // untouched (state === New)
  weakDifficultCount: number; // lapses >= 3 and still below 75% mastery
  targetMastered: number;     // 85% threshold (85 out of 100)
  maxWeakDifficult: number;   // max allowed weak difficult words (5 for 100)
  masteryPercent: number;
  activePercent: number;
  isReadyForNextPack: boolean;
  stage: 'learning' | 'consolidating' | 'fixing_weak' | 'ready';
  message: string;
  updatedAt: number;
}

/**
 * Evaluates whether the user has TRULY learned this deck (not just clicked through once)
 * and is ready to move on to the next 100-word pack.
 */
export function evaluateStageReadiness(
  cards: FlashCard[],
  deckId: string,
  deckName: string
): StageReadiness {
  const stats = calculateDeckStats(cards);
  const total = stats.total;
  const targetMastered = Math.max(1, Math.ceil(total * 0.85));
  const maxWeakDifficult = Math.max(2, Math.floor(total * 0.05));

  const weakDifficultCount = cards.filter(
    (c) => isCardDifficult(c) && calculateMasteryPercent(c) < 75
  ).length;

  const masteryPercent = total > 0 ? Math.round((stats.masteredCount / total) * 100) : 0;
  const activePercent = total > 0 ? Math.round((stats.activeCount / total) * 100) : 0;

  let stage: StageReadiness['stage'] = 'learning';
  let message = '';

  if (total < 20) {
    stage = 'learning';
    message = `В колоде ${total} слов (выучено в долгую: ${stats.masteredCount})`;
  } else if (stats.newCount > 0) {
    stage = 'learning';
    message = `До след. сотни: закрепить ${stats.masteredCount}/${targetMastered} (новых: ${stats.newCount})`;
  } else if (stats.masteredCount < targetMastered) {
    stage = 'consolidating';
    message = `Все прошёл, но в долгую выучено ${stats.masteredCount}/${targetMastered} — добирай повторы`;
  } else if (weakDifficultCount > maxWeakDifficult) {
    stage = 'fixing_weak';
    message = `Почти готово: выучено ${stats.masteredCount}/${total}, добей трудные (${weakDifficultCount} шт., нужно ≤ ${maxWeakDifficult})`;
  } else {
    stage = 'ready';
    message = `Пора на следующие 100 слов: выучено ${stats.masteredCount}/${total} в долгую`;
  }

  return {
    deckId,
    deckName,
    total,
    activeCount: stats.activeCount,
    masteredCount: stats.masteredCount,
    newCount: stats.newCount,
    weakDifficultCount,
    targetMastered,
    maxWeakDifficult,
    masteryPercent,
    activePercent,
    isReadyForNextPack: stage === 'ready',
    stage,
    message,
    updatedAt: Date.now(),
  };
}

export { State };
