import { describe, expect, it } from 'vitest';
import { keepGrounded } from './grounding.js';

const transcript = [
  'user: Never run git commit, I will commit myself.',
  'assistant: The chart is custom SVG instead of Recharts. It is lighter and keeps the playhead exact.',
  'user: ডিপ্লয় করার আগে টেস্ট চালাও',
].join('\n\n');

const kept = (evidence?: string) =>
  keepGrounded(
    [
      {
        kind: 'learning',
        title: 't',
        body: 'b',
        files: [],
        tags: [],
        ...(evidence ? { evidence } : {}),
      },
    ],
    transcript,
  ).length === 1;

describe('keepGrounded', () => {
  it.each([
    ['an exact quote', 'custom SVG instead of Recharts'],
    ['a tidied quote', '"The chart is custom SVG instead of Recharts... keeps the playhead exact"'],
    ['a quote in Bengali', 'ডিপ্লয় করার আগে টেস্ট চালাও'],
    ['no evidence at all', undefined],
  ])('keeps %s', (_name, evidence) => expect(kept(evidence)).toBe(true));

  it.each([
    'Recharts was removed because it crashed on Safari',
    'Storage stays intact; recall redacts on the fly',
  ])('drops an invented quote: %s', (evidence) => expect(kept(evidence)).toBe(false));
});
