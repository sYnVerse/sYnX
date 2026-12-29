import { useContext, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { GuestContext } from '~/guest-context';
import {
  CUSTOM_RECURRENCE_LIMITS,
  CUSTOM_RECURRENCE_UNITS,
  RECURRENCE_PRESETS,
  extractCustomRecurrenceParts,
  formatRecurrenceLabel,
  isCustomRecurrence,
  normalizeCustomRecurrence,
  type CustomRecurrenceUnit,
  type RecurrencePattern,
} from '@synx/shared';
import type { Todo } from '@synx/backend/services/to-do-manager';
import { priorityConfig } from '../format';
import { useOptimisticField } from '../hooks/useOptimisticField';
import { FloatingPopover } from './FloatingPopover';

export function PriorityPicker({
  currentPriority,
  todoId,
  onNotify,
}: {
  currentPriority: 'low' | 'medium' | 'high' | 'none';
  todoId: string;
  onNotify?: (message: string) => void;
}) {
  const { isLoggedIn, onGuestAction } = useContext(GuestContext);
  const priorityField = useOptimisticField<
    'low' | 'medium' | 'high' | 'none',
    { success?: boolean; todo?: Todo; error?: string }
  >({
    serverValue: currentPriority,
    fetcherKey: `todo-priority-${todoId}`,
    onError: onNotify,
  });
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const displayPriority = priorityField.value;
  const cfg = priorityConfig[displayPriority];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-busy={priorityField.isPending}
        data-slow-pending={priorityField.isSlowPending ? 'true' : undefined}
        title={priorityField.isSlowPending ? 'Saving priority…' : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md border transition-all duration-200 cursor-pointer
          ${cfg.bg} ${cfg.color} ${cfg.border} hover:ring-2 ${cfg.ring} ${priorityField.isSlowPending ? 'animate-pulse' : ''}`}
      >
        {cfg.label}
        {priorityField.isSlowPending ? ' · Saving…' : ''}
      </button>

      <FloatingPopover
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={buttonRef}
        className="bg-themeSidebar backdrop-blur-xl border border-themeBorder rounded-lg shadow-2xl py-1 min-w-[90px] animate-fade-in"
      >
        {(['high', 'medium', 'low', 'none'] as const).map((p) => {
          const c = priorityConfig[p];
          return (
            <button
              key={p}
              type="button"
              className={`w-full text-left px-3 py-1.5 text-xs font-medium flex items-center gap-2 transition-colors hover:bg-white/[0.04] ${c.color}`}
              onClick={() => {
                if (!isLoggedIn) {
                  onGuestAction('updatePriority', { id: todoId, priority: p });
                }
                setOpen(false);
                void priorityField.submit(p, {
                  intent: 'updatePriority',
                  id: todoId,
                  priority: p,
                });
              }}
            >
              <span className={`w-2 h-2 rounded-full ${c.dot}`} />
              {c.label}
            </button>
          );
        })}
      </FloatingPopover>
    </>
  );
}

function isRecurrencePattern(value: unknown): value is RecurrencePattern {
  if (typeof value !== 'string') return false;
  return RECURRENCE_PRESETS.some((preset) => preset === value) || isCustomRecurrence(value);
}

function isCustomRecurrenceUnit(value: string): value is CustomRecurrenceUnit {
  return CUSTOM_RECURRENCE_UNITS.some((unit) => unit === value);
}

export function RecurrencePicker({
  currentRecurrence,
  todoId,
}: {
  currentRecurrence: RecurrencePattern;
  todoId: string;
}) {
  const { isLoggedIn, onGuestAction } = useContext(GuestContext);
  const fetcher = useFetcher();
  const [open, setOpen] = useState(false);
  const initialCustom = extractCustomRecurrenceParts(currentRecurrence);
  const [customInterval, setCustomInterval] = useState(() => String(initialCustom.interval));
  const [customUnit, setCustomUnit] = useState<CustomRecurrenceUnit>(initialCustom.unit);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const rawOptimisticRecurrence = fetcher.formData?.get('recurrence');
  const optimisticRecurrence = isRecurrencePattern(rawOptimisticRecurrence)
    ? rawOptimisticRecurrence
    : null;
  const displayRecurrence = optimisticRecurrence || currentRecurrence;

  const recurrenceEmoji: Record<string, string> = {
    none: '✕',
    daily: '🔁',
    weekly: '🔄',
    biweekly: '🔄',
    monthly: '🔄',
  };

  const applyRecurrence = (next: RecurrencePattern) => {
    if (!isLoggedIn) {
      onGuestAction('updateRecurrence', { id: todoId, recurrence: next });
    }
    void fetcher.submit(
      { intent: 'updateRecurrence', id: todoId, recurrence: next },
      { method: 'post' },
    );
    setOpen(false);
  };

  const parsedCustomNum = /^\d+$/.test(customInterval.trim()) ? Number(customInterval.trim()) : NaN;
  const normalizedCustom = normalizeCustomRecurrence(parsedCustomNum, customUnit);
  const unitLimits = CUSTOM_RECURRENCE_LIMITS[customUnit];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (!open) {
            const parts = extractCustomRecurrenceParts(displayRecurrence);
            setCustomInterval(String(parts.interval));
            setCustomUnit(parts.unit);
          }
          setOpen((o) => !o);
        }}
        className={`text-[10px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-md border transition-all duration-200 cursor-pointer
          ${
            displayRecurrence !== 'none'
              ? 'bg-violet-500/15 border-violet-500/30 text-violet-300 hover:ring-2 hover:ring-violet-500/40'
              : 'bg-transparent border-transparent text-slate-500 hover:text-slate-300 hover:bg-white/[0.04]'
          }`}
        title="Repeat Settings"
      >
        <span>🔁</span>
        {displayRecurrence !== 'none' && <span>{formatRecurrenceLabel(displayRecurrence)}</span>}
      </button>

      <FloatingPopover
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={buttonRef}
        className="bg-themeSidebar backdrop-blur-xl border border-themeBorder rounded-lg shadow-2xl py-1 min-w-[190px] flex flex-col animate-fade-in"
      >
        <span className="px-3 py-1 text-[9px] font-bold text-slate-500 uppercase tracking-wider select-none">
          Repeat
        </span>
        {RECURRENCE_PRESETS.map((r) => {
          const label = r === 'none' ? 'No Repeat' : formatRecurrenceLabel(r);
          return (
            <button
              key={r}
              type="button"
              className="w-full text-left px-3 py-1.5 text-xs font-medium flex items-center gap-2 transition-colors hover:bg-white/[0.04] text-slate-300"
              onClick={() => applyRecurrence(r)}
            >
              <span>{recurrenceEmoji[r] ?? '🔄'}</span>
              <span>{label}</span>
            </button>
          );
        })}
        <div className="mt-1 pt-1.5 px-3 pb-2 border-t border-white/[0.06] flex flex-col gap-1.5">
          <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider select-none">
            Custom
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={unitLimits.min}
              max={unitLimits.max}
              value={customInterval}
              onChange={(e) => setCustomInterval(e.target.value)}
              aria-label="Custom repeat interval"
              className="w-14 rounded-md bg-white/[0.05] border border-white/[0.1] px-2 py-1 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
            />
            <select
              value={customUnit}
              onChange={(e) => {
                if (isCustomRecurrenceUnit(e.target.value)) {
                  setCustomUnit(e.target.value);
                }
              }}
              aria-label="Custom repeat unit"
              className="flex-1 rounded-md bg-slate-900 border border-white/[0.1] px-1.5 py-1 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
            >
              {CUSTOM_RECURRENCE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!normalizedCustom}
              onClick={() => {
                if (normalizedCustom) applyRecurrence(normalizedCustom);
              }}
              className="px-2 py-1 rounded-md bg-themeAccentBg border border-themeAccentRing text-themeAccentText text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
            >
              Set
            </button>
          </div>
        </div>
      </FloatingPopover>
    </>
  );
}

/** Shared estimated-duration quick picks for list rows and the details modal. */
export const TASK_DURATION_PRESETS = [5, 15, 30, 45, 60] as const;

export function DurationPicker({
  currentDurationMinutes,
  todoId,
}: {
  currentDurationMinutes?: number | null;
  todoId: string;
}) {
  const { isLoggedIn, onGuestAction } = useContext(GuestContext);
  const fetcher = useFetcher();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const isFormSubmitting = fetcher.formData?.get('intent') === 'updateDuration';
  const rawOpt = fetcher.formData?.get('durationMinutes');
  const optimisticDuration = isFormSubmitting
    ? rawOpt !== null && rawOpt !== undefined && rawOpt !== ''
      ? Number(rawOpt)
      : null
    : undefined;

  const displayDuration =
    optimisticDuration !== undefined ? optimisticDuration : (currentDurationMinutes ?? null);
  const hasDuration =
    displayDuration !== null && displayDuration !== undefined && !isNaN(displayDuration);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`text-[10px] font-semibold flex items-center gap-1 px-1.5 py-0.5 rounded-md border transition-all duration-200 cursor-pointer
          ${
            hasDuration
              ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
              : 'bg-transparent border-transparent text-slate-500 hover:text-slate-300 hover:bg-white/[0.04]'
          }`}
        title="Set Duration"
        aria-label={
          hasDuration ? `Estimated duration: ${displayDuration} minutes` : 'Set estimated duration'
        }
      >
        <span>⏱️</span>
        {hasDuration && <span>{displayDuration}m</span>}
      </button>

      <FloatingPopover
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={buttonRef}
        align="start"
        className="bg-themeSidebar border border-themeBorder rounded-xl shadow-2xl p-3 min-w-[160px] flex flex-col gap-2 animate-fade-in backdrop-blur-md"
      >
        <div className="flex items-center justify-between">
          <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider select-none">
            Duration
          </span>
          {hasDuration && (
            <button
              type="button"
              className="text-[10px] font-semibold text-rose-400 hover:underline cursor-pointer bg-transparent"
              onClick={() => {
                if (!isLoggedIn) {
                  onGuestAction('updateDuration', { id: todoId, durationMinutes: null });
                }
                void fetcher.submit(
                  { intent: 'updateDuration', id: todoId, durationMinutes: '' },
                  { method: 'post' },
                );
                setOpen(false);
              }}
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {TASK_DURATION_PRESETS.map((mins) => (
            <button
              key={mins}
              type="button"
              className={`text-xs px-2.5 py-1 rounded-md border font-medium transition-all cursor-pointer ${
                displayDuration === mins
                  ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-semibold'
                  : 'bg-themeCard border-themeBorder text-slate-300 hover:bg-themeCardHover hover:text-white'
              }`}
              onClick={() => {
                if (!isLoggedIn) {
                  onGuestAction('updateDuration', { id: todoId, durationMinutes: mins });
                }
                void fetcher.submit(
                  { intent: 'updateDuration', id: todoId, durationMinutes: String(mins) },
                  { method: 'post' },
                );
                setOpen(false);
              }}
            >
              {mins}m
            </button>
          ))}
        </div>
      </FloatingPopover>
    </>
  );
}
