export type HomeEntryKey = "buddy" | "showcase" | "racecal" | "points";

export const HOME_ENTRY_STORAGE_KEY = "rgm_home_entry_tiles_v1";
export const HOME_ENTRY_REQUIRED_COUNT = 2;
export const DEFAULT_HOME_ENTRY_TILES: HomeEntryKey[] = ["buddy", "racecal"];

export interface HomeEntryOption {
  key: HomeEntryKey;
  label: string;
  shortLabel: string;
  sub: string;
  tone: "brand" | "blue" | "green" | "amber";
  iconName: string;
  iconSize: number;
  url: string;
}

export const HOME_ENTRY_OPTIONS: HomeEntryOption[] = [
  {
    key: "buddy",
    label: "寻搭子",
    shortLabel: "寻搭子",
    sub: "六维同频 · 约跑PK",
    tone: "brand",
    iconName: "users",
    iconSize: 36,
    url: "/pages/discover/discover",
  },
  {
    key: "showcase",
    label: "选团展厅",
    shortLabel: "选团",
    sub: "名帅资历 · 9图实拍",
    tone: "blue",
    iconName: "gallery",
    iconSize: 36,
    url: "/pages/showcase/showcase",
  },
  {
    key: "racecal",
    label: "赛事日历",
    shortLabel: "日历",
    sub: "赛事团 · 开放约跑",
    tone: "green",
    iconName: "calendar",
    iconSize: 34,
    url: "/pages/race-calendar/race-calendar",
  },
  {
    key: "points",
    label: "万跑积分",
    shortLabel: "积分",
    sub: "万跑积分 · 规则与榜",
    tone: "amber",
    iconName: "trophy",
    iconSize: 34,
    url: "/pages/points/points",
  },
];

const VALID_HOME_ENTRY_KEYS: HomeEntryKey[] = ["buddy", "showcase", "racecal", "points"];
const FALLBACK_PAD_ORDER: HomeEntryKey[] = [...DEFAULT_HOME_ENTRY_TILES, "showcase", "points"];

export function sanitizeHomeEntryTiles(raw: unknown): HomeEntryKey[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch (_) {
      list = null;
    }
  }
  const clean: HomeEntryKey[] = [];
  if (Array.isArray(list)) {
    for (const item of list) {
      if (
        typeof item === "string" &&
        (VALID_HOME_ENTRY_KEYS as string[]).includes(item) &&
        !clean.includes(item as HomeEntryKey)
      ) {
        clean.push(item as HomeEntryKey);
        if (clean.length >= HOME_ENTRY_REQUIRED_COUNT) break;
      }
    }
  }
  for (const pad of FALLBACK_PAD_ORDER) {
    if (clean.length >= HOME_ENTRY_REQUIRED_COUNT) break;
    if (!clean.includes(pad)) {
      clean.push(pad);
    }
  }
  return clean;
}

export function readHomeEntryTilesPref(): HomeEntryKey[] {
  try {
    const raw = uni.getStorageSync(HOME_ENTRY_STORAGE_KEY);
    return sanitizeHomeEntryTiles(raw);
  } catch (_) {
    return [...DEFAULT_HOME_ENTRY_TILES];
  }
}

export function saveHomeEntryTilesPref(keys: HomeEntryKey[]): HomeEntryKey[] {
  const clean = sanitizeHomeEntryTiles(keys);
  try {
    uni.setStorageSync(HOME_ENTRY_STORAGE_KEY, JSON.stringify(clean));
  } catch (_) {}
  return clean;
}
