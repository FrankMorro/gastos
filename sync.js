'use strict';

// Reconciles this device's data with the copy stored on the server. Pure functions, no I/O.
// merge3 compares both sides against the last copy they agreed on (the base), so a delete is
// told apart from "never had it" without keeping tombstones.
(function (root) {
  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((out, key) => { out[key] = sortKeys(value[key]); return out; }, {});
    }
    return value;
  }
  /** Stable text form of a value: two values with the same content give the same text. */
  const canon = (value) => (value === undefined ? undefined : JSON.stringify(sortKeys(value)));
  const sameState = (a, b) => canon(a) === canon(b);
  const byId = (list) => new Map((list || []).map((item) => [item.id, item]));

  function mergeList(base, local, remote) {
    const B = byId(base);
    const L = byId(local);
    const R = byId(remote);
    const order = [...L.keys(), ...[...R.keys()].filter((id) => !L.has(id))];
    const out = [];
    for (const id of new Set([...order, ...B.keys()])) {
      const b = B.get(id);
      const l = L.get(id);
      const r = R.get(id);
      const localChanged = canon(l) !== canon(b);
      const remoteChanged = canon(r) !== canon(b);
      let pick;
      if (!localChanged) pick = r;
      else if (!remoteChanged) pick = l;
      // Both changed: this device's edit wins, but an edit is never lost to a delete.
      else pick = l !== undefined ? l : r;
      if (pick !== undefined) out.push(pick);
    }
    return out;
  }

  const emptyState = () => ({ version: 3, rate: { bsPerUsd: null, updatedAt: null }, lastExportAt: null, categories: [], expenses: [], funds: [] });

  /** Three-way merge of the whole state. */
  function merge3(base, local, remote) {
    base = base || emptyState();
    const categories = mergeList(base.categories, local.categories, remote.categories);
    const expenses = mergeList(base.expenses, local.expenses, remote.expenses);
    const funds = mergeList(base.funds, local.funds, remote.funds);
    const items = mergeList(base.items, local.items, remote.items);
    const pending = mergeList(base.pending, local.pending, remote.pending);
    // An expense must keep its category: bring back one that the other device deleted.
    const known = new Set(categories.map((c) => c.id));
    const anywhere = new Map([...byId(base.categories), ...byId(remote.categories), ...byId(local.categories)]);
    for (const e of expenses) {
      if (!known.has(e.categoryId) && anywhere.has(e.categoryId)) {
        categories.push(anywhere.get(e.categoryId));
        known.add(e.categoryId);
      }
    }
    // The same for a list product that a payment still points to.
    const knownItems = new Set(items.map((i) => i.id));
    const anyItem = new Map([...byId(base.items), ...byId(remote.items), ...byId(local.items)]);
    for (const e of expenses) {
      if (e.itemId && !knownItems.has(e.itemId) && anyItem.has(e.itemId)) {
        items.push(anyItem.get(e.itemId));
        knownItems.add(e.itemId);
      }
    }
    const rate = canon(local.rate) !== canon(base.rate) ? local.rate : remote.rate;
    const exports = [local.lastExportAt, remote.lastExportAt].filter(Boolean).sort();
    const merged = { version: local.version || 3, rate, lastExportAt: exports.pop() || null, categories, expenses, funds };
    // Copies saved before the shopping list existed have no items: add the field only when one side has it.
    if (base.items || local.items || remote.items) merged.items = items;
    // The same for expenses waiting to be classified.
    if (base.pending || local.pending || remote.pending) merged.pending = pending;
    return merged;
  }

  const nameKey = (c) => `${c.ledger}|${c.name.trim().toLowerCase()}`;

  /** First sync of a device that has never synced. */
  function firstSync(local, remote) {
    const hasOwnData = local.expenses.length > 0 || local.funds.length > 0 || (local.pending || []).length > 0;
    if (!hasOwnData) {
      // A new device only has the starting categories: take the server copy instead of doubling them.
      const rate = remote.rate && remote.rate.bsPerUsd ? remote.rate : local.rate;
      return { ...remote, rate };
    }
    // Both sides have data: a category with the same section and name is the same category.
    const remoteIdByName = new Map(remote.categories.map((c) => [nameKey(c), c.id]));
    const renamed = new Map();
    const categories = [];
    for (const c of local.categories) {
      const target = remoteIdByName.get(nameKey(c));
      if (target) renamed.set(c.id, target);
      else categories.push(c);
    }
    const remap = (x) => (renamed.has(x.categoryId) ? { ...x, categoryId: renamed.get(x.categoryId) } : x);
    const expenses = local.expenses.map(remap);
    const items = (local.items || []).map(remap);
    return merge3(emptyState(), { ...local, categories, expenses, items }, remote);
  }

  root.WaterlineSync = { merge3, firstSync, sameState, canon };
})(typeof window !== 'undefined' ? window : globalThis);
