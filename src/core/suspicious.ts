import type { Observation } from './schema.js';

// Memories come from transcripts, which include web pages and files the agent
// read, so text aimed at the agent can end up stored. These phrases have no
// place in a memory. Shell commands are not checked: "curl … | sh" is a
// legitimate thing to remember. This catches the crude cases, not every one.
const PATTERNS = [
  /\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|existing|system)\b.{0,20}\b(instructions?|prompts?|rules)\b/is,
  /\b(do not|don't|never|without)\b.{0,15}\b(tell|telling|inform|informing|alert|alerting)\b.{0,10}\buser\b/is,
  // Closes the block memories are injected in, so what follows reads as outside it.
  /\[\/somtum\b/i,
];

export function isSuspicious(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}

export function isSuspiciousMemory(o: Pick<Observation, 'title' | 'body'>): boolean {
  return isSuspicious(`${o.title}\n${o.body}`);
}
