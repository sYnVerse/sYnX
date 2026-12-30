import { createWidget } from 'expo-widgets';
import type { ListWidgetSnapshot } from '../shared/widget-snapshot';
import { listWidgetLayout } from './sharedListWidgetLayout';

export const PinnedListWidget = listWidgetLayout;

export const initialSnapshot: ListWidgetSnapshot = {
  widgetName: 'PinnedListWidget',
  selectedMode: 'up-next',
  listId: '',
  listTitle: 'Up Next',
  categoryEmoji: '⏰',
  canEdit: false,
  isOwner: true,
  ownershipLabel: '',
  tasks: [],
  doneCount: 0,
  totalCount: 0,
  pendingOps: [],
  isLoggedIn: false,
  lastUpdated: 0,
};

export default createWidget('PinnedListWidget', listWidgetLayout, initialSnapshot);
