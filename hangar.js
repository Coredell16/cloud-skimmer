/* Coins and permanent equipment are shared by all six routes on this device. */
(() => {
  "use strict";
  const key = "skimmer.hangar.v1";
  const gear = {
    weapon: {prices: [15, 36, 66, 90, 125], requires: [0, 0, 0, 2, 4], effects: [.18, .155, .135, .12, .104, .092]},
    shield: {prices: [21, 48, 84], requires: [0, 0, 3], effects: [0, 1, 2, 3]}
  };
  const empty = {coins: 0, weapon: 0, shield: 0, cleared: 0, revision: 0};
  const number = (value, max) => Number.isSafeInteger(value) ? Math.max(0, Math.min(value, max)) : 0;
  function account(value) {
    return {
      coins: number(value?.coins, Number.MAX_SAFE_INTEGER),
      weapon: number(value?.weapon, gear.weapon.prices.length),
      shield: number(value?.shield, gear.shield.prices.length),
      cleared: number(value?.cleared, 63),
      revision: number(value?.revision, Number.MAX_SAFE_INTEGER)
    };
  }
  function cached() {
    try { return account(JSON.parse(localStorage.getItem(key))); }
    catch { return {...empty}; }
  }
  let current = cached();
  function notify(value, cache) {
    if (value.revision < current.revision) return;
    current = value;
    if (cache && cached().revision < value.revision) {
      try { localStorage.setItem(key, JSON.stringify(current)); }
      catch { /* The database can still be available with storage cookies blocked. */ }
    }
    window.dispatchEvent(new CustomEvent("hangarchange", {detail: {...current}}));
  }
  window.addEventListener("storage", event => {
    if (event.key === key && event.newValue) notify(cached(), false);
  });

  const database = new Promise(resolve => {
    try {
      const open = indexedDB.open(key, 1);
      open.onupgradeneeded = () => open.result.createObjectStore("account");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => resolve(null);
    } catch { resolve(null); }
  });

  function changeLocally(edit) {
    const localEdit = () => {
      const saved = cached();
      const before = saved.revision >= current.revision ? saved : current;
      const next = edit?.(before);
      notify(next ?? before, Boolean(next));
      return Boolean(next);
    };
    return navigator.locks ? navigator.locks.request(key, localEdit) : localEdit();
  }
  // Read the latest balance and save the new level in the same transaction.
  // Another tab may be collecting coins while this tab is in the hangar.
  async function change(edit) {
    const db = await database;
    if (!db) return changeLocally(edit);
    return new Promise((resolve, reject) => {
      const tx = db.transaction("account", edit ? "readwrite" : "readonly");
      const store = tx.objectStore("account");
      const read = store.get("pilot");
      let before, next;
      read.onsuccess = () => {
        const stored = account(read.result);
        before = stored.revision >= current.revision ? stored : current;
        next = edit?.(before);
        if (next) store.put(next, "pilot");
      };
      tx.oncomplete = () => { notify(next ?? before, Boolean(next)); resolve(Boolean(next)); };
      tx.onabort = () => reject(tx.error ?? new Error("Storage transaction failed"));
    }).catch(() => changeLocally(edit));
  }
  function clearedStage(mask, stage) { return Boolean(mask & (1 << (stage - 1))); }
  function upgrade(kind, stored = current) {
    if (!Object.hasOwn(gear, kind)) return null;
    const item = gear[kind];
    const level = stored[kind], max = item.prices.length;
    const price = item.prices[level] ?? null;
    const requiredStage = item.requires[level] || 0;
    return {level, max, price, requiredStage, locked: requiredStage > 0 && !clearedStage(stored.cleared, requiredStage),
      effect: item.effects[level], nextEffect: item.effects[Math.min(level + 1, max)]};
  }
  function buy(kind) {
    return change(stored => {
      const offer = upgrade(kind, stored);
      if (!offer || offer.locked || offer.price === null || stored.coins < offer.price ||
          ["play", "paused"].includes(window.Flight?.state().mode)) return;
      const {price} = offer;
      return {...stored, coins: stored.coins - price, [kind]: stored[kind] + 1, revision: stored.revision + 1};
    });
  }
  function earn(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) return Promise.resolve(false);
    return change(stored => ({...stored, coins: Math.min(Number.MAX_SAFE_INTEGER, stored.coins + amount),
      revision: stored.revision + 1}));
  }
  function clearStage(stage) {
    if (!Number.isInteger(stage) || stage < 1 || stage > 6) return Promise.resolve(false);
    return change(stored => {
      if (clearedStage(stored.cleared, stage)) return;
      return {...stored, cleared: stored.cleared | (1 << (stage - 1)), revision: stored.revision + 1};
    });
  }
  window.Hangar = {state: () => ({...current}), upgrade, buy, earn, clearStage,
    hasCleared: stage => clearedStage(current.cleared, stage), refresh: () => change()};
  change().catch(() => {});
})();
