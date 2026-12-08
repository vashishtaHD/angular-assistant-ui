// Original angular-assistant-ui demo code (no upstream counterpart; no code copied).
import type { UIMessage, UIMessageChunk } from 'ai';
import {
  askUserAnswerOf,
  createMockMastraServer,
  toolApprovalOf,
  turnToolCallId,
  type MockMastraChatTurn,
  type MockMastraReply,
  type MockMastraServer,
} from 'angular-assistant-ui/testing';

/** Delay between streamed chunks, in ms: fast enough to read, slow enough to see it stream. */
const CHUNK_DELAY_MS = 28;

const textOf = (message: UIMessage | undefined) =>
  (message?.parts ?? [])
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();

const lastUserText = (messages: readonly UIMessage[]) =>
  textOf([...messages].reverse().find((message) => message.role === 'user'));

/** Splits text into word-sized deltas (whitespace kept), so it streams like a model. */
const deltas = (text: string) => text.match(/\s*\S+/g) ?? [text];

let ids = 0;
const nextId = (prefix: string) => `${prefix}-${++ids}`;

/** One text part, streamed word by word. */
const textChunks = (text: string): UIMessageChunk[] => {
  const id = nextId('text');
  return [
    { type: 'text-start', id },
    ...deltas(text).map((delta): UIMessageChunk => ({ type: 'text-delta', id, delta })),
    { type: 'text-end', id },
  ];
};

/** One reasoning part, streamed word by word. */
const reasoningChunks = (text: string): UIMessageChunk[] => {
  const id = nextId('reasoning');
  return [
    { type: 'reasoning-start', id },
    ...deltas(text).map((delta): UIMessageChunk => ({ type: 'reasoning-delta', id, delta })),
    { type: 'reasoning-end', id },
  ];
};

/** A tool call whose arguments stream in, as a model writes them. */
const toolInputChunks = (
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
  providerExecuted?: boolean,
): UIMessageChunk[] => {
  const json = JSON.stringify(input);
  const pieces = json.match(/.{1,6}/g) ?? [json];
  return [
    {
      type: 'tool-input-start',
      toolCallId,
      toolName,
      ...(providerExecuted && { providerExecuted }),
    },
    ...pieces.map((inputTextDelta): UIMessageChunk => ({
      type: 'tool-input-delta',
      toolCallId,
      inputTextDelta,
    })),
    {
      type: 'tool-input-available',
      toolCallId,
      toolName,
      input,
      ...(providerExecuted && { providerExecuted }),
    },
  ];
};

const reply = (chunks: UIMessageChunk[]): MockMastraReply => ({ chunks, delayMs: CHUNK_DELAY_MS });

/** A text-only answer in one step. */
const textReply = (text: string, reasoning?: string): MockMastraReply =>
  reply([
    { type: 'start-step' },
    ...(reasoning ? reasoningChunks(reasoning) : []),
    ...textChunks(text),
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]);

const CITIES = ['Paris', 'London', 'Tokyo', 'New York', 'Rome', 'Berlin', 'Sydney', 'Lisbon'];
const CONDITIONS = ['Sunny', 'Partly cloudy', 'Light rain', 'Clear', 'Overcast'];

/** Made-up but stable weather for a city (the offline demo has no weather service). */
export function offlineWeather(city: string) {
  const seed = [...city].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return {
    city,
    temperatureC: 8 + (seed % 20),
    condition: CONDITIONS[seed % CONDITIONS.length]!,
  };
}

const weatherReply = (prompt: string, toolCallId: string): MockMastraReply => {
  const city = CITIES.find((name) => prompt.toLowerCase().includes(name.toLowerCase())) ?? 'Paris';
  const weather = offlineWeather(city);
  return reply([
    { type: 'start-step' },
    ...toolInputChunks(toolCallId, 'getWeather', { city }, true),
    { type: 'tool-output-available', toolCallId, output: weather, providerExecuted: true },
    { type: 'finish-step' },
    { type: 'start-step' },
    ...textChunks(
      `It's **${weather.temperatureC}°C** and ${weather.condition.toLowerCase()} in ${city} right now.`,
    ),
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]);
};

const MEETING = { title: 'Team sync', when: 'Tomorrow at 3pm' };

const meetingReply = (turn: MockMastraChatTurn, toolCallId: string): MockMastraReply => {
  const approval = toolApprovalOf(turn.stored, toolCallId);
  if (!approval) {
    return reply([
      { type: 'start-step' },
      ...toolInputChunks(toolCallId, 'bookMeeting', MEETING),
      { type: 'tool-approval-request', approvalId: `offline::${toolCallId}`, toolCallId },
    ]);
  }
  if (!approval.approved) {
    return reply([
      { type: 'tool-output-denied', toolCallId },
      { type: 'finish-step' },
      { type: 'start-step' },
      ...textChunks("No problem, I didn't book it."),
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ]);
  }
  return reply([
    { type: 'tool-output-available', toolCallId, output: { confirmed: true, ...MEETING } },
    { type: 'finish-step' },
    { type: 'start-step' },
    ...textChunks(`Done. **${MEETING.title}** is booked for ${MEETING.when.toLowerCase()}.`),
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]);
};

const askReply = (turn: MockMastraChatTurn, toolCallId: string): MockMastraReply => {
  const answer = askUserAnswerOf(turn.stored, toolCallId);
  if (answer === undefined) {
    return reply([
      { type: 'start-step' },
      ...toolInputChunks(toolCallId, 'askUser', {
        question: 'What kind of trip are you after?',
        options: ['City break', 'Beach', 'Mountains'],
      }),
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'tool-calls' },
    ]);
  }
  const choice = Array.isArray(answer) ? answer.join(', ') : String(answer);
  return textReply(`**${choice}** it is. A real agent would now plan the trip around that answer.`);
};

const CODE_ANSWER = `Here's a small, typed \`debounce\`:

\`\`\`ts
export function debounce<A extends unknown[]>(fn: (...args: A) => void, waitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}
\`\`\`

Each call resets the timer, so \`fn\` runs once, \`waitMs\` after the **last** call. Typical uses:

- search-as-you-type inputs
- window \`resize\` handlers
- autosave`;

const DEFAULT_ANSWER = `This is the **offline demo** of angular-assistant-ui: there is no model or server here. A mock Mastra server runs in your browser and streams scripted replies, so everything you see is the real Angular UI.

Try one of these:

- *What's the weather in Tokyo?* (a tool call rendered as a custom card)
- *Book a meeting tomorrow at 3pm* (approve or reject a tool call)
- *Help me plan a trip* (the agent asks you a question)
- *Write a TypeScript debounce function* (reasoning, markdown and highlighted code)

To chat with a real model, run the demo locally against the reference Mastra server.`;

/**
 * Picks the scripted reply for a chat turn from the last user message. It reads `turn.stored`, the
 * thread as the server holds it: a resubmit (after an approval or an answer) sends only the
 * assistant message.
 */
export function respondOffline(turn: MockMastraChatTurn): MockMastraReply {
  const prompt = lastUserText(turn.stored);
  const text = prompt.toLowerCase();
  if (/\b(book|meeting|schedule)\b/.test(text)) {
    return meetingReply(turn, turnToolCallId(turn.stored, 'book'));
  }
  if (/\b(weather|forecast|temperature)\b/.test(text)) {
    return weatherReply(prompt, turnToolCallId(turn.stored, 'weather'));
  }
  if (/\b(trip|travel|holiday|vacation|ask me)\b/.test(text)) {
    return askReply(turn, turnToolCallId(turn.stored, 'ask'));
  }
  if (/\b(code|function|typescript|debounce|javascript)\b/.test(text)) {
    return textReply(
      CODE_ANSWER,
      'The user wants a debounce helper. Keep it generic over the argument list, clear the pending timer on each call, and explain the trailing-edge behaviour briefly.',
    );
  }
  return textReply(DEFAULT_ANSWER);
}

const message = (id: string, role: 'user' | 'assistant', text: string): UIMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
});

/** Two earlier conversations, so the thread list and history loading have something to show. */
function seedThreads(server: MockMastraServer): void {
  const day = 24 * 60 * 60 * 1000;
  const at = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
  server.seedThread(
    {
      id: 'offline-signals',
      title: 'Angular signals in one paragraph',
      createdAt: at(2),
      updatedAt: at(2),
    },
    [
      message('seed-u1', 'user', 'Explain Angular signals in one paragraph.'),
      message(
        'seed-a1',
        'assistant',
        'A **signal** is a value that tells Angular when it changes. You read it by calling it (`count()`), change it with `set` or `update`, and derive new values with `computed`. Templates and `effect`s that read a signal re-run only when it changes, which is what makes zoneless change detection possible.',
      ),
    ],
  );
  server.seedThread(
    { id: 'offline-weather', title: 'Weather in Lisbon', createdAt: at(6), updatedAt: at(6) },
    [
      message('seed-u2', 'user', "What's the weather in Lisbon?"),
      message('seed-a2', 'assistant', "It's 21°C and clear in Lisbon right now."),
    ],
  );
}

/**
 * Installs an in-browser mock of the Mastra server at `baseUrl` (as `globalThis.fetch`, which
 * passes every other URL through), with scripted replies and two seeded threads. The offline demo
 * (`"offline": true` in `config.json`) runs on it, so it needs no model, key or server.
 */
export function installOfflineMastra(baseUrl: string, agentId: string): MockMastraServer {
  const server = createMockMastraServer({
    baseUrl,
    agents: [agentId],
    respond: respondOffline,
    titleDelayMs: 600,
  });
  seedThreads(server);
  server.install();
  return server;
}
