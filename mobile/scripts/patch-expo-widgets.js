/**
 * Patches expo-widgets@58.0.35 for Android:
 * 1. Exposes getSnapshot() on Android WidgetObject / WidgetsModule to read persisted widget props & pendingOps
 * 2. Injects exact width & height dimensions into widget environment on Android
 * 3. Augments TypeScript definitions and JS wrapper for getSnapshot()
 * 4. Wraps each per-ID widget.refresh() call in WidgetsUpdater.kt with try/catch + Log.w
 */

const fs = require('fs');
const path = require('path');

function applyTransforms(content, transforms) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  let next = content;
  let modified = false;
  const applied = [];
  const warnings = [];

  for (const { name, check, target, replacement } of transforms) {
    if (check && next.includes(check)) {
      // Already patched
      continue;
    }
    const localizedTarget = eol === '\r\n' ? target.replace(/\n/g, '\r\n') : target;
    const localizedReplacement = eol === '\r\n' ? replacement.replace(/\n/g, '\r\n') : replacement;
    if (next.includes(localizedTarget)) {
      next = next.replace(localizedTarget, localizedReplacement);
      modified = true;
      applied.push(name);
    } else {
      warnings.push(`[patch-expo-widgets] Target not found for: ${name}`);
    }
  }

  return { content: next, modified, applied, warnings };
}

const PATCH_SPECS = [
  // 1. Patch WidgetObject.kt to add getSnapshot()
  {
    relativePath: 'android/src/main/java/expo/modules/widgets/WidgetObject.kt',
    transforms: [
      {
        name: 'WidgetObject.getSnapshot()',
        check: 'fun getSnapshot()',
        target:
          '  fun updateSnapshot(props: Map<String, Any?>) {\n    WidgetsStorage.set(context, "__expo_widgets_${name}_props", props)\n    reload()\n  }',
        replacement: `  fun updateSnapshot(props: Map<String, Any?>) {
    WidgetsStorage.set(context, "__expo_widgets_\${name}_props", props)
    reload()
  }

  fun getSnapshot(): Map<String, Any?>? {
    return WidgetsLayoutRegistry.props(context, name)
  }`,
      },
    ],
  },
  // 2. Patch WidgetsModule.kt to expose getSnapshot() to JS
  {
    relativePath: 'android/src/main/java/expo/modules/widgets/WidgetsModule.kt',
    transforms: [
      {
        name: 'WidgetsModule expose getSnapshot',
        check: 'Function("getSnapshot")',
        target:
          '      Function("updateSnapshot") { widget: WidgetObject, props: Map<String, Any?> ->\n        widget.updateSnapshot(props)\n      }',
        replacement: `      Function("updateSnapshot") { widget: WidgetObject, props: Map<String, Any?> ->
        widget.updateSnapshot(props)
      }

      Function("getSnapshot") { widget: WidgetObject ->
        widget.getSnapshot()
      }`,
      },
    ],
  },
  // 3. Patch ExpoWidgetsPeekWidget.kt for width and height in environment
  {
    relativePath: 'android/src/main/java/expo/modules/widgets/ExpoWidgetsPeekWidget.kt',
    transforms: [
      {
        name: 'ExpoWidgetsPeekWidget size injection',
        check: '"width" to size.width',
        target:
          '    val environment = getWidgetEnvironment(appContext)\n    val node = evaluateLayout(appContext, layout, props, environment)',
        replacement: `    val environment = getWidgetEnvironment(appContext) + mapOf(
      "width" to size.width.value.toDouble(),
      "height" to size.height.value.toDouble()
    )
    val node = evaluateLayout(appContext, layout, props, environment)`,
      },
    ],
  },
  // 4. Patch JS Widgets.js and TypeScript Widgets.d.ts
  {
    relativePath: 'build/Widgets.js',
    transforms: [
      {
        name: 'Widgets.js getSnapshot()',
        check: 'getSnapshot()',
        target: '    /**\n   * Returns the current timeline entries for the widget',
        replacement: `    /**\n   * Returns the currently persisted snapshot props on Android.\n   */ getSnapshot() {\n        if (Platform.OS === 'android') {\n            return this.nativeWidgetObject.getSnapshot?.() ?? null;\n        }\n        return null;\n    }\n    /**\n   * Returns the current timeline entries for the widget`,
      },
    ],
  },
  {
    relativePath: 'build/Widgets.d.ts',
    transforms: [
      {
        name: 'Widgets.d.ts getSnapshot()',
        check: 'getSnapshot():',
        target: '    /**\n     * Returns the current timeline entries for the widget',
        replacement: `    /**\n     * Returns the currently persisted snapshot props on Android.\n     * @platform android\n     */\n    getSnapshot(): PropsType | null;\n    /**\n     * Returns the current timeline entries for the widget`,
      },
    ],
  },
  // 5. Patch WidgetsUpdater.kt so one stale/failing appWidgetId cannot abort remaining refreshes
  {
    relativePath: 'android/src/main/java/expo/modules/widgets/WidgetsUpdater.kt',
    transforms: [
      {
        name: 'WidgetsUpdater per-ID try/catch',
        check: 'Failed to refresh widget $name (appWidgetId=$appWidgetId)',
        target:
          '    appWidgetManager.getAppWidgetIds(componentName).forEach { appWidgetId ->\n      widget.refresh(context, AppWidgetId(appWidgetId))\n    }',
        replacement: `    appWidgetManager.getAppWidgetIds(componentName).forEach { appWidgetId ->
      try {
        widget.refresh(context, AppWidgetId(appWidgetId))
      } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
      } catch (e: Exception) {
        android.util.Log.w("ExpoWidgets", "Failed to refresh widget $name (appWidgetId=$appWidgetId)", e)
      }
    }`,
      },
    ],
  },
];

function patchExpoWidgets(expoWidgetsDir) {
  if (!expoWidgetsDir || !fs.existsSync(expoWidgetsDir)) {
    console.log('[patch-expo-widgets] expo-widgets not found, skipping patch.');
    return { applied: [], warnings: [] };
  }

  const applied = [];
  const warnings = [];

  for (const spec of PATCH_SPECS) {
    const filePath = path.join(expoWidgetsDir, ...spec.relativePath.split('/'));
    if (!fs.existsSync(filePath)) {
      const msg = `[patch-expo-widgets] File not found: ${filePath}`;
      warnings.push(msg);
      console.warn(msg);
      continue;
    }

    const original = fs.readFileSync(filePath, 'utf8');
    const result = applyTransforms(original, spec.transforms);

    for (const name of result.applied) {
      applied.push(name);
      console.log(`[patch-expo-widgets] Applied: ${name}`);
    }
    for (const msg of result.warnings) {
      warnings.push(msg);
      console.warn(msg);
    }

    if (result.modified) {
      fs.writeFileSync(filePath, result.content, 'utf8');
    }
  }

  console.log('[patch-expo-widgets] Done patching expo-widgets.');
  return { applied, warnings };
}

module.exports = { PATCH_SPECS, applyTransforms, patchExpoWidgets };

if (require.main === module) {
  let expoWidgetsDir = '';
  try {
    expoWidgetsDir = path.dirname(
      require.resolve('expo-widgets/package.json', {
        paths: [path.resolve(__dirname, '..'), path.resolve(__dirname, '..', '..')],
      }),
    );
  } catch {
    // Handled inside patchExpoWidgets
  }
  patchExpoWidgets(expoWidgetsDir);
}
