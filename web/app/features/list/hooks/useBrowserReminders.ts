import { useEffect } from 'react';
import type { Todo } from '@synx/backend/services/to-do-manager';
import type { GuestList } from '../guest-lists';

interface UseBrowserRemindersOptions {
  lists: GuestList[];
  userId: string;
}

const NOTIFIED_IDS_KEY = 'synx_notified_ids';
const CHECK_INTERVAL_MS = 10_000;

function readNotifiedIds(): Set<string> {
  const notifiedStr = sessionStorage.getItem(NOTIFIED_IDS_KEY) || '[]';
  return new Set<string>(JSON.parse(notifiedStr));
}

function saveNotifiedIds(notifiedSet: Set<string>): void {
  sessionStorage.setItem(NOTIFIED_IDS_KEY, JSON.stringify(Array.from(notifiedSet)));
}

function shouldNotifyTodo(
  todo: Todo,
  userId: string,
  now: number,
  notifiedSet: Set<string>,
): boolean {
  if (todo.completed || !todo.reminderAt || todo.reminderSent) return false;
  if (todo.reminderAt > now || notifiedSet.has(todo.id)) return false;
  return !todo.reminderUserId || todo.reminderUserId === userId;
}

function showBrowserNotification(title: string, todo: Todo): void {
  if (Notification.permission !== 'granted') return;
  try {
    const notification = new Notification(title, {
      body: todo.text,
      icon: '/favicon.ico',
      tag: todo.id,
    });
    notification.onclick = () => {
      window.focus();
    };
  } catch (err) {
    console.error('Failed to trigger Notification API:', err);
  }
}

function checkDueListReminders(
  list: GuestList,
  userId: string,
  now: number,
  notifiedSet: Set<string>,
): void {
  if (list.archived_at) return;
  const listTitle = (list.name && String(list.name).trim()) || 'Reminder';
  for (const todo of (list.todos || []) as Todo[]) {
    if (!shouldNotifyTodo(todo, userId, now, notifiedSet)) continue;
    notifiedSet.add(todo.id);
    saveNotifiedIds(notifiedSet);
    showBrowserNotification(listTitle, todo);
  }
}

export function useBrowserReminders({ lists, userId }: UseBrowserRemindersOptions) {
  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;

    const checkReminders = () => {
      const now = Date.now();
      const notifiedSet = readNotifiedIds();
      for (const list of lists) {
        checkDueListReminders(list, userId, now, notifiedSet);
      }
    };

    checkReminders();
    const interval = setInterval(checkReminders, CHECK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [lists, userId]);
}
