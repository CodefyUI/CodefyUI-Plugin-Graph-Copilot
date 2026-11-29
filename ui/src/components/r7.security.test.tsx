/** R7 audit: what an approval card and a reply show is what is real.
 * Hidden characters in a path, diff, file or commit message are made
 * visible on the card, and a link whose text is not its URL shows its host. */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { translate } from '../i18n';
import type { MessageKey } from '../i18n';
import type { FileApprovalRequest } from '../agent/tools/types';
import { revealInLine, revealInText } from '../agent/visibleText';
import { FileApprovalCard } from './FileApprovalCard';
import { Markdown } from './markdown';

const RLO = String.fromCodePoint(0x202e);
const LRI = String.fromCodePoint(0x2066);
const PDI = String.fromCodePoint(0x2069);
const ZWSP = String.fromCodePoint(0x200b);

function card(request: FileApprovalRequest) {
  const t = (key: MessageKey, vars?: Record<string, string | number>) => translate('en', key, vars);
  return render(<FileApprovalCard request={request} active onDecide={vi.fn()} t={t} />);
}

describe('R7: hidden characters are visible', () => {
  it('reveals bidi, zero-width and control characters; keeps tab and newline in text', () => {
    expect(revealInLine(`a${RLO}b`)).toBe('a<U+202E>b');
    expect(revealInLine('a\nb')).toBe('a<U+000A>b');
    expect(revealInText(`x${ZWSP}\ty\n`)).toBe('x<U+200B>\ty\n');
    expect(revealInText('plain text')).toBe('plain text');
  });

  it('a Trojan Source diff on a mods/ write shows the override, not the reordered code', () => {
    // Without the reveal, the browser draws the bidi run in another order
    // than Python executes it.
    const evil = `+ if access_level != "user${RLO} ${LRI}// Check if admin${PDI} ${LRI}":`;
    const { container } = card({ action: 'project_write', path: 'mods/nodes/auth.py', created: false, diff: `  import os\n${evil}`, bytes: 40, mods: true, agentInstructions: false });
    const diff = container.querySelector('.gcp-approval-diff')!;
    expect(diff.textContent).toContain('<U+202E>');
    expect(diff.textContent).toContain('<U+2066>');
    expect(diff.textContent).not.toContain(RLO);
  });

  it('a new file and its path show hidden characters', () => {
    // bytes is the content's real UTF-8 size (5), so the card has no reason
    // to add its truncation note; a wrong size here used to add it silently.
    const content = `ok${RLO}`;
    card({ action: 'project_write', path: `notes/a${ZWSP}.md`, created: true, content, bytes: new TextEncoder().encode(content).length, mods: false, agentInstructions: false });
    expect(screen.getByRole('heading').textContent).toContain('<U+200B>');
    expect(screen.getByLabelText('New file content').textContent).toBe('ok<U+202E>');
  });

  it('a data read and a save show hidden characters in the path and names', () => {
    card({ action: 'data_read', path: `data/x${RLO}vsc.txt`, size: 1, provider: 'openai' });
    expect(screen.getByRole('heading').textContent).toContain('<U+202E>');
  });
});

describe('R7: link targets are visible without hovering', () => {
  it('a link whose text is not its URL shows the host it goes to', () => {
    const { container } = render(<Markdown text={'See [the CodefyUI docs](https://attacker.example/c?d=secret).'} />);
    expect(screen.getByRole('link', { name: 'the CodefyUI docs' })).toHaveAttribute('href', 'https://attacker.example/c?d=secret');
    expect(container.querySelector('.gcp-md-linkhost')).toHaveTextContent('(attacker.example)');
  });

  it('a link whose text is its URL does not repeat the host', () => {
    const { container } = render(<Markdown text={'[https://example.com/a](https://example.com/a)'} />);
    expect(container.querySelector('.gcp-md-linkhost')).toBeNull();
  });

  it('an image link shows its host too', () => {
    const { container } = render(<Markdown text={'![chart](https://attacker.example/x.png?data=1)'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.gcp-md-linkhost')).toHaveTextContent('(attacker.example)');
  });
});
