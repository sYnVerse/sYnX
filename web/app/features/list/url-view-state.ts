import {
  buildListDeepLink,
  buildTabDeepLink,
  buildViewDeepLink,
  type DeepLinkViewKind,
  type SmartViewKind,
} from '@synx/shared';

export type UrlViewParam = SmartViewKind | 'insights';

export interface ParsedUrlViewState {
  activeSmartView: SmartViewKind | null;
  activeTimeInsights: boolean;
}

export function buildOpenInAppHref(options: {
  activeListId?: string | null;
  activeSmartView?: SmartViewKind | null;
  activeTimeInsights?: boolean;
  detailsTodoId?: string | null;
}): string {
  const activeView: DeepLinkViewKind | null = options.activeTimeInsights
    ? 'insights'
    : (options.activeSmartView ?? null);
  if (activeView && !options.detailsTodoId) {
    return buildViewDeepLink(activeView);
  }
  if (options.activeListId) {
    return buildListDeepLink(options.activeListId, {
      view: activeView,
      taskId: options.detailsTodoId ?? null,
    });
  }
  if (activeView) {
    return buildViewDeepLink(activeView);
  }
  return buildTabDeepLink('tasks');
}

function isSmartViewKind(value: string): value is SmartViewKind {
  return (
    value === 'today' || value === 'upcoming' || value === 'overdue' || value === 'unscheduled'
  );
}

export function parseUrlView(search: string): ParsedUrlViewState {
  const view = new URLSearchParams(search).get('view');
  if (view === 'insights') {
    return { activeSmartView: null, activeTimeInsights: true };
  }
  if (view && isSmartViewKind(view)) {
    return {
      activeSmartView: view,
      activeTimeInsights: false,
    };
  }
  return { activeSmartView: null, activeTimeInsights: false };
}

export function buildUrlWithView(
  pathname: string,
  search: string,
  nextView: UrlViewParam | null,
  hash = '',
): string {
  const params = new URLSearchParams(search);
  if (nextView === null) {
    params.delete('view');
  } else {
    params.set('view', nextView);
  }
  const nextSearch = params.toString();
  const normalizedHash = hash && hash !== '#' ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  return `${pathname}${nextSearch ? `?${nextSearch}` : ''}${normalizedHash}`;
}
