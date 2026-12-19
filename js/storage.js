(function (global) {
  "use strict";

  const DB_NAME = "SkinStudioDB";
  const DB_VERSION = 1;
  const STORE_NAME = "workspace";
  const KEY_NAME = "current";

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("このブラウザはIndexedDBに対応していません。"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDBを開けませんでした。"));
    });
  }

  async function saveState(state) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(state, KEY_NAME);
        req.onerror = () => reject(req.error || new Error("保存に失敗しました。"));
        tx.oncomplete = () => {
          db.close();
          resolve({ ok: true });
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error("保存トランザクションに失敗しました。"));
        };
      });
    } catch (err) {
      return { ok: false, error: err ? err.message : String(err) };
    }
  }

  async function loadState() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(KEY_NAME);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error || new Error("読み込みに失敗しました。"));
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      });
    } catch (err) {
      console.warn("IndexedDB読み込みスキップ:", err);
      return null;
    }
  }

  async function clearState() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.delete(KEY_NAME);
        tx.oncomplete = () => {
          db.close();
          resolve({ ok: true });
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error("初期化に失敗しました。"));
        };
      });
    } catch (err) {
      return { ok: false, error: err ? err.message : String(err) };
    }
  }

  function hasLegacyLocalStorage() {
    try {
      const count = parseInt(localStorage.getItem("skin.count") || "0", 10);
      return Number.isFinite(count) && count > 0;
    } catch (e) {
      return false;
    }
  }

  function readLegacyLocalStorage() {
    try {
      const count = parseInt(localStorage.getItem("skin.count") || "0", 10);
      if (!Number.isFinite(count) || count <= 0) return [];
      const skins = [];
      for (let i = 0; i < count; i++) {
        const prefix = `skin.${i}.`;
        const imageUrl = localStorage.getItem(prefix + "image") || null;
        const modelStr = localStorage.getItem(prefix + "model") || null;
        let bones = null;
        const rawBones = localStorage.getItem(prefix + "bones");
        if (rawBones) {
          try {
            bones = JSON.parse(rawBones);
          } catch (e) {
            bones = null;
          }
        }
        skins.push({
          name: `Skin #${i}`,
          geometryName: `geometry.n${i}`,
          textureName: `skin_${i}.png`,
          type: "free",
          modelStr,
          modelScale: 1,
          imageUrl,
          bones
        });
      }
      return skins;
    } catch (e) {
      return [];
    }
  }

  global.StudioStorage = {
    saveState,
    loadState,
    clearState,
    hasLegacyLocalStorage,
    readLegacyLocalStorage
  };
})(window);
