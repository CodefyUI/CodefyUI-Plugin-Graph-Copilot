/** R7 Learning mode: one section in the system prompt when the setting is
 * on, nothing otherwise; tools and approvals are the same either way. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../llm/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../llm/client')>();
  return { ...actual, streamChat: vi.fn() };
});

import { runTurn } from './loop';
import { LEARNING_SECTION, buildSystemPrompt } from './prompt';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../state/settings';
import { SETTINGS, callbacks, fakeApi, scriptModel } from '../test/agentHarness';

const system = (body: { messages: Array<{ role: string; content: unknown }> }) => String(body.messages.find((m) => m.role === 'system')?.content);

describe('R7 Learning mode', () => {
  it('adds exactly the section when asked; every other line of the prompt is the same', () => {
    const graph = { nodes: [], edges: [] };
    for (const mode of ['edit', 'ask'] as const) {
      const off = buildSystemPrompt([], graph, mode);
      const on = buildSystemPrompt([], graph, mode, { learning: true });
      expect(off).not.toContain('## Learning mode');
      expect(on).toContain(LEARNING_SECTION);
      expect(on.replace(`\n\n${LEARNING_SECTION}`, '')).toBe(off);
      expect(off).toContain('## Approvals');
    }
    expect(LEARNING_SECTION).toMatch(/ask the user whether to go ahead/);
    expect(LEARNING_SECTION).toMatch(/Never claim a result .* real run/);
  });

  it('runTurn sends the section when the setting is on, with the same tool definitions', async () => {
    const api = fakeApi();
    const off = scriptModel([{ text: 'ok' }]);
    await runTurn({ api, settings: SETTINGS, history: [], userText: 'x', callbacks: callbacks() });
    const on = scriptModel([{ text: 'ok' }]);
    await runTurn({ api, settings: { ...SETTINGS, learningMode: true }, history: [], userText: 'x', callbacks: callbacks() });
    expect(system(off[0])).not.toContain('## Learning mode');
    expect(system(on[0]).replace(`\n\n${LEARNING_SECTION}`, '')).toBe(system(off[0]));
    expect(off[0].tools?.length).toBeGreaterThan(0);
    expect(on[0].tools).toEqual(off[0].tools);
  });

  const add = { id: 'c1', name: 'apply_graph_operations', arguments: { operations: [{ op: 'add_node', type: 'Conv2d', ref: 'a' }] } };
  const clear = { id: 'c1', name: 'apply_graph_operations', arguments: { operations: [{ op: 'clear_graph' }] } };

  it('Ask mode refuses the same mutation, on or off', async () => {
    for (const learningMode of [false, true]) {
      const api = fakeApi();
      const bodies = scriptModel([{ calls: [add] }, { text: 'done' }]);
      const result = await runTurn({ api, settings: { ...SETTINGS, learningMode }, mode: 'ask', history: [], userText: 'x', callbacks: callbacks() });
      expect(api.graph.applyOperations).not.toHaveBeenCalled();
      expect(bodies[0].tools?.some((tool) => tool.name === 'apply_graph_operations')).toBe(false);
      expect(result).toMatchObject({ status: 'incomplete', reason: 'ask_mutation_denied', mutation: 'none' });
    }
  });

  it('a clear asks for the same approval, on or off, and a declined one changes nothing', async () => {
    for (const learningMode of [false, true]) {
      const api = fakeApi();
      const confirm = vi.fn(async () => false);
      scriptModel([{ calls: [clear] }, { text: 'done' }]);
      await runTurn({ api, settings: { ...SETTINGS, learningMode }, history: [], userText: 'x', callbacks: callbacks(), confirmClearGraph: confirm });
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(api.graph.applyOperations).not.toHaveBeenCalled();
    }
  });

  it('the setting is off by default, survives a save and a reload, and only true turns it on', () => {
    expect(DEFAULT_SETTINGS.learningMode).toBeUndefined();
    const store = new Map<string, string>();
    const api = { storage: { get: (key: string) => store.get(key) ?? null, set: (key: string, value: string) => { store.set(key, value); }, remove: (key: string) => { store.delete(key); } } };
    for (const value of [true, false]) {
      saveSettings(api as never, { ...loadSettings(api as never), learningMode: value });
      expect(loadSettings(api as never).learningMode).toBe(value);
    }
    const stored = (value: unknown) => ({ storage: { get: () => JSON.stringify({ learningMode: value }), set: vi.fn(), remove: vi.fn() } });
    expect(loadSettings(stored(true) as never).learningMode).toBe(true);
    expect(loadSettings(stored('yes') as never).learningMode).toBe(false);
  });
});
