/**
 * Expo config plugin: configures Android's native `android:autofilledHighlight`
 * theme attribute on `AppTheme` (API 26+) so React Native `<TextInput>` / `EditText`
 * fields paint a subtle theme-aware highlight instead of Android's harsh default
 * yellow (`#4DFFEB3B`) in both light and dark system themes.
 */
const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
  withDangerousMod,
} = require('expo/config-plugins');

const AUTOFILL_HIGHLIGHT_RESOURCE_NAME = 'synx_autofill_highlight';
// Matches lightTheme.accent (#4F46E5 @ ~12% alpha) and darkTheme.accent (#6366F1 @ ~22% alpha).
const AUTOFILL_HIGHLIGHT_LIGHT_COLOR = '#1F4F46E5';
const AUTOFILL_HIGHLIGHT_DARK_COLOR = '#386366F1';
const AUTOFILL_HIGHLIGHT_DRAWABLE_REF = `@drawable/${AUTOFILL_HIGHLIGHT_RESOURCE_NAME}`;

function buildAutofillHighlightDrawableXml() {
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">\n' +
    `  <solid android:color="@color/${AUTOFILL_HIGHLIGHT_RESOURCE_NAME}" />\n` +
    '  <corners android:radius="8dp" />\n' +
    '</shape>\n'
  );
}

function applyAutofillHighlightColor(colorsXml, value) {
  return AndroidConfig.Colors.assignColorValue(colorsXml, {
    name: AUTOFILL_HIGHLIGHT_RESOURCE_NAME,
    value,
  });
}

function applyAutofillHighlightStyle(stylesXml) {
  return AndroidConfig.Styles.assignStylesValue(stylesXml, {
    add: true,
    parent: AndroidConfig.Styles.getAppThemeGroup(),
    name: 'android:autofilledHighlight',
    value: AUTOFILL_HIGHLIGHT_DRAWABLE_REF,
  });
}

function withAutofillHighlightDrawable(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const drawableDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable',
      );
      await fs.promises.mkdir(drawableDir, { recursive: true });
      await fs.promises.writeFile(
        path.join(drawableDir, `${AUTOFILL_HIGHLIGHT_RESOURCE_NAME}.xml`),
        buildAutofillHighlightDrawableXml(),
        'utf8',
      );
      return cfg;
    },
  ]);
}

function withAndroidAutofillHighlight(config) {
  let next = withAndroidColors(config, (cfg) => {
    cfg.modResults = applyAutofillHighlightColor(cfg.modResults, AUTOFILL_HIGHLIGHT_LIGHT_COLOR);
    return cfg;
  });
  next = withAndroidColorsNight(next, (cfg) => {
    cfg.modResults = applyAutofillHighlightColor(cfg.modResults, AUTOFILL_HIGHLIGHT_DARK_COLOR);
    return cfg;
  });
  next = withAndroidStyles(next, (cfg) => {
    cfg.modResults = applyAutofillHighlightStyle(cfg.modResults);
    return cfg;
  });
  return withAutofillHighlightDrawable(next);
}

withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_RESOURCE_NAME = AUTOFILL_HIGHLIGHT_RESOURCE_NAME;
withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_LIGHT_COLOR = AUTOFILL_HIGHLIGHT_LIGHT_COLOR;
withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_DARK_COLOR = AUTOFILL_HIGHLIGHT_DARK_COLOR;
withAndroidAutofillHighlight.AUTOFILL_HIGHLIGHT_DRAWABLE_REF = AUTOFILL_HIGHLIGHT_DRAWABLE_REF;
withAndroidAutofillHighlight.buildAutofillHighlightDrawableXml = buildAutofillHighlightDrawableXml;
withAndroidAutofillHighlight.applyAutofillHighlightColor = applyAutofillHighlightColor;
withAndroidAutofillHighlight.applyAutofillHighlightStyle = applyAutofillHighlightStyle;

module.exports = withAndroidAutofillHighlight;
