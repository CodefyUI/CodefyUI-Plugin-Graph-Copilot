/** R7 cross-review: a right-to-left override in a link label cannot reverse
 * how the destination host is drawn. jsdom has no layout, so this measures
 * where Chromium actually draws each character of the host. */
import { expect, test } from '@playwright/test';
import { openCopilot, readyPreview, send } from './fixtures';

test('a bidi override in a link label does not reverse the host on screen', async ({ page }) => {
  await readyPreview(page, 'scenario=r7-bidi-link');
  await openCopilot(page);
  await send(page, 'Where are the docs?');
  const host = page.locator('.gcp-md-linkhost').last();
  await expect(host).toHaveText(' (gro.evil.com)');
  // Characters sorted by their drawn x position read the host left to right.
  const drawn = await host.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const chars: Array<{ char: string; x: number }> = [];
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      for (let index = 0; index < node.data.length; index += 1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        chars.push({ char: node.data[index], x: range.getBoundingClientRect().left });
      }
    }
    return chars.sort((a, b) => a.x - b.x).map((item) => item.char).join('').trim();
  });
  expect(drawn).toBe('(gro.evil.com)');
  await expect(page.getByRole('link', { name: 'Docs<U+202E>' })).toHaveAttribute('href', 'https://gro.evil.com/');
});
