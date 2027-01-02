#!/usr/bin/env bash
set -euo pipefail

SHARD="${1:-all}"
case "$SHARD" in
  all|smoke-tasks|smoke-lists-calendar|tour-and-widget|account-switcher|screenshots) ;;
  *)
    echo "Unknown shard: $SHARD (expected: all, smoke-tasks, smoke-lists-calendar, tour-and-widget, account-switcher, screenshots)" >&2
    exit 1
    ;;
esac

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

export PATH="$HOME/.maestro/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true

DEBUG_DIR="${MAESTRO_DEBUG_DIR:-/tmp/maestro-debug/${SHARD}}"
mkdir -p "$DEBUG_DIR"

API_BASE="http://127.0.0.1:8787"

adb wait-for-device

if [ -n "${E2E_BOOT_MARKER:-}" ]; then
  touch "$E2E_BOOT_MARKER"
fi

adb reverse tcp:8787 tcp:8787
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk

restore_adb_reverse() {
  adb reverse tcp:8787 tcp:8787 >/dev/null 2>&1 || true
}

RESTORE_ADB_REVERSE_ON_EXIT=0

on_e2e_exit() {
  if [ "$RESTORE_ADB_REVERSE_ON_EXIT" = "1" ]; then
    restore_adb_reverse
  fi
  if [ "${E2E_TEARDOWN_WATCHDOG:-0}" = "1" ]; then
    # Guard against SwiftShader/QEMU wedging after `adb emu kill` in Terminate Emulator.
    setsid bash -c '
      for _ in $(seq 1 25); do
        pgrep -f qemu-system >/dev/null 2>&1 || exit 0
        sleep 1
      done
      pkill -9 -f qemu-system >/dev/null 2>&1 || true
    ' >/dev/null 2>&1 </dev/null &
  fi
}

trap on_e2e_exit EXIT

# Run a small inline Node API check with login/fetchJson helpers pre-injected.
run_api_node() {
  local script="$1"
  API_BASE="$API_BASE" node -e '
    const base = process.env.API_BASE;
    async function login(body = {}) {
      const res = await fetch(base + "/api/v1/dev/test-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("test-login failed: " + res.status);
      const { token } = await res.json();
      return token;
    }
    async function apiJson(path, token, init = {}) {
      const headers = {
        Authorization: "Bearer " + token,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      };
      const res = await fetch(base + path, { ...init, headers });
      if (!res.ok) throw new Error(path + " failed: " + res.status);
      return res.json();
    }
    (async () => { '"$script"' })().catch((e) => {
      console.error(e);
      process.exit(1);
    });
  '
}

wait_for_widget_snapshot() {
  local needle="$1"
  local max_tries="$2"
  for _ in $(seq 1 "$max_tries"); do
    if adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml 2>/dev/null | grep -q "$needle"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

WIDGET_LIST_ID=""

run_widget_checkoff() {
  maestro test .maestro/widget-checkoff-seed.yaml --debug-output "$DEBUG_DIR/widget-seed"

  local seed_output middle_task_id
  seed_output="$(run_api_node '
    const token = await login();
    const { lists } = await apiJson("/api/v1/lists", token);
    const list = (lists || []).find((l) => l.name === "Widget Checkoff List");
    if (!list) throw new Error("Widget Checkoff List not found");
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(list.id), token);
    for (const name of ["Widget Task One", "Widget Task Two", "Widget Task Three"]) {
      const t = (todos || []).find((x) => x.text === name);
      if (!t || t.completed) throw new Error("Expected open seeded task: " + name);
    }
    const mid = todos.find((x) => x.text === "Widget Task Two");
    console.log(list.id + " " + mid.id);
  ')"
  read -r WIDGET_LIST_ID middle_task_id <<< "$seed_output"
  echo "Seeded widget list=${WIDGET_LIST_ID} middleTask=${middle_task_id}"

  if ! wait_for_widget_snapshot "$middle_task_id" 20; then
    echo "Pinned widget snapshot did not contain ${middle_task_id}"
    adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml || true
    exit 1
  fi

  adb shell am broadcast \
    -a expo.modules.widgets.ACTION_WIDGET_INTERACTION \
    -n io.christran.synx/.PinnedListWidgetProvider \
    --es expo.modules.widgets.extra.SOURCE PinnedListWidget \
    --es expo.modules.widgets.extra.TARGET "complete:${middle_task_id}"

  if ! wait_for_widget_snapshot "pendingCompletedAt" 10; then
    echo "Widget snapshot did not record pendingCompletedAt after broadcast"
    adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml || true
    adb logcat -d -t 80 || true
    exit 1
  fi

  maestro test .maestro/widget-checkoff-verify.yaml --debug-output "$DEBUG_DIR/widget-verify"

  LIST_ID="$WIDGET_LIST_ID" run_api_node '
    const token = await login();
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), token);
    const byText = Object.fromEntries((todos || []).map((t) => [t.text, t]));
    if (byText["Widget Task One"]?.completed !== false) {
      throw new Error("Widget Task One should remain incomplete: " + JSON.stringify(byText["Widget Task One"]));
    }
    if (byText["Widget Task Two"]?.completed !== true) {
      throw new Error("Widget Task Two should be completed: " + JSON.stringify(byText["Widget Task Two"]));
    }
    if (byText["Widget Task Three"]?.completed !== false) {
      throw new Error("Widget Task Three should remain incomplete: " + JSON.stringify(byText["Widget Task Three"]));
    }
    console.log("Verified only middle widget task completed");
  '
}

run_offline_widget() {
  # Stage 1b (9a): Offline widget complete -> verify still open on server -> restore reverse -> foreground replay
  local task_one_id
  task_one_id="$(LIST_ID="$WIDGET_LIST_ID" run_api_node '
    const token = await login();
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), token);
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed) throw new Error("Expected open Widget Task One");
    console.log(t1.id);
  ')"

  RESTORE_ADB_REVERSE_ON_EXIT=1

  adb shell input keyevent KEYCODE_HOME
  adb reverse --remove tcp:8787
  adb reverse --list || true

  adb shell am broadcast \
    -a expo.modules.widgets.ACTION_WIDGET_INTERACTION \
    -n io.christran.synx/.PinnedListWidgetProvider \
    --es expo.modules.widgets.extra.SOURCE PinnedListWidget \
    --es expo.modules.widgets.extra.TARGET "complete:${task_one_id}"

  if ! wait_for_widget_snapshot "pendingCompletedAt" 10; then
    echo "Widget snapshot did not record pendingCompletedAt for offline complete"
    exit 1
  fi

  # Kill the background process immediately so its pooled keep-alive sockets
  # cannot flush the 5s undo timer while Maestro's JVM is starting up.
  adb shell am force-stop io.christran.synx

  maestro test .maestro/offline-complete-wait.yaml --debug-output "$DEBUG_DIR/offline-wait"

  LIST_ID="$WIDGET_LIST_ID" run_api_node '
    const token = await login();
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), token);
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed !== false) {
      throw new Error("Expected Widget Task One to still be open on server while offline: " + JSON.stringify(t1));
    }
    console.log("Verified Widget Task One remains open on server while emulator is offline");
  '

  adb reverse tcp:8787 tcp:8787
  maestro test .maestro/offline-complete-reconnect.yaml --debug-output "$DEBUG_DIR/offline-reconnect"

  LIST_ID="$WIDGET_LIST_ID" run_api_node '
    const token = await login();
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), token);
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed !== true) {
      throw new Error("Expected Widget Task One to be completed after reconnect: " + JSON.stringify(t1));
    }
    console.log("Verified offline widget completion synced on reconnect");
  '
}

run_conflict() {
  # Stage 1b/1c conflict toast ("Changed on another device"): open Edit Task with
  # a local draft, edit the same field from a second device (live sync updates
  # the background cache without clobbering the open modal), then tap Save.
  maestro test .maestro/conflict-seed.yaml --debug-output "$DEBUG_DIR/conflict-seed"

  run_api_node '
    const token = await login();
    const { lists } = await apiJson("/api/v1/lists", token);
    const list = (lists || []).find((l) => l.name === "Conflict Sync List");
    if (!list) throw new Error("Conflict Sync List not found");
    const { todos } = await apiJson("/api/v1/todos?listId=" + encodeURIComponent(list.id), token);
    const task = (todos || []).find((t) => t.text === "Conflict Sync Task");
    if (!task) throw new Error("Conflict Sync Task not found");
    await apiJson("/api/v1/todos/" + encodeURIComponent(task.id), token, {
      method: "PUT",
      body: JSON.stringify({ text: "Conflict Sync Remote Edit" }),
    });
    console.log("Simulated second-device title edit for " + task.id);
  '

  maestro test .maestro/conflict-verify.yaml --debug-output "$DEBUG_DIR/conflict-verify"
}

run_subtask_prompt() {
  # Stage 1b (9c): Subtask prompt with open + pending-delete subtask
  run_api_node '
    const ownerToken = await login();
    const { list } = await apiJson("/api/v1/lists", ownerToken, {
      method: "POST",
      body: JSON.stringify({ name: "Subtask Prompt List" }),
    });
    await apiJson("/api/v1/lists/" + encodeURIComponent(list.id) + "/share-mode", ownerToken, {
      method: "PUT",
      body: JSON.stringify({ shareMode: "public_edit" }),
    });
    const { todo: parent } = await apiJson("/api/v1/todos", ownerToken, {
      method: "POST",
      body: JSON.stringify({ listId: list.id, text: "Parent With Subs" }),
    });
    await apiJson("/api/v1/todos", ownerToken, {
      method: "POST",
      body: JSON.stringify({ listId: list.id, text: "Open Sub 1", parentId: parent.id }),
    });
    const { todo: sub2 } = await apiJson("/api/v1/todos", ownerToken, {
      method: "POST",
      body: JSON.stringify({ listId: list.id, text: "Pending Del Sub 2", parentId: parent.id }),
    });
    const collabToken = await login({ userId: "user_collab_e2e", email: "collab-e2e@e2e.local" });
    await apiJson("/api/v1/todos/" + encodeURIComponent(sub2.id), collabToken, {
      method: "DELETE",
    });
    console.log("Seeded Subtask Prompt List=" + list.id + " pendingSub=" + sub2.id);
  '

  maestro test .maestro/subtask-prompt.yaml --debug-output "$DEBUG_DIR/subtask-prompt"
}

run_screenshots() {
  local screenshot_dir="${MAESTRO_SCREENSHOT_DIR:-/tmp/maestro-screenshots}"
  local raw_output_dir="${screenshot_dir}/.raw"
  rm -rf "$screenshot_dir"
  mkdir -p "$screenshot_dir" "$raw_output_dir"

  (
    cd "$raw_output_dir"
    maestro test "$REPO_ROOT/.maestro/capture-ui-screenshots.yaml" \
      --test-output-dir "$raw_output_dir" \
      --debug-output "$DEBUG_DIR/screenshots"
  )

  # Maestro 2.x saves takeScreenshot PNGs under the flow artifact bundle inside
  # --test-output-dir (typically .../takeScreenshot/<name>.png); flatten the
  # expected files into $screenshot_dir without failure/debug screenshots.
  local expected=(tasks-screen list-picker-or-lists task-modal settings-screen)
  local missing=()
  local name src
  for name in "${expected[@]}"; do
    src="$(find "$raw_output_dir" -type f -name "${name}.png" | sort | tail -n 1 || true)"
    if [ -z "$src" ]; then
      src="$(find "$DEBUG_DIR/screenshots" -type f -name "${name}.png" | sort | tail -n 1 || true)"
    fi
    if [ -n "$src" ]; then
      cp -f "$src" "$screenshot_dir/${name}.png"
    else
      missing+=("${name}.png")
    fi
  done

  if [ "${#missing[@]}" -gt 0 ]; then
    echo "Missing expected screenshot(s): ${missing[*]}" >&2
    echo "Files in ${raw_output_dir}:" >&2
    find "$raw_output_dir" -maxdepth 5 -type f | sort >&2 || true
    rm -rf "$raw_output_dir"
    exit 1
  fi

  rm -rf "$raw_output_dir"
  echo "Captured ${#expected[@]} screenshot(s) in ${screenshot_dir}:"
  ls -la "$screenshot_dir"/*.png
}

clear_app_and_settle() {
  # Let Android finish its delayed ~1s remove-task kill after pm clear
  # before the next flow launches.
  adb shell pm clear io.christran.synx
  sleep 2
}

case "$SHARD" in
  all)
    # Run every flow sequentially in original order for local end-to-end runs.
    maestro test .maestro/smoke.yaml --debug-output "$DEBUG_DIR/smoke"
    clear_app_and_settle
    maestro test .maestro/welcome-tour.yaml --debug-output "$DEBUG_DIR/welcome-tour"
    clear_app_and_settle
    run_widget_checkoff
    run_offline_widget
    run_conflict
    run_subtask_prompt
    clear_app_and_settle
    maestro test .maestro/account-switcher.yaml --debug-output "$DEBUG_DIR/account-switcher"
    clear_app_and_settle
    maestro test .maestro/back-navigation.yaml --debug-output "$DEBUG_DIR/back-navigation"
    clear_app_and_settle
    maestro test .maestro/deep-link-back.yaml --debug-output "$DEBUG_DIR/deep-link-back"
    ;;
  smoke-tasks)
    maestro test .maestro/smoke-tasks.yaml --debug-output "$DEBUG_DIR/smoke-tasks"
    run_subtask_prompt
    ;;
  smoke-lists-calendar)
    maestro test .maestro/smoke-lists-calendar.yaml --debug-output "$DEBUG_DIR/smoke-lists-calendar"
    run_conflict
    ;;
  tour-and-widget)
    maestro test .maestro/welcome-tour.yaml --debug-output "$DEBUG_DIR/welcome-tour"
    clear_app_and_settle
    run_widget_checkoff
    run_offline_widget
    ;;
  account-switcher)
    maestro test .maestro/account-switcher.yaml --debug-output "$DEBUG_DIR/account-switcher"
    clear_app_and_settle
    maestro test .maestro/back-navigation.yaml --debug-output "$DEBUG_DIR/back-navigation"
    clear_app_and_settle
    maestro test .maestro/deep-link-back.yaml --debug-output "$DEBUG_DIR/deep-link-back"
    ;;
  screenshots)
    run_screenshots
    ;;
esac
