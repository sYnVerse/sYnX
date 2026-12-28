import { describe, it, expect } from 'vitest';
import patchExpoWidgetsModule from '../mobile/scripts/patch-expo-widgets.js';

type Transform = {
  name: string;
  check?: string;
  target: string;
  replacement: string;
};

type PatchSpec = {
  relativePath: string;
  transforms: Transform[];
};

const { PATCH_SPECS, applyTransforms } = patchExpoWidgetsModule as {
  PATCH_SPECS: PatchSpec[];
  applyTransforms: (
    content: string,
    transforms: Transform[],
  ) => { content: string; modified: boolean; applied: string[]; warnings: string[] };
};

function getSpec(relativePath: string): PatchSpec {
  const spec = PATCH_SPECS.find((s) => s.relativePath === relativePath);
  if (!spec) {
    throw new Error(`Missing patch spec for ${relativePath}`);
  }
  return spec;
}

const FIXTURES: Record<string, (eol: '\n' | '\r\n') => string> = {
  'android/src/main/java/expo/modules/widgets/WidgetObject.kt': (eol) =>
    [
      'class WidgetObject {',
      '  fun updateSnapshot(props: Map<String, Any?>) {',
      '    WidgetsStorage.set(context, "__expo_widgets_${name}_props", props)',
      '    reload()',
      '  }',
      '}',
    ].join(eol),
  'android/src/main/java/expo/modules/widgets/WidgetsModule.kt': (eol) =>
    [
      'class WidgetsModule {',
      '  fun definition() {',
      '      Function("updateSnapshot") { widget: WidgetObject, props: Map<String, Any?> ->',
      '        widget.updateSnapshot(props)',
      '      }',
      '  }',
      '}',
    ].join(eol),
  'android/src/main/java/expo/modules/widgets/ExpoWidgetsPeekWidget.kt': (eol) =>
    [
      'class ExpoWidgetsPeekWidget {',
      '  fun render() {',
      '    val environment = getWidgetEnvironment(appContext)',
      '    val node = evaluateLayout(appContext, layout, props, environment)',
      '  }',
      '}',
    ].join(eol),
  'build/Widgets.js': (eol) =>
    [
      'export class Widget {',
      '    /**',
      '   * Returns the current timeline entries for the widget',
      '   */',
      '}',
    ].join(eol),
  'build/Widgets.d.ts': (eol) =>
    [
      'export declare class Widget<PropsType> {',
      '    /**',
      '     * Returns the current timeline entries for the widget',
      '     */',
      '}',
    ].join(eol),
  'android/src/main/java/expo/modules/widgets/WidgetsUpdater.kt': (eol) =>
    [
      'internal object WidgetsUpdater {',
      '  private suspend fun updateWidget(context: Context, name: String) {',
      '    appWidgetManager.getAppWidgetIds(componentName).forEach { appWidgetId ->',
      '      widget.refresh(context, AppWidgetId(appWidgetId))',
      '    }',
      '  }',
      '}',
    ].join(eol),
};

describe('patch-expo-widgets.js', () => {
  it('retires the legacy WidgetInteractionAction.kt open: deep-link patch', () => {
    const paths = PATCH_SPECS.map((s) => s.relativePath);
    expect(paths.some((p) => p.includes('WidgetInteractionAction.kt'))).toBe(false);
    expect(paths).toEqual([
      'android/src/main/java/expo/modules/widgets/WidgetObject.kt',
      'android/src/main/java/expo/modules/widgets/WidgetsModule.kt',
      'android/src/main/java/expo/modules/widgets/ExpoWidgetsPeekWidget.kt',
      'build/Widgets.js',
      'build/Widgets.d.ts',
      'android/src/main/java/expo/modules/widgets/WidgetsUpdater.kt',
    ]);
  });

  it('applies every active patch cleanly and idempotently (LF)', () => {
    for (const [relPath, buildFixture] of Object.entries(FIXTURES)) {
      const spec = getSpec(relPath);
      const original = buildFixture('\n');

      const first = applyTransforms(original, spec.transforms);
      expect(first.warnings).toEqual([]);
      expect(first.modified).toBe(true);
      expect(first.applied.length).toBe(1);

      const second = applyTransforms(first.content, spec.transforms);
      expect(second.warnings).toEqual([]);
      expect(second.modified).toBe(false);
      expect(second.applied).toEqual([]);
      expect(second.content).toBe(first.content);
    }
  });

  it('wraps WidgetsUpdater.kt refresh() in per-ID try/catch preserving CancellationException (LF & CRLF)', () => {
    const spec = getSpec('android/src/main/java/expo/modules/widgets/WidgetsUpdater.kt');

    for (const eol of ['\n', '\r\n'] as const) {
      const original = FIXTURES[spec.relativePath](eol);
      const first = applyTransforms(original, spec.transforms);

      expect(first.warnings).toEqual([]);
      expect(first.modified).toBe(true);
      expect(first.content).toContain('catch (e: kotlinx.coroutines.CancellationException)');
      expect(first.content).toContain('throw e');
      expect(first.content).toContain('catch (e: Exception)');
      expect(first.content).toContain(
        'android.util.Log.w("ExpoWidgets", "Failed to refresh widget $name (appWidgetId=$appWidgetId)", e)',
      );

      const second = applyTransforms(first.content, spec.transforms);
      expect(second.warnings).toEqual([]);
      expect(second.modified).toBe(false);
      expect(second.applied).toEqual([]);
      expect(second.content).toBe(first.content);
    }
  });

  it('preserves getSnapshot() and width/height injection transforms', () => {
    const obj = applyTransforms(
      FIXTURES['android/src/main/java/expo/modules/widgets/WidgetObject.kt']('\n'),
      getSpec('android/src/main/java/expo/modules/widgets/WidgetObject.kt').transforms,
    );
    expect(obj.content).toContain('fun getSnapshot(): Map<String, Any?>?');

    const mod = applyTransforms(
      FIXTURES['android/src/main/java/expo/modules/widgets/WidgetsModule.kt']('\n'),
      getSpec('android/src/main/java/expo/modules/widgets/WidgetsModule.kt').transforms,
    );
    expect(mod.content).toContain('Function("getSnapshot")');

    const peek = applyTransforms(
      FIXTURES['android/src/main/java/expo/modules/widgets/ExpoWidgetsPeekWidget.kt']('\n'),
      getSpec('android/src/main/java/expo/modules/widgets/ExpoWidgetsPeekWidget.kt').transforms,
    );
    expect(peek.content).toContain('"width" to size.width.value.toDouble()');
    expect(peek.content).toContain('"height" to size.height.value.toDouble()');

    const js = applyTransforms(
      FIXTURES['build/Widgets.js']('\n'),
      getSpec('build/Widgets.js').transforms,
    );
    expect(js.content).toContain('getSnapshot()');

    const dts = applyTransforms(
      FIXTURES['build/Widgets.d.ts']('\n'),
      getSpec('build/Widgets.d.ts').transforms,
    );
    expect(dts.content).toContain('getSnapshot(): PropsType | null;');
  });
});
