import React, { type ReactNode, type Ref } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type {
  ListDetailPaneScaffoldRef,
  ThreePaneScaffoldDestinationItem,
  ThreePaneScaffoldValue,
  ListDetailPaneScaffoldRole,
} from '@expo/ui/jetpack-compose';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { useTheme } from '../context/ThemeContext';
import { AndroidAutofillHighlightProvider } from './AndroidAutofillHighlightProvider';
import {
  loadAndroidComposeModifiers,
  loadAndroidComposeUi,
  resolveSplitLayoutMode,
  type AndroidComposeUiBundle,
} from '../utils/androidVisualPolish';

export interface AdaptiveSplitLayoutProps {
  listPane: ReactNode;
  detailPane: ReactNode;
  /** Pane to display when in single-pane mode (phones / folded cover screens). */
  activePane?: 'list' | 'detail';
  /** Active detail content key used to seed Compose `ListDetailPaneScaffold` history. */
  activeDetailKey?: string | null;
  /** Sidebar width in dp for flex-split layouts (600-839dp and non-Android wide screens). */
  listsSidebarWidth: number;
  /** Gap in dp between panes in flex-split layouts. */
  paneGap: number;
  /** Divider color between panes. */
  dividerColor: string;
  /** Optional testID for the lists sidebar container. */
  listPaneTestID?: string;
  /** Imperative ref for Android Compose `ListDetailPaneScaffold`. */
  scaffoldRef?: Ref<ListDetailPaneScaffoldRef>;
  onScaffoldValueChange?: (value: ThreePaneScaffoldValue<ListDetailPaneScaffoldRole>) => void;
  onCurrentDestinationChange?: (
    destination: ThreePaneScaffoldDestinationItem<ListDetailPaneScaffoldRole>,
  ) => void;
  /** Optional dependency injection for unit tests. */
  composeUiOverride?: AndroidComposeUiBundle | null;
  /** Optional viewport override for unit tests. */
  platformOSOverride?: string;
}

function getComposeUiBundle(
  platformOS: string,
  override?: AndroidComposeUiBundle | null,
): AndroidComposeUiBundle | null {
  if (override !== undefined) return override;
  return platformOS === 'android' ? loadAndroidComposeUi() : null;
}

function hasRequiredScaffoldComponents(ui: AndroidComposeUiBundle | null): boolean {
  if (!ui) return false;
  return Boolean(ui.Host && ui.RNHostView && ui.ListDetailPaneScaffold);
}

function buildInitialDestinationHistory(
  activeDetailKey: string | null,
): ThreePaneScaffoldDestinationItem<ListDetailPaneScaffoldRole>[] {
  if (!activeDetailKey) {
    return [{ pane: 'list' }];
  }
  return [{ pane: 'list' }, { pane: 'detail', contentKey: activeDetailKey }];
}

function pickScaffoldParts(composeUi: AndroidComposeUiBundle) {
  const { Host, RNHostView, ListDetailPaneScaffold, CompositionLocalProvider } = composeUi;
  if (!Host) return null;
  if (!RNHostView) return null;
  if (!ListDetailPaneScaffold) return null;
  return { Host, RNHostView, ListDetailPaneScaffold, CompositionLocalProvider };
}

function renderComposeSplitScaffold(options: {
  composeUi: AndroidComposeUiBundle;
  resolvedMode: 'dark' | 'light';
  listPane: ReactNode;
  detailPane: ReactNode;
  activeDetailKey: string | null;
  paneGap: number;
  dividerColor: string;
  listPaneTestID: string;
  scaffoldRef?: Ref<ListDetailPaneScaffoldRef>;
  onScaffoldValueChange?: (value: ThreePaneScaffoldValue<ListDetailPaneScaffoldRole>) => void;
  onCurrentDestinationChange?: (
    destination: ThreePaneScaffoldDestinationItem<ListDetailPaneScaffoldRole>,
  ) => void;
}) {
  const parts = pickScaffoldParts(options.composeUi);
  if (!parts) {
    return null;
  }
  const { Host, RNHostView, ListDetailPaneScaffold, CompositionLocalProvider } = parts;
  const composeModifiers = loadAndroidComposeModifiers();
  const hostModifiers = composeModifiers ? [composeModifiers.fillMaxSize()] : undefined;

  return (
    <View testID="adaptive-split-compose-scaffold" style={styles.shell}>
      <Host
        style={styles.shell}
        colorScheme={options.resolvedMode}
        useViewportSizeMeasurement
        ignoreSafeAreaKeyboardInsets
      >
        <AndroidAutofillHighlightProvider composeProvider={CompositionLocalProvider}>
          <ListDetailPaneScaffold
            ref={options.scaffoldRef}
            modifiers={hostModifiers}
            initialDestinationHistory={buildInitialDestinationHistory(options.activeDetailKey)}
            onScaffoldValueChange={options.onScaffoldValueChange}
            onCurrentDestinationChange={options.onCurrentDestinationChange}
          >
            <ListDetailPaneScaffold.ListPane>
              <RNHostView modifiers={hostModifiers}>
                <View
                  testID={options.listPaneTestID}
                  style={[
                    styles.composeListPane,
                    { borderRightColor: options.dividerColor, paddingRight: options.paneGap / 2 },
                  ]}
                >
                  {options.listPane}
                </View>
              </RNHostView>
            </ListDetailPaneScaffold.ListPane>
            <ListDetailPaneScaffold.DetailPane>
              <RNHostView modifiers={hostModifiers}>
                <View style={[styles.detailPane, { paddingLeft: options.paneGap / 2 }]}>
                  {options.detailPane}
                </View>
              </RNHostView>
            </ListDetailPaneScaffold.DetailPane>
          </ListDetailPaneScaffold>
        </AndroidAutofillHighlightProvider>
      </Host>
    </View>
  );
}

/**
 * Responsive list/detail container:
 * - On Android tablets / wide unfolded foldables (840dp+), renders `@expo/ui`'s
 *   experimental `ListDetailPaneScaffold` inside `<Host>` with theme-aware autofill highlight.
 * - On 600-839dp foldables and non-Android wide screens, renders the standard flex-row split.
 * - On phones (< 600dp), renders only the active pane so existing single-pane navigation
 *   and Maestro test selectors stay untouched.
 */
export const AdaptiveSplitLayout: React.FC<AdaptiveSplitLayoutProps> = ({
  listPane,
  detailPane,
  activePane = 'detail',
  activeDetailKey = null,
  listsSidebarWidth,
  paneGap,
  dividerColor,
  listPaneTestID = 'two-pane-lists-sidebar',
  scaffoldRef,
  onScaffoldValueChange,
  onCurrentDestinationChange,
  composeUiOverride,
  platformOSOverride,
}) => {
  const { width, height, hinge } = useResponsiveLayout();
  const { resolvedMode } = useTheme();
  const platformOS = platformOSOverride ?? Platform.OS;

  const composeUi = getComposeUiBundle(platformOS, composeUiOverride);
  const mode = resolveSplitLayoutMode({
    platformOS,
    width,
    height,
    hinge,
    hasComposeScaffold: hasRequiredScaffoldComponents(composeUi),
  });

  if (mode === 'single-pane') {
    return <View style={styles.detailPane}>{activePane === 'list' ? listPane : detailPane}</View>;
  }

  if (mode === 'compose-scaffold' && composeUi) {
    const scaffoldNode = renderComposeSplitScaffold({
      composeUi,
      resolvedMode,
      listPane,
      detailPane,
      activeDetailKey,
      paneGap,
      dividerColor,
      listPaneTestID,
      scaffoldRef,
      onScaffoldValueChange,
      onCurrentDestinationChange,
    });
    if (scaffoldNode) {
      return scaffoldNode;
    }
  }

  return (
    <View style={[styles.shell, styles.shellRow]}>
      <View
        key="lists-pane"
        testID={listPaneTestID}
        style={[
          styles.listsSidebarPane,
          {
            width: listsSidebarWidth,
            paddingRight: paneGap / 2,
            marginRight: paneGap / 2,
            borderRightColor: dividerColor,
          },
        ]}
      >
        {listPane}
      </View>
      <View key="tasks-pane" style={styles.detailPane}>
        {detailPane}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  shell: {
    flex: 1,
  },
  shellRow: {
    flexDirection: 'row',
  },
  listsSidebarPane: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  composeListPane: {
    flex: 1,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  detailPane: {
    flex: 1,
  },
});
