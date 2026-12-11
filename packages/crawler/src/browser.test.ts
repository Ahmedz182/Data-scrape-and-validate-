import { expect, it, vi } from 'vitest';
import { escalatePage } from './browser.js';
const url = 'https://example.com/';
const policy = { allowedOrigins: [url], timeoutMs: 1000, maxBytes: 1000 };
it('escalates sparse application shells only', async () => {
  const render = vi.fn(async () => ({
    url,
    html: '<main>Camp details</main>'
  }));
  const renderer = { render };
  expect(
    (
      await escalatePage(
        { url, html: '<main>Camp details</main>' },
        renderer,
        policy
      )
    ).rendered
  ).toBe(false);
  expect(
    (
      await escalatePage(
        { url, html: '<title>Access denied</title>' },
        renderer,
        policy
      )
    ).classification.kind
  ).toBe('blocked');
  expect(render).not.toHaveBeenCalled();
  expect(
    (
      await escalatePage(
        { url, html: '<div id="root"></div><script src="/app.js"></script>' },
        renderer,
        policy
      )
    ).rendered
  ).toBe(true);
  expect(render).toHaveBeenCalledTimes(1);
});

it('propagates cancellation to a running renderer', async () => {
  const controller = new AbortController();
  let started = false;
  const render = async (_url: string, options: { signal: AbortSignal }) => {
    started = true;
    return new Promise<never>((_resolve, reject) => {
      options.signal.addEventListener(
        'abort',
        () => reject(new Error('cancelled')),
        { once: true }
      );
    });
  };
  const task = escalatePage(
    { url, html: '<div id="root"></div><script src="/app.js"></script>' },
    { render },
    { ...policy, signal: controller.signal }
  );
  expect(started).toBe(true);
  controller.abort();
  await expect(task).rejects.toThrow('cancelled');
});
