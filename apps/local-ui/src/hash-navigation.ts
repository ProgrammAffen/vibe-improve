/** Keeps the mounted route in sync with browser history without discarding a guarded screen. */
const STATE_KEY = 'vibeImproveNavigation';
type Entry = {chain: string; index: number};
type Position<Page> = {page: Page; hash: string; entry?: Entry};

export function installHashNavigation<Page extends string>({readPage, hashFor, onCommit, canLeave, host = window}: {
  readPage: () => Page;
  hashFor: (page: Page) => string;
  onCommit: (page: Page) => void;
  canLeave: (page: Page) => Promise<boolean>;
  host?: Window;
}) {
  const {history, location} = host;
  let committed: Position<Page>;
  let checking = false;
  let generation = 0;
  let rollback: ReturnType<Window['setTimeout']> | undefined;

  const stateWith = (entry: Entry) => ({...(history.state && typeof history.state === 'object' ? history.state : {}), [STATE_KEY]: entry});
  const freshEntry = (): Entry => ({chain: `${Date.now()}-${Math.random()}`, index: 0});
  function currentPosition(): Position<Page> {
    return {page: readPage(), hash: location.hash, entry: history.state?.[STATE_KEY]};
  }
  function tag(position: Position<Page>): Position<Page> {
    const entry = position.entry ?? freshEntry();
    if (!position.entry) history.replaceState(stateWith(entry), '', location.href);
    return {...position, entry};
  }
  committed = tag(currentPosition());

  function commit(position: Position<Page>) {
    const previous = committed.page;
    committed = tag(position);
    if (position.page !== previous) onCommit(position.page);
  }
  function stopRollback() {
    if (rollback !== undefined) host.clearTimeout(rollback);
    rollback = undefined;
  }
  function restoreByReplacement() {
    // An external hash edit may have created an untracked entry. Never guess which way to traverse it.
    const entry = freshEntry();
    history.replaceState(stateWith(entry), '', committed.hash || location.pathname + location.search);
    committed = {...committed, entry};
  }
  function restorePosition(position: Position<Page>) {
    const old = committed.entry, attempted = position.entry;
    if (old && attempted && old.chain === attempted.chain && old.index !== attempted.index) {
      // For our own history entries, return to the existing entry instead of overwriting the back target.
      rollback = host.setTimeout(() => {
        rollback = undefined;
        if (location.hash !== committed.hash) restoreByReplacement();
      }, 600);
      history.go(old.index - attempted.index);
    } else restoreByReplacement();
  }
  function changed() {
    const position = currentPosition();
    if (rollback !== undefined) {
      if (position.hash === committed.hash && position.entry?.chain === committed.entry?.chain && position.entry?.index === committed.entry?.index) stopRollback();
      return;
    }
    if (checking) return; // Both popstate and hashchange can fire, and more clicks may arrive while confirming.
    if (position.page === committed.page) {committed = tag(position); return;}
    checking = true;
    const ticket = ++generation;
    void (async () => {
      let allowed = false;
      try {allowed = await canLeave(committed.page);} catch { /* Leave failures keep the mounted screen. */ }
      if (ticket !== generation) return;
      checking = false;
      const latest = currentPosition(); // Use the latest destination, not an expired back/forward click.
      if (latest.page === committed.page) {committed = tag(latest); return;}
      if (allowed) commit(latest);
      else restorePosition(latest);
    })();
  }
  host.addEventListener('hashchange', changed);
  host.addEventListener('popstate', changed);
  return {
    /** Explicit UI navigation is trusted: a lesson button calls its own guard before invoking this callback. */
    navigate(next: Page) {
      generation++;
      checking = false;
      stopRollback();
      const position = tag(currentPosition());
      const hash = hashFor(next);
      if (location.hash !== hash) {
        const entry = {...position.entry!, index: position.entry!.index + 1};
        history.pushState(stateWith(entry), '', hash);
        committed = {page: next, hash, entry};
      } else committed = {...position, page: next};
      onCommit(next);
    },
    dispose() {
      generation++;
      stopRollback();
      host.removeEventListener('hashchange', changed);
      host.removeEventListener('popstate', changed);
    },
  };
}
