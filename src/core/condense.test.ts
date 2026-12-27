import { describe, expect, it } from 'vitest';
import { condenseTurns } from './condense.js';
import type { Turn } from './transcript.js';

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

function session(messages: number, messageWords: number): Turn[] {
  const turns: Turn[] = [{ role: 'user', text: 'We chose pnpm because of workspaces.' }];
  for (let i = 0; i < messages; i += 1) {
    turns.push({ role: 'assistant', text: `step ${i} ${words(messageWords)}` });
    turns.push({ role: 'tool', text: `[tool_result ${words(150)}]` });
  }
  turns.push({ role: 'user', text: 'Final: ship it on Friday.' });
  return turns;
}

describe('condenseTurns', () => {
  it('sends a short session whole, without system turns', () => {
    const r = condenseTurns(
      [
        { role: 'system', text: 'Available skills: …' },
        { role: 'user', text: 'hello' },
      ],
      1000,
    );
    expect(r).toMatchObject({ text: 'user: hello', loss: 'none' });
  });

  it('squeezes tool output before touching the conversation', () => {
    const r = condenseTurns(session(20, 10), 3000);
    expect(r.loss).toBe('trimmed');
    expect(r.tokens).toBeLessThanOrEqual(3000);
    expect(r.text).toContain('We chose pnpm');
    expect(r.text).toContain(`step 0 ${words(10)}`);
    expect(r.text).toContain('tool: ');
  });

  it('then shortens long messages, keeping both ends of the session', () => {
    const r = condenseTurns(session(20, 400), 4000);
    expect(r.loss).toBe('trimmed');
    expect(r.tokens).toBeLessThanOrEqual(4000);
    expect(r.text).toContain('We chose pnpm because of workspaces.');
    expect(r.text).toContain('ship it on Friday');
  });

  it('drops the oldest turns only when nothing else fits', () => {
    const r = condenseTurns(session(200, 100), 2000);
    expect(r.loss).toBe('cut');
    expect(r.tokens).toBeLessThanOrEqual(2000);
    expect(r.text).toContain('ship it on Friday');
  });
});
