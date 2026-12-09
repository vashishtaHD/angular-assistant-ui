// Original specs for the demo's offline mode (no upstream test exists).
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { ChatAppComponent } from '../chat/chat-app.component';
import { mountDemo, type DemoHarness } from '../chat/demo-harness';
import { RUNTIME_CONFIG } from '../runtime-config';
import { installOfflineMastra, offlineWeather, respondOffline } from './offline-mastra';

let app: DemoHarness<ChatAppComponent> | undefined;
let consoleError: MockInstance<typeof console.error>;

describe('offline demo (scripted Mastra replies in the browser)', () => {
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error');
  });

  afterEach(() => {
    app?.destroy();
    app = undefined;
    consoleError.mockRestore();
  });

  it('explains itself and lists what to try for any other prompt', async () => {
    app = await mountDemo(ChatAppComponent, { respond: respondOffline });
    await app.send('hello');
    await app.waitFor(() => {
      expect(app!.root.textContent).toContain('offline demo');
      expect(app!.root.textContent).toContain('Book a meeting tomorrow at 3pm');
    }, 8000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('answers a weather question with the custom weather card', async () => {
    app = await mountDemo(ChatAppComponent, { respond: respondOffline });
    await app.send("What's the weather in Tokyo?");
    const weather = offlineWeather('Tokyo');
    await app.waitFor(() => {
      const card = app!.root.querySelector('[data-testid="weather-card"]');
      expect(card?.textContent).toContain('Tokyo');
      expect(card?.textContent).toContain(`${weather.temperatureC}`);
      expect(app!.root.textContent).toContain('right now.');
    }, 8000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('books a meeting after approval, and not after a denial', async () => {
    app = await mountDemo(ChatAppComponent, { respond: respondOffline });
    const { root, waitFor, send, button } = app;

    await send('Book a meeting tomorrow at 3pm');
    await waitFor(() => expect(button('Approve')).toBeDefined(), 8000);
    button('Approve')!.click();
    await waitFor(() => expect(root.textContent).toContain('is booked for'), 8000);

    await send('Book another meeting');
    await waitFor(() => expect(button('Deny')).toBeDefined(), 8000);
    button('Deny')!.click();
    await waitFor(() => expect(root.textContent).toContain("I didn't book it"), 8000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('asks the user a question and uses the answer', async () => {
    app = await mountDemo(ChatAppComponent, { respond: respondOffline });
    const { root, waitFor, send, button } = app;

    await send('Help me plan a trip');
    let form: HTMLElement | null = null;
    await waitFor(() => {
      form = root.querySelector<HTMLElement>('[data-slot="aui_tool-fallback-ask-user"]');
      expect(form?.textContent).toContain('What kind of trip');
    }, 8000);
    form!.querySelector<HTMLInputElement>('input[value="Beach"]')!.click();
    await waitFor(() => expect(button('Submit', form!)?.disabled).toBe(false));
    button('Submit', form!)!.click();
    await waitFor(() => expect(root.textContent).toContain('Beach it is.'), 8000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('streams reasoning and a highlighted code block for a code request', async () => {
    app = await mountDemo(ChatAppComponent, { respond: respondOffline });
    await app.send('Write a TypeScript debounce function');
    await app.waitFor(() => {
      expect(app!.root.querySelector('pre.shiki')?.textContent).toContain('clearTimeout(timer)');
      expect(app!.root.textContent).toContain('autosave');
    }, 10000);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('shows the offline badge and the seeded threads when the config is offline', async () => {
    const realFetch = globalThis.fetch;
    try {
      const baseUrl = 'https://offline-spec.test';
      installOfflineMastra(baseUrl, 'chatAgent');
      app = await mountDemo(ChatAppComponent, {
        providers: [
          {
            provide: RUNTIME_CONFIG,
            useValue: { mastraUrl: baseUrl, agentId: 'chatAgent', offline: true },
          },
        ],
      });
      await app.waitFor(() => {
        expect(app!.root.textContent).toContain('Offline demo');
        expect(app!.root.textContent).toContain('Angular signals in one paragraph');
        expect(app!.root.textContent).toContain('Weather in Lisbon');
      }, 8000);
    } finally {
      app?.destroy();
      app = undefined;
      globalThis.fetch = realFetch;
    }
  });
});
