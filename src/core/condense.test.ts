import { describe, expect, it } from 'vitest';
import { condenseTurns } from './condense.js';
import type { Turn } from './transcript.js';

const words = (n: number, tag = 'w') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ');

function session(messages: number, messageWords: number): Turn[] {
  const turns: Turn[] = [{ role: 'user', text: 'We chose pnpm because of workspaces.' }];
  for (let i = 0; i < messages; i += 1) {
    turns.push({ role: 'assistant', text: `step ${i} ${words(messageWords)}` });
    turns.push({ role: 'assistant', text: `[tool_use Bash {"command":"run ${i} ${words(40)}"}]` });
    turns.push({ role: 'tool', text: `[tool_result ${i} ${words(150)}]` });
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

  it('sends a message once when the transcript logs it again with a tool call', () => {
    const text = 'I will switch the build to pnpm because of workspaces.';
    const call = '[tool_use Bash {"command":"pnpm import"}]';
    const r = condenseTurns(
      [
        { role: 'assistant', text },
        { role: 'assistant', text: `${text}\n${call}` },
        { role: 'user', text: 'yes' },
        { role: 'user', text: 'yes' },
      ],
      1000,
    );
    expect(r.text.split(text)).toHaveLength(2);
    expect(r.text).toContain(call);
    expect(r.text.match(/user: yes/g)).toHaveLength(2);
  });

  it('shortens tool calls and output but keeps every message whole', () => {
    const r = condenseTurns(session(20, 60), 6000);
    expect(r.loss).toBe('tools');
    expect(r.tokens).toBeLessThanOrEqual(6000);
    for (let i = 0; i < 20; i += 1) expect(r.text).toContain(`step ${i} ${words(60)}`);
    expect(r.text).toMatch(/tool: \[tool_result .*characters cut/);
  });

  it('shortens long messages only when they do not fit by themselves', () => {
    const r = condenseTurns(session(20, 400), 4000);
    expect(r.loss).toBe('text');
    expect(r.tokens).toBeLessThanOrEqual(4000);
    expect(r.text).toContain('We chose pnpm because of workspaces.');
    expect(r.text).toContain('ship it on Friday');
  });

  it('drops the oldest messages only when nothing else fits', () => {
    const r = condenseTurns(session(200, 100), 2000);
    expect(r.loss).toBe('cut');
    expect(r.tokens).toBeLessThanOrEqual(2000);
    expect(r.text).toContain('ship it on Friday');
  });
});
