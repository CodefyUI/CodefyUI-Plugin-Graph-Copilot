/** R7 cross-review (Copilot 0.7.1): every card field is shown unambiguously,
 * links cannot hide or reverse where they go, and a starter names only the
 * host's built-in skill. */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CodefyUIPluginAPI } from '../types/codefyui';
import type { RunTurnOpts } from '../agent/loop';
import type { FileApprovalRequest } from '../agent/tools/types';
import { newConversation } from '../state/conversations';
import { translate } from '../i18n';
import type { MessageKey } from '../i18n';
import { FileApprovalCard } from './FileApprovalCard';
import { Markdown } from './markdown';
import { ChatView, learnStarters } from './ChatView';

vi.mock('../agent/loop', () => ({ runTurn: vi.fn() }));
import { runTurn } from '../agent/loop';

const RLO = String.fromCodePoint(0x202e);
const ZWSP = String.fromCodePoint(0x200b);
const TAG_A = String.fromCodePoint(0xe0041);
const VS16 = String.fromCodePoint(0xfe0f);
const en = (key: MessageKey, vars?: Record<string, string | number>) => translate('en', key, vars);
const bytes = (text: string) => new TextEncoder().encode(text).length;

function card(request: FileApprovalRequest) {
  return render(<FileApprovalCard request={request} active onDecide={vi.fn()} t={en} />);
}

describe('R7x: every card field is unambiguous', () => {
  it('a new file: hidden characters marked, a literal mark escaped, no false truncation note', () => {
    const content = `ok${RLO} and <U+202E>${TAG_A}`;
    card({ action: 'project_write', path: `notes/a${VS16}.md`, created: true, content, bytes: bytes(content), mods: false, agentInstructions: false });
    expect(screen.getByRole('heading').textContent).toContain('a<U+FE0F>.md');
    const shown = screen.getByLabelText('New file content').textContent!;
    expect(shown).toBe('ok<U+202E> and <U+003C>U+202E><U+E0041>');
    expect(shown).not.toContain(en('approve.write.cut'));
  });

  it('two different files never show the same card', () => {
    const a = `allow = "admin<U+200B>"\ndeny = "admin${ZWSP}"\n`;
    const b = `allow = "admin${ZWSP}"\ndeny = "admin<U+200B>"\n`;
    const shown = (content: string) => {
      const { unmount } = card({ action: 'project_write', path: 'notes/a.md', created: true, content, bytes: bytes(content), mods: false, agentInstructions: false });
      const text = screen.getByLabelText('New file content').textContent;
      unmount();
      return text;
    };
    expect(shown(a)).not.toBe(shown(b));
  });

  it('a diff marks a literal mark and a real character differently', () => {
    const { container } = card({ action: 'project_write', path: 'notes/a.md', created: false, diff: `- x<U+200B>\n+ x${ZWSP}`, bytes: 4, mods: false, agentInstructions: false });
    expect(container.querySelector('.gcp-approval-diff')!.textContent).toBe('- x<U+003C>U+200B>\n+ x<U+200B>\n');
  });

  it('a save card shows hidden characters in the name, the tab and the replaced graph', () => {
    const { unmount } = card({ action: 'save_graph', name: `mnist${RLO}`, inPlace: false, overwrites: null, tab: 't' });
    expect(screen.getByRole('heading').textContent).toContain('mnist<U+202E>');
    unmount();
    card({ action: 'save_graph', name: 'n', inPlace: false, overwrites: `old${ZWSP}`, tab: `tab${TAG_A}` });
    const group = screen.getByRole('group');
    expect(screen.getByRole('heading').textContent).toContain('old<U+200B>');
    expect(group.textContent).toContain('tab<U+E0041>');
    expect(group.textContent).not.toMatch(new RegExp(`[${RLO}${ZWSP}]`));
  });

  it('a data read shows hidden characters in the path', () => {
    card({ action: 'data_read', path: `data/x${RLO}vsc.txt`, size: 1, provider: 'openai' });
    expect(screen.getByRole('heading').textContent).toContain('data/x<U+202E>vsc.txt');
  });
});

const settings = { provider: 'openai' as const, models: { openai: 'test-model' }, apiKeys: { openai: 'test-only' }, customBaseUrl: '' };

function chat() {
  const api = {
    apiVersion: 1,
    graph: { getGraph: () => ({ nodes: [], edges: [] }), getNodeDefinitions: () => [], applyOperations: vi.fn(), onGraphChanged: () => () => {} },
    http: { fetch: vi.fn() },
    storage: { get: () => null, set: vi.fn(), remove: vi.fn() },
  } as unknown as CodefyUIPluginAPI;
  function Harness() {
    const [conversation, update] = React.useState(() => newConversation('openai', 'test-model'));
    return <ChatView api={api} settings={settings} codexLoggedIn={false} conversation={conversation}
      onConversationChange={update} onOpenSettings={vi.fn()} onOpenHistory={vi.fn()} agentContext={null} />;
  }
  render(<Harness />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Message input' }), { target: { value: 'go' } });
  fireEvent.click(screen.getByRole('button', { name: /send message/i }));
}

describe('R7x: commit and target lines', () => {
  it('a commit card shows hidden characters in the message, paths and statuses, and keeps the message lines', async () => {
    (runTurn as ReturnType<typeof vi.fn>).mockImplementation(async (opts: RunTurnOpts) => {
      await opts.callbacks.onProjectCommitApproval!({ message: `Fix${RLO}\n\nBody <U+200B>${ZWSP}`, files: [{ path: `src/a${ZWSP}.py`, status: `modified${TAG_A}` }] });
      opts.callbacks.onTurnsCommitted([]);
      opts.callbacks.onFinished();
    });
    chat();
    const group = await screen.findByRole('group', { name: /commit/i });
    const message = group.querySelector('.gcp-approval-message')!;
    expect(message.textContent).toBe('Fix<U+202E>\n\nBody <U+003C>U+200B><U+200B>');
    const files = within(group).getByRole('list');
    expect(files.textContent).toContain('src/a<U+200B>.py');
    expect(files.textContent).toContain('modified<U+E0041>');
  });

  it('a run card shows hidden characters in the tab and graph names', async () => {
    (runTurn as ReturnType<typeof vi.fn>).mockImplementation(async (opts: RunTurnOpts) => {
      await opts.callbacks.onRunApproval!({ reason: 'r', nodeCount: 1, edgeCount: 0, device: 'cpu', timeoutMinutes: 1, nodeTypes: [], target: { tab: `tab${RLO}`, graph: `g${ZWSP}`, openedThisTurn: false } } as never);
      opts.callbacks.onTurnsCommitted([]);
      opts.callbacks.onFinished();
    });
    chat();
    const group = await screen.findByRole('group', { name: /run/i });
    await waitFor(() => expect(group.querySelector('.gcp-approval-target')!.textContent).toContain('tab<U+202E>'));
    expect(group.querySelector('.gcp-approval-target')!.textContent).toContain('g<U+200B>');
  });
});

describe('R7x: links cannot hide or reverse their destination', () => {
  const host = (container: HTMLElement) => container.querySelector('.gcp-md-linkhost');

  it('a bidi override in a label is shown, and the label and host are isolated', () => {
    const { container } = render(<Markdown text={`[Docs${RLO}](https://gro.evil.com)`} />);
    const link = screen.getByRole('link');
    expect(link.textContent).toBe('Docs<U+202E>');
    expect(link.querySelector('bdi')).not.toBeNull();
    expect(host(container)!.tagName).toBe('BDI');
    expect(host(container)!.getAttribute('dir')).toBe('ltr');
    expect(host(container)!.textContent).toBe(' (gro.evil.com)');
  });

  it('a label that is the URL with a user name shows the real host and drops the user name', () => {
    const { container } = render(<Markdown text={'[https://good.example@evil.example](https://good.example@evil.example)'} />);
    expect(host(container)!.textContent).toBe(' (evil.example)');
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://evil.example/');
  });

  it('a non-ASCII host is shown as punycode even when the label is the URL', () => {
    const { container } = render(<Markdown text={'[https://еxample.com/](https://еxample.com/)'} />);
    expect(host(container)!.textContent).toBe(' (xn--xample-2of.com)');
  });

  it('a label that is the URL with a query still shows the host', () => {
    const { container } = render(<Markdown text={'[https://example.com/?q=secret](https://example.com/?q=secret)'} />);
    expect(host(container)!.textContent).toBe(' (example.com)');
  });

  it('a label that is exactly the origin and path does not repeat the host', () => {
    const { container } = render(<Markdown text={'[https://example.com/a](https://example.com/a) and [https://example.com](https://example.com)'} />);
    expect(host(container)).toBeNull();
  });

  it('a URL that does not parse stays inert text; images still never load', () => {
    const { container } = render(<Markdown text={'[x](https://%) ![c](https://a.example/x.png)'} />);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(container.textContent).toContain('[x](https://%)');
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('R7x: starters name only the built-in skill', () => {
  const skill = (name: string, source: string) => ({ id: `${source}/${name}`, name, description: name, source });

  it('a project, user or plugin skill of a built-in name is never named', () => {
    for (const source of ['project', 'user', 'plugin:x', 'extra']) {
      const starters = learnStarters([skill('tutor', source), skill('explain-graph', source), skill('debug-with-me', source)], en);
      expect(starters.some((s) => /skill/.test(s.prompt))).toBe(false);
    }
  });

  it('the built-in one is named', () => {
    const starters = learnStarters([skill('tutor', 'builtin')], en);
    expect(starters[1].prompt).toMatch(/Use the tutor skill\.$/);
  });
});
