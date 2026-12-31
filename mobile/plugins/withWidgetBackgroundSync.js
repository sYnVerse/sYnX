/**
 * Expo config plugin: hooks `expo-widgets` Android AppWidgetProvider broadcasts
 * to enqueue a WorkManager `OneTimeWorkRequest` that wakes the
 * `SynxWidgetHeadlessSync` headless JS task even when the app process has been
 * killed.
 *
 * IMPORTANT: Register this plugin BEFORE `expo-widgets` in `mobile/app.json`
 * because Expo executes `withDangerousMod` callbacks in LIFO (reverse) order,
 * so `expo-widgets` must generate `*Provider.kt` before this plugin patches them.
 *
 * Kept as plain CommonJS so Expo prebuild and Node tests can load it directly.
 */
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

const WORK_MANAGER_DEP = 'androidx.work:work-runtime-ktx:2.10.0';
const WIDGET_INTERACTION_ACTION = 'expo.modules.widgets.ACTION_WIDGET_INTERACTION';
const WIDGET_SOURCE_EXTRA = 'expo.modules.widgets.extra.SOURCE';
const WIDGET_TARGET_EXTRA = 'expo.modules.widgets.extra.TARGET';
const WORK_NAME_OPS = 'synx_widget_ops_sync';
const WORK_NAME_SWITCH = 'synx_widget_switch_sync';
const HEADLESS_TASK_NAME = 'SynxWidgetHeadlessSync';
const WIDGET_UNDO_DELAY_SECONDS = 5;
const PATCH_MARKER = 'WidgetSyncBackgroundScheduler.enqueueSync';

function buildSchedulerHeaderSection(widgetPackage) {
  return `package ${widgetPackage}

import android.app.BackgroundServiceStartNotAllowedException
import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

/**
 * Schedules Android 12+ safe WorkManager background syncs for home-screen
 * widget interactions while the app process is stopped or backgrounded.
 */
object WidgetSyncBackgroundScheduler {
  private const val TAG = "WidgetSyncBgScheduler"
  const val WORK_NAME_OPS = "${WORK_NAME_OPS}"
  const val WORK_NAME_SWITCH = "${WORK_NAME_SWITCH}"
  const val HEADLESS_TASK_NAME = "${HEADLESS_TASK_NAME}"
  const val KEY_SOURCE = "source"
  const val KEY_TARGET = "target"
  const val UNDO_DELAY_SECONDS = ${WIDGET_UNDO_DELAY_SECONDS}L`;
}

function buildSchedulerEnqueueSection() {
  return `  fun enqueueSync(context: Context, source: String, target: String): Boolean {
    if (target == "toggle-picker") {
      return false
    }

    return try {
      val isListSwitch = target.startsWith("select-list:") || target.startsWith("cycle-list:")
      val isDelayedComplete = target.startsWith("complete:")
      val workName = if (isListSwitch) WORK_NAME_SWITCH else WORK_NAME_OPS
      val builder = OneTimeWorkRequestBuilder<SynxWidgetSyncWorker>()
        .setInputData(workDataOf(KEY_SOURCE to source, KEY_TARGET to target))

      if (isDelayedComplete) {
        // WorkManager forbids combining setExpedited() with setInitialDelay().
        builder.setInitialDelay(UNDO_DELAY_SECONDS, TimeUnit.SECONDS)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      }

      WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
        workName,
        ExistingWorkPolicy.REPLACE,
        builder.build(),
      )
      true
    } catch (e: IllegalStateException) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && e is BackgroundServiceStartNotAllowedException) {
        Log.w(TAG, "Background restriction blocked widget sync; kept in widget storage", e)
      } else {
        Log.w(TAG, "Failed to schedule widget sync; kept in widget storage", e)
      }
      false
    } catch (e: SecurityException) {
      Log.w(TAG, "Security restriction blocked widget sync; kept in widget storage", e)
      false
    } catch (e: Exception) {
      Log.w(TAG, "Unexpected error scheduling widget sync; kept in widget storage", e)
      false
    }
  }
}
`;
}

function buildSchedulerKotlin(androidPackage) {
  const widgetPackage = `${androidPackage}.widgets`;
  return `${buildSchedulerHeaderSection(widgetPackage)}\n\n${buildSchedulerEnqueueSection()}`;
}

function buildWorkerHeaderSection(widgetPackage) {
  return `package ${widgetPackage}

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * WorkManager worker that wakes the \`${HEADLESS_TASK_NAME}\` headless JS task
 * via \`HeadlessJsTaskContext\` without calling \`startService()\` from the
 * background (safe under Android 12+ background execution restrictions).
 */
class SynxWidgetSyncWorker(
  context: Context,
  params: WorkerParameters,
) : CoroutineWorker(context, params) {
  companion object {
    private const val TAG = "SynxWidgetSyncWorker"
    private const val TASK_TIMEOUT_MS = 25_000L
  }`;
}

function buildWorkerDoWorkSection() {
  return `  override suspend fun doWork(): Result {
    val app = applicationContext as? ReactApplication
    if (app == null) {
      Log.w(TAG, "Application does not implement ReactApplication; leaving ops for next foreground sync")
      return Result.failure()
    }

    val source = inputData.getString(WidgetSyncBackgroundScheduler.KEY_SOURCE) ?: ""
    val target = inputData.getString(WidgetSyncBackgroundScheduler.KEY_TARGET) ?: ""
    if (target == "toggle-picker") {
      return Result.success()
    }

    return try {
      val completed = withTimeoutOrNull(TASK_TIMEOUT_MS + 5_000L) {
        runHeadlessTask(app, source, target)
      } ?: false
      if (completed) {
        Result.success()
      } else {
        Log.w(TAG, "Widget background sync timed out; undrained ops stay in widget storage")
        Result.retry()
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Log.w(TAG, "Widget background sync failed; undrained ops stay in widget storage", e)
      Result.retry()
    }
  }`;
}

function buildWorkerHeadlessSection() {
  return `  private suspend fun runHeadlessTask(
    app: ReactApplication,
    source: String,
    target: String,
  ): Boolean {
    val reactContext = ensureReactContext(app) ?: return false
    return withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { cont ->
        val headlessContext = HeadlessJsTaskContext.getInstance(reactContext)
        var taskId = -1
        val listener = object : HeadlessJsTaskEventListener {
          override fun onHeadlessJsTaskStart(startedId: Int) = Unit

          override fun onHeadlessJsTaskFinish(finishedId: Int) {
            if (finishedId == taskId) {
              headlessContext.removeTaskEventListener(this)
              if (cont.isActive) cont.resume(true)
            }
          }
        }

        cont.invokeOnCancellation {
          headlessContext.removeTaskEventListener(listener)
        }

        val data = Arguments.createMap().apply {
          putString(WidgetSyncBackgroundScheduler.KEY_SOURCE, source)
          putString(WidgetSyncBackgroundScheduler.KEY_TARGET, target)
        }
        val config = HeadlessJsTaskConfig(
          WidgetSyncBackgroundScheduler.HEADLESS_TASK_NAME,
          data,
          TASK_TIMEOUT_MS,
          true,
        )

        headlessContext.addTaskEventListener(listener)
        try {
          taskId = headlessContext.startTask(config)
        } catch (e: Exception) {
          headlessContext.removeTaskEventListener(listener)
          Log.w(TAG, "Failed to start widget headless task", e)
          if (cont.isActive) cont.resume(false)
        }
      }
    }
  }`;
}

function buildWorkerReactContextSection() {
  return `  private suspend fun ensureReactContext(app: ReactApplication): ReactContext? =
    withContext(Dispatchers.Main) {
      val host = app.reactHost
      if (host != null) {
        ensureBridgelessReactContext(host)
      } else {
        ensureLegacyReactContext(app)
      }
    }

  private suspend fun ensureBridgelessReactContext(reactHost: ReactHost): ReactContext? {
    reactHost.currentReactContext?.let { return it }
    return suspendCancellableCoroutine { cont ->
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          reactHost.removeReactInstanceEventListener(this)
          if (cont.isActive) cont.resume(context)
        }
      }
      cont.invokeOnCancellation {
        reactHost.removeReactInstanceEventListener(listener)
      }
      reactHost.addReactInstanceEventListener(listener)
      try {
        reactHost.start()
      } catch (e: Exception) {
        reactHost.removeReactInstanceEventListener(listener)
        Log.w(TAG, "Failed to start ReactHost for widget background sync", e)
        if (cont.isActive) cont.resume(null)
      }
    }
  }

  @Suppress("DEPRECATION")
  private suspend fun ensureLegacyReactContext(app: ReactApplication): ReactContext? {
    val manager = try {
      app.reactNativeHost.reactInstanceManager
    } catch (e: Exception) {
      Log.w(TAG, "ReactNativeHost unavailable for widget background sync", e)
      return null
    }
    manager.currentReactContext?.let { return it }
    return suspendCancellableCoroutine { cont ->
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          manager.removeReactInstanceEventListener(this)
          if (cont.isActive) cont.resume(context)
        }
      }
      cont.invokeOnCancellation {
        manager.removeReactInstanceEventListener(listener)
      }
      manager.addReactInstanceEventListener(listener)
      try {
        if (!manager.hasStartedCreatingInitialContext()) {
          manager.createReactContextInBackground()
        }
      } catch (e: Exception) {
        manager.removeReactInstanceEventListener(listener)
        Log.w(TAG, "Failed to create ReactContext for widget background sync", e)
        if (cont.isActive) cont.resume(null)
      }
    }
  }
}
`;
}

function buildWorkerKotlin(androidPackage) {
  const widgetPackage = `${androidPackage}.widgets`;
  return [
    buildWorkerHeaderSection(widgetPackage),
    buildWorkerDoWorkSection(),
    buildWorkerHeadlessSection(),
    buildWorkerReactContextSection(),
  ].join('\n\n');
}

/**
 * Patches an `expo-widgets` generated `*Provider.kt` file to schedule a
 * WorkManager headless sync after handling widget interaction broadcasts.
 * Idempotent on repeated prebuild runs.
 */
function patchProviderKotlin(contents, androidPackage) {
  if (contents.includes(PATCH_MARKER)) {
    return contents;
  }
  const providerRegex =
    /^(class\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*ExpoWidgetsAppWidgetProvider\([^)]*\))\s*$/m;
  if (!providerRegex.test(contents)) {
    return contents;
  }

  const schedulerImport = `import ${androidPackage}.widgets.WidgetSyncBackgroundScheduler`;
  let next = contents;
  const importsToAdd = [
    'import android.content.Context',
    'import android.content.Intent',
    schedulerImport,
  ].filter((line) => !next.includes(line));
  if (importsToAdd.length > 0) {
    next = next.replace(
      /^(import\s+expo\.modules\.widgets\.ExpoWidgetsAppWidgetProvider)$/m,
      `${importsToAdd.join('\n')}\n$1`,
    );
  }

  const overrideBody = `$1 {
  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == "${WIDGET_INTERACTION_ACTION}") {
      val source = intent.getStringExtra("${WIDGET_SOURCE_EXTRA}") ?: return
      val target = intent.getStringExtra("${WIDGET_TARGET_EXTRA}") ?: return
      ${PATCH_MARKER}(context.applicationContext, source, target)
    }
  }
}`;
  return next.replace(providerRegex, overrideBody);
}

/**
 * Ensures `androidx.work:work-runtime-ktx` is declared in `android/app/build.gradle`.
 * Idempotent.
 */
function applyAppBuildGradle(contents) {
  if (contents.includes('androidx.work:work-runtime-ktx')) {
    return contents;
  }
  const depLine = `    implementation("${WORK_MANAGER_DEP}")`;
  const depsBlockRegex = /(^\s*dependencies\s*\{)/m;
  if (depsBlockRegex.test(contents)) {
    return contents.replace(depsBlockRegex, `$1\n${depLine}`);
  }
  return `${contents}\n\ndependencies {\n${depLine}\n}\n`;
}

async function patchWidgetProvidersInDir(packageDir, androidPackage) {
  if (!fs.existsSync(packageDir)) return;
  const entries = await fs.promises.readdir(packageDir);
  for (const entry of entries) {
    if (!entry.endsWith('.kt')) continue;
    const filePath = path.join(packageDir, entry);
    const original = await fs.promises.readFile(filePath, 'utf8');
    if (!original.includes(': ExpoWidgetsAppWidgetProvider(')) continue;
    const patched = patchProviderKotlin(original, androidPackage);
    if (patched !== original) {
      await fs.promises.writeFile(filePath, patched, 'utf8');
    }
  }
}

function withWidgetBackgroundSync(config) {
  let nextConfig = config;

  nextConfig = withAppBuildGradle(nextConfig, (cfg) => {
    cfg.modResults.contents = applyAppBuildGradle(cfg.modResults.contents);
    return cfg;
  });

  nextConfig = withDangerousMod(nextConfig, [
    'android',
    async (cfg) => {
      const androidPackage = AndroidConfig.Package.getPackage(cfg);
      if (typeof androidPackage !== 'string' || !androidPackage.trim()) {
        throw new Error(
          'Android package is required for withWidgetBackgroundSync. Please set `android.package` in `app.json`.',
        );
      }

      const packageDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...androidPackage.split('.'),
      );
      const widgetsDir = path.join(packageDir, 'widgets');
      await fs.promises.mkdir(widgetsDir, { recursive: true });
      await fs.promises.writeFile(
        path.join(widgetsDir, 'WidgetSyncBackgroundScheduler.kt'),
        buildSchedulerKotlin(androidPackage),
        'utf8',
      );
      await fs.promises.writeFile(
        path.join(widgetsDir, 'SynxWidgetSyncWorker.kt'),
        buildWorkerKotlin(androidPackage),
        'utf8',
      );
      await patchWidgetProvidersInDir(packageDir, androidPackage);
      return cfg;
    },
  ]);

  return nextConfig;
}

module.exports = withWidgetBackgroundSync;
module.exports.WORK_MANAGER_DEP = WORK_MANAGER_DEP;
module.exports.WORK_NAME_OPS = WORK_NAME_OPS;
module.exports.WORK_NAME_SWITCH = WORK_NAME_SWITCH;
module.exports.HEADLESS_TASK_NAME = HEADLESS_TASK_NAME;
module.exports.WIDGET_UNDO_DELAY_SECONDS = WIDGET_UNDO_DELAY_SECONDS;
module.exports.buildSchedulerKotlin = buildSchedulerKotlin;
module.exports.buildWorkerKotlin = buildWorkerKotlin;
module.exports.patchProviderKotlin = patchProviderKotlin;
module.exports.applyAppBuildGradle = applyAppBuildGradle;
