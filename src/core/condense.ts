import { countTokens } from './tokens.js';
import { renderTurns, type Turn } from './transcript.js';

const MAX_TOOL_CHARS = 1100;
// Below this a turn no longer says anything; the oldest turns go instead.
const MIN_TURN_CHARS = 200;

export interface Condensed {
  text: string;
  tokens: number;
  // none: sent whole; trimmed: every turn kept, long ones cut in the middle;
  // cut: too long even for that, so the oldest turns were left out.
  loss: 'none' | 'trimmed' | 'cut';
}

function clipMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.ceil(max / 2);
  return `${text.slice(0, head)} … ${text.slice(text.length - (max - head))}`;
}

// Fits a session into maxTokens while keeping its beginning. Tool output is
// squeezed first, then the longest messages: a decision made in the first ten
// minutes matters more than the middle of a log. System turns are the agent's
// own boilerplate (skill lists, tool instructions) and are never sent.
export function condenseTurns(turns: Turn[], maxTokens: number): Condensed {
  const kept = turns.filter((t) => t.role !== 'system');

  const render = (toolChars: number, textChars: number, from = 0): Condensed => {
    const text = renderTurns(
      kept
        .slice(from)
        .filter((t) => t.role !== 'tool' || toolChars > 0)
        .map((t) => ({
          ...t,
          text: clipMiddle(t.text, t.role === 'tool' ? toolChars : textChars),
        })),
    );
    return { text, tokens: countTokens(text), loss: from > 0 ? 'cut' : 'trimmed' };
  };

  const whole = render(Infinity, Infinity);
  if (whole.tokens <= maxTokens) return { ...whole, loss: 'none' };

  // The largest limit in [lo, hi] whose rendering fits, or null if none does.
  const largestFit = (lo: number, hi: number, at: (limit: number) => Condensed) => {
    let best: Condensed | null = null;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const r = at(mid);
      if (r.tokens <= maxTokens) {
        best = r;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };

  const longest = kept.reduce((n, t) => Math.max(n, t.text.length), 0);
  return (
    largestFit(0, MAX_TOOL_CHARS, (c) => render(c, Infinity)) ??
    largestFit(MIN_TURN_CHARS, longest, (c) => render(0, c)) ??
    largestFit(0, kept.length, (n) => render(0, MIN_TURN_CHARS, kept.length - n)) ?? {
      text: '',
      tokens: 0,
      loss: 'cut',
    }
  );
}
