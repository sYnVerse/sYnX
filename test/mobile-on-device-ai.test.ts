import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const platform = { OS: 'android' as string };
  const updates = { channel: 'preview' as string | null };
  const getAvailabilityAsync = vi.fn(async () => ({
    status: 'available',
    capabilities: {
      provider: 'gemini-nano',
      model: 'gemini-nano-v2',
      execution: 'on-device',
      constrainedOutput: 'supported',
      runtimeToolDeclarations: 'supported',
      images: 'unknown',
      contextTokens: 4096,
    },
  }));
  const generateAsync = vi.fn();
  const summarizeAsync = vi.fn();

  const schemaHelpers = {
    string: (def?: Record<string, unknown>) => ({ type: 'string' as const, ...(def ?? {}) }),
    number: (def?: Record<string, unknown>) => ({ type: 'number' as const, ...(def ?? {}) }),
    integer: (def?: Record<string, unknown>) => ({ type: 'integer' as const, ...(def ?? {}) }),
    boolean: (def?: Record<string, unknown>) => ({ type: 'boolean' as const, ...(def ?? {}) }),
    enum: (values: readonly [string, ...string[]], def?: Record<string, unknown>) => ({
      type: 'string' as const,
      enum: values,
      ...(def ?? {}),
    }),
    array: (items: unknown, def?: Record<string, unknown>) => ({
      type: 'array' as const,
      items,
      ...(def ?? {}),
    }),
    object: (properties: Record<string, unknown>, def?: Record<string, unknown>) => ({
      type: 'object' as const,
      properties,
      required: Object.keys(properties),
      additionalProperties: false as const,
      ...(def ?? {}),
    }),
    optional: (definition: unknown) => definition,
  };

  return {
    storage,
    platform,
    updates,
    asyncStorageMod: {
      default: {
        getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
        setItem: vi.fn(async (k: string, v: string) => {
          storage.set(k, v);
        }),
      },
    },
    reactNativeMod: { Platform: platform },
    updatesMod: updates,
    expoAiMod: {
      getAvailabilityAsync,
      generateAsync,
      summarizeAsync,
      schema: schemaHelpers,
    },
  };
});

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorageMod);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorageMod);
vi.mock('react-native', () => mocks.reactNativeMod);
vi.mock('../node_modules/react-native', () => mocks.reactNativeMod);
vi.mock('expo-updates', () => mocks.updatesMod);
vi.mock('../node_modules/expo-updates', () => mocks.updatesMod);
vi.mock('expo-ai', () => mocks.expoAiMod);
vi.mock('../node_modules/expo-ai', () => mocks.expoAiMod);

import {
  breakdownTaskIntoSubtasks,
  classifyOnDeviceAiError,
  extractTasksFromImage,
  getOnDeviceAiAvailability,
  isLocalImageUri,
  parseTaskCaptureWithOnDeviceAi,
  suggestListForTask,
  summarizeBacklogDigest,
  summarizeTaskNotes,
  type OnDeviceAiAdapter,
} from '../mobile/src/services/onDeviceAi';
import {
  resolveDefaultOnDeviceAiEnabled,
  resetOnDeviceAiPreferencesForTest,
  setOnDeviceAiEnabled,
} from '../mobile/src/services/onDeviceAiPreferences';
import { scrubBreadcrumb, scrubEvent } from '../shared/sentry-scrub';

const LISTS = [
  { id: 'list-groceries', name: 'Groceries' },
  { id: 'list-work', name: 'Work' },
  { id: 'list-home', name: 'Home' },
];

function createAdapter(overrides: Partial<OnDeviceAiAdapter> = {}): OnDeviceAiAdapter {
  return {
    getAvailability: vi.fn(async () => ({
      status: 'available' as const,
      capabilities: {
        provider: 'gemini-nano',
        model: 'gemini-nano-v2',
        execution: 'on-device' as const,
        constrainedOutput: 'supported' as const,
        runtimeToolDeclarations: 'supported' as const,
        images: 'unknown' as const,
        contextTokens: 4096,
      },
    })),
    generate: vi.fn(async () => ({
      value: {},
      provider: 'gemini-nano',
    })),
    summarize: vi.fn(async () => ({
      value: 'Short local summary.',
      provider: 'gemini-nano',
    })),
    ...overrides,
  };
}

describe('on-device AI preferences', () => {
  beforeEach(() => {
    mocks.storage.clear();
    resetOnDeviceAiPreferencesForTest(true);
  });

  it('defaults ON for preview or dev builds and OFF for production builds', () => {
    expect(resolveDefaultOnDeviceAiEnabled('preview', false)).toBe(true);
    expect(resolveDefaultOnDeviceAiEnabled('production', true)).toBe(true);
    expect(resolveDefaultOnDeviceAiEnabled('production', false)).toBe(false);
    expect(resolveDefaultOnDeviceAiEnabled(null, false)).toBe(false);
  });

  it('respects explicit user disable toggle', async () => {
    await setOnDeviceAiEnabled(false);
    const adapter = createAdapter();
    const res = await breakdownTaskIntoSubtasks('Plan trip', undefined, { adapter });
    expect(res).toEqual({ ok: false, code: 'disabled' });
    expect(adapter.generate).not.toHaveBeenCalled();
  });
});

describe('on-device AI availability and fallback', () => {
  beforeEach(() => {
    mocks.storage.clear();
    resetOnDeviceAiPreferencesForTest(true);
  });

  it('reports unavailable on web without invoking native module', async () => {
    const adapter = createAdapter();
    const res = await getOnDeviceAiAvailability({ adapter, platformOs: 'web' });
    expect(res.supported).toBe(false);
    expect(res.ready).toBe(false);
    expect(adapter.getAvailability).not.toHaveBeenCalled();
  });

  it('maps downloadable/not-ready status without throwing', async () => {
    const adapter = createAdapter({
      getAvailability: vi.fn(async () => ({ status: 'downloadable' as const, progress: 0.2 })),
    });
    const avail = await getOnDeviceAiAvailability({ adapter, platformOs: 'android' });
    expect(avail.supported).toBe(true);
    expect(avail.ready).toBe(false);
    expect(avail.status).toBe('downloadable');

    const res = await breakdownTaskIntoSubtasks('Taxes', null, { adapter, platformOs: 'android' });
    expect(res).toEqual({ ok: false, code: 'not_ready' });
  });

  it('classifies expo-ai native errors without leaking raw text', () => {
    expect(classifyOnDeviceAiError({ code: 'ERR_APP_BACKGROUND', message: 'secret task' })).toBe(
      'backgrounded',
    );
    expect(classifyOnDeviceAiError({ code: 'ERR_UNSUPPORTED_FEATURE', message: 'prompt' })).toBe(
      'unsupported_feature',
    );
    expect(classifyOnDeviceAiError({ code: 'ERR_VALIDATION_FAILED', message: 'bad json' })).toBe(
      'invalid_output',
    );
    expect(classifyOnDeviceAiError(new Error('sensitive user task content'))).toBe('failed');
  });
});

describe('on-device AI structured flows', () => {
  beforeEach(() => {
    mocks.storage.clear();
    resetOnDeviceAiPreferencesForTest(true);
  });

  it('parses natural-language capture alongside chrono-node dates and validates list matching', async () => {
    const adapter = createAdapter({
      generate: vi.fn(async () => ({
        value: {
          title: 'Buy milk and eggs',
          subtasks: ['Check expiration dates', 'Buy milk and eggs', 'check expiration dates'],
          priority: 'high',
          suggestedListName: 'groceries',
          reminderIntent: 'tomorrow at 5pm',
        },
        provider: 'gemini-nano',
      })),
    });

    const res = await parseTaskCaptureWithOnDeviceAi(
      'Buy milk and eggs tomorrow at 5pm for 30 min',
      LISTS,
      { adapter, platformOs: 'android', now: new Date('2027-01-02T09:00:00Z') },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(`Expected ok result, got ${res.code}`);
    expect(res.value.title).toBe('Buy milk and eggs');
    expect(res.value.priority).toBe('high');
    expect(res.value.suggestedListId).toBe('list-groceries');
    expect(res.value.suggestedListName).toBe('Groceries');
    expect(res.value.subtasks).toEqual(['Check expiration dates', 'Buy milk and eggs']);
    expect(res.value.reminderAt).not.toBeNull();
    expect(res.value.durationMinutes).toBe(30);
  });

  it('breaks a task into deduplicated subtasks', async () => {
    const adapter = createAdapter({
      generate: vi.fn(async () => ({
        value: { subtasks: [' Book venue ', 'Send invites', 'book venue', '  '] },
        provider: 'gemini-nano',
      })),
    });

    const res = await breakdownTaskIntoSubtasks('Organize offsite', 'Team of 12', {
      adapter,
      platformOs: 'android',
    });
    expect(res).toEqual({
      ok: true,
      provider: 'gemini-nano',
      value: ['Book venue', 'Send invites'],
    });
  });

  it('enforces local-only image URIs for photo-to-tasks scanning', async () => {
    expect(isLocalImageUri('file:///cache/board.jpg')).toBe(true);
    expect(isLocalImageUri('content://media/external/images/42')).toBe(true);
    expect(isLocalImageUri('https://example.com/photo.jpg')).toBe(false);
    expect(isLocalImageUri('data:image/png;base64,AAAA')).toBe(false);

    const adapter = createAdapter();
    const remoteRes = await extractTasksFromImage('https://example.com/photo.jpg', LISTS, {
      adapter,
      platformOs: 'android',
    });
    expect(remoteRes).toEqual({ ok: false, code: 'invalid_input' });
    expect(adapter.generate).not.toHaveBeenCalled();

    const localAdapter = createAdapter({
      generate: vi.fn(async () => ({
        value: {
          tasks: [
            {
              title: 'Pick up prescriptions',
              notes: 'Pharmacy',
              priority: 'high',
              suggestedListName: 'Home',
            },
          ],
        },
        provider: 'gemini-nano',
      })),
    });
    const localRes = await extractTasksFromImage('content://media/external/images/42', LISTS, {
      adapter: localAdapter,
      platformOs: 'android',
    });
    expect(localRes.ok).toBe(true);
    if (!localRes.ok) throw new Error(`Expected ok result, got ${localRes.code}`);
    expect(localRes.value).toEqual([
      {
        title: 'Pick up prescriptions',
        notes: 'Pharmacy',
        priority: 'high',
        suggestedListId: 'list-home',
        suggestedListName: 'Home',
      },
    ]);
  });

  it('returns null when smart list routing invents a non-existent list', async () => {
    const adapter = createAdapter({
      generate: vi.fn(async () => ({
        value: { listName: 'Hallucinated List', reason: 'Nope' },
        provider: 'gemini-nano',
      })),
    });
    const res = await suggestListForTask('Fix sink leak', LISTS, undefined, {
      adapter,
      platformOs: 'android',
    });
    expect(res).toEqual({ ok: true, provider: 'gemini-nano', value: null });
  });

  it('summarizes long task notes and Today/Overdue backlog digests locally', async () => {
    const adapter = createAdapter();
    const longNote = 'A'.repeat(150);
    const noteRes = await summarizeTaskNotes(longNote, { adapter, platformOs: 'android' });
    expect(noteRes).toEqual({ ok: true, provider: 'gemini-nano', value: 'Short local summary.' });

    const shortNoteRes = await summarizeTaskNotes('Too short', { adapter, platformOs: 'android' });
    expect(shortNoteRes).toEqual({ ok: false, code: 'invalid_input' });

    const digestRes = await summarizeBacklogDigest(
      {
        overdueTasks: [{ text: 'Submit invoice', priority: 'high' }],
        todayTasks: [{ text: 'Walk dog' }],
      },
      { adapter, platformOs: 'android' },
    );
    expect(digestRes).toEqual({ ok: true, provider: 'gemini-nano', value: 'Short local summary.' });
  });
});

describe('on-device AI Sentry zero-leakage scrubbing', () => {
  it('redacts prompt, transcript, imageUri, and model output fields from Sentry events and breadcrumbs', () => {
    const event = scrubEvent({
      extra: {
        prompt: 'secret user prompt',
        transcript: 'voice task secret',
        imageUri: 'file:///private/receipt.jpg',
        modelOutput: 'parsed private tasks',
        aiInput: 'sensitive input',
        aiOutput: 'sensitive output',
        safeFlag: true,
      },
    });
    expect(event.extra).toEqual({
      prompt: '[Filtered]',
      transcript: '[Filtered]',
      imageUri: '[Filtered]',
      modelOutput: '[Filtered]',
      aiInput: '[Filtered]',
      aiOutput: '[Filtered]',
      safeFlag: true,
    });

    const crumb = scrubBreadcrumb({
      message: 'ai_action',
      data: {
        prompt: 'secret',
        transcript: 'voice',
        imageUri: 'file:///x.jpg',
        modelOutput: 'result',
        status: 'ok',
      },
    });
    expect(crumb?.data).toEqual({
      prompt: '[Filtered]',
      transcript: '[Filtered]',
      imageUri: '[Filtered]',
      modelOutput: '[Filtered]',
      status: 'ok',
    });
  });
});
