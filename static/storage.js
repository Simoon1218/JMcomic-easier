// Local storage helpers for favorites, history, progress, search history, blacklist, and page bookmarks.

export const STORAGE_KEYS = {
  THEME: "jm_theme",
  SKIN: "jm_skin",
  HISTORY: "jm_history_v1",
  FAVORITES: "jm_favorites_v1",
  PROGRESS: "jm_read_progress_v1",
  SEARCH_HISTORY: "jm_search_history_v1",
  BLACKLIST: "jm_blacklist_tags_v1",
  BOOKMARKS: "jm_page_bookmarks_v1",
  READER_MODE: "jm_reader_mode",
  READER_WIDTH: "jm_reader_width",
  READER_BRIGHTNESS: "jm_reader_brightness",
  READER_RTL: "jm_reader_rtl",
  READER_SEAMLESS: "jm_reader_seamless",
  READER_FIT: "jm_reader_fit",
  READER_HINT_SEEN: "jm_reader_hint_seen",
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function loadFavorites() {
  const parsed = readJson(STORAGE_KEYS.FAVORITES, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveFavorites(list) {
  localStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(list.slice(0, 200)));
}

export function loadAllProgress() {
  const parsed = readJson(STORAGE_KEYS.PROGRESS, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

export function getAlbumProgress(albumId) {
  if (!albumId) return null;
  return loadAllProgress()[String(albumId)] || null;
}

export function saveReadProgress(albumId, photoId, chapterIndex, pageNumber, totalPages = 0) {
  if (!albumId || !photoId) return;
  const all = loadAllProgress();
  const prev = all[String(albumId)] || {};
  all[String(albumId)] = {
    photoId: String(photoId),
    chapterIndex: Number(chapterIndex) || 1,
    pageNumber: Math.max(1, Number(pageNumber) || 1),
    totalPages: Math.max(Number(totalPages) || 0, Number(prev.totalPages) || 0),
    ts: Date.now(),
  };
  const entries = Object.entries(all)
    .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0))
    .slice(0, 160);
  localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(Object.fromEntries(entries)));
}

export function loadHistory() {
  const parsed = readJson(STORAGE_KEYS.HISTORY, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function saveHistory(list) {
  localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(list.slice(0, 24)));
}

export function loadSearchHistory() {
  const parsed = readJson(STORAGE_KEYS.SEARCH_HISTORY, []);
  return Array.isArray(parsed) ? parsed.filter((s) => typeof s === "string" && s.trim()) : [];
}

export function addSearchHistory(query) {
  const q = String(query || "").trim();
  if (!q) return;
  const next = [q, ...loadSearchHistory().filter((item) => item !== q)].slice(0, 14);
  localStorage.setItem(STORAGE_KEYS.SEARCH_HISTORY, JSON.stringify(next));
}

export function clearSearchHistory() {
  localStorage.removeItem(STORAGE_KEYS.SEARCH_HISTORY);
}

export function loadBlacklist() {
  const parsed = readJson(STORAGE_KEYS.BLACKLIST, []);
  return Array.isArray(parsed) ? parsed.filter((t) => typeof t === "string" && t.trim()) : [];
}

export function saveBlacklist(tags) {
  const unique = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 80);
  localStorage.setItem(STORAGE_KEYS.BLACKLIST, JSON.stringify(unique));
  return unique;
}

export function itemMatchesBlacklist(item, blacklist = loadBlacklist()) {
  if (!blacklist.length) return [];
  const lowerBl = blacklist.map((t) => t.toLowerCase());
  const haystackTags = (item.tags || []).map((t) => String(t).toLowerCase());
  const titleLower = String(item.title || "").toLowerCase();
  const hits = [];
  for (let i = 0; i < blacklist.length; i++) {
    const needle = lowerBl[i];
    if (haystackTags.some((t) => t.includes(needle)) || titleLower.includes(needle)) {
      hits.push(blacklist[i]);
    }
  }
  return hits;
}

export function loadPageBookmarks() {
  const parsed = readJson(STORAGE_KEYS.BOOKMARKS, []);
  return Array.isArray(parsed) ? parsed : [];
}

export function togglePageBookmark({ albumId, albumTitle, photoId, chapterTitle, pageNumber, url }) {
  const list = loadPageBookmarks();
  const key = `${photoId}:${pageNumber}`;
  const exists = list.some((b) => `${b.photoId}:${b.pageNumber}` === key);
  let next;
  if (exists) {
    next = list.filter((b) => `${b.photoId}:${b.pageNumber}` !== key);
  } else {
    next = [
      {
        albumId: String(albumId || photoId),
        albumTitle: String(albumTitle || `JM${albumId || photoId}`),
        photoId: String(photoId),
        chapterTitle: String(chapterTitle || ""),
        pageNumber: Number(pageNumber) || 1,
        url: String(url || ""),
        ts: Date.now(),
      },
      ...list,
    ].slice(0, 80);
  }
  localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify(next));
  return !exists;
}

export function isPageBookmarked(photoId, pageNumber) {
  const key = `${photoId}:${pageNumber}`;
  return loadPageBookmarks().some((b) => `${b.photoId}:${b.pageNumber}` === key);
}

export function buildBackupPayload() {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    favorites: loadFavorites(),
    progress: loadAllProgress(),
    history: loadHistory(),
    blacklist: loadBlacklist(),
    bookmarks: loadPageBookmarks(),
    searchHistory: loadSearchHistory(),
  };
}

export function mergeBackupPayload(data) {
  if (!data || typeof data !== "object") throw new Error("无效的备份文件");

  if (Array.isArray(data.favorites)) {
    const existing = loadFavorites();
    const map = new Map(existing.map((i) => [String(i.id), i]));
    for (const item of data.favorites) {
      if (item?.id && !map.has(String(item.id))) map.set(String(item.id), item);
    }
    saveFavorites([...map.values()]);
  }

  if (data.progress && typeof data.progress === "object") {
    const merged = { ...loadAllProgress(), ...data.progress };
    localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(merged));
  }

  if (Array.isArray(data.history)) {
    const existing = loadHistory();
    const map = new Map(existing.map((i) => [String(i.id), i]));
    for (const item of data.history) {
      if (item?.id && !map.has(String(item.id))) map.set(String(item.id), item);
    }
    saveHistory([...map.values()]);
  }

  if (Array.isArray(data.blacklist)) {
    saveBlacklist([...loadBlacklist(), ...data.blacklist]);
  }

  if (Array.isArray(data.bookmarks)) {
    const existing = loadPageBookmarks();
    const map = new Map(existing.map((b) => [`${b.photoId}:${b.pageNumber}`, b]));
    for (const b of data.bookmarks) {
      if (b?.photoId && b?.pageNumber) {
        const k = `${b.photoId}:${b.pageNumber}`;
        if (!map.has(k)) map.set(k, b);
      }
    }
    localStorage.setItem(STORAGE_KEYS.BOOKMARKS, JSON.stringify([...map.values()].slice(0, 80)));
  }

  if (Array.isArray(data.searchHistory)) {
    const merged = [...new Set([...loadSearchHistory(), ...data.searchHistory])].slice(0, 14);
    localStorage.setItem(STORAGE_KEYS.SEARCH_HISTORY, JSON.stringify(merged));
  }
}
