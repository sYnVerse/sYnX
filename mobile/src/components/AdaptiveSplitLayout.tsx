import React, { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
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
  loadAndroidComposeLayoutModifiers,
  loadAndroidComposeUi,
  resolveSplitLayoutMode,
  type AndroidComposeLayoutModifiersBundle,
  type AndroidComposeUiBundle,
} from '../utils/androidVisualPolish';

export interface AdaptiveSplitLayoutProps {
  listPane: ReactNode;
  detailPane: ReactNode;
  /** Pane to display when used standalone in single-pane mode (phones / folded cover screens). */
  activePane?: 'list' | 'detail';
  /** Active detail content key used to seed and sync Compose `ListDetailPaneScaffold` history. */
  activeDetailKey?: string | null;
  /** Sidebar width in dp for flex-split layouts (Compose Material 3 manages its own pane widths at 840dp+). */
  listsSidebarWidth: number;
  /** Gap in dp between panes. */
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
  /** Optional layout modifiers dependency injection for unit tests. */
  composeModifiersOverride?: AndroidComposeLayoutModifiersBundle | null;
  /** Optional platform override for unit tests. */
  platformOSOverride?: string;
}

function getComposeUiBundle(
  platformOS: string,
  override?: AndroidComposeUiBundle | null,
): AndroidComposeUiBundle | null {
  if (override !== undefined) return override;
  return platformOS === 'android' ? loadAndroidComposeUi() : null;
}

function getComposeLayoutModifiers(
  platformOS: string,
  override?: AndroidComposeLayoutModifiersBundle | null,
): AndroidComposeLayoutModifiersBundle | null {
  if (override !== undefined) return override;
  return platformOS === 'android' ? loadAndroidComposeLayoutModifiers() : null;
}

function hasRequiredScaffoldParts(
  ui: AndroidComposeUiBundle | null,
  layoutModifiers: AndroidComposeLayoutModifiersBundle | null,
): boolean {
  if (!ui || !layoutModifiers) return false;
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

function pickScaffoldParts(
  composeUi: AndroidComposeUiBundle,
  layoutModifiers: AndroidComposeLayoutModifiersBundle | null,
) {
  if (!layoutModifiers) return null;
  const { Host, RNHostView, ListDetailPaneScaffold, CompositionLocalProvider } = composeUi;
  if (!Host) return null;
  if (!RNHostView) return null;
  if (!ListDetailPaneScaffold) return null;
  return { Host, RNHostView, ListDetailPaneScaffold, CompositionLocalProvider, layoutModifiers };
}

function isScaffoldTwoPaneExpanded(
  value: ThreePaneScaffoldValue<ListDetailPaneScaffoldRole>,
): boolean {
  return value.list === 'expanded' && value.detail === 'expanded';
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === 'function') {
    ref(value);
  } else {
    ref.current = value;
  }
}

interface ComposeSplitScaffoldProps {
  composeUi: AndroidComposeUiBundle;
  layoutModifiers: AndroidComposeLayoutModifiersBundle | null;
  resolvedMode: 'dark' | 'light';
  listPane: ReactNode;
  detailPane: ReactNode;
  activeDetailKey: string | null;
  paneGap: number;
  dividerColor: string;
  listPaneTestID: string;
  onBindScaffoldRef: (instance: ListDetailPaneScaffoldRef | null) => void;
  onScaffoldValueChange: (value: ThreePaneScaffoldValue<ListDetailPaneScaffoldRole>) => void;
  onCurrentDestinationChange?: (
    destination: ThreePaneScaffoldDestinationItem<ListDetailPaneScaffoldRole>,
  ) => void;
}

const ComposeSplitScaffold: React.FC<ComposeSplitScaffoldProps> = ({
  composeUi,
  layoutModifiers,
  resolvedMode,
  listPane,
  detailPane,
  activeDetailKey,
  paneGap,
  dividerColor,
  listPaneTestID,
  onBindScaffoldRef,
  onScaffoldValueChange,
  onCurrentDestinationChange,
}) => {
  const parts = pickScaffoldParts(composeUi, layoutModifiers);
  if (!parts) {
    return null;
  }
  const {
    Host,
    RNHostView,
    ListDetailPaneScaffold,
    CompositionLocalProvider,
    layoutModifiers: mods,
  } = parts;
  const hostModifiers = [mods.fillMaxSize()];

  return (
    <View testID="adaptive-split-compose-scaffold" style={styles.shell}>
      {/* Bounded `flex: 1` parent provides exact dimensions (no `useViewportSizeMeasurement` needed);
          `ignoreSafeAreaKeyboardInsets` avoids double IME padding since RN screens/modals manage keyboard avoidance. */}
      <Host style={styles.shell} colorScheme={resolvedMode} ignoreSafeAreaKeyboardInsets>
        <AndroidAutofillHighlightProvider composeProvider={CompositionLocalProvider}>
          <ListDetailPaneScaffold
            ref={onBindScaffoldRef}
            modifiers={hostModifiers}
            initialDestinationHistory={buildInitialDestinationHistory(activeDetailKey)}
            onScaffoldValueChange={onScaffoldValueChange}
            onCurrentDestinationChange={onCurrentDestinationChange}
          >
            <ListDetailPaneScaffold.ListPane>
              <RNHostView modifiers={hostModifiers}>
                <View
                  testID={listPaneTestID}
                  style={[
                    styles.composeListPane,
                    { borderRightColor: dividerColor, paddingRight: paneGap / 2 },
                  ]}
                >
                  {listPane}
                </View>
              </RNHostView>
            </ListDetailPaneScaffold.ListPane>
            <ListDetailPaneScaffold.DetailPane>
              <RNHostView modifiers={hostModifiers}>
                <View style={[styles.detailPane, { paddingLeft: paneGap / 2 }]}>{detailPane}</View>
              </RNHostView>
            </ListDetailPaneScaffold.DetailPane>
          </ListDetailPaneScaffold>
        </AndroidAutofillHighlightProvider>
      </Host>
    </View>
  );
};

function renderFlexSplit(options: {
  listPane: ReactNode;
  detailPane: ReactNode;
  listsSidebarWidth: number;
  paneGap: number;
  dividerColor: string;
  listPaneTestID: string;
}) {
  return (
    <View style={[styles.shell, styles.shellRow]}>
      <View
        key="lists-pane"
        testID={options.listPaneTestID}
        style={[
          styles.listsSidebarPane,
          {
            width: options.listsSidebarWidth,
            paddingRight: options.paneGap / 2,
            marginRight: options.paneGap / 2,
            borderRightColor: options.dividerColor,
          },
        ]}
      >
        {options.listPane}
      </View>
      <View key="tasks-pane" style={styles.detailPane}>
        {options.detailPane}
      </View>
    </View>
  );
}

function useScaffoldDetailSync(options: {
  isComposeMode: boolean;
  activeDetailKey: string | null;
  scaffoldRef: Ref<ListDetailPaneScaffoldRef> | undefined;
}) {
  const { isComposeMode, activeDetailKey, scaffoldRef } = options;
  const internalScaffoldRef = useRef<ListDetailPaneScaffoldRef | null>(null);
  const prevDetailKeyRef = useRef<string | null>(activeDetailKey);

  const handleBindScaffoldRef = useCallback(
    (instance: ListDetailPaneScaffoldRef | null) => {
      internalScaffoldRef.current = instance;
      assignRef(scaffoldRef, instance);
    },
    [scaffoldRef],
  );

  useEffect(() => {
    if (!isComposeMode) {
      prevDetailKeyRef.current = activeDetailKey;
      return;
    }
    if (!activeDetailKey || activeDetailKey === prevDetailKeyRef.current) {
      return;
    }
    prevDetailKeyRef.current = activeDetailKey;
    internalScaffoldRef.current?.navigateTo('detail', activeDetailKey).catch(() => {});
  }, [activeDetailKey, isComposeMode]);

  return handleBindScaffoldRef;
}

/**
 * Responsive list/detail container:
 * - On Android tablets / wide unfolded foldables (840dp+), renders `@expo/ui`'s
 *   experimental `ListDetailPaneScaffold` inside `<Host>` with theme-aware autofill highlight.
 * - Falls back cleanly to `flex-split` if Compose's native window adaptive info ever collapses
 *   either pane (preventing trapped single-pane state) or when already mounted in `flex-split`
 *   (preventing pane remounts and local state loss when rotating a tablet across 840dp).
 * - On 600-839dp foldables and non-Android wide screens, renders the standard flex-row split.
 * - When used standalone on phones (< 600dp), renders only the active pane so existing
 *   single-pane navigation and Maestro test selectors stay untouched.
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
  composeModifiersOverride,
  platformOSOverride,
}) => {
  const { width, height, hinge } = useResponsiveLayout();
  const { resolvedMode } = useTheme();
  const platformOS = platformOSOverride ?? Platform.OS;

  const composeUi = getComposeUiBundle(platformOS, composeUiOverride);
  const layoutModifiers = getComposeLayoutModifiers(platformOS, composeModifiersOverride);
  const hasComposeParts = hasRequiredScaffoldParts(composeUi, layoutModifiers);

  // If this two-pane workspace mounts in `flex-split` (e.g., 800dp portrait tablet), keep
  // `flex-split` across rotations to 1280dp so RN pane state and open modals are never unmounted.
  const [composeFallbackLocked, setComposeFallbackLocked] = useState(
    () =>
      resolveSplitLayoutMode({
        platformOS,
        width,
        height,
        hinge,
        hasComposeScaffold: hasComposeParts,
      }) === 'flex-split',
  );

  const requestedMode = resolveSplitLayoutMode({
    platformOS,
    width,
    height,
    hinge,
    hasComposeScaffold: !composeFallbackLocked && hasComposeParts,
  });

  const handleBindScaffoldRef = useScaffoldDetailSync({
    isComposeMode: requestedMode === 'compose-scaffold',
    activeDetailKey,
    scaffoldRef,
  });

  const handleScaffoldValueChange = useCallback(
    (value: ThreePaneScaffoldValue<ListDetailPaneScaffoldRole>) => {
      onScaffoldValueChange?.(value);
      if (!isScaffoldTwoPaneExpanded(value)) {
        setComposeFallbackLocked(true);
      }
    },
    [onScaffoldValueChange],
  );

  if (requestedMode === 'single-pane') {
    return <View style={styles.detailPane}>{activePane === 'list' ? listPane : detailPane}</View>;
  }

  if (requestedMode === 'compose-scaffold' && composeUi) {
    return (
      <ComposeSplitScaffold
        composeUi={composeUi}
        layoutModifiers={layoutModifiers}
        resolvedMode={resolvedMode}
        listPane={listPane}
        detailPane={detailPane}
        activeDetailKey={activeDetailKey}
        paneGap={paneGap}
        dividerColor={dividerColor}
        listPaneTestID={listPaneTestID}
        onBindScaffoldRef={handleBindScaffoldRef}
        onScaffoldValueChange={handleScaffoldValueChange}
        onCurrentDestinationChange={onCurrentDestinationChange}
      />
    );
  }

  return renderFlexSplit({
    listPane,
    detailPane,
    listsSidebarWidth,
    paneGap,
    dividerColor,
    listPaneTestID,
  });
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
