import type { ReleaseNote } from '@synx/shared/changelog';

export const WEB_VERSION = 'v7.10.0';

export const WEB_CHANGELOG: ReleaseNote[] = [
  {
    version: WEB_VERSION,
    date: '2027-01-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added local time tracking for Guest Mode lists, including duration recording from running timers, the "How long did it take?" quick-pick toast on untimed check-offs, and per-task completion stats.',
      },
      {
        type: 'NEW',
        text: 'Guest Mode completion history and active timers now carry over when importing guest lists on sign-in, with deduplication on retries.',
      },
      {
        type: 'NEW',
        text: 'Added a new System theme option in Appearance settings that automatically follows your OS light/dark preference (Pastel / Midnight Indigo) and replaces Christmas as the default theme while keeping Christmas selectable.',
      },
      {
        type: 'FIX',
        text: 'Fixed Usage Metrics (Lists, Tasks, and Done %) in the Guest Mode profile modal showing zeros instead of counting browser-stored lists.',
      },
    ],
  },
  {
    version: 'v7.9.6',
    date: '2027-01-01',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed Guest Mode task creation firing an unnecessary server request that could clear text typed into the quick-add input right after adding a task.',
      },
    ],
  },
  {
    version: 'v7.9.5',
    date: '2026-12-31',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed Profile Settings showing a blank Home time zone or an unexpected unsaved-changes prompt when opened right after signing in.',
      },
    ],
  },
  {
    version: 'v7.9.4',
    date: '2026-12-30',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Fixed pending "Clear completed" delete requests not showing up on shared lists.',
      },
      {
        type: 'FIX',
        text: 'Fixed edit-conflict recovery losing the latest server version of a task after reloading the page when the task has no reminder.',
      },
    ],
  },
  {
    version: 'v7.9.3',
    date: '2026-12-30',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Improved PWA installability for Microsoft Edge and mobile browsers with a lightweight non-caching service worker and richer app manifest screenshots.',
      },
    ],
  },
  {
    version: 'v7.9.2',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Reduced Google Tasks daily API quota usage by caching OAuth access tokens, excluding token refreshes from the daily sync quota, and spacing background pulls to 30 minutes.',
      },
    ],
  },
  {
    version: 'v7.9.1',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Automatically reloads stale browser tabs when a new version is deployed instead of showing a module-load error.',
      },
      {
        type: 'FIX',
        text: 'Fixed the malformed Share List icon in the web task toolbar.',
      },
    ],
  },
  {
    version: 'v7.9.0',
    date: '2026-12-29',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Revamped Settings into a categorized hub (Account, Appearance, Tasks, Notifications, Integrations, About) with deep-link support matching mobile.',
      },
      {
        type: 'NEW',
        text: 'Server-backed account settings now sync in real time across signed-in devices without overwriting unsaved edits.',
      },
      {
        type: 'IMPR',
        text: 'Lists now load and refresh faster when you are signed in.',
      },
      {
        type: 'FIX',
        text: 'Newly added tasks and subtasks now appear right away before the server responds, update to the saved item once confirmed, stay visible during background refreshes, and are removed with an error notice if saving fails.',
      },
    ],
  },
  {
    version: 'v7.8.1',
    date: '2026-12-28',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Lowered the Google Tasks pull cooldown from 2 minutes to 30 seconds for faster background updates.',
      },
      {
        type: 'FIX',
        text: 'Made Google Tasks list syncing opt-in on connect instead of auto-creating Google Task lists for every existing sYnX list, and immediately pushes existing tasks and subtasks (parents before subtasks) whenever a list is enabled.',
      },
      {
        type: 'FIX',
        text: 'Respected remote deletions from Google Tasks during push instead of resurrecting deleted tasks unless edited locally after the last sync, and renaming a synced list now only updates the Google list title without re-pushing unchanged tasks.',
      },
    ],
  },
  {
    version: 'v7.8.0',
    date: '2026-12-26',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added two-way Google Tasks sync alongside calendar sync, with one Google task list per sYnX list, automatic background sync on app open, per-list opt-out, optional import for existing Google lists, and a quick toast when updates arrive from Google Tasks.',
      },
      {
        type: 'NEW',
        text: 'Added a Privacy Policy page (/privacy) explaining how sYnX handles your data and follows Google API Limited Use requirements.',
      },
      {
        type: 'IMPR',
        text: 'Improved backend reliability monitoring and privacy scrubbing for MCP integrations.',
      },
    ],
  },
  {
    version: 'v7.7.0',
    date: '2026-12-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added a branded /download/android page with Open Graph link previews, version badge, direct APK download button, and sideload instructions.',
      },
      {
        type: 'NEW',
        text: 'Added MCP discovery endpoints (/.well-known/mcp/server-card.json and /.well-known/mcp), Official MCP Registry metadata (server.json), a one-click VS Code install link, and copyable setup snippets for Claude Code, VS Code, Cursor, and Gemini CLI on /features#mcp and in Web Settings.',
      },
      {
        type: 'IMPR',
        text: 'Hardened MCP OAuth 2.1 with resource-scoped audience isolation (/mcp only), per-tool scope enforcement, verified client attribution in List History, and per-client rate limiting.',
      },
      {
        type: 'IMPR',
        text: 'Unified in-list search query highlighting in task and subtask titles to use the shared match-range highlighter for consistent, regex-safe highlighting.',
      },
      {
        type: 'IMPR',
        text: 'Refreshed the sYnX brand icon, multi-size favicons, full-bleed Apple touch icon, maskable icon, and PWA manifest bundle.',
      },
    ],
  },
  {
    version: 'v7.6.0',
    date: '2026-12-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an OAuth-protected remote Streamable HTTP MCP server at https://synx.christran.io/mcp (with RFC 9728 discovery) so AI clients can securely read, search, create, update, and complete lists and tasks with live sync and Wishlist Surprise Mode privacy.',
      },
      {
        type: 'NEW',
        text: "Enhanced natural-language quick-add parsing with specific day-of-month recurrence (such as 'every 15th') and #list routing to automatically save new tasks into matching lists.",
      },
      {
        type: 'NEW',
        text: 'Expanded deep link and URL query support (?q=, ?date=, ?action=newTask) and updated Open in App to preserve the active list, Smart View, Time Insights, or open task.',
      },
      {
        type: 'IMPR',
        text: 'Hardened Wishlist link unfurling on the Worker and switched the Wishlist URL button from Autofill to Paste for faster gift entry.',
      },
    ],
  },
  {
    version: 'v7.5.1',
    date: '2026-12-22',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Hid task and reminder controls, filters, sort dropdown, calendar switcher, bulk selection, and overdue triage banner in Wishlist Mode on web for parity with mobile, keeping a compact single-row toolbar with Search, Add Gift, Activity, and Share.',
      },
    ],
  },
  {
    version: 'v7.5.0',
    date: '2026-12-22',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Wishlist Mode with automatic product link autofill, store badges, guest claiming with undo, and a spoiler-free Surprise Mode for list owners.',
      },
      {
        type: 'NEW',
        text: 'Added a per-list Mute/Unmute notifications toggle on shared editable lists in the sidebar so collaborators can opt out of reminders without losing list access.',
      },
      {
        type: 'IMPR',
        text: 'Streamlined the mobile web list view with a compact header, expandable quick-add controls, and a single-row toolbar so tasks appear immediately above the fold.',
      },
      {
        type: 'IMPR',
        text: 'Faster web page loads with lazy-loaded modals and self-hosted fonts, improved accessibility, and rich link previews when sharing public lists or wishlists.',
      },
    ],
  },
  {
    version: 'v7.4.2',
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
    version: 'v7.4.1',
    date: '2026-12-19',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Synced Smart Views (Today, Overdue, Upcoming, Unscheduled) and Time Insights with the ?view= URL parameter so browser Back/Forward navigates cleanly across views and page reloads preserve the active view.',
      },
    ],
  },
  {
    version: 'v7.4.0',
    date: '2026-12-18',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added an opt-in Christmas ("Winter Night") theme with frosted-ice chrome, falling snow, a gliding Santa sleigh, a task-celebrating snowman, check-off sparkles, and a Festive animations toggle (respecting OS Reduce Motion).',
      },
      {
        type: 'IMPR',
        text: 'Added shared unsaved-changes navigation guards (beforeunload and in-app route blocking) across task/list modals, inline editing, task creation, and settings, plus debounced persistent draft auto-save with mobile tab-kill flush and one-click draft discard.',
      },
    ],
  },
  {
    version: 'v7.3.0',
    date: '2026-12-17',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added the cross-list Unscheduled Smart View in the sidebar (with one-click Today/Tomorrow quick scheduling, Selection Mode, an "All lists" jump from the Calendar Unscheduled panel, and expandable inline subtasks across Smart Views).',
      },
      {
        type: 'NEW',
        text: 'Added Selection Mode and a floating Bulk Action Bar across list and Smart Views (Today, Overdue, Upcoming, Unscheduled) to complete, reschedule, move, or delete multiple tasks at once, with Shift+Click range select and a 5-second Undo window for bulk deletes.',
      },
      {
        type: 'IMPR',
        text: 'Recurring tasks now keep their original schedule anchor when you reschedule a single occurrence or triage overdue tasks, with a choice in the task editor to update only this occurrence or the recurring schedule.',
      },
      {
        type: 'FIX',
        text: 'Checking off a parent task with open subtasks from any Smart View now prompts you to complete them too, keep them open as top-level tasks, or cancel.',
      },
    ],
  },
  {
    version: 'v7.2.1',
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
    version: 'v7.2.0',
    date: '2026-12-15',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added Time Tracking & Focus Insights dashboard (daily focus chart, list breakdown, estimate accuracy, streaks, and CSV export) plus a persistent sticky active timer bar with live tab-title timer, estimate calibration coaching, and forgotten-timer adjustment.',
      },
      {
        type: 'NEW',
        text: 'Added Smart Views (Today, Overdue, and Upcoming) in the sidebar aggregating tasks across all lists (including Guest Mode) with source-list badges, timers, and inline editing.',
      },
      {
        type: 'NEW',
        text: 'Added global cross-list search and a Cmd/Ctrl+K quick switcher to jump to any list or task or quick-add directly.',
      },
      {
        type: 'NEW',
        text: 'You can now move tasks between lists from the Edit Task dialog, preserving subtasks, reminders, recurrence, and completion history.',
      },
      {
        type: 'NEW',
        text: 'Added global keyboard shortcuts (/, n/c, j/k, ?, Esc) and the Keyboard Shortcuts cheat sheet across list and calendar views.',
      },
      {
        type: 'IMPR',
        text: 'Added one-tap overdue task rescheduling to Today or Tomorrow from Overdue Smart View and list headers, plus amber highlighting for missed reminder times earlier today.',
      },
    ],
  },
  {
    version: 'v7.1.1',
    date: '2026-12-13',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Pressing Enter now submits the Create, Rename, and Edit Category list dialogs, submit buttons stay disabled when a list name is blank, and the chosen category tag is saved when creating a list.',
      },
    ],
  },
  {
    version: 'v7.1.0',
    date: '2026-12-12',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Tasks with unsaved edits now show an "Unsaved edit" marker, and sidebar lists show unsaved draft counts.',
      },
      {
        type: 'IMPR',
        text: "Adding a task now releases field focus after submit (hold Shift+Enter or Ctrl/Cmd+Enter to keep adding), and opening an existing task's edit dialog no longer auto-focuses the title.",
      },
    ],
  },
  {
    version: 'v7.0.0',
    date: '2026-12-10',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Tasks, lists, and shared lists now update live across your open devices and collaborators without refreshing.',
      },
      {
        type: 'NEW',
        text: 'When a task edit fails or conflicts with a change from another device, tap "Reopen" on the notice to restore your draft and choose Keep mine or Use latest for any conflicting fields.',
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
        text: 'Completing, deleting, or rescheduling a task no longer leaves stale reminders firing on a second phone or tablet.',
      },
      {
        type: 'FIX',
        text: 'Task detail edits and inline renames are no longer lost when a save fails after the dialog closes — your draft stays saved on this browser across reloads until it saves or you dismiss it, and signing out warns first before discarding unsaved edits.',
      },
      {
        type: 'FIX',
        text: 'Fixed rare multi-device and shared-list issues where undoing a repeating task, reordering a list, or completing subtasks could conflict with changes made on another device.',
      },
    ],
  },
  {
    version: 'v6.1.0',
    date: '2026-12-04',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Click a task or subtask on the list (or calendar) to open its details: edit text, priority, reminder, repeat, and duration, start or stop the timer, see timing stats, and browse recent completion history when signed in.',
      },
      {
        type: 'NEW',
        text: 'Tasks now support a Bi-weekly repeat cadence and custom repeat intervals (every N days, weeks, months, or years) in pickers and Smart Quick Add.',
      },
      {
        type: 'NEW',
        text: 'Stay signed in to up to 5 accounts at once and switch between them from Profile Settings; signing out auto-switches when one account remains or prompts you to pick when multiple remain.',
      },
      {
        type: 'IMPR',
        text: 'Smart Quick Add now understands natural priority words like "high priority", "urgent", "medium", and "low", and shows an example hint in the task input.',
      },
      {
        type: 'IMPR',
        text: 'Simplified task and subtask rows on web: metadata badges are only shown when set and open the task details modal on click, with a ••• menu for Edit details, Rename, and Delete, plus quick reminder presets in the details modal.',
      },
      {
        type: 'IMPR',
        text: 'Signing in now asks which browser guest lists to import instead of importing silently, keeps unchecked or declined lists in local guest storage, and renames duplicate list titles with " (Guest)".',
      },
      {
        type: 'FIX',
        text: 'Ordinary dialogs now close when you click outside them (or press Escape), and ask before discarding unsaved input; confirmations stay open until you pick a button.',
      },
      {
        type: 'FIX',
        text: 'Completing a parent task from the calendar view now asks what to do with open subtasks too, repeating tasks reset their subtasks for each new cycle, and Clearing Completed or reopening subtasks keeps parents and subtasks cleanly in sync.',
      },
      {
        type: 'FIX',
        text: 'Completing the same repeating task occurrence from two devices or offline replays no longer advances the schedule twice.',
      },
    ],
  },
  {
    version: 'v6.0.0',
    date: '2026-12-01',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Smart quick add detects dates, times, repeats, priority, and duration as you type in the add-task form and calendar quick add, with dismissible chips (Esc dismisses the latest chip).',
      },
      {
        type: 'NEW',
        text: 'Start/Stop task timers (▶ / ⏱) in both the task list and calendar, with per-task completion timing stats (last duration or recurring average vs estimate).',
      },
      {
        type: 'NEW',
        text: 'Smart Quick Add toggle in Profile Settings to enter task titles literally when turned off, quick-pick duration buttons (15m, 30m, 1h, Skip) in the toast after untimed check-offs, Undo on repeating task completions, and CSV export of your completion log.',
      },
      {
        type: 'NEW',
        text: 'Archive completed lists to tuck them out of your active lists (including a collapsible Archived section in the sidebar, one-click archive suggestions when all tasks are done, auto-unarchive when you add a task, and a Profile Settings toggle).',
      },
      {
        type: 'NEW',
        text: 'Custom Manual task sort mode and in-list reordering with Move Up and Move Down controls for tasks and subtasks, synced across web and mobile (plus tied-group reordering within sorted views).',
      },
      {
        type: 'IMPR',
        text: 'Activity log is now available for all of your lists, including private lists.',
      },
      {
        type: 'FIX',
        text: 'Checking off a repeating task now logs "Completed a task" instead of "Marked a task incomplete" in the shared-list activity log.',
      },
    ],
  },
  {
    version: 'v5.7.0',
    date: '2026-11-16',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Checking off a task that has open subtasks now prompts you to complete them too, keep them open as top-level tasks, or cancel (#213).',
      },
      {
        type: 'IMPR',
        text: 'Task check-off, rename, and priority updates now respond optimistically with React 19 useOptimistic and automatically revert with an error notice if saving fails (#170).',
      },
      {
        type: 'IMPR',
        text: 'Enabled React Compiler 1.0 across web components and hooks to automatically memoize task lists and reduce unnecessary re-renders (#171).',
      },
      {
        type: 'IMPR',
        text: 'Added route-level error boundaries on list and authentication web routes so loader and action failures show clear recovery options (#169).',
      },
      {
        type: 'FIX',
        text: 'Root-page form actions with a ?redirectTo= target now verify list access before acting and fall back to your primary list when that target is inaccessible (#201).',
      },
    ],
  },
  {
    version: 'v5.6.5',
    date: '2026-11-10',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Added /list/:id web route support and aligned shared list links across web and mobile platforms.',
      },
      {
        type: 'FIX',
        text: 'Web sign-in on mobile browsers now stays in the browser by completing authentication directly on the root path without issuing external redirects to list UUIDs that trigger Android App Links (#196).',
      },
    ],
  },
  {
    version: 'v5.6.4',
    date: '2026-11-09',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Signing in to sYnX web in mobile browsers now reliably finishes in the browser and returns to your active list without getting stuck at the sign-in finalizing screen or launching the mobile app.',
      },
    ],
  },
  {
    version: 'v5.6.3',
    date: '2026-11-07',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Streaming deferred loader data: lists and tasks paint immediately while owner activity logs, cross-list delete queues, and provider profile avatars stream in via Suspense.',
      },
      {
        type: 'IMPR',
        text: 'Instant sidebar list switching: switching lists in the sidebar now uses client-side routing with hover prefetching instead of full-page document reloads.',
      },
    ],
  },
  {
    version: 'v5.6.2',
    date: '2026-11-06',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Lists can now be created without a category tag by default, and existing lists can clear their category back to None.',
      },
      {
        type: 'FIX',
        text: 'The estimated duration popover on tasks now opens on screen when tapped on narrow mobile screens instead of overflowing the left edge.',
      },
    ],
  },
  {
    version: 'v5.6.1',
    date: '2026-11-05',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Task pickers on the last tasks in a list now float above scrolling containers and open upward when near the bottom of the screen, so they never get clipped inside the task list.',
      },
    ],
  },
  {
    version: 'v5.6.0',
    date: '2026-11-04',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Upgraded the web runtime from Remix 2 to React Router 8 and Vite 8 with Cloudflare Vite plugin, delivering compile-time route type safety and retiring turbo-stream.',
      },
    ],
  },
  {
    version: 'v5.5.1',
    date: '2026-11-03',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'When you create a list or change its category tag, each preset category in the picker now shows its emoji, like 🛒 Shopping or 🎬 Movies, the same as on mobile.',
      },
      {
        type: 'FIX',
        text: "The progress ring next to a list's name now counts subtasks too, so checking one off moves it, and a list's category tag now shows its preset category's emoji, like 🛒 for Shopping or 🎬 for Movies.",
      },
      {
        type: 'FIX',
        text: "On phones and other touch screens, the rename and Add Tag buttons next to a list's name are now always shown instead of appearing only after a tap.",
      },
    ],
  },
  {
    version: 'v5.5.0',
    date: '2026-11-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Completed tasks now move into a Completed section at the bottom of the list, and completed subtasks into one at the bottom of their task's subtasks. It starts collapsed and shows how many items it holds; click it to show them. Uncheck an item to move it back.",
      },
      {
        type: 'IMPR',
        text: 'On Collaborative lists, you can now delete tasks you added yourself right away, without waiting for the owner. Deleting tasks someone else added, or a task with subtasks someone else added, still sends a delete request the owner approves, and so does deleting the whole list. Clear completed removes your own completed tasks right away and sends one request for the rest.',
      },
      {
        type: 'IMPR',
        text: "A list's Sort by now starts on Reminder Time, and tasks without a reminder follow by priority. The choice you pick is remembered for each list on this browser, and subtasks now follow the same order under their task.",
      },
    ],
  },
  {
    version: 'v5.4.3',
    date: '2026-11-01',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'When searching a list, matching subtasks now display under their parent task name with search matches highlighted, while non-matching subtasks are hidden.',
      },
    ],
  },
  {
    version: 'v5.4.2',
    date: '2026-10-31',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: "Shared lists are now view-only for guests, even in Collaborative mode. To add, check off, edit or request deletes on someone else's shared list, you must sign in. Lists you make as a guest in your own browser are unaffected.",
      },
      {
        type: 'FIX',
        text: 'Checking off a repeating task on a shared list is now correctly logged as completed in the Activity log instead of incomplete.',
      },
      {
        type: 'FIX',
        text: 'As a guest, estimated durations chosen when adding a task to your browser list now save instead of being dropped.',
      },
    ],
  },
  {
    version: 'v5.4.1',
    date: '2026-10-30',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: "On Collaborative lists, signed-in collaborators can set reminders for themselves. Each reminder goes to the person who set it rather than the list owner, and only that person can edit the task's wording while the reminder is active.",
      },
      {
        type: 'FIX',
        text: 'When you sign in and your guest lists are saved to your account, subtasks now stay attached to their parent tasks.',
      },
      {
        type: 'FIX',
        text: "Fixed an issue where pages wouldn't load their data, leaving the side menu, stats and settings unresponsive.",
      },
    ],
  },
  {
    version: 'v5.4.0',
    date: '2026-10-29',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "If you sign in with Google, GitHub or a Microsoft work or school account, your profile photo now shows in the side menu and in Profile, with your initials as before if there's no photo or it can't load.",
      },
      {
        type: 'NEW',
        text: 'If you haven\'t set a display name, sYnX can offer the name from your Google, GitHub or Microsoft account, in a one-time message after you sign in and in Profile. It\'s only used if you choose "Use this name", and "No thanks" stops the offer on the web and in the phone app.',
      },
      {
        type: 'NEW',
        text: "The Share menu now reminds you that anyone with a shared list's link can see your display name, including when you switch a list from Private to View-Only or Collaborative.",
      },
      {
        type: 'NEW',
        text: 'On Collaborative lists, only you (the owner) can delete tasks, clear completed tasks, or delete the list right away. Collaborators and guests send a delete request you approve or decline, and tasks waiting on approval are marked clearly.',
      },
      {
        type: 'NEW',
        text: "Shared lists keep an Activity log for you (the owner): who added, edited, completed or deleted tasks, who requested deletes, and from which IP. Collaborators and guests can't see it. Entries older than 90 days are removed automatically.",
      },
      {
        type: 'IMPR',
        text: "Private and View-Only lists still work the same: View-Only can't delete, and Private stays owner-only.",
      },
    ],
  },
  {
    version: 'v5.3.1',
    date: '2026-10-28',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Pages and the sYnX phone app load faster: the server no longer re-checks the database layout on every request, and the busiest lookups (your lists, their tasks and due reminders) now use indexes.',
      },
      {
        type: 'IMPR',
        text: "Guests (not signed in) can still add, check off, edit and delete tasks on lists shared as Collaborative. Setting reminders or repeats on someone else's list now needs you to sign in, and lists you make as a guest stay in your browser until you sign in.",
      },
      {
        type: 'IMPR',
        text: "Task names can be up to 1,000 characters, list names up to 100 and categories up to 50, and a list holds up to 1,000 tasks. You'll see a short message if you hit a limit.",
      },
      {
        type: 'IMPR',
        text: 'If you\'ve set a display name, the profile at the bottom of the side menu now shows your name with your email underneath (and your initials in the circle) instead of "Synced Profile". Without a display name it still shows your email.',
      },
      {
        type: 'FIX',
        text: 'Signing out of the sYnX phone app now always stops reminders on that phone, even if the session had already expired. Reminders also stop being sent to phones that no longer have the app.',
      },
      {
        type: 'FIX',
        text: "Light Pastel theme is readable again: task names, the list title, the sYnX logo, menus and pop-ups now use dark text that's easy to read on the light background, and cards, borders and the calendar no longer look washed out or grey.",
      },
      {
        type: 'FIX',
        text: "On phones and narrow windows, a task's name gets its own line and its badges (time, priority, reminder, repeat) wrap underneath, so long names are no longer squeezed down to a few letters. The edit and delete buttons now show on touch screens too, and the priority picker in the add-task bar no longer gets cut off.",
      },
      {
        type: 'FIX',
        text: 'The confetti for finishing a list no longer jumps around if the page updates while it plays.',
      },
      {
        type: 'FIX',
        text: "As a guest, renaming a list from its title, changing a list's category, and checking off, editing, rescheduling or quick-adding tasks in the calendar now save to your guest lists instead of being lost.",
      },
    ],
  },
  {
    version: 'v5.3.0',
    date: '2026-10-27',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Home time zone setting in your profile: repeating tasks keep their local time in this zone. Search the list or use this browser's zone. It's filled in from your browser the first time and only changes when you change it.",
      },
      {
        type: 'FIX',
        text: 'Repeating tasks keep their time across daylight saving changes: a task that repeats every Monday at 9:00 AM stays at 9:00 AM after the clocks change instead of moving to 8:00 or 10:00. Monthly repeats on the 29th to 31st now land on the last day of shorter months instead of spilling into the next month.',
      },
    ],
  },
  {
    version: 'v5.2.2',
    date: '2026-10-26',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: "What's New now lists each version's new features first, then improvements, then fixes.",
      },
    ],
  },
  {
    version: 'v5.2.1',
    date: '2026-10-25',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Standardized changelog category badge widths (NEW, IMPR, FIX) so tags align uniformly across all items.',
      },
      {
        type: 'FIX',
        text: 'Security: sYnX now only accepts sign-ins issued to sYnX itself. A sign-in token from another app that uses the same sYnID account can no longer be used to open your lists.',
      },
    ],
  },
  {
    version: 'v5.2.0',
    date: '2026-10-24',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Set a display name in your profile — shared lists show your name instead of a generic label (your email is never shared).',
      },
      {
        type: 'NEW',
        text: 'Sidebar splits into My lists and Shared with me. Opening a shared link remembers it across devices; you can remove a list from Shared with me anytime.',
      },
      {
        type: 'IMPR',
        text: "Shared list views show the owner's display name in the header and view-only banner.",
      },
      {
        type: 'IMPR',
        text: 'Seamless 14-day stay-signed-in with silent session renewal and 15-minute access token rotation.',
      },
    ],
  },
  {
    version: 'v5.1.4',
    date: '2026-10-23',
    title: "What's new?",
    changes: [
      {
        type: 'IMPR',
        text: 'Recurring tasks still reschedule when marked done; you now get a short check animation and a "Rescheduled for …" toast so it does not look like the check snapped back.',
      },
      {
        type: 'FIX',
        text: 'Marking a task done now sends the intended done/undone state instead of blindly flipping, so a double tap no longer cancels itself.',
      },
      {
        type: 'FIX',
        text: 'The checkbox stays locked while a mark-done request is in flight, with an optimistic update and an error toast if the save fails.',
      },
    ],
  },
  {
    version: 'v5.1.3',
    date: '2026-10-18',
    title: "What's new?",
    changes: [
      {
        type: 'FIX',
        text: 'Web sign-in now uses PKCE S256 (required by sYnID) and validates OAuth state before exchanging the authorization code.',
      },
      {
        type: 'FIX',
        text: 'Logout clears the sYnX session cookie when logout is confirmed via sYnID or /logout?local=true (not before the central logout redirect).',
      },
      {
        type: 'FIX',
        text: 'Reminder emails HTML-escape task text and list titles so collaborative list content cannot inject markup into notification emails.',
      },
      {
        type: 'FIX',
        text: 'Fixed sYnID logout Cancel and return: sYnX no longer clears synx_auth_session before redirecting to central logout.',
      },
    ],
  },
  {
    version: 'v5.1.2',
    date: '2026-08-03',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: "Added 'Open in App' button to mobile header on list pages for seamless mobile app handoff.",
      },
      {
        type: 'FIX',
        text: 'Fixed deep link routing for direct root list URLs.',
      },
      {
        type: 'FIX',
        text: 'Fixed task search filtering so searching subtask text displays the parent task and its nested subtasks.',
      },
    ],
  },
  {
    version: 'v5.1.1',
    date: '2026-08-02',
    title: "What's new?",
    changes: [
      {
        type: 'NEW',
        text: 'Add DurationPicker to allow viewing/changing task duration of a task.',
      },
      {
        type: 'IMPR',
        text: 'Change default value for task duration from 15 minutes to optional.',
      },
      {
        type: 'IMPR',
        text: "Removed 'N' avatar icon from desktop What's New modal header for a cleaner header design.",
      },
      {
        type: 'FIX',
        text: 'Use theme tokens for task duration UI.',
      },
      {
        type: 'FIX',
        text: 'Change z-indexes for DurationPicker, PriorityPicker, ReminderPicker, and RecurrencePicker components.',
      },
    ],
  },
  {
    version: 'v5.1.0',
    date: '2026-08-01',
    changes: [
      {
        type: 'NEW',
        text: 'Added native device calendar sync integration (expo-calendar).',
      },
      {
        type: 'NEW',
        text: "Added cross-platform Version Log & What's New popup with date-aggregated SemVer tracking.",
      },
    ],
  },
  {
    version: 'v5.0.0',
    date: '2026-07-30',
    changes: [
      {
        type: 'NEW',
        text: 'Task duration: You can now specify an amount of time you estimate the task will take for you to complete.',
      },
      {
        type: 'NEW',
        text: 'List category: You can now add a category to lists to better organize your day.',
      },
      {
        type: 'IMPR',
        text: 'Added  unit tests to catch data integrity issues caused by the front-end.',
      },
      {
        type: 'IMPR',
        text: 'Added unit tests for subtask cascade deletion and hierarchy tree builder.',
      },
      {
        type: 'FIX',
        text: 'Shared Lists: Hide controls for editing while viewing a non-permissive list.',
      },
      {
        type: 'FIX',
        text: 'Improved dropdown styling, task duration inputs, list categories, and sub-task hierarchy.',
      },
      {
        type: 'FIX',
        text: 'Raised z-index of Share List modal to prevent list element overlapping.',
      },
    ],
  },
  {
    version: 'v4.1.0',
    date: '2026-07-29',
    changes: [
      {
        type: 'IMPR',
        text: 'Use active list title as notification subject line across email, SMS, and Discord channels.',
      },
    ],
  },
  {
    version: 'v4.0.0',
    date: '2026-07-28',
    changes: [
      {
        type: 'NEW',
        text: 'Added category support to task lists.',
      },
      {
        type: 'NEW',
        text: 'Added custom themed scrollbar styles for dark themes.',
      },
      {
        type: 'NEW',
        text: 'Added mobile app dark/light pastel theming, tactile haptics, and task breakdown UI.',
      },
      {
        type: 'NEW',
        text: 'Added inline task duration picker and editing support.',
      },
      {
        type: 'FIX',
        text: 'Fixed sidebar list scrolling and small-screen layout overflow.',
      },
    ],
  },
  {
    version: 'v3.2.0',
    date: '2026-07-27',
    changes: [
      {
        type: 'NEW',
        text: 'Added custom task duration estimation (minutes).',
      },
      {
        type: 'NEW',
        text: 'Added email carrier SMS gateways (T-Mobile, AT&T, Verizon) for instant SMS reminder alerts.',
      },
      {
        type: 'NEW',
        text: 'Added Discord Webhook integration for instant task reminders directly in your Discord server.',
      },
      {
        type: 'NEW',
        text: 'Added push notification delivery via Expo push service.',
      },
    ],
  },
  {
    version: 'v3.1.0',
    date: '2026-07-26',
    changes: [
      {
        type: 'NEW',
        text: 'Added recurrent task scheduling (Daily, Weekly, Monthly).',
      },
      {
        type: 'NEW',
        text: 'Added interactive calendar view for date-filtered task management.',
      },
      {
        type: 'NEW',
        text: 'Added full task search bar with instant client-side filtering.',
      },
    ],
  },
  {
    version: 'v3.0.0',
    date: '2026-07-25',
    changes: [
      {
        type: 'NEW',
        text: 'Added subtask hierarchy support (nested task trees).',
      },
      {
        type: 'NEW',
        text: 'Added list sharing modes: Private, Public Read-only, and Public Editable.',
      },
      {
        type: 'NEW',
        text: 'Added priority levels (High, Medium, Low) with visual indicator badges.',
      },
    ],
  },
  {
    version: 'v2.2.0',
    date: '2026-07-20',
    changes: [
      {
        type: 'NEW',
        text: 'Added dark mode & theme customizer (Indigo, Emerald, Violet, Rose themes).',
      },
      {
        type: 'IMPR',
        text: 'Redesigned task card layout with smooth animation transitions.',
      },
    ],
  },
  {
    version: 'v2.1.0',
    date: '2026-07-10',
    changes: [
      {
        type: 'NEW',
        text: 'Added scheduled reminder notifications via background worker cron jobs.',
      },
      {
        type: 'IMPR',
        text: 'Optimized database queries with Cloudflare D1 index additions.',
      },
    ],
  },
  {
    version: 'v2.0.0',
    date: '2026-06-15',
    changes: [
      {
        type: 'NEW',
        text: 'Added multi-list organization support.',
      },
      {
        type: 'IMPR',
        text: 'Migrated state persistence to Cloudflare D1 SQLite database.',
      },
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-06-01',
    changes: [
      {
        type: 'IMPR',
        text: 'Fixed UI button visibility for user stats and sign-out buttons.',
      },
    ],
  },
  {
    version: 'v1.0.3',
    date: '2026-05-28',
    changes: [
      {
        type: 'NEW',
        text: 'Added authentication system and guest session support.',
      },
    ],
  },
  {
    version: 'v1.0.2',
    date: '2026-05-27',
    changes: [
      {
        type: 'IMPR',
        text: 'Applied UI and UX design enhancements.',
      },
    ],
  },
  {
    version: 'v1.0.1',
    date: '2025-08-03',
    changes: [
      {
        type: 'IMPR',
        text: 'Updated app title and added footer links.',
      },
    ],
  },
  {
    version: 'v1.0.0',
    date: '2025-05-01',
    changes: [
      {
        type: 'NEW',
        text: 'Initial commit of sYnX repository with Cloudflare Workers Assets + Remix foundation.',
      },
    ],
  },
];
