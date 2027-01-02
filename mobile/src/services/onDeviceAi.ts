import { Platform } from 'react-native';
import {
  getAvailabilityAsync,
  generateAsync,
  schema,
  summarizeAsync,
  type ModelAvailability,
  type ModelRequirements,
} from 'expo-ai';
import { parseQuickAdd } from '../shared/quick-add';
import { getOnDeviceAiEnabled, loadOnDeviceAiPreferences } from './onDeviceAiPreferences';

export type OnDeviceAiErrorCode =
  | 'unavailable'
  | 'not_ready'
  | 'disabled'
  | 'invalid_input'
  | 'invalid_output'
  | 'backgrounded'
  | 'unsupported_feature'
  | 'failed';

export type OnDeviceAiStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'not-ready'
  | 'unavailable';

export interface OnDeviceAiAvailability {
  status: OnDeviceAiStatus;
  supported: boolean;
  ready: boolean;
  provider: string | null;
  model: string | null;
  supportsStructuredOutput: boolean;
  supportsImages: boolean;
  reason?: string;
}

export type OnDeviceAiResult<T> =
  | { ok: true; value: T; provider: string | null }
  | { ok: false; code: OnDeviceAiErrorCode };

export interface AiListOption {
  id: string;
  name: string;
}

export type AiPriority = 'none' | 'low' | 'medium' | 'high';

export interface ParsedTaskCapture {
  title: string;
  subtasks: string[];
  priority: AiPriority;
  suggestedListId: string | null;
  suggestedListName: string | null;
  reminderIntent: string | null;
  reminderAt: number | null;
  durationMinutes: number | null;
}

export interface ScannedTaskCandidate {
  title: string;
  notes: string | null;
  priority: AiPriority;
  suggestedListId: string | null;
  suggestedListName: string | null;
}

export interface ListRoutingSuggestion {
  listId: string;
  listName: string;
  reason: string;
}

export interface BacklogDigestInput {
  todayTasks: readonly { text: string; priority?: string | null }[];
  overdueTasks: readonly { text: string; priority?: string | null }[];
}

export type OnDeviceAiGenerateFn = (
  input: string,
  options: Record<string, unknown>,
) => Promise<{ value: unknown; provider: string | null }>;

export type OnDeviceAiSummarizeFn = (
  input: string,
  options: Record<string, unknown>,
) => Promise<{ value: string; provider: string | null }>;

/**
 * Minimal injected adapter so unit tests can exercise availability,
 * fallback, schema parsing, and privacy guarantees cleanly.
 */
export interface OnDeviceAiAdapter {
  getAvailability: (requirements?: ModelRequirements) => Promise<ModelAvailability>;
  generate: OnDeviceAiGenerateFn;
  summarize: OnDeviceAiSummarizeFn;
}

export interface OnDeviceAiCallOptions {
  adapter?: OnDeviceAiAdapter;
  ignorePreference?: boolean;
  platformOs?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  now?: Date;
}

const DEFAULT_ADAPTER: OnDeviceAiAdapter = {
  getAvailability: getAvailabilityAsync,
  generate: (input, options) =>
    generateAsync(input, options as Parameters<typeof generateAsync>[1]),
  summarize: (input, options) =>
    summarizeAsync(input, options as Parameters<typeof summarizeAsync>[1]),
};

const MAX_INPUT_CHARS = 4000;
const MAX_SUBTASKS = 8;
const MAX_SCANNED_TASKS = 12;
const MAX_DIGEST_TASKS = 40;
const MIN_SUMMARY_CHARS = 120;
const DEFAULT_TIMEOUT_MS = 20_000;

const UNAVAILABLE_STATE: OnDeviceAiAvailability = {
  status: 'unavailable',
  supported: false,
  ready: false,
  provider: null,
  model: null,
  supportsStructuredOutput: false,
  supportsImages: false,
  reason: 'On-device AI is not available on this device.',
};

const TASK_CAPTURE_SCHEMA = schema.object({
  title: schema.string({ description: 'Concise action-oriented task title without date phrases' }),
  subtasks: schema.array(schema.string(), {
    description: 'Concrete subtasks mentioned or implied by the request',
    maxItems: MAX_SUBTASKS,
  }),
  priority: schema.enum(['none', 'low', 'medium', 'high'], {
    description: 'Task urgency inferred from the input',
  }),
  suggestedListName: schema.optional(
    schema.string({ description: 'Exact name of the best matching existing list, if any' }),
  ),
  reminderIntent: schema.optional(
    schema.string({
      description: 'Natural language date/time reminder phrase extracted from the input',
    }),
  ),
});

const SUBTASK_BREAKDOWN_SCHEMA = schema.object({
  subtasks: schema.array(schema.string(), {
    description: 'Short, actionable checklist steps to complete the task',
    minItems: 1,
    maxItems: MAX_SUBTASKS,
  }),
});

const IMAGE_TASKS_SCHEMA = schema.object({
  tasks: schema.array(
    schema.object({
      title: schema.string({ description: 'Short actionable task extracted from the image' }),
      notes: schema.optional(schema.string({ description: 'Extra detail or quantity if visible' })),
      priority: schema.enum(['none', 'low', 'medium', 'high']),
      suggestedListName: schema.optional(
        schema.string({ description: 'Exact name of the best matching existing list, if any' }),
      ),
    }),
    {
      description: 'Candidate tasks extracted from the local image',
      maxItems: MAX_SCANNED_TASKS,
    },
  ),
});

const LIST_ROUTING_SCHEMA = schema.object({
  listName: schema.string({ description: 'Exact name of the single best matching list' }),
  reason: schema.string({ description: 'Short 3-8 word explanation' }),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trim() : cleaned;
}

const AI_PRIORITY_MAP: Readonly<Record<string, AiPriority>> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  none: 'none',
};

const AI_ERROR_CODE_MAP: Readonly<Record<string, OnDeviceAiErrorCode>> = {
  ERR_APP_BACKGROUND: 'backgrounded',
  ERR_UNSUPPORTED_FEATURE: 'unsupported_feature',
  ERR_MODEL_UNAVAILABLE: 'unavailable',
  ERR_PROVIDER_UNAVAILABLE: 'unavailable',
  ERR_MODEL_NOT_READY: 'not_ready',
  ERR_MODEL_DOWNLOADING: 'not_ready',
  ERR_VALIDATION_FAILED: 'invalid_output',
};

function normalizePriority(value: unknown): AiPriority {
  if (typeof value === 'string') {
    return AI_PRIORITY_MAP[value] ?? 'none';
  }
  return 'none';
}

function formatListNames(lists: readonly AiListOption[]): string[] {
  return lists
    .map((l) => l.name.trim())
    .filter(Boolean)
    .slice(0, 40);
}

function buildListsPromptLine(lists: readonly AiListOption[]): string {
  const names = formatListNames(lists);
  return names.length > 0 ? `Existing lists: ${names.join(', ')}` : 'Existing lists: none';
}

function resolveResultProvider(
  resultProvider: string | null,
  fallback: string | null,
): string | null {
  return resultProvider ?? fallback;
}

function normalizeStringList(items: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = normalizeText(raw, maxItemLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function matchListByName(
  candidateName: unknown,
  lists: readonly AiListOption[],
): AiListOption | null {
  const cleaned = normalizeText(candidateName, 120);
  if (!cleaned || lists.length === 0) return null;
  const lower = cleaned.toLowerCase();
  return (
    lists.find((list) => list.name.trim().toLowerCase() === lower) ??
    lists.find((list) => list.name.trim().toLowerCase().includes(lower)) ??
    null
  );
}

/**
 * Only strictly local device image URIs may be passed into on-device AI.
 * Rejects http/https/data/blob URLs so remote images or embedded data URIs are never accepted.
 */
export function isLocalImageUri(uri: string): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  return trimmed.startsWith('file://') || trimmed.startsWith('content://');
}

/**
 * Maps an `expo-ai` error to a coarse non-sensitive code.
 * Never returns or logs raw error messages, prompts, outputs, or image paths.
 */
export function classifyOnDeviceAiError(error: unknown): OnDeviceAiErrorCode {
  if (isRecord(error) && typeof error.code === 'string') {
    return AI_ERROR_CODE_MAP[error.code] ?? 'failed';
  }
  return 'failed';
}

function mapAvailability(raw: ModelAvailability): OnDeviceAiAvailability {
  if (raw.status === 'available') {
    const caps = raw.capabilities;
    return {
      status: 'available',
      supported: true,
      ready: true,
      provider: caps.provider ?? null,
      model: caps.model ?? null,
      supportsStructuredOutput: caps.constrainedOutput !== 'unsupported',
      // Android ML Kit reports `unknown` because it cannot probe vision support ahead of time.
      supportsImages: caps.images !== 'unsupported',
    };
  }
  if (raw.status === 'unavailable') {
    return {
      ...UNAVAILABLE_STATE,
      reason: raw.reason || UNAVAILABLE_STATE.reason,
    };
  }
  return {
    status: raw.status,
    supported: true,
    ready: false,
    provider: null,
    model: null,
    supportsStructuredOutput: false,
    supportsImages: false,
    reason:
      raw.status === 'downloading'
        ? 'On-device model is downloading.'
        : 'On-device model is not ready yet.',
  };
}

/**
 * Checks whether the current device supports and is ready for on-device AI.
 * Never triggers a model download and never throws.
 */
export async function getOnDeviceAiAvailability(
  options?: Pick<OnDeviceAiCallOptions, 'adapter' | 'platformOs'>,
): Promise<OnDeviceAiAvailability> {
  const os = options?.platformOs ?? Platform.OS;
  if (os !== 'android' && os !== 'ios') {
    return UNAVAILABLE_STATE;
  }

  const adapter = options?.adapter ?? DEFAULT_ADAPTER;
  try {
    const raw = await adapter.getAvailability({
      provider: 'system',
      requires: ['constrainedOutput'],
    });
    return mapAvailability(raw);
  } catch {
    return UNAVAILABLE_STATE;
  }
}

async function ensureReadyForInference(
  options?: OnDeviceAiCallOptions,
): Promise<
  | { ok: true; adapter: OnDeviceAiAdapter; availability: OnDeviceAiAvailability }
  | { ok: false; code: OnDeviceAiErrorCode }
> {
  if (!options?.ignorePreference) {
    await loadOnDeviceAiPreferences();
    if (!getOnDeviceAiEnabled()) {
      return { ok: false, code: 'disabled' };
    }
  }

  const availability = await getOnDeviceAiAvailability(options);
  if (!availability.supported) {
    return { ok: false, code: 'unavailable' };
  }
  if (!availability.ready) {
    return { ok: false, code: 'not_ready' };
  }

  return {
    ok: true,
    adapter: options?.adapter ?? DEFAULT_ADAPTER,
    availability,
  };
}

function normalizeParsedTaskCapture(
  raw: unknown,
  lists: readonly AiListOption[],
  quickParsed: ReturnType<typeof parseQuickAdd>,
  chronoNow: number,
): ParsedTaskCapture | null {
  const val = isRecord(raw) ? raw : {};
  const title = normalizeText(val.title, 200);
  if (!title) return null;
  const matchedList = matchListByName(val.suggestedListName, lists);
  const reminderIntent = normalizeText(val.reminderIntent, 120);
  const reminderFromIntent = reminderIntent
    ? parseQuickAdd(reminderIntent, { now: chronoNow }).reminderAt
    : null;
  return {
    title,
    subtasks: normalizeStringList(val.subtasks, MAX_SUBTASKS, 140),
    priority: normalizePriority(val.priority),
    suggestedListId: matchedList?.id ?? null,
    suggestedListName: matchedList?.name ?? null,
    reminderIntent,
    reminderAt: quickParsed.reminderAt ?? reminderFromIntent ?? null,
    durationMinutes: quickParsed.durationMinutes ?? null,
  };
}

/**
 * Flow 1: Natural-language / voice transcript -> structured task capture,
 * combined locally with `chrono-node` (`parseQuickAdd`) for reliable date/time extraction.
 */
export async function parseTaskCaptureWithOnDeviceAi(
  rawInput: string,
  lists: readonly AiListOption[],
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<ParsedTaskCapture>> {
  const text = normalizeText(rawInput, MAX_INPUT_CHARS);
  if (!text) return { ok: false, code: 'invalid_input' };

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;

  const chronoNow = (options?.now ?? new Date()).getTime();
  const quickParsed = parseQuickAdd(text, { now: chronoNow });
  const prompt = [
    'Parse this task request into structured JSON fields.',
    buildListsPromptLine(lists),
    `Input: ${text}`,
  ].join('\n');

  try {
    const result = await ready.adapter.generate(prompt, {
      provider: 'system',
      instructions:
        'Extract a concise task title, optional subtasks, priority, matching list name, and reminder phrase. Only use list names that appear in Existing lists.',
      schema: TASK_CAPTURE_SCHEMA,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const parsed = normalizeParsedTaskCapture(result.value, lists, quickParsed, chronoNow);
    if (!parsed) return { ok: false, code: 'invalid_output' };
    return {
      ok: true,
      provider: resolveResultProvider(result.provider, ready.availability.provider),
      value: parsed,
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

/**
 * Flow 2: One-tap subtask breakdown for a task title and optional notes.
 */
export async function breakdownTaskIntoSubtasks(
  taskTitle: string,
  taskNotes?: string | null,
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<string[]>> {
  const title = normalizeText(taskTitle, 240);
  if (!title) return { ok: false, code: 'invalid_input' };

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;

  const notes = normalizeText(taskNotes, 1500);
  const prompt = notes ? `Task: ${title}\nNotes: ${notes}` : `Task: ${title}`;

  try {
    const result = await ready.adapter.generate(prompt, {
      provider: 'system',
      instructions:
        'Break this task into 3 to 6 short, concrete, actionable checklist subtasks. Avoid numbering.',
      schema: SUBTASK_BREAKDOWN_SCHEMA,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const val = isRecord(result.value) ? result.value : {};
    const subtasks = normalizeStringList(val.subtasks, MAX_SUBTASKS, 140);
    if (subtasks.length === 0) return { ok: false, code: 'invalid_output' };
    return {
      ok: true,
      provider: resolveResultProvider(result.provider, ready.availability.provider),
      value: subtasks,
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

function normalizeScannedTasks(
  raw: unknown,
  lists: readonly AiListOption[],
): ScannedTaskCandidate[] {
  const val = isRecord(raw) ? raw : {};
  const rawTasks: unknown[] = Array.isArray(val.tasks) ? val.tasks : [];
  const seen = new Set<string>();
  const tasks: ScannedTaskCandidate[] = [];

  for (const rawItem of rawTasks) {
    if (!isRecord(rawItem)) continue;
    const title = normalizeText(rawItem.title, 200);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const matchedList = matchListByName(rawItem.suggestedListName, lists);
    tasks.push({
      title,
      notes: normalizeText(rawItem.notes, 400),
      priority: normalizePriority(rawItem.priority),
      suggestedListId: matchedList?.id ?? null,
      suggestedListName: matchedList?.name ?? null,
    });
    if (tasks.length >= MAX_SCANNED_TASKS) break;
  }

  return tasks;
}

/**
 * Flow 3: Photo / screenshot to structured tasks (Android Gemini Nano image input).
 * Only local `file://` or `content://` image URIs are accepted.
 */
export async function extractTasksFromImage(
  imageUri: string,
  lists: readonly AiListOption[] = [],
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<ScannedTaskCandidate[]>> {
  if (!isLocalImageUri(imageUri)) return { ok: false, code: 'invalid_input' };

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;
  if (!ready.availability.supportsImages) return { ok: false, code: 'unsupported_feature' };

  const prompt = [
    'Extract actionable to-do tasks visible in this photo of notes, a whiteboard, or a receipt.',
    buildListsPromptLine(lists),
  ].join('\n');

  try {
    const result = await ready.adapter.generate(prompt, {
      provider: 'system',
      instructions:
        'Return concise task titles and optional brief notes. Do not invent tasks that are not visible.',
      schema: IMAGE_TASKS_SCHEMA,
      images: [{ uri: imageUri.trim(), label: 'scan-1' }],
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const tasks = normalizeScannedTasks(result.value, lists);
    if (tasks.length === 0) return { ok: false, code: 'invalid_output' };
    return {
      ok: true,
      provider: resolveResultProvider(result.provider, ready.availability.provider),
      value: tasks,
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

/**
 * Flow 4: Suggest the best matching existing list for an unorganized task.
 */
export async function suggestListForTask(
  taskText: string,
  lists: readonly AiListOption[],
  taskNotes?: string | null,
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<ListRoutingSuggestion | null>> {
  const title = normalizeText(taskText, 240);
  const validLists = lists.filter((l) => l.name.trim().length > 0).slice(0, 40);
  if (!title || validLists.length === 0) return { ok: false, code: 'invalid_input' };

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;

  const notes = normalizeText(taskNotes, 600);
  const prompt = [
    `Task: ${title}`,
    notes ? `Notes: ${notes}` : null,
    `Lists: ${validLists.map((l) => l.name.trim()).join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const result = await ready.adapter.generate(prompt, {
      provider: 'system',
      instructions:
        'Pick the single best matching list name verbatim from Lists and provide a short reason.',
      schema: LIST_ROUTING_SCHEMA,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const val = isRecord(result.value) ? result.value : {};
    const matched = matchListByName(val.listName, validLists);
    const provider = resolveResultProvider(result.provider, ready.availability.provider);
    if (!matched) return { ok: true, provider, value: null };
    return {
      ok: true,
      provider,
      value: {
        listId: matched.id,
        listName: matched.name,
        reason: normalizeText(val.reason, 80) ?? 'Matches list topic',
      },
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

/**
 * Flow 5a: On-device summary for long task notes.
 */
export async function summarizeTaskNotes(
  notes: string,
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<string>> {
  const cleaned = normalizeText(notes, MAX_INPUT_CHARS);
  if (!cleaned || cleaned.length < MIN_SUMMARY_CHARS) {
    return { ok: false, code: 'invalid_input' };
  }

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;

  try {
    const result = await ready.adapter.summarize(cleaned, {
      provider: 'system',
      length: 'short',
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const summary = normalizeText(result.value, 600);
    if (!summary) return { ok: false, code: 'invalid_output' };

    return {
      ok: true,
      provider: result.provider ?? ready.availability.provider,
      value: summary,
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

function buildDigestPrompt(input: BacklogDigestInput): string | null {
  const overdue = input.overdueTasks.slice(0, MAX_DIGEST_TASKS);
  const today = input.todayTasks.slice(0, MAX_DIGEST_TASKS);
  if (overdue.length === 0 && today.length === 0) return null;

  const formatItem = (item: { text: string; priority?: string | null }) => {
    const p = item.priority && item.priority !== 'none' ? ` [${item.priority}]` : '';
    return `- ${item.text.trim().slice(0, 120)}${p}`;
  };

  const sections: string[] = [];
  if (overdue.length > 0) {
    sections.push(`Overdue (${overdue.length}):\n${overdue.map(formatItem).join('\n')}`);
  }
  if (today.length > 0) {
    sections.push(`Due Today (${today.length}):\n${today.map(formatItem).join('\n')}`);
  }
  return sections.join('\n\n');
}

/**
 * Flow 5b: On-device summary digest for Today / Overdue backlog tasks.
 */
export async function summarizeBacklogDigest(
  input: BacklogDigestInput,
  options?: OnDeviceAiCallOptions,
): Promise<OnDeviceAiResult<string>> {
  const prompt = buildDigestPrompt(input);
  if (!prompt) return { ok: false, code: 'invalid_input' };

  const ready = await ensureReadyForInference(options);
  if (!ready.ok) return ready;

  try {
    const result = await ready.adapter.summarize(prompt, {
      provider: 'system',
      length: 'short',
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    const summary = normalizeText(result.value, 600);
    if (!summary) return { ok: false, code: 'invalid_output' };

    return {
      ok: true,
      provider: resolveResultProvider(result.provider, ready.availability.provider),
      value: summary,
    };
  } catch (error) {
    return { ok: false, code: classifyOnDeviceAiError(error) };
  }
}

export function getOnDeviceAiErrorMessage(code: OnDeviceAiErrorCode): string {
  switch (code) {
    case 'disabled':
      return 'On-Device AI is turned off in Settings.';
    case 'unavailable':
      return 'On-Device AI is not available on this device.';
    case 'not_ready':
      return 'The on-device AI model is still getting ready.';
    case 'backgrounded':
      return 'Keep sYnX open while On-Device AI finishes.';
    case 'unsupported_feature':
      return 'This device model does not support image scanning yet.';
    case 'invalid_input':
      return 'Add a bit more text before running On-Device AI.';
    case 'invalid_output':
      return 'On-Device AI could not structure a result. Please try again.';
    default:
      return 'On-Device AI could not complete that request.';
  }
}
