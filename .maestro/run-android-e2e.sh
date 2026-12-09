#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.maestro/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true

adb reverse tcp:8787 tcp:8787
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk

# These Maestro flows and API seed/verification steps depend on running
# sequentially in order: later flows reuse authenticated session state, lists,
# and widget snapshot data left behind by earlier flows.
maestro test .maestro/smoke.yaml --debug-output /tmp/maestro-debug
maestro test .maestro/welcome-tour.yaml --debug-output /tmp/maestro-debug/welcome-tour
maestro test .maestro/widget-checkoff-seed.yaml --debug-output /tmp/maestro-debug/widget-seed

SEED_OUTPUT="$(node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const headers = { Authorization: "Bearer " + token };
    const listsRes = await fetch(base + "/api/v1/lists", { headers });
    if (!listsRes.ok) throw new Error("lists fetch failed: " + listsRes.status);
    const { lists } = await listsRes.json();
    const list = (lists || []).find((l) => l.name === "Widget Checkoff List");
    if (!list) throw new Error("Widget Checkoff List not found");
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(list.id), { headers });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
    for (const name of ["Widget Task One", "Widget Task Two", "Widget Task Three"]) {
      const t = (todos || []).find((x) => x.text === name);
      if (!t || t.completed) throw new Error("Expected open seeded task: " + name);
    }
    const mid = todos.find((x) => x.text === "Widget Task Two");
    console.log(list.id + " " + mid.id);
  })().catch((e) => { console.error(e); process.exit(1); });
')"
read -r LIST_ID MIDDLE_TASK_ID <<< "$SEED_OUTPUT"
echo "Seeded widget list=${LIST_ID} middleTask=${MIDDLE_TASK_ID}"

FOUND_SNAPSHOT=0
for _ in $(seq 1 20); do
  if adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml 2>/dev/null | grep -q "$MIDDLE_TASK_ID"; then
    FOUND_SNAPSHOT=1
    break
  fi
  sleep 1
done
if [ "$FOUND_SNAPSHOT" -ne 1 ]; then
  echo "Pinned widget snapshot did not contain ${MIDDLE_TASK_ID}"
  adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml || true
  exit 1
fi

adb shell am broadcast \
  -a expo.modules.widgets.ACTION_WIDGET_INTERACTION \
  -n io.christran.synx/.PinnedListWidgetProvider \
  --es expo.modules.widgets.extra.SOURCE PinnedListWidget \
  --es expo.modules.widgets.extra.TARGET "complete:${MIDDLE_TASK_ID}"

FOUND_PENDING=0
for _ in $(seq 1 10); do
  if adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml 2>/dev/null | grep -q "pendingCompletedAt"; then
    FOUND_PENDING=1
    break
  fi
  sleep 1
done
if [ "$FOUND_PENDING" -ne 1 ]; then
  echo "Widget snapshot did not record pendingCompletedAt after broadcast"
  adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml || true
  adb logcat -d -t 80 || true
  exit 1
fi

maestro test .maestro/widget-checkoff-verify.yaml --debug-output /tmp/maestro-debug/widget-verify

LIST_ID="$LIST_ID" node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const headers = { Authorization: "Bearer " + token };
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), { headers });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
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
  })().catch((e) => { console.error(e); process.exit(1); });
'

# Stage 1b (9a): Offline widget complete -> verify still open on server -> restore reverse -> foreground replay
TASK_ONE_ID="$(LIST_ID="$LIST_ID" node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), {
      headers: { Authorization: "Bearer " + token }
    });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed) throw new Error("Expected open Widget Task One");
    console.log(t1.id);
  })().catch((e) => { console.error(e); process.exit(1); });
')"

restore_adb_reverse() {
  adb reverse tcp:8787 tcp:8787 >/dev/null 2>&1 || true
}
trap restore_adb_reverse EXIT

adb shell input keyevent KEYCODE_HOME
adb reverse --remove tcp:8787
adb reverse --list || true

adb shell am broadcast \
  -a expo.modules.widgets.ACTION_WIDGET_INTERACTION \
  -n io.christran.synx/.PinnedListWidgetProvider \
  --es expo.modules.widgets.extra.SOURCE PinnedListWidget \
  --es expo.modules.widgets.extra.TARGET "complete:${TASK_ONE_ID}"

FOUND_OFFLINE_PENDING=0
for _ in $(seq 1 10); do
  if adb shell run-as io.christran.synx cat shared_prefs/expo.modules.widgets.xml 2>/dev/null | grep -q "pendingCompletedAt"; then
    FOUND_OFFLINE_PENDING=1
    break
  fi
  sleep 1
done
if [ "$FOUND_OFFLINE_PENDING" -ne 1 ]; then
  echo "Widget snapshot did not record pendingCompletedAt for offline complete"
  exit 1
fi

maestro test .maestro/offline-complete-wait.yaml --debug-output /tmp/maestro-debug/offline-wait

LIST_ID="$LIST_ID" node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), {
      headers: { Authorization: "Bearer " + token }
    });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed !== false) {
      throw new Error("Expected Widget Task One to still be open on server while offline: " + JSON.stringify(t1));
    }
    console.log("Verified Widget Task One remains open on server while emulator is offline");
  })().catch((e) => { console.error(e); process.exit(1); });
'

adb reverse tcp:8787 tcp:8787
maestro test .maestro/offline-complete-reconnect.yaml --debug-output /tmp/maestro-debug/offline-reconnect

LIST_ID="$LIST_ID" node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(process.env.LIST_ID), {
      headers: { Authorization: "Bearer " + token }
    });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
    const t1 = (todos || []).find((x) => x.text === "Widget Task One");
    if (!t1 || t1.completed !== true) {
      throw new Error("Expected Widget Task One to be completed after reconnect: " + JSON.stringify(t1));
    }
    console.log("Verified offline widget completion synced on reconnect");
  })().catch((e) => { console.error(e); process.exit(1); });
'

# Stage 1b (9b): Conflict toast ("Updated on another device")
maestro test .maestro/conflict-seed.yaml --debug-output /tmp/maestro-debug/conflict-seed

node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const loginRes = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!loginRes.ok) throw new Error("test-login failed: " + loginRes.status);
    const { token } = await loginRes.json();
    const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
    const listsRes = await fetch(base + "/api/v1/lists", { headers });
    if (!listsRes.ok) throw new Error("lists fetch failed: " + listsRes.status);
    const { lists } = await listsRes.json();
    const list = (lists || []).find((l) => l.name === "Conflict Sync List");
    if (!list) throw new Error("Conflict Sync List not found");
    const todosRes = await fetch(base + "/api/v1/todos?listId=" + encodeURIComponent(list.id), { headers });
    if (!todosRes.ok) throw new Error("todos fetch failed: " + todosRes.status);
    const { todos } = await todosRes.json();
    const task = (todos || []).find((t) => t.text === "Conflict Sync Task");
    if (!task) throw new Error("Conflict Sync Task not found");
    const nextReminder = (task.reminderAt || Date.now()) + 3600 * 1000;
    const putRes = await fetch(base + "/api/v1/todos/" + encodeURIComponent(task.id), {
      method: "PUT",
      headers,
      body: JSON.stringify({ reminderAt: nextReminder })
    });
    if (!putRes.ok) throw new Error("Failed to edit reminder from second device: " + putRes.status);
    console.log("Simulated second-device reminder edit for " + task.id);
  })().catch((e) => { console.error(e); process.exit(1); });
'

maestro test .maestro/conflict-verify.yaml --debug-output /tmp/maestro-debug/conflict-verify

# Stage 1b (9c): Subtask prompt with open + pending-delete subtask
node -e '
  (async () => {
    const base = "http://127.0.0.1:8787";
    const ownerLogin = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    if (!ownerLogin.ok) throw new Error("Owner test-login failed: " + ownerLogin.status);
    const { token: ownerToken } = await ownerLogin.json();
    const ownerHeaders = { Authorization: "Bearer " + ownerToken, "Content-Type": "application/json" };

    const listRes = await fetch(base + "/api/v1/lists", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Subtask Prompt List" })
    });
    if (!listRes.ok) throw new Error("Failed to create Subtask Prompt List: " + listRes.status);
    const { list } = await listRes.json();

    const shareRes = await fetch(base + "/api/v1/lists/" + encodeURIComponent(list.id) + "/share-mode", {
      method: "PUT",
      headers: ownerHeaders,
      body: JSON.stringify({ shareMode: "public_edit" })
    });
    if (!shareRes.ok) throw new Error("Failed to set shareMode: " + shareRes.status);

    const parentRes = await fetch(base + "/api/v1/todos", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ listId: list.id, text: "Parent With Subs" })
    });
    if (!parentRes.ok) throw new Error("Failed to create Parent With Subs: " + parentRes.status);
    const { todo: parent } = await parentRes.json();

    const sub1Res = await fetch(base + "/api/v1/todos", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ listId: list.id, text: "Open Sub 1", parentId: parent.id })
    });
    if (!sub1Res.ok) throw new Error("Failed to create Open Sub 1: " + sub1Res.status);
    const sub2Res = await fetch(base + "/api/v1/todos", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ listId: list.id, text: "Pending Del Sub 2", parentId: parent.id })
    });
    if (!sub2Res.ok) throw new Error("Failed to create Pending Del Sub 2: " + sub2Res.status);
    const { todo: sub2 } = await sub2Res.json();

    const collabLogin = await fetch(base + "/api/v1/dev/test-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "user_collab_e2e", email: "collab-e2e@e2e.local" })
    });
    if (!collabLogin.ok) throw new Error("Collaborator test-login failed: " + collabLogin.status);
    const { token: collabToken } = await collabLogin.json();
    const delRes = await fetch(base + "/api/v1/todos/" + encodeURIComponent(sub2.id), {
      method: "DELETE",
      headers: { Authorization: "Bearer " + collabToken }
    });
    if (!delRes.ok) throw new Error("Failed to create pending delete request: " + delRes.status);
    console.log("Seeded Subtask Prompt List=" + list.id + " pendingSub=" + sub2.id);
  })().catch((e) => { console.error(e); process.exit(1); });
'

maestro test .maestro/subtask-prompt.yaml --debug-output /tmp/maestro-debug/subtask-prompt

maestro test .maestro/account-switcher.yaml --debug-output /tmp/maestro-debug/account-switcher
