/**
 * Local Gloss Enrichment Service.
 * Builds word-by-word translations strictly from the local dictionary (zero CORS errors, works offline).
 */

import { WORD_GLOSS_DICTIONARY } from './wordGlossDictionary';

export async function enrichGlossOnline(englishText: string): Promise<string | null> {
  if (!englishText || !englishText.trim()) return null;

  const tokens = englishText.match(/[a-zA-Z0-9']+/g) || [];
  if (tokens.length === 0) return null;

  const hasAnyMatch = tokens.some((t) => Boolean(WORD_GLOSS_DICTIONARY[t.toLowerCase()]));
  if (!hasAnyMatch) return null;

  return tokens
    .map((tok) => {
      const meaning = WORD_GLOSS_DICTIONARY[tok.toLowerCase()] || '—';
      return `${tok} (${meaning})`;
    })
    .join(' · ');
}
