export interface NotificationNavigationTarget {
  listId?: string;
  todoId?: string;
}

export interface PushRegistrationAccount {
  userId: string;
  accessToken: string;
}

type AccountSwitchHandler = (userId: string) => Promise<boolean>;
type NotificationNavigationHandler = (target: NotificationNavigationTarget) => void;
type PushRegistrationHandler = (
  accounts: readonly PushRegistrationAccount[],
) => Promise<unknown>;

let accountSwitchHandler: AccountSwitchHandler | null = null;
let notificationNavigationHandler: NotificationNavigationHandler | null = null;
let pushRegistrationHandler: PushRegistrationHandler | null = null;

export function setAccountSwitchHandler(handler: AccountSwitchHandler | null): void {
  accountSwitchHandler = handler;
}

export async function requestAccountSwitchForNotification(userId: string): Promise<boolean> {
  if (!accountSwitchHandler) return false;
  return accountSwitchHandler(userId);
}

export function setNotificationNavigationHandler(
  handler: NotificationNavigationHandler | null,
): void {
  notificationNavigationHandler = handler;
}

export function requestNotificationNavigation(target: NotificationNavigationTarget): void {
  if (!notificationNavigationHandler) return;
  notificationNavigationHandler(target);
}

export function setPushRegistrationHandler(
  handler: PushRegistrationHandler | null,
): void {
  pushRegistrationHandler = handler;
}

export function requestPushRegistrationForAccounts(
  accounts: readonly PushRegistrationAccount[],
): void {
  if (!pushRegistrationHandler || accounts.length === 0) return;
  void pushRegistrationHandler(accounts).catch(() => {});
}
