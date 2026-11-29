/** R7 teaching starters on the empty conversation: English and zh-TW, a host
 * skill named only when the host lists it, and a click that only fills the
 * message box (the user sends it as a normal message). */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CodefyUIPluginAPI } from '../types/codefyui';
import type { AgentContext } from '../agent/hostContext';
import { newConversation } from '../state/conversations';
import { translate } from '../i18n';
import type { MessageKey } from '../i18n';
import { ChatView, learnStarters } from './ChatView';

vi.mock('../agent/loop', () => ({ runTurn: vi.fn() }));
import { runTurn } from '../agent/loop';

const settings = { provider: 'openai' as const, models: { openai: 'test-model' }, apiKeys: { openai: 'test-only' }, customBaseUrl: '' };
const skill = (name: string) => ({ id: `builtin/${name}`, name, description: name, source: 'builtin' });

function setup(agentContext: AgentContext | null) {
  const api = {
    graph: { getGraph: () => ({ nodes: [], edges: [] }), getNodeDefinitions: () => [] },
    http: { fetch: vi.fn() },
    storage: { get: () => null, set: vi.fn() },
  } as unknown as CodefyUIPluginAPI;
  function Harness() {
    const [conversation, update] = React.useState(() => newConversation('openai', 'test-model'));
    return <ChatView api={api} settings={settings} codexLoggedIn={false} conversation={conversation}
      onConversationChange={update} onOpenSettings={vi.fn()} onOpenHistory={vi.fn()} agentContext={agentContext} />;
  }
  render(<Harness />);
}

describe('R7 teaching starters', () => {
  const en = (key: MessageKey, vars?: Record<string, string | number>) => translate('en', key, vars);
  const zh = (key: MessageKey, vars?: Record<string, string | number>) => translate('zh-TW', key, vars);

  it('four starters, in English and Traditional Chinese', () => {
    expect(learnStarters([], en).map((s) => s.label)).toEqual([
      'Explain this graph step by step', 'Teach me instead of doing it for me', 'Why did my run fail?', 'Quiz me on this graph',
    ]);
    expect(learnStarters([], zh).map((s) => s.label)).toEqual(['一步步說明這張圖', '教我做，不要替我做', '我的執行為什麼失敗？', '考考我這張圖']);
  });

  it('names a skill only when the host lists it', () => {
    const plain = learnStarters(null, en);
    expect(plain.some((s) => /skill/.test(s.prompt))).toBe(false);
    const withSkills = learnStarters([skill('tutor'), skill('debug-with-me')], en);
    expect(withSkills[0].prompt).not.toMatch(/skill/);
    expect(withSkills[1].prompt).toMatch(/Use the tutor skill\.$/);
    expect(withSkills[2].prompt).toMatch(/Use the debug-with-me skill\.$/);
    expect(withSkills[3].prompt).toMatch(/Use the tutor skill\.$/);
  });

  it('a click fills the message box and starts nothing', () => {
    setup({ project: null, instructions: null, skills: [skill('explain-graph')] });
    const group = screen.getByRole('group', { name: 'Learn' });
    fireEvent.click(within(group).getByRole('button', { name: 'Explain this graph step by step' }));
    expect((screen.getByRole('combobox', { name: 'Message input' }) as HTMLTextAreaElement).value)
      .toBe(`${en('starter.learn.stepwise.prompt')} Use the explain-graph skill.`);
    expect(runTurn).not.toHaveBeenCalled();
  });
});
