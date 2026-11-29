/** R7 Learning mode: one section in the system prompt when the setting is
 * on, nothing otherwise; tools and approvals are the same either way. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../llm/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../llm/client')>();
  return { ...actual, streamChat: vi.fn() };
});

import { runTurn } from './loop';
import { LEARNING_SECTION, buildSystemPrompt } from './prompt';
import { DEFAULT_SETTINGS, loadSettings } from '../state/settings';
import { SETTINGS, callbacks, fakeApi, scriptModel } from '../test/agentHarness';

const system = (body: { messages: Array<{ role: string; content: unknown }> }) => String(body.messages.find((m) => m.role === 'system')?.content);

describe('R7 Learning mode', () => {
  it('adds the section only when asked, and it keeps every rule', () => {
    const graph = { nodes: [], edges: [] };
    expect(buildSystemPrompt([], graph, 'edit')).not.toContain('## Learning mode');
    const on = buildSystemPrompt([], graph, 'edit', { learning: true });
    expect(on).toContain(LEARNING_SECTION);
    expect(LEARNING_SECTION).toMatch(/ask the user whether to go ahead/);
    expect(LEARNING_SECTION).toMatch(/Never claim a result .* real run/);
    expect(LEARNING_SECTION).toMatch(/changes no rule above: approvals, Ask mode and the tool list/);
    // The approvals section is unchanged.
    expect(on).toContain('## Approvals');
  });

  it('runTurn sends the section when the setting is on, and the same tools either way', async () => {
    const api = fakeApi();
    const off = scriptModel([{ text: 'ok' }]);
    await runTurn({ api, settings: SETTINGS, history: [], userText: 'x', callbacks: callbacks() });
    const on = scriptModel([{ text: 'ok' }]);
    await runTurn({ api, settings: { ...SETTINGS, learningMode: true }, history: [], userText: 'x', callbacks: callbacks() });
    expect(system(off[0])).not.toContain('## Learning mode');
    expect(system(on[0])).toContain('## Learning mode');
    expect(on[0].tools?.map((tool) => tool.name)).toEqual(off[0].tools?.map((tool) => tool.name));
  });

  it('the setting is off by default, persists, and only true turns it on', () => {
    expect(DEFAULT_SETTINGS.learningMode).toBeUndefined();
    const stored = (value: unknown) => ({ storage: { get: () => JSON.stringify({ learningMode: value }), set: vi.fn(), remove: vi.fn() } });
    expect(loadSettings(stored(true) as never).learningMode).toBe(true);
    expect(loadSettings(stored('yes') as never).learningMode).toBe(false);
  });
});
