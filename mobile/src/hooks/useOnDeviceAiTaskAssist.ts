import { useState } from 'react';
import {
  breakdownTaskIntoSubtasks,
  getOnDeviceAiErrorMessage,
  parseTaskCaptureWithOnDeviceAi,
  suggestListForTask,
  summarizeTaskNotes,
  type AiListOption,
  type ListRoutingSuggestion,
  type OnDeviceAiResult,
  type ParsedTaskCapture,
} from '../services/onDeviceAi';

export type OnDeviceAiAssistAction = 'parse' | 'breakdown' | 'route' | 'summary' | null;

export interface UseOnDeviceAiTaskAssistParams {
  text: string;
  notes?: string;
  lists: readonly AiListOption[];
  onApplyParsedCapture: (parsed: ParsedTaskCapture) => void;
  onApplySubtasks?: (subtasks: string[]) => void;
  onSelectList?: (listId: string) => void;
  triggerImpact?: () => void;
}

export interface OnDeviceAiTaskAssistState {
  busyAction: OnDeviceAiAssistAction;
  errorMsg: string | null;
  proposedSubtasks: string[];
  selectedSubtasks: ReadonlySet<string>;
  listSuggestion: ListRoutingSuggestion | null;
  notesSummary: string | null;
  canParse: boolean;
  canBreakdown: boolean;
  canRoute: boolean;
  canSummarize: boolean;
  hasAnyAction: boolean;
  runParse: () => Promise<void>;
  runBreakdown: () => Promise<void>;
  runRoute: () => Promise<void>;
  runSummary: () => Promise<void>;
  toggleSubtask: (item: string) => void;
  applySelectedSubtasks: () => void;
  dismissSubtasks: () => void;
  applySuggestedList: () => void;
}

export function useOnDeviceAiTaskAssist({
  text,
  notes,
  lists,
  onApplyParsedCapture,
  onApplySubtasks,
  onSelectList,
  triggerImpact,
}: UseOnDeviceAiTaskAssistParams): OnDeviceAiTaskAssistState {
  const [busyAction, setBusyAction] = useState<OnDeviceAiAssistAction>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [proposedSubtasks, setProposedSubtasks] = useState<string[]>([]);
  const [selectedSubtasks, setSelectedSubtasks] = useState<ReadonlySet<string>>(() => new Set());
  const [listSuggestion, setListSuggestion] = useState<ListRoutingSuggestion | null>(null);
  const [notesSummary, setNotesSummary] = useState<string | null>(null);

  const trimmedText = text.trim();
  const trimmedNotes = (notes ?? '').trim();
  const canParse = trimmedText.length >= 3;
  const canBreakdown = canParse && Boolean(onApplySubtasks);
  const canRoute = canParse && lists.length > 1 && Boolean(onSelectList);
  const canSummarize = trimmedNotes.length >= 120;
  const hasAnyAction = [canParse, canBreakdown, canRoute, canSummarize].some(Boolean);

  const stageSubtasks = (items: string[]) => {
    setProposedSubtasks(items);
    setSelectedSubtasks(new Set(items));
  };

  const executeAction = async <T>(
    action: Exclude<OnDeviceAiAssistAction, null>,
    allowed: boolean,
    run: () => Promise<OnDeviceAiResult<T>>,
    onSuccess: (value: T) => void,
  ) => {
    if (busyAction || !allowed) return;
    triggerImpact?.();
    setErrorMsg(null);
    setBusyAction(action);
    const result = await run();
    setBusyAction(null);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    onSuccess(result.value);
  };

  const runParse = () =>
    executeAction(
      'parse',
      canParse,
      () => parseTaskCaptureWithOnDeviceAi(trimmedText, lists),
      (parsed) => {
        onApplyParsedCapture(parsed);
        if (parsed.subtasks.length > 0 && onApplySubtasks) {
          stageSubtasks(parsed.subtasks);
        }
      },
    );

  const runBreakdown = () =>
    executeAction(
      'breakdown',
      canBreakdown,
      () => breakdownTaskIntoSubtasks(trimmedText, trimmedNotes),
      stageSubtasks,
    );

  const runRoute = () =>
    executeAction(
      'route',
      canRoute,
      () => suggestListForTask(trimmedText, lists, trimmedNotes),
      (suggestion) => {
        if (!suggestion) {
          setErrorMsg('No stronger list match found on-device.');
          return;
        }
        setListSuggestion(suggestion);
      },
    );

  const runSummary = () =>
    executeAction('summary', canSummarize, () => summarizeTaskNotes(trimmedNotes), setNotesSummary);

  const toggleSubtask = (item: string) => {
    setSelectedSubtasks((prev) => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });
  };

  const applySelectedSubtasks = () => {
    const chosen = proposedSubtasks.filter((item) => selectedSubtasks.has(item));
    if (chosen.length === 0 || !onApplySubtasks) return;
    triggerImpact?.();
    onApplySubtasks(chosen);
    dismissSubtasks();
  };

  const dismissSubtasks = () => {
    setProposedSubtasks([]);
    setSelectedSubtasks(new Set());
  };

  const applySuggestedList = () => {
    if (!listSuggestion || !onSelectList) return;
    triggerImpact?.();
    onSelectList(listSuggestion.listId);
    setListSuggestion(null);
  };

  return {
    busyAction,
    errorMsg,
    proposedSubtasks,
    selectedSubtasks,
    listSuggestion,
    notesSummary,
    canParse,
    canBreakdown,
    canRoute,
    canSummarize,
    hasAnyAction,
    runParse,
    runBreakdown,
    runRoute,
    runSummary,
    toggleSubtask,
    applySelectedSubtasks,
    dismissSubtasks,
    applySuggestedList,
  };
}
