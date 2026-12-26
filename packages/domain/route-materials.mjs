const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const token = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(value);
const shape = (value, keys, optional = []) => value && typeof value === 'object' && !Array.isArray(value) &&
  keys.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => keys.includes(key) || optional.includes(key));

export function validResourceSelection(ref) {
  return shape(ref, ['id', 'version']) && uuid(ref.id) && uuid(ref.version);
}

export function validResourceSnapshot(snapshot) {
  return shape(snapshot, ['provider', 'items']) && token(snapshot.provider) && Array.isArray(snapshot.items) &&
    snapshot.items.length > 0 && snapshot.items.length <= 40 && snapshot.items.every(validResourceSelection) &&
    new Set(snapshot.items.map(item => item.id)).size === snapshot.items.length;
}

export function validMaterialLink(link) {
  return shape(link, ['id', 'version', 'kind', 'targetId', 'origin'], ['segmentId']) &&
    uuid(link.id) && uuid(link.version) && ['chapter', 'lesson'].includes(link.kind) && token(link.targetId) &&
    ['ai', 'editor'].includes(link.origin) && (link.segmentId === undefined || typeof link.segmentId === 'string' && /^s[1-9][0-9]{0,4}$/.test(link.segmentId)) &&
    (link.origin !== 'ai' || link.segmentId !== undefined);
}

export function materialKey(link) {
  return JSON.stringify([link.kind, link.targetId, link.id, link.version, link.segmentId ?? null]);
}

export function validRouteMaterials(sets) {
  return Array.isArray(sets) && sets.length <= 22 &&
    new Set(sets.map(set => set?.routeId)).size === sets.length && sets.every(set =>
      shape(set, ['routeId', 'links']) && token(set.routeId) && Array.isArray(set.links) && set.links.length <= 1024 &&
      set.links.every(validMaterialLink) && new Set(set.links.map(materialKey)).size === set.links.length);
}

export function retainRouteMaterials(state) {
  if (!state.routeMaterials) return;
  const routes = [state.routeDraft, state.undoRoute, ...(state.history?.past ?? []), ...(state.history?.future ?? [])];
  const ids = new Set(routes.map(route => route?.id));
  state.routeMaterials = state.routeMaterials.filter(entry => ids.has(entry.routeId) && entry.links.length);
  if (!state.routeMaterials.length) delete state.routeMaterials;
}

export function materialTargetExists(route, {kind, targetId}) {
  return route.chapters.some(chapter => kind === 'chapter' ? chapter.id === targetId : chapter.nodes.some(node => node.id === targetId));
}

// The native library resolves candidate URLs and user attachments into versioned
// references. A planning record never contains a file path or a library document.
export function validMaterialEdits(edits, history = false) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 128) return false;
  const keys = new Set();
  for (const edit of edits) {
    if (!shape(edit, ['action', 'kind', 'targetId', 'id', 'version', 'name'],
      ['segmentId', 'direct', ...(history ? ['origin'] : ['url', 'attachmentId'])])) return false;
    const {action, kind, targetId, id, version, name, segmentId, direct, url, attachmentId, origin} = edit;
    if (!['add', 'remove'].includes(action) || !['chapter', 'lesson'].includes(kind) || !token(targetId) || targetId.length > 64 ||
        !uuid(id) || !uuid(version) || typeof name !== 'string' || !name.trim() || name.length > 2048 || name.includes('\0') ||
        (segmentId !== undefined && (typeof segmentId !== 'string' || !/^s[1-9][0-9]{0,4}$/.test(segmentId))) ||
        (direct !== undefined && (direct !== 'yes' || kind !== 'lesson' || segmentId || (!history && action !== 'remove'))) ||
        (origin !== undefined && (origin !== 'ai' || !segmentId)) ||
        (url !== undefined && (typeof url !== 'string' || url.length > 2048 || !/^https?:\/\/[^\s\0]+$/i.test(url))) ||
        (attachmentId !== undefined && (!uuid(attachmentId) || url)) ||
        ((url || attachmentId) && (action !== 'add' || segmentId || direct))) return false;
    const key = materialKey(edit) + (direct ?? '');
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

// Store reversible deltas with the corresponding route snapshot. This keeps
// later, unrelated manual bindings intact when travelling through history.
export function editMaterialLinks(state, route, edits) {
  const routeId = route.id;
  const current = state.routeMaterials?.find(entry => entry.routeId === routeId)?.links ?? [];
  const links = new Map(current.map(link => [materialKey(link), link]));
  const inverse = [];
  for (const edit of edits) {
    const {id, version, kind, targetId, action, segmentId, name, direct} = edit;
    if (!materialTargetExists(action === 'add' ? route : state.routeDraft, edit)) throw new Error('PLANNING_TARGET_UNAVAILABLE');
    const ref = {id, version, kind, targetId, ...(segmentId ? {segmentId} : {})};
    const key = materialKey(ref), previous = links.get(key);
    if (!direct) {
      if ((action === 'add') === !!previous) throw new Error('PLANNING_CONFLICT');
      if (action === 'add') links.set(key, {...ref, origin: edit.origin ?? 'editor'});
      else links.delete(key);
    }
    inverse.push({...ref, name, action: action === 'add' ? 'remove' : 'add',
      ...(direct ? {direct} : previous?.origin === 'ai' ? {origin: 'ai'} : {})});
  }
  if (links.size > 1024) throw new Error('PLANNING_LIMIT');
  return {inverse, sets: [...(state.routeMaterials ?? []).filter(entry => entry.routeId !== routeId),
    {routeId, links: [...links.values()]}]};
}
