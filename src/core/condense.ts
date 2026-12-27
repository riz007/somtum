import { countTokens } from './tokens.js';
import { renderTurns, type Turn } from './transcript.js';

const MAX_TOOL_CHARS = 1100;
// Below this a message no longer says anything; the oldest go instead.
const MIN_TEXT_CHARS = 200;
// Cutting less than the marker's own length saves nothing.
const MARKER_CHARS = 30;
const TOOL_CALL = '[tool_use ';

export interface Condensed {
  text: string;
  tokens: number;
  // none: sent whole; tools: every message whole, tool calls and output
  // shortened; text: long messages shortened too; cut: oldest messages left out.
  loss: 'none' | 'tools' | 'text' | 'cut';
}

interface Piece {
  role: Turn['role'];
  text: string;
  isTool: boolean;
}

// Splits turns into messages and tool calls. System turns are the agent's own
// boilerplate, and Claude Code logs the same message several times while it
// streams; neither tells the extractor anything.
function toPieces(turns: Turn[]): Piece[] {
  const seen = new Set<string>();
  const pieces: Piece[] = [];
  for (const { role, text } of turns) {
    if (role === 'system') continue;
    for (const part of text.split(/\n(?=\[tool_use )/)) {
      const isTool = role === 'tool' || part.startsWith(TOOL_CALL);
      // A short repeat ("yes", "continue") can be a real answer.
      if (part.length > 40) {
        if (seen.has(part)) continue;
        seen.add(part);
      }
      pieces.push({ role, text: part, isTool });
    }
  }
  return pieces;
}

// The marker tells the extractor that something is missing here; without it the
// model reads across the gap and invents what was in between.
function clipMiddle(text: string, max: number): string {
  if (text.length <= max + MARKER_CHARS) return text;
  const head = Math.ceil(max / 2);
  const cut = text.length - max;
  return `${text.slice(0, head)} [… ${cut} characters cut …] ${text.slice(text.length - (max - head))}`;
}

// Fits a session into maxTokens. The messages carry the decisions and the
// reasons, and are usually a small part of a session, so tool calls and output
// give way first and messages are only touched when they don't fit by themselves.
export function condenseTurns(turns: Turn[], maxTokens: number): Condensed {
  const pieces = toPieces(turns);

  const render = (toolChars: number, textChars: number, from: number, loss: Condensed['loss']) => {
    const text = renderTurns(
      pieces
        .slice(from)
        .filter((p) => !p.isTool || toolChars > 0)
        .map((p) => ({ role: p.role, text: clipMiddle(p.text, p.isTool ? toolChars : textChars) })),
    );
    return { text, tokens: countTokens(text), loss };
  };

  const whole = render(Infinity, Infinity, 0, 'none');
  if (whole.tokens <= maxTokens) return whole;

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

  const longest = pieces.reduce((n, p) => Math.max(n, p.isTool ? 0 : p.text.length), 0);
  return (
    largestFit(0, MAX_TOOL_CHARS, (c) => render(c, Infinity, 0, 'tools')) ??
    largestFit(MIN_TEXT_CHARS, longest, (c) => render(0, c, 0, 'text')) ??
    largestFit(0, pieces.length, (n) => render(0, MIN_TEXT_CHARS, pieces.length - n, 'cut')) ?? {
      text: '',
      tokens: 0,
      loss: 'cut',
    }
  );
}
