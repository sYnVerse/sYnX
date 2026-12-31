import { Suspense, useState } from 'react';
import { Await, type FetcherWithComponents } from 'react-router';
import {
  describeListActivityAction,
  type ListActivityAction,
  type ListActivityEntry,
} from '@synx/shared';

const VALID_LIST_ACTIVITY_ACTIONS = new Set<string>([
  'task_created',
  'task_edited',
  'task_completed',
  'task_uncompleted',
  'task_deleted',
  'clear_completed',
  'list_renamed',
  'list_settings_changed',
  'list_archived',
  'list_unarchived',
  'list_deleted',
  'delete_requested',
  'delete_approved',
  'delete_declined',
  'gift_claimed',
  'gift_unclaimed',
]);

function isListActivityAction(value: string): value is ListActivityAction {
  return VALID_LIST_ACTIVITY_ACTIONS.has(value);
}
import { WebModal } from '~/components/WebModal';
import { formatActivityWhen } from '../format';

interface ActivityLogModalProps {
  showActivityModal: boolean;
  setShowActivityModal: (show: boolean) => void;
  listActivity: Promise<ListActivityEntry[]> | ListActivityEntry[];
  activityFetcher: FetcherWithComponents<unknown>;
  activeListId?: string;
}

export function ActivityLogModal({
  showActivityModal,
  setShowActivityModal,
  listActivity,
  activityFetcher,
  activeListId,
}: ActivityLogModalProps) {
  return (
    <WebModal
      open={showActivityModal}
      onRequestClose={() => setShowActivityModal(false)}
      layout="scroll"
      panelClassName="max-w-lg w-full shadow-2xl p-6 relative overflow-hidden text-slate-100"
    >
      <div className="flex items-center justify-between mb-4 border-b border-white/[0.08] pb-3">
        <div>
          <h3 className="text-lg font-extrabold text-slate-100 font-display">Activity</h3>
          <p className="text-[11px] text-slate-400">
            Recent changes to this list (last 90 days). Only you can see this.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowActivityModal(false)}
          className="text-slate-400 hover:text-slate-200 transition-colors bg-transparent cursor-pointer"
          aria-label="Close activity"
        >
          <svg
            className="w-5 h-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <Suspense fallback={<ActivityLogLoadingSkeleton />}>
        <Await resolve={listActivity}>
          {(initialEntries) => (
            <ActivityLogContent
              initialEntries={initialEntries || []}
              activityFetcher={activityFetcher}
              activeListId={activeListId}
            />
          )}
        </Await>
      </Suspense>

      <button
        type="button"
        onClick={() => setShowActivityModal(false)}
        className="w-full text-center text-xs font-bold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl py-3 transition-all cursor-pointer shadow-md active:scale-[0.98]"
      >
        Close
      </button>
    </WebModal>
  );
}

function ActivityLogLoadingSkeleton() {
  return (
    <output
      className="block max-h-[60vh] overflow-y-auto pr-1 space-y-3 custom-scrollbar mb-4 animate-pulse"
      aria-label="Loading activity"
    >
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 space-y-2"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="h-3.5 bg-white/10 rounded w-28" />
            <div className="h-2.5 bg-white/5 rounded w-16" />
          </div>
          <div className="h-2.5 bg-white/5 rounded w-44" />
        </div>
      ))}
    </output>
  );
}

function getOptionalString(record: object, key: string): string | null {
  if (!(key in record)) return null;
  const value: unknown = Reflect.get(record, key);
  return typeof value === 'string' ? value : null;
}

function parseActivityEntry(item: unknown): ListActivityEntry | null {
  if (typeof item !== 'object' || item === null) return null;
  const id = getOptionalString(item, 'id');
  const listId = getOptionalString(item, 'listId');
  const action = getOptionalString(item, 'action');
  const actorId = getOptionalString(item, 'actorId');
  const actorType = getOptionalString(item, 'actorType');
  const actorLabel = getOptionalString(item, 'actorLabel');
  const createdAt: unknown = 'createdAt' in item ? Reflect.get(item, 'createdAt') : undefined;
  if (
    id === null ||
    listId === null ||
    action === null ||
    !isListActivityAction(action) ||
    actorId === null ||
    (actorType !== 'owner' && actorType !== 'collaborator' && actorType !== 'guest') ||
    actorLabel === null ||
    typeof createdAt !== 'number'
  ) {
    return null;
  }
  return {
    id,
    listId,
    taskId: getOptionalString(item, 'taskId'),
    action,
    actorId,
    actorType,
    actorLabel,
    summary: getOptionalString(item, 'summary'),
    clientIp: getOptionalString(item, 'clientIp'),
    userAgent: getOptionalString(item, 'userAgent'),
    createdAt,
  };
}

function parseActivityFetcherEntries(rawData: unknown): ListActivityEntry[] | null {
  if (typeof rawData !== 'object' || rawData === null) return null;
  if (!('success' in rawData) || rawData.success !== true) return null;
  if (!('entries' in rawData) || !Array.isArray(rawData.entries)) return null;
  const parsed: ListActivityEntry[] = [];
  for (const item of rawData.entries as unknown[]) {
    const entry = parseActivityEntry(item);
    if (entry) parsed.push(entry);
  }
  return parsed;
}

function ActivityLogContent({
  initialEntries,
  activityFetcher,
  activeListId,
}: {
  initialEntries: ListActivityEntry[];
  activityFetcher: FetcherWithComponents<unknown>;
  activeListId?: string;
}) {
  const [entries, setEntries] = useState<ListActivityEntry[]>(initialEntries);
  const [hasMore, setHasMore] = useState(initialEntries.length >= 50);

  const [syncedInitial, setSyncedInitial] = useState(initialEntries);
  if (syncedInitial !== initialEntries) {
    setSyncedInitial(initialEntries);
    setEntries(initialEntries);
    setHasMore(initialEntries.length >= 50);
  }

  const [syncedFetcherData, setSyncedFetcherData] = useState(activityFetcher.data);
  if (activityFetcher.state === 'idle' && activityFetcher.data !== syncedFetcherData) {
    setSyncedFetcherData(activityFetcher.data);
    const nextEntries = parseActivityFetcherEntries(activityFetcher.data);
    if (nextEntries) {
      const seen = new Set(entries.map((e) => e.id));
      setEntries([...entries, ...nextEntries.filter((e) => !seen.has(e.id))]);
      setHasMore(nextEntries.length >= 50);
    }
  }

  return (
    <>
      <div className="max-h-[60vh] overflow-y-auto pr-1 space-y-3 custom-scrollbar mb-4">
        {entries.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No activity yet on this list.</p>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 space-y-1"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-200">
                    {describeListActivityAction(entry.action)}
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {entry.actorLabel}
                    {entry.actorType !== 'owner' ? (
                      <span className="text-slate-500"> · {entry.actorType}</span>
                    ) : null}
                  </p>
                </div>
                <span className="shrink-0 text-[10px] text-slate-500">
                  {formatActivityWhen(entry.createdAt)}
                </span>
              </div>
              {entry.summary ? (
                <p className="text-[11px] text-slate-400 leading-snug">{entry.summary}</p>
              ) : null}
              {entry.clientIp ? (
                <p className="text-[10px] text-slate-500 font-mono">IP {entry.clientIp}</p>
              ) : null}
            </div>
          ))
        )}
      </div>

      {hasMore && entries.length > 0 && (
        <button
          type="button"
          disabled={activityFetcher.state !== 'idle'}
          onClick={() => {
            const oldest = entries[entries.length - 1]?.createdAt;
            if (oldest == null) return;
            void activityFetcher.submit(
              {
                intent: 'listActivity',
                listId: activeListId || '',
                before: String(oldest),
              },
              { method: 'post' },
            );
          }}
          className="w-full text-center text-xs font-semibold text-slate-200 bg-white/[0.06] hover:bg-white/[0.1] rounded-xl py-2.5 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mb-2"
        >
          {activityFetcher.state !== 'idle' ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
