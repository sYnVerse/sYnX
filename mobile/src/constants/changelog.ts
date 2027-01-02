import type { ReleaseNote } from '../shared/changelog';
import { MOBILE_APP_VERSION, MOBILE_VERSION } from './version';

export { MOBILE_APP_VERSION, MOBILE_VERSION };

export const MOBILE_CHANGELOG: ReleaseNote[] = [
  {
    version: MOBILE_VERSION,
    date: '2027-01-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added 100% on-device AI task assistance on supported devices (natural-language task capture, one-tap subtask breakdown, smart list suggestions, photo/receipt scanning to tasks, and local today/overdue digests) with automatic fallback when unsupported.',
      },
      {
        type: 'IMPR',
        text: 'Upgraded to Expo SDK 59 and React Native 0.89 with adaptive Android widget layouts, native splash exit animations, and structured update diagnostics in Settings -> About.',
      },
      {
        type: 'IMPR',
        text: 'Switched the default theme from Christmas ("Winter Night") back to System while keeping Christmas selectable in Appearance settings.',
      },
      {
        type: 'IMPR',
        text: 'Polished Android visuals and responsiveness with theme-aware autofill highlights, an Android 13+ progressive tab bar frosted sheen, adaptive tablet/foldable split layout, and smoother subtask transitions.',
      },
    ],
  },
  {
    version: 'v5.11.3',
    date: '2027-01-01',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: "Fixed widget '+ Add', 'More lists in sYnX...', and 'New list' deep-link sheets glitching when launched from the Android home screen.",
      },
    ],
  },
  {
    version: 'v5.11.2',
    date: '2026-12-31',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed scrolling overlap and visual glitches in the Edit Task sheet and other bottom sheets on Android, including when opening a task from a home screen widget.',
      },
      {
        type: 'FIX',
        text: 'Fixed the Calendar "Unscheduled" shortcut occasionally failing to open the Unscheduled view right after switching tabs.',
      },
    ],
  },
  {
    version: 'v5.11.1',
    date: '2026-12-30',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed pending "Clear completed" delete requests not showing up on shared lists.',
      },
      {
        type: 'FIX',
        text: 'Fixed edit-conflict recovery losing the latest server version of a task after restarting the app when the task has no reminder.',
      },
    ],
  },
  {
    version: 'v5.11.0',
    date: '2026-12-30',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an inline list picker to Task List 1, Task List 2, and Progress home-screen widgets so you can switch lists (or choose Active List / Up Next) directly from the widget without opening the app.',
      },
      {
        type: 'IMPR',
        text: 'Unified Active List and Pinned List into two independent list widget slots ("sYnX: Task List 1" and "sYnX: Task List 2") defaulting to Active List (Auto) and Up Next, automatically migrating any previously pinned list.',
      },
      {
        type: 'IMPR',
        text: 'Reduced the home-screen widget check-off undo window from 10 seconds to 5 seconds and added immediate background sync when switching lists on a widget (including when the app process is closed on Android).',
      },
      {
        type: 'IMPR',
        text: 'Replaced standalone "Pin to widget" actions in Lists and Tasks with a unified widget list picker sheet accessible from any widget ("More lists in sYnX...").',
      },
    ],
  },
  {
    version: 'v5.10.3',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed a race condition on Android where tapping "New list" in the Switch List sheet could dismiss before opening the Create List modal or trigger the underlying tab bar.',
      },
    ],
  },
  {
    version: 'v5.10.2',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Closing Time Insights now happens automatically when re-tapping the Lists tab, switching to another tab, or creating a new list from Tasks.',
      },
      {
        type: 'FIX',
        text: 'Renamed the Switch List primary button to "New list" and wired it to open the New List modal directly instead of duplicating "All lists & views".',
      },
    ],
  },
  {
    version: 'v5.10.1',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Reduced Google Tasks daily API quota usage by caching OAuth access tokens, excluding token refreshes from the daily sync quota, and spacing background pulls to 30 minutes.',
      },
      {
        type: 'FIX',
        text: 'Tapping the active Settings or Lists tab in the bottom navigation bar now returns to the hub home screen while preserving unsaved-changes prompts.',
      },
      {
        type: 'FIX',
        text: 'Hid completed tasks from Calendar date dots and the active daily schedule, moving scheduled completed tasks into a collapsed-by-default Completed section that resets when switching dates or lists.',
      },
    ],
  },
  {
    version: 'v5.10.0',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Combined Lists and Tasks into a single hub with a header list-picker sheet and automatic navigation into newly created lists.',
      },
      {
        type: 'NEW',
        text: 'Added a Connect AI Assistant (MCP) card in Settings → Integrations with one-tap endpoint and Claude Code command copy, VS Code install link, and setup guides.',
      },
      {
        type: 'NEW',
        text: 'Server-backed account settings now sync in real time across signed-in devices without overwriting unsaved edits.',
      },
      {
        type: 'IMPR',
        text: 'Improved task title wrapping and truncation for long task names.',
      },
    ],
  },
  {
    version: 'v5.9.2',
    date: '2026-12-28',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an in-app Google Tasks list selection and import picker directly inside Settings so you can choose which sYnX lists to sync or import existing Google lists without leaving the app.',
      },
      {
        type: 'IMPR',
        text: 'Google Tasks now triggers a throttled background pull when returning to the app (with a 30-second cooldown) and a forced non-blocking pull on pull-to-refresh in Tasks and Lists when connected.',
      },
      {
        type: 'FIX',
        text: 'Launched Google Tasks OAuth in an in-app auth session that returns directly via synx:// and immediately refreshes the Google Tasks settings card on completion or foreground resume.',
      },
      {
        type: 'FIX',
        text: 'Fixed Google Tasks list syncing to be opt-in on connect, push existing tasks and subtasks immediately when enabled, respect remote deletions, and avoid re-pushing unchanged tasks on list rename.',
      },
      {
        type: 'FIX',
        text: 'Checking off tasks from the Wear OS companion app now triggers an immediate background sync and refreshes home-screen widgets without waiting for the phone app to open.',
      },
    ],
  },
  {
    version: 'v5.9.1',
    date: '2026-12-27',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Stopped the pull-to-refresh spinner from popping up during background refreshes when switching between Tasks, Calendar, and Lists; it now appears only when you pull down to refresh.',
      },
      {
        type: 'FIX',
        text: 'Leaving the Settings tab on phones now resets it to the main Settings menu when you return, while keeping unsaved change prompts, section deep links, and tablet two-pane layout unchanged.',
      },
    ],
  },
  {
    version: 'v5.9.0',
    date: '2026-12-26',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added two-way Google Tasks sync alongside Device Calendar Integration in Settings → Integrations, with automatic background sync on app open, per-list pause/resume toggles, and a toast when updates arrive from Google Tasks.',
      },
      {
        type: 'NEW',
        text: 'Added a Wear OS companion app and sYnX Today watch tile so you can view your tasks on your watch and tap to complete them, synced automatically with your phone.',
      },
      {
        type: 'IMPR',
        text: 'Upgraded mobile navigation and startup performance tracking while keeping the floating tab bar and tablet/foldable split-screen layouts.',
      },
      {
        type: 'IMPR',
        text: 'Automated app update notifications now respect quiet hours (9:00 AM-6:00 PM Pacific) so non-urgent release alerts wait until the next morning instead of waking you up overnight.',
      },
    ],
  },
  {
    version: 'v5.8.0',
    date: '2026-12-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Subtasks now appear as indented rows directly under their parent task on the Tasks screen with full task controls (priority, duration, start/stop timer, and sibling-only drag-to-reorder). Tap a parent's subtask count pill to expand or collapse its subtasks, with completed subtasks kept in a collapsible section underneath.",
      },
      {
        type: 'NEW',
        text: 'Added a prompt when checking off the last open subtask of an incomplete parent task asking whether to complete the parent too, with undo support.',
      },
      {
        type: 'IMPR',
        text: 'Unified task and subtask editing into a single task sheet (keeping Reminder and Repeat hidden for subtasks while preserving draft recovery and conflict resolution) and retired the separate breakdown and subtask sheets.',
      },
      {
        type: 'IMPR',
        text: 'In-list search now auto-expands parents to show matching subtasks indented underneath and highlights matching query text in both parent and subtask titles.',
      },
      {
        type: 'IMPR',
        text: 'Refreshed the sYnX app icon, Android adaptive icon, splash screen, and monochrome notification icon.',
      },
    ],
  },
  {
    version: 'v5.7.0',
    date: '2026-12-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an optional "Use 24-hour time picker" toggle in Settings → Appearance & Haptics so users displaying 12-hour AM/PM reminder labels can pick times with the 24-hour clock without an extra AM/PM tap.',
      },
      {
        type: 'NEW',
        text: "Added 1-tap Android voice task capture in quick-add, plus natural-language day-of-month recurrence (such as 'every 15th') and #list routing to save directly into matching lists.",
      },
      {
        type: 'NEW',
        text: 'Expanded cross-platform deep links and Android App Links across Smart Views, Time Insights, Search, Quick Add prefills, Calendar dates, Settings sections, and task timers.',
      },
      {
        type: 'NEW',
        text: 'Added one-tap quick reminder time chips (09:00, 12:00, 17:00, 20:00) in the task sheet that roll over to tomorrow when the time has already passed today.',
      },
      {
        type: 'NEW',
        text: 'Added automatic OS 24-hour / 12-hour clock detection for Auto time format mode via expo-localization, updating live when returning to the app.',
      },
      {
        type: 'IMPR',
        text: 'Updated Expo SDK 58 native dependencies and switched the Wishlist URL button to Paste with a mobile client-side link unfurl fallback.',
      },
      {
        type: 'FIX',
        text: 'Hardened Android home-screen widget updates (WidgetsUpdater.kt) and retired the legacy WidgetInteractionAction patch.',
      },
    ],
  },
  {
    version: 'v5.6.3',
    date: '2026-12-23',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: "Reduced automatic background update check cooldown from 6 hours to 15 minutes and moved the What's New modal to the root navigator so it appears immediately after an update reload regardless of the active tab.",
      },
    ],
  },
  {
    version: 'v5.6.2',
    date: '2026-12-22',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Hid the redundant top-right Switch lists button in the Tasks header during tablet landscape two-pane mode, where the lists sidebar is already visible.',
      },
    ],
  },
  {
    version: 'v5.6.1',
    date: '2026-12-22',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Added a Time Format setting (Auto / 24-hour / 12-hour) in Settings → Appearance & Haptics and applied the selected clock format consistently across the reminder time picker and mobile reminder labels.',
      },
    ],
  },
  {
    version: 'v5.6.0',
    date: '2026-12-22',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Wishlist Mode with product link autofill, store badges, Share-sheet support, guest claiming, and a spoiler-free Surprise Mode for list owners.',
      },
      {
        type: 'NEW',
        text: 'Added a per-list Mute/Unmute notifications option in the shared list action sheet so collaborators on shared editable lists can opt out of reminders without losing list access.',
      },
      {
        type: 'FIX',
        text: 'Improved in-app alerts so they reliably appear on top of open sheets and modals and handle back navigation cleanly.',
      },
    ],
  },
  {
    version: 'v5.5.3',
    date: '2026-12-21',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed due reminder notifications on shared editable lists so both the list owner and collaborators receive alerts, and archiving a list only suppresses reminders for that user.',
      },
    ],
  },
  {
    version: 'v5.5.2',
    date: '2026-12-20',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Capture pre-refresh widget snapshot state before Refresh Home Screen Widgets overwrites it, so copyable diagnostics show both before and after status.',
      },
    ],
  },
  {
    version: 'v5.5.1',
    date: '2026-12-19',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: "Migrated Android home-screen widget deep links to expo-widgets' native openURL modifier and added a Refresh Home Screen Widgets option with copyable diagnostics in Settings → About.",
      },
      {
        type: 'FIX',
        text: 'Fixed Android back navigation so pressing back returns from Insights, clears Lists search, and steps back through previously visited tabs before exiting the app.',
      },
    ],
  },
  {
    version: 'v5.5.0',
    date: '2026-12-18',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an opt-in Christmas ("Winter Night") theme with falling snow, a frosted-ice bottom nav bar, a gliding Santa sleigh, a task-celebrating snowman, check-off sparkles, and a Festive animations toggle (respecting OS Reduce Motion).',
      },
      {
        type: 'IMPR',
        text: 'Decluttered the Lists screen with compact Insights and collapsible Smart Views menu rows (showing Overdue and Today counts at a glance) plus persisted collapsible My lists, Shared with me, and Archived sections.',
      },
    ],
  },
  {
    version: 'v5.4.1',
    date: '2026-12-17',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Completing tasks in Unscheduled and other Smart Views now updates immediately with haptic feedback instead of waiting for the server.',
      },
      {
        type: 'FIX',
        text: 'Checking off a task with open subtasks in Unscheduled and other Smart Views now immediately prompts whether to complete or keep the subtasks open, and enlarges the checkbox tap target.',
      },
      {
        type: 'FIX',
        text: 'Quick-scheduling, starting or stopping timers, editing tasks, and rescheduling overdue tasks in Smart Views now update immediately with rollback if saving fails.',
      },
    ],
  },
  {
    version: 'v5.4.0',
    date: '2026-12-17',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Selection Mode and a floating Bulk Action Bar in Tasks to complete, reschedule, move, or delete multiple tasks at once (with a 5-second Undo window for bulk deletes).',
      },
      {
        type: 'NEW',
        text: 'Added the cross-list Unscheduled Smart View (with quick-schedule Today/Tomorrow actions and a Calendar shortcut), expandable inline subtasks in Smart Views, and Selection Mode bulk actions in Smart Views.',
      },
      {
        type: 'IMPR',
        text: 'Recurring tasks now keep their original schedule anchor when you reschedule a single occurrence or triage overdue tasks, with a choice in the task editor to update only this occurrence or the recurring schedule.',
      },
      {
        type: 'IMPR',
        text: 'Replaced system alert popups with themed in-app dialogs that match the rest of the app.',
      },
      {
        type: 'FIX',
        text: 'Checking off a task with open subtasks from Smart Views now asks whether to complete them or keep them open as top-level tasks instead of showing an error.',
      },
      {
        type: 'FIX',
        text: 'Now shows a toast notification when an account is signed out due to an expired session, and added an Open sYnX fallback button on the browser sign-in callback page for Android.',
      },
      {
        type: 'FIX',
        text: "Adding a second account now immediately clears the previous account's cached lists and reconnects cleanly.",
      },
    ],
  },
  {
    version: 'v5.3.2',
    date: '2026-12-15',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed an issue where checking off tasks from Smart Views (Today, Overdue, Upcoming) failed to save.',
      },
    ],
  },
  {
    version: 'v5.3.1',
    date: '2026-12-15',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Updated the Smart Views and Insights strip in Lists to use a 2x2 grid so labels stay legible on foldables and narrow panes.',
      },
    ],
  },
  {
    version: 'v5.3.0',
    date: '2026-12-15',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Time Tracking & Focus Insights (daily focus chart, list breakdown, estimate accuracy, streaks, and CSV export), a persistent sticky active timer bar with local notification sync, estimate calibration coaching, and a forgotten-timer adjustment prompt.',
      },
      {
        type: 'NEW',
        text: 'Added cross-list Smart Views (Today, Overdue, and Upcoming) in Lists (including tablet two-pane mode) with source-list badges, timers, and quick editing.',
      },
      {
        type: 'NEW',
        text: 'Added global cross-list search in Lists to find tasks and subtasks across all lists and jump straight to them.',
      },
      {
        type: 'NEW',
        text: 'You can now move tasks between lists directly from the task editor, preserving subtasks, reminders, recurrence, and completion history.',
      },
      {
        type: 'NEW',
        text: "Added CSV completion log export in Settings using your device's native Share Sheet (with clipboard fallback).",
      },
      {
        type: 'IMPR',
        text: 'Added an offline queue status banner in Lists and Tasks showing pending changes and a one-tap retry button if syncing fails.',
      },
      {
        type: 'IMPR',
        text: 'Added one-tap overdue task rescheduling to Today or Tomorrow from Overdue Smart View and list headers, plus amber highlighting for missed reminder times earlier today.',
      },
    ],
  },
  {
    version: 'v5.2.0',
    date: '2026-12-14',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added optional App Lock using your device biometrics or screen-lock PIN in Settings → Account, with a 30-second background grace period.',
      },
      {
        type: 'NEW',
        text: 'Added adaptive two-pane layouts for tablets and Android foldables (Lists + Tasks, Calendar, and Settings) with foldable hinge posture support.',
      },
      {
        type: 'NEW',
        text: "Added a Today's Agenda Android home-screen widget showing overdue and due-today tasks across your lists, with interactive check-offs and a per-account setting for shared lists.",
      },
      {
        type: 'IMPR',
        text: 'Added one-tap clipboard copying for shared list links, task text, and Settings → About device diagnostics.',
      },
      {
        type: 'IMPR',
        text: 'Offline status now appears immediately when your connection drops, and pending changes sync right away as soon as connectivity returns.',
      },
      {
        type: 'FIX',
        text: 'Centered toast notifications in tablet landscape and enabled screen rotation on tablets while keeping phones locked to portrait.',
      },
    ],
  },
  {
    version: 'v5.1.0',
    date: '2026-12-12',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Tasks with unsaved edits now show an "Unsaved edit" badge, and the Lists screen shows per-list unsaved draft counts.',
      },
      {
        type: 'IMPR',
        text: 'Settings now opens with a simpler menu hub, with your account easy to reach and each settings section grouped in its own view.',
      },
      {
        type: 'IMPR',
        text: 'Your Pinned List home screen widget selection is now remembered per account when you switch accounts.',
      },
      {
        type: 'IMPR',
        text: 'Editing an existing task no longer auto-opens the keyboard, and scrolling lists or task editors now dismisses the keyboard smoothly.',
      },
      {
        type: 'IMPR',
        text: 'Completing a reminder with open subtasks now lets you choose Complete all, Keep subtasks, or Cancel directly from the notification without opening the app.',
      },
    ],
  },
  {
    version: 'v5.0.1',
    date: '2026-12-11',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: "Expanded the What's New modal to fill more of the screen with balanced top and bottom spacing.",
      },
      {
        type: 'FIX',
        text: 'Fixed the Pinned List home screen widget occasionally unpinning on its own during background syncs.',
      },
    ],
  },
  {
    version: 'v5.0.0',
    date: '2026-12-10',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Tasks, lists, and shared lists now update live while the app is open across your devices and collaborators.',
      },
      {
        type: 'NEW',
        text: 'When saving task or subtask edits fails or hits a change from another device, tap "Reopen" on the notice to restore your draft and choose Keep mine or Use latest for any conflicting fields.',
      },
      {
        type: 'IMPR',
        text: 'Completing a parent task on a shared list now counts subtasks waiting for delete approval and mentions them in the confirmation prompt.',
      },
      {
        type: 'IMPR',
        text: 'Reminders and home-screen widgets on your Android devices now sync quietly in the background when tasks or lists change elsewhere.',
      },
      {
        type: 'FIX',
        text: 'Completing, deleting, or rescheduling a task on another device no longer leaves stale reminders firing or banners lingering on your phone or tablet.',
      },
      {
        type: 'FIX',
        text: 'Task and subtask detail edits are no longer lost if a save fails after the sheet closes — your draft stays saved on your phone across restarts until it saves or you dismiss it, and signing out warns first before discarding unsaved edits.',
      },
      {
        type: 'FIX',
        text: 'Offline reminder snoozes no longer overwrite tasks you already finished or rescheduled on another device, and widgets now stay up to date when an offline action is skipped.',
      },
      {
        type: 'FIX',
        text: 'Fixed rare multi-device issues where undoing a repeating task, reordering a list, or starting a timer could conflict with changes made on another device.',
      },
      {
        type: 'FIX',
        text: 'Switching accounts no longer jumps back to the previous account, and a message appears if the switch fails.',
      },
    ],
  },
  {
    version: 'v4.2.0',
    date: '2026-12-06',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Receive push notifications when a new over-the-air update or native build is published, plus an in-app restart prompt with Skip support and a Settings tab update badge.',
      },
    ],
  },
  {
    version: 'v4.1.0',
    date: '2026-12-04',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "A short, skippable welcome tour shows what's new in sYnX 4 the first time you open the app, and you can reopen it anytime from Settings.",
      },
      {
        type: 'NEW',
        text: 'Tasks now support a Bi-weekly repeat cadence and custom repeat intervals (every N days, weeks, months, or years) across the task sheet, Smart Quick Add, and calendar sync.',
      },
      {
        type: 'NEW',
        text: 'Stay signed in to up to 5 accounts at once, switch accounts from Settings, and keep receiving push reminders for all signed-in accounts; signing out auto-switches when one account remains or lets you choose when multiple remain.',
      },
      {
        type: 'IMPR',
        text: 'Outdated native installs now show a full-screen update gate that opens the store or the latest preview download, instead of a dismissible in-app card.',
      },
      {
        type: 'IMPR',
        text: 'Smart Quick Add now understands natural priority words like "high priority", "urgent", "medium", and "low", and shows an example hint in the new-task sheet.',
      },
      {
        type: 'IMPR',
        text: 'Creating, editing, and deleting tasks, subtasks, and lists now update on screen immediately with tap-time haptics instead of waiting on a network round-trip.',
      },
      {
        type: 'FIX',
        text: 'Ordinary sheets and dialogs now close when you tap outside them, and ask before discarding unsaved input; permission prompts stay open until you pick a button.',
      },
      {
        type: 'FIX',
        text: 'Fixed home screen widget check-offs made while the app was closed so they are no longer lost or undone when the app starts back up.',
      },
      {
        type: 'FIX',
        text: "The six-dot drag handle on a task now reorders it when you drag it, instead of scrolling the list. The handle also shows on every task, not just some of them; if the list's sort order fixes where a task goes, dragging it tells you to switch to Manual.",
      },
      {
        type: 'FIX',
        text: 'Repeating tasks now reset their subtasks for each new cycle, subtasks can no longer be added or reopened under a completed parent task, and stale parent completions prompt cleanly for open subtasks.',
      },
      {
        type: 'FIX',
        text: 'Completing a task from a reminder notification or home screen widget now checks the server first when online, so newly added open subtasks or already-finished tasks are respected.',
      },
      {
        type: 'FIX',
        text: 'Completing the same repeating task occurrence from two devices, a widget, or an offline replay no longer advances the schedule twice.',
      },
    ],
  },
  {
    version: 'v4.0.1',
    date: '2026-12-02',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: "Checking off a task that has open subtasks from a home screen widget or a reminder notification now opens the app and asks whether to complete the subtasks too, keep them open, or cancel. Other tasks still check off right away. If your phone can't check a task's subtasks (for example, you're offline), you get a follow-up notification to finish it in the app instead.",
      },
    ],
  },
  {
    version: 'v4.0.0',
    date: '2026-12-01',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Smart quick add detects dates, times, repeats, priority, and duration as you type new tasks, with one-tap chips to remove any parsed detail.',
      },
      {
        type: 'NEW',
        text: 'Start timers right from any task row, see actual or average completion times in task details, and view running timer badges on home screen widgets with accurate check-off times.',
      },
      {
        type: 'NEW',
        text: 'Toggle Smart Quick Add in Settings to keep typed task text literal, tap a duration quick pick (15m, 30m, 1h, Skip) in the toast after untimed check-offs, and Undo repeating completions cleanly (restoring reminders and moving your calendar event back).',
      },
      {
        type: 'NEW',
        text: 'Archive finished lists to hide them from your active lists and home screen widgets without deleting them (with a collapsible Archived section, completion archive suggestions you can toggle in Settings, and automatic unarchiving when you add a new task).',
      },
      {
        type: 'NEW',
        text: 'Custom Manual sort mode and drag-to-reorder handles for active tasks and subtasks, including dragging within a Priority tier to reorder or across tiers to change priority, synced with web.',
      },
      {
        type: 'NEW',
        text: 'Configure your default reminder snooze duration in Settings (5, 10, 15, 30, or 60 minutes, or a custom duration from 1 to 1,440 minutes), synced to your account and applied directly from notification Snooze actions.',
      },
      {
        type: 'IMPR',
        text: 'View activity is now available for all of your lists, including private lists.',
      },
      {
        type: 'FIX',
        text: 'Fixed home screen list widgets so only tapping the checkbox completes a task (tapping the task opens it), checked tasks stay in place with an Undo button for about 10 seconds without shifting other rows, and accidental quick double taps are ignored.',
      },
    ],
  },
  {
    version: 'v3.9.0',
    date: '2026-11-14',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Complete and 10-minute Snooze actions directly on task reminder notifications, working from the lock screen, in the background, and while offline.',
      },
      {
        type: 'NEW',
        text: 'Added a drag handle on top-level tasks when sorted by priority so you can drag tasks up or down to change their priority between High, Medium, Low, and None.',
      },
      {
        type: 'NEW',
        text: 'Added a confirmation prompt when completing a task with open subtasks so you can complete all subtasks together or promote them to top-level tasks.',
      },
      {
        type: 'IMPR',
        text: 'Improved the calendar permission prompt when returning to sYnX with calendar sync turned on so granting access in Settings immediately syncs tasks and declining respects a quiet cooldown.',
      },
      {
        type: 'IMPR',
        text: 'Enabled the React Compiler across the mobile app to automatically memoize screens and task items for smoother scrolling and interactions.',
      },
      {
        type: 'IMPR',
        text: 'Standardized optimistic task and subtask updates with automatic rollback, native calendar restore, and slow-save indicators if a request fails.',
      },
      {
        type: 'FIX',
        text: 'Preserved in-progress task drafts when resuming the app from screen lock or app switching, showing cached lists immediately while refreshing in the background.',
      },
    ],
  },
  {
    version: 'v3.8.0',
    date: '2026-11-13',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added native app update alerts that notify you when Over-The-Air updates are no longer supported on your installed build, with a direct link to install the new release.',
      },
      {
        type: 'IMPR',
        text: "Upgraded Settings update check and diagnostics to identify required native binary upgrades and prevent misleading 'up to date' notices.",
      },
    ],
  },
  {
    version: 'v3.7.2',
    date: '2026-11-10',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Updated shared list link format to /list/<id> so shared links open consistently across web and mobile platforms.',
      },
      {
        type: 'FIX',
        text: 'Aligned Android App Links to use /list/* (matching iOS), preventing web sign-in redirects in mobile browsers from inadvertently launching the native app.',
      },
    ],
  },
  {
    version: 'v3.7.1',
    date: '2026-11-09',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Resolved system theme not updating during automatic sunset/sunrise transitions while running or returning from background.',
      },
      {
        type: 'FIX',
        text: "Eliminated double/nested border artifact ('box within a box') around list cards on the Lists screen with solid card surfaces.",
      },
      {
        type: 'FIX',
        text: 'Fixed Tasks screen list options menu so Share list access, Edit list details, and Delete list open their respective dialogs directly on the active list.',
      },
    ],
  },
  {
    version: 'v3.7.0',
    date: '2026-11-08',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Redesigned task cards with a colored left priority stripe, card body tap to edit, a quick '+' subtask button, and deletion moved inside task details.",
      },
      {
        type: 'NEW',
        text: 'Dedicated subtask editing modal with pencil action, multiline text wrapping for long titles, and compact read-only duration badges.',
      },
      {
        type: 'IMPR',
        text: 'New subtask durations now default to blank/unset instead of pre-filling 5 minutes, and parent totals only count tasks with explicit durations.',
      },
      {
        type: 'IMPR',
        text: "Cleaned up the Tasks screen header with icon-only search, list options, and switch buttons, while hiding default 'Yours' and 'Private' labels.",
      },
    ],
  },
  {
    version: 'v3.6.0',
    date: '2026-11-07',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Over-the-air (OTA) updates support via expo-updates, enabling seamless background delivery of compatible app improvements.',
      },
      {
        type: 'IMPR',
        text: 'Added release channel, runtime fingerprint, update ID diagnostics, and a manual Check for Updates and Restart button in Settings.',
      },
      {
        type: 'IMPR',
        text: 'Redesigned the Lists screen with compact single-line rows, a top-right Simple/Details view toggle, and a cleaner action sheet for pin, share, edit, and delete.',
      },
      {
        type: 'IMPR',
        text: "The Lists screen task preview now hides completed tasks and subtasks so you only see what's left to do, with counts for completed items.",
      },
      {
        type: 'FIX',
        text: 'The new list button is now in the top header and no longer overlaps action buttons or list cards while scrolling.',
      },
    ],
  },
  {
    version: 'v3.5.2',
    date: '2026-11-06',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Lists can now have no category selected. New lists start with no category by default, and existing lists can clear their category back to None.',
      },
      {
        type: 'IMPR',
        text: 'The Tasks screen now shows both the reminder date and time on task cards so you can distinguish reminders on different days at a glance.',
      },
      {
        type: 'IMPR',
        text: 'When calendar sync is on but calendar access is turned off, a prompt lets you turn access back on, snooze with Not now, or turn off calendar sync.',
      },
      {
        type: 'FIX',
        text: 'The New Task sheet, task breakdown, list sheet and activity log now keep their action buttons fully visible above the system navigation bar on Android and iOS.',
      },
      {
        type: 'FIX',
        text: 'Turning push notifications off in Settings now remembers your choice and stays off, and Settings now detects when notifications or calendar access have been turned off in system settings.',
      },
    ],
  },
  {
    version: 'v3.5.1',
    date: '2026-11-05',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'The Settings screen now accounts for safe area insets above the floating tab bar, so the Log Out of sYnID button is fully accessible on phones with three-button navigation.',
      },
    ],
  },
  {
    version: 'v3.5.0',
    date: '2026-11-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Completed tasks now move into a Completed section at the bottom of each list, and completed subtasks into one at the bottom of the task's subtasks. It starts collapsed and shows how many items it holds; tap it to show them. Uncheck an item to move it back.",
      },
      {
        type: 'NEW',
        text: 'Choose how tasks are ordered: Date Created, Priority, Reminder Time or A to Z, the same options as on the web. Reminder Time is the default: tasks with a reminder come first, soonest first, then the rest by priority. Set it for all lists in Settings, or for one list when you edit it on the Lists tab. Subtasks follow the same order under their task.',
      },
      {
        type: 'NEW',
        text: 'Switch which list the Pinned List widget shows from the widget itself: tap the ⇄ button in its header, then tap a list. The widget changes right away and keeps that list after a restart. Tapping the list name still opens the list.',
      },
      {
        type: 'IMPR',
        text: 'On Collaborative lists, you can now delete tasks you added yourself right away, without waiting for the owner. Deleting tasks someone else added, or deleting the list, still sends a delete request the owner approves.',
      },
      {
        type: 'FIX',
        text: 'Text message settings now list all 8 phone carriers, the same as on the web, in a picker you tap to open. A carrier picked on the web now shows as selected here too, and you can pick "None (Twilio)" to go back to Twilio.',
      },
      {
        type: 'FIX',
        text: "Home screen list widgets now show tasks in the same order as the list in the app, using that list's task order or your Settings choice. The progress widget's next task is the first one in that order. The Up Next widget still shows the soonest reminder first.",
      },
    ],
  },
  {
    version: 'v3.4.2',
    date: '2026-10-31',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Collaborative lists are now view-only for guests, so only signed-in people can edit them. The sharing banner on your Collaborative lists now says so.',
      },
    ],
  },
  {
    version: 'v3.4.1',
    date: '2026-10-30',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'On Collaborative lists, signed-in collaborators can set reminders for themselves, and each reminder goes to the person who set it rather than the list owner.',
      },
      {
        type: 'FIX',
        text: 'Signing out now clears saved lists from this phone and resets home screen widgets right away.',
      },
    ],
  },
  {
    version: 'v3.4.0',
    date: '2026-10-29',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "If you sign in with Google, GitHub or a Microsoft work or school account, your profile photo now shows in Settings next to your email, with your initials if there's no photo.",
      },
      {
        type: 'NEW',
        text: 'If you haven\'t set a display name, the app can offer the name from your Google, GitHub or Microsoft account, once after you sign in and in Settings. It\'s only used if you choose "Use this name", and "No thanks" stops the offer in the app and on the web.',
      },
      {
        type: 'NEW',
        text: 'When you share a Private list as View-Only or Collaborative, sYnX reminds you that anyone with the link can see your display name.',
      },
      {
        type: 'NEW',
        text: 'On Collaborative lists, only the owner can delete tasks or the list right away. Everyone else sends a delete request the owner approves or declines, and tasks waiting on approval are marked clearly.',
      },
      {
        type: 'NEW',
        text: "Shared lists keep an Activity log for you (the owner): who changed tasks, who requested deletes, and from which IP. Collaborators and guests can't see it.",
      },
      {
        type: 'IMPR',
        text: 'If you own a list and someone asks to delete something, you get an in-app review panel (and a push notification when your phone is set up for reminders).',
      },
    ],
  },
  {
    version: 'v3.3.3',
    date: '2026-10-28',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: "Signing out, or being signed out because your session ended, now stops sYnX reminders on this phone right away, even when the session had already expired or you're offline. Signing out no longer waits on the network.",
      },
      {
        type: 'FIX',
        text: 'An expired session can no longer make the app repeat the same request in the background over and over, which wasted battery and data.',
      },
      {
        type: 'FIX',
        text: "On Android, tapping a shared sYnX list link (synx.christran.io followed by the list's ID) now opens the list in the app instead of the browser. Other sYnX web pages, like sign-in, still open in the browser.",
      },
    ],
  },
  {
    version: 'v3.3.2',
    date: '2026-10-27',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'New "When a task is done" setting under Device Calendar Integration: Mark as done (the default) keeps the event with ✅ in the title and the completion date in the description, or Delete event removes it. Un-checking a task restores its event.',
      },
      {
        type: 'NEW',
        text: 'New "Pick date & time" option next to the quick reminders when adding or editing a task: choose any day and time, like an exam two weeks out, without going through the Calendar tab. The chosen time shows on the pill, and a task\'s existing reminder appears there when you edit it. A short line under the reminders spells out when you\'ll be reminded, like "Reminds you tomorrow at 9:00 AM".',
      },
      {
        type: 'NEW',
        text: "Home time zone: repeating tasks keep their local time in your home zone, shown under Settings → Account, where you can switch it to this phone's zone. When you travel to another time zone, sYnX asks whether to switch your repeating reminders to the local time or keep your home time, and remembers your answer for that zone. One-time reminders don't change.",
      },
      {
        type: 'IMPR',
        text: 'Calendar events now show which list a task belongs to, like "sYnX Task · Groceries", in the event description.',
      },
      {
        type: 'IMPR',
        text: 'Calendar event descriptions mark priority with a color: 🟢 Low, 🟡 Medium, and 🔴 High.',
      },
      {
        type: 'IMPR',
        text: "What's New now lists each version's new features first, then improvements, then fixes.",
      },
      {
        type: 'IMPR',
        text: 'Adding a task from the Calendar tab now shows its 9:00 AM reminder for that day on the "Pick date & time" pill, and you can change the time or day there.',
      },
      {
        type: 'FIX',
        text: 'The sYnX notification icon shows in the status bar again, instead of a plain white square.',
      },
      {
        type: 'FIX',
        text: 'Tasks without a duration now sync to your calendar as an event at the reminder time with no length (9:00 to 9:00) instead of a made-up 15-minute block.',
      },
      {
        type: 'FIX',
        text: 'Tasks checked off from the home screen widget, the web app, or another device now update your calendar event the next time sYnX syncs, instead of leaving it as if the task were still open.',
      },
      {
        type: 'FIX',
        text: 'Changing the target calendar now moves your existing task events to the new calendar instead of leaving old copies behind.',
      },
      {
        type: 'FIX',
        text: 'Quick reminders (+5m to +60m) on a new task now always count from now. From the Calendar tab they used to be added to 9:00 AM on the selected day. When editing a task, they still push its existing reminder back.',
      },
      {
        type: 'FIX',
        text: 'Repeating tasks keep their time across daylight saving changes: a task that repeats every Monday at 9:00 AM stays at 9:00 AM after the clocks change instead of moving to 8:00 or 10:00. Monthly repeats on the 29th to 31st now land on the last day of shorter months instead of spilling into the next month.',
      },
    ],
  },
  {
    version: 'v3.3.1',
    date: '2026-10-26',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Flexible device calendar selection: Choose which calendar to sync tasks to, with zero-friction Google Calendar sync, local account guidance, and a 1-tap shortcut to open the calendar app.',
      },
      {
        type: 'FIX',
        text: 'Standardized changelog category badge widths (NEW, IMPR, FIX) so tags align uniformly across all items.',
      },
      {
        type: 'FIX',
        text: 'Raised the floating action button (+) across Tasks, Calendar, and Lists to float comfortably above the navigation bar with safe-area insets.',
      },
      {
        type: 'FIX',
        text: "Checking off a task in the Pinned List or Active List widget now completes it in sYnX, even when the pinned list isn't the list you have open. Tapping the checkbox used to tick it on the widget without saving.",
      },
      {
        type: 'FIX',
        text: "Widget checkoffs made while you're offline stay saved until sYnX can sync them, instead of being lost if the first try fails.",
      },
      {
        type: 'FIX',
        text: 'The Progress widget ring now matches the web app: it always shows its background track (even at 0%), fills clockwise from the top, and shows the percentage in the middle.',
      },
    ],
  },
  {
    version: 'v3.3.0',
    date: '2026-10-25',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Android home screen widgets: Active List (4x2 resizable) with task checkoff, subtask count, and quick deep-linking.',
      },
      {
        type: 'NEW',
        text: 'Pinned List & Up Next widget (4x2 resizable): Pin any owned or shared list to your home screen or view upcoming reminders.',
      },
      {
        type: 'NEW',
        text: 'List Progress & Quick Add widget (2x2 / 2x1 adaptive): Material You circular progress ring and 1-tap task creation.',
      },
      {
        type: 'NEW',
        text: 'Pin to Widget action on Lists: Easily pin any list to your home screen widget from My lists or Shared with me.',
      },
      {
        type: 'IMPR',
        text: 'Upgraded mobile runtime to Expo SDK 58, React 19.3, and React Native 0.88.0.',
      },
      {
        type: 'IMPR',
        text: 'Offline widget completion queue: Check off tasks from your home screen offline; sYnX safely replays and syncs them when reconnected.',
      },
      {
        type: 'IMPR',
        text: 'Background widget refresh: Periodic background sync keeps widget snapshots fresh across shared and collaborative lists.',
      },
      {
        type: 'FIX',
        text: 'Device calendar sync asks for calendar permission again and works with the updated calendar module; if access is blocked, Settings offers a shortcut to turn it on.',
      },
    ],
  },
  {
    version: 'v3.2.1',
    date: '2026-10-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Lists screen splits into My lists and Shared with me — opening a shared link remembers it across devices.',
      },
      {
        type: 'NEW',
        text: "Shared lists show the owner's display name on Tasks (instead of a generic “Shared with you”).",
      },
      {
        type: 'NEW',
        text: 'Settings lets you set a display name shown on lists you share (your email stays private).',
      },
      {
        type: 'IMPR',
        text: 'Stay signed in for weeks or months — the app quietly renews your session in the background and only asks you to sign in again if renewal fails.',
      },
      {
        type: 'IMPR',
        text: 'Recurring tasks still move to the next reminder when marked done; a "Rescheduled for …" toast makes that clear instead of looking like the check snapped back.',
      },
      {
        type: 'FIX',
        text: 'Marking a task done sends the intended done/undone state (not a blind flip), so a double tap on Tasks, Calendar, or a subtask no longer cancels itself.',
      },
      {
        type: 'FIX',
        text: 'The checkbox locks while saving, updates immediately, and rolls back with an error toast if the request fails.',
      },
    ],
  },
  {
    version: 'v3.2.0',
    date: '2026-10-23',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Tasks screen shows which list you're in (Yours vs Shared with you) with a Switch control to jump to My Lists.",
      },
      {
        type: 'NEW',
        text: 'Friendly notification prompt after sign-in — enable reminders without digging into Settings; tokens refresh automatically when permission is already granted.',
      },
      {
        type: 'NEW',
        text: 'Settings includes your sYnID account, a System theme option, autosaved reminder channels, and a simple Push notifications toggle.',
      },
      {
        type: 'IMPR',
        text: 'Failed saves show a toast and keep the sheet open; task load errors offer Retry instead of looking empty; offline shows a cached-copy note.',
      },
      {
        type: 'IMPR',
        text: 'Larger tap targets, clearer priority and reminder pills, friendlier calendar dates, and better contrast for muted text and version badges.',
      },
      {
        type: 'IMPR',
        text: 'Subtask minutes and titles edit locally and save on blur; list create/edit/share use bottom sheets with keyboard avoidance.',
      },
      {
        type: 'IMPR',
        text: 'Readable type scale and centered wide-screen layout for tablets.',
      },
      {
        type: 'FIX',
        text: "Android / EAS builds now use the same version as What's New (3.2.0) — fixed app config drift that left the store-visible version stuck on 3.0.2.",
      },
    ],
  },
  {
    version: 'v3.1.0',
    date: '2026-10-22',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Opened lists show a clear permission banner on Tasks and Calendar — Private, View-Only, or Collaborative — whether you own the list or opened a shared link.',
      },
      {
        type: 'NEW',
        text: "If a shared list is private, missing, or can't load, you'll see a friendly message with a Go to my lists button instead of a blank screen.",
      },
      {
        type: 'NEW',
        text: 'Each list card on My Lists now shows its share mode (Private, View-Only, or Collaborative).',
      },
      {
        type: 'IMPR',
        text: "View-Only lists hide add, edit, delete, and check-off controls on Tasks and Calendar so you can't start an edit that would fail.",
      },
      {
        type: 'FIX',
        text: 'Opening a shared list link keeps that list open after you sign in, instead of jumping back to one of your own lists.',
      },
    ],
  },
  {
    version: 'v3.0.2',
    date: '2026-08-03',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed deep link URL parsing to support root UUID list links (https://synx.christran.io/:id).',
      },
      {
        type: 'FIX',
        text: 'Updated shared list link format to match live web application routes.',
      },
      {
        type: 'FIX',
        text: 'Updated logout flow to invalidate central OpenAuth server session on sign-out.',
      },
      {
        type: 'FIX',
        text: 'Fixed task search filtering so searching subtask text displays the parent task and its nested subtasks.',
      },
      {
        type: 'FIX',
        text: 'Fixed subtask creation in task breakdown modal by subscribing directly to query cache.',
      },
      {
        type: 'FIX',
        text: "Fixed Quick Reminder payload validation when selecting 'None' for new task creation.",
      },
      {
        type: 'FIX',
        text: 'Fixed Calendar Sync toggle to recognize pre-granted OS calendar permissions.',
      },
    ],
  },
  {
    version: 'v3.0.1',
    date: '2026-08-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added pull-to-refresh on Lists screen and automatic data refresh on screen navigation.',
      },
      {
        type: 'NEW',
        text: 'Added optimistic cache updates across list creations, edits, deletions, and categories.',
      },
      {
        type: 'IMPR',
        text: 'Separated mobile changelog constants to dedicated mobile constants module.',
      },
      {
        type: 'IMPR',
        text: 'Change default value for task duration from 15 minutes to null.',
      },
      {
        type: 'FIX',
        text: 'Resolve Expo SDK 57 version mismatches and EAS monorepo module resolution.',
      },
    ],
  },
  {
    version: 'v3.0.0',
    date: '2026-08-01',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added native device calendar sync integration (expo-calendar).',
      },
      {
        type: 'NEW',
        text: "Added native What's New / Version Log popup and Settings menu launcher.",
      },
      {
        type: 'FIX',
        text: 'Fixed task creation on selected calendar date in Calendar screen.',
      },
    ],
  },
  {
    version: 'v2.0.2',
    date: '2026-07-30',
    changes: [
      {
        type: 'NEW',
        text: 'Enabled list sharing via system UI.',
      },
      {
        type: 'NEW',
        text: 'Enabled adding a reminder to date selected on Calendar.',
      },
      {
        type: 'IMPR',
        text: 'Converted from queued database operations to real-time CRUD operations.',
      },
      {
        type: 'IMPR',
        text: 'Improved dropdown styling, task duration inputs, list categories, and sub-task hierarchy.',
      },
      {
        type: 'FIX',
        text: 'Grouped subtask items under parent tasks and filtered child items out of top-level views.',
      },
    ],
  },
  {
    version: 'v2.0.1',
    date: '2026-07-29',
    changes: [
      {
        type: 'IMPR',
        text: 'Use list title as push notification subject',
      },
    ],
  },
  {
    version: 'v2.0.0',
    date: '2026-07-28',
    changes: [
      {
        type: 'NEW',
        text: 'Added mobile app dark/light pastel theming, tactile haptics, and task breakdown UI.',
      },
      {
        type: 'NEW',
        text: 'Added category support and task duration estimation pickers.',
      },
      {
        type: 'IMPR',
        text: 'Single-column active preview layout for mobile lists.',
      },
      {
        type: 'FIX',
        text: 'Wrapped Mobile App with SafeAreaProvider for notch and status bar bounds.',
      },
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-07-27',
    changes: [
      {
        type: 'NEW',
        text: 'Added pull-to-refresh and manual refresh controls.',
      },
      {
        type: 'NEW',
        text: 'Added unsaved settings confirmation prompt.',
      },
      {
        type: 'IMPR',
        text: 'Upgraded mobile runtime to Expo SDK 57, React 19, and React Native 0.86.0.',
      },
      {
        type: 'FIX',
        text: 'Fixed Android status bar styling and push token retrieval.',
      },
    ],
  },
  {
    version: 'v1.0.0',
    date: '2026-07-26',
    changes: [
      {
        type: 'NEW',
        text: 'Initial Android & iOS Mobile App deployment with Expo.',
      },
      {
        type: 'NEW',
        text: 'Installed react-native-svg peer dependency and excluded typescript from validation.',
      },
    ],
  },
];
