import { createWidget } from 'expo-widgets';
import type { ListWidgetSnapshot } from '../shared/widget-snapshot';
import { listWidgetLayout } from './sharedListWidgetLayout';

export const CurrentListWidget = listWidgetLayout;

export const initialSnapshot: ListWidgetSnapshot = {
  widgetName: 'CurrentListWidget',
  selectedMode: 'auto',
  listId: '',
  listTitle: 'sYnX',
  categoryEmoji: '📋',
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

export default createWidget('CurrentListWidget', listWidgetLayout, initialSnapshot);
