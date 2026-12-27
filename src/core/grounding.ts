import type { ExtractedObservation } from './schema.js';

// Models tidy up quotes (a changed tense, a dropped word), so the match is
// partial. On three real sessions genuine quotes shared 60% or more of their
// three-word runs with the transcript and invented ones under 15%.
const MIN_SHARED = 0.4;
const RUN = 3;

// Combining marks count as letters: Bengali and Thai words contain them.
function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

export function quoteOverlap(quote: string, transcriptWords: string): number {
  const q = words(quote);
  if (q.length === 0) return 0;
  const size = Math.min(RUN, q.length);
  const runs = q.slice(0, q.length - size + 1).map((_, i) => q.slice(i, i + size).join(' '));
  return runs.filter((run) => transcriptWords.includes(run)).length / runs.length;
}

// Keeps observations whose evidence is really in the transcript. One without
// evidence is kept: not every model fills in the field.
export function keepGrounded(
  observations: ExtractedObservation[],
  transcript: string,
): ExtractedObservation[] {
  const haystack = words(transcript).join(' ');
  return observations.filter(
    (o) => !o.evidence || quoteOverlap(o.evidence, haystack) >= MIN_SHARED,
  );
}
