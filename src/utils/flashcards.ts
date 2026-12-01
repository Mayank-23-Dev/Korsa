import type { ChatThread, FlashcardItem } from '@/types/study';
import { parseMentorContent } from '@/utils/citationParser';

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export function createFlashcard(
  front: string,
  back: string,
  topicTitle = 'General',
  sourceRef?: string,
  now = new Date(),
): FlashcardItem {
  return {
    id: `fc-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    front: front.trim(),
    back: back.trim(),
    topicTitle: topicTitle.trim() || 'General',
    sourceRef,
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    dueAt: now.toISOString(),
    createdAt: now.toISOString(),
  };
}

export function isCardDue(card: FlashcardItem, now = new Date()): boolean {
  const dueMs = Date.parse(card.dueAt);
  if (Number.isNaN(dueMs)) return true;
  return dueMs <= now.getTime();
}

export function sm2Schedule(
  card: FlashcardItem,
  rating: ReviewRating,
  now = new Date(),
): FlashcardItem {
  const qualityMap: Record<ReviewRating, number> = {
    again: 1,
    hard: 3,
    good: 4,
    easy: 5,
  };
  const q = qualityMap[rating];

  let repetitions = card.repetitions;
  let intervalDays = card.intervalDays;
  let easeFactor = card.easeFactor;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 0;
  } else {
    if (repetitions === 0) intervalDays = 1;
    else if (repetitions === 1) intervalDays = 6;
    else intervalDays = Math.round(intervalDays * easeFactor);
    repetitions += 1;
  }

  easeFactor = Math.max(
    1.3,
    +(easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2),
  );

  // Give 'easy' a slight boost on first pass and 'again' a 10-minute re-queue
  const nextMs =
    rating === 'again'
      ? now.getTime() + 10 * 60 * 1000
      : now.getTime() + Math.max(1, rating === 'easy' && repetitions === 1 ? 3 : intervalDays) * 86400000;

  return {
    ...card,
    easeFactor,
    intervalDays: rating === 'easy' && repetitions === 1 ? 3 : intervalDays,
    repetitions,
    dueAt: new Date(nextMs).toISOString(),
  };
}

export function extractFlashcardsFromThreads(
  threads: ChatThread[],
  existing: FlashcardItem[],
): FlashcardItem[] {
  const existingKeys = new Set(existing.map((c) => c.front.toLowerCase()));
  const created: FlashcardItem[] = [];

  for (const thread of threads) {
    for (let i = 0; i < thread.messages.length; i++) {
      const msg = thread.messages[i];
      if (msg.role !== 'assistant') continue;
      const parsed = parseMentorContent(msg.content);
      if (parsed.standardAnswers.length === 0) continue;

      let question = thread.title;
      for (let j = i - 1; j >= 0; j--) {
        if (thread.messages[j].role === 'user') {
          question = thread.messages[j].content
            .replace(/\[Focused Source\(s\):[^\]]+\]\s*/i, '')
            .trim()
            .slice(0, 180);
          break;
        }
      }

      for (const ans of parsed.standardAnswers) {
        const key = question.toLowerCase();
        if (!question || existingKeys.has(key)) continue;
        existingKeys.add(key);
        created.push(createFlashcard(question, ans, thread.title));
      }
    }
  }

  return created;
}

export function parseFlashcardsFromAiResponse(
  rawContent: string,
  topicTitle = 'General',
): FlashcardItem[] {
  const match = rawContent.match(/\[\[FLASHCARDS\]\]\s*([\s\S]*?)\s*\[\[\/FLASHCARDS\]\]/i);
  if (!match) return [];
  try {
    const cleanJson = match[1]
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    const arr = JSON.parse(cleanJson);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter(
        (item): item is { front: string; back: string; topic?: string } =>
          Boolean(item && typeof item.front === 'string' && typeof item.back === 'string'),
      )
      .map((item) => createFlashcard(item.front, item.back, item.topic || topicTitle));
  } catch {
    return [];
  }
}
