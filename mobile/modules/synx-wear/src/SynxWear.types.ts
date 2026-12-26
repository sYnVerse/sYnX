export type WatchCompleteEvent = {
  payload: string;
};

export type WatchRefreshEvent = {
  at: number;
};

export type SynxWearModuleEvents = {
  onWatchComplete: (event: WatchCompleteEvent) => void;
  onWatchRefresh: (event: WatchRefreshEvent) => void;
};
