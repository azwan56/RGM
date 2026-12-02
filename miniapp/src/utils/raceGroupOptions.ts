export interface SquadDistanceItem {
  label?: string;
  name?: string;
  distance_km?: number;
  km?: number;
}

export const TRAIL_DEFAULT_GROUP_OPTIONS = [
  "🏔️ 100英里组 (168km)",
  "⛰️ 100公里组",
  "🌲 50公里组",
  "🥾 30公里组",
  "🏃 20公里及以下组",
];

export const RELAY_DEFAULT_GROUP_OPTIONS = [
  "🏫 商学院组",
  "🎓 高校/校友组",
  "🏃 大众跑团组",
  "⚡ 精英竞速组",
];

export const MARATHON_DEFAULT_GROUP_OPTIONS = [
  "🏃 完赛集结组",
  "⚡ 破3精英组 (4:15)",
  "🔥 330配速列车 (4:58)",
  "🚀 400配速列车 (5:41)",
  "💪 430配速列车 (6:24)",
  "🌈 500+欢乐完赛组",
];

export const HALF_MARATHON_DEFAULT_GROUP_OPTIONS = [
  "🏃 完赛集结组",
  "⚡ 破130精英组 (4:15)",
  "🔥 145配速列车 (4:58)",
  "🚀 200配速列车 (5:41)",
  "💪 215配速列车 (6:24)",
  "🌈 230+欢乐完赛组",
];

export const TEN_K_DEFAULT_GROUP_OPTIONS = [
  "🏃 完赛集结组",
  "⚡ 破40精英组 (4:00)",
  "🔥 45分配速组 (4:30)",
  "🚀 50分配速组 (5:00)",
  "💪 55分配速组 (5:30)",
  "🌈 60+欢乐完赛组",
];

const GENERIC_DIST_LABEL_RE = /^\s*\d+(?:\.\d+)?\s*(?:k|km|公里|英里|m|mile|miles)?\s*组?\s*$/i;

function parseDistances(raw: unknown): Array<{ label: string; distance_km: number }> {
  let list = raw;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (s.startsWith("[")) {
      try {
        list = JSON.parse(s);
      } catch (_) {
        list = null;
      }
    } else {
      list = null;
    }
  }
  if (!Array.isArray(list)) return [];
  const out: Array<{ label: string; distance_km: number }> = [];
  for (const entry of list) {
    if (entry && typeof entry === "object") {
      const item = entry as SquadDistanceItem;
      const lbl = String(item.label || item.name || "").trim();
      const kmVal = Number(item.distance_km ?? item.km ?? 0) || 0;
      if (lbl || kmVal > 0) {
        out.push({ label: lbl || `${kmVal}km`, distance_km: kmVal });
      }
    } else {
      const kmVal = Number(entry) || 0;
      if (kmVal > 0) {
        out.push({ label: `${kmVal}km`, distance_km: kmVal });
      }
    }
  }
  return out;
}

function formatTrailDistanceGroup(label: string, km: number): string {
  const clean = label.trim();
  let kmVal = Number(km || 0);
  if (kmVal <= 0 && clean) {
    const m = clean.match(/(\d+(?:\.\d+)?)\s*(英里|mile|miles|k|km|公里)?/i);
    if (m) {
      const num = Number(m[1]);
      const unit = (m[2] || "").toLowerCase();
      kmVal = unit === "英里" || unit === "mile" || unit === "miles" ? num * 1.60934 : num;
    }
  }
  const isGeneric = GENERIC_DIST_LABEL_RE.test(clean) || clean === "越野跑" || clean === "越野赛" || !clean;
  if (kmVal >= 150) {
    const base = "🏔️ 100英里组";
    return isGeneric || clean.includes("100英里") ? base : `${base} · ${clean}`;
  }
  if ((kmVal >= 95 && kmVal <= 108) || (kmVal >= 90 && clean.includes("100"))) {
    const base = "⛰️ 100公里组";
    return isGeneric || clean === "100K百公里" || clean === "百公里" || clean === "百公里组"
      ? base
      : `${base} · ${clean}`;
  }
  if (kmVal > 108) {
    const base = `⛰️ ${Math.round(kmVal)}公里组`;
    return isGeneric ? base : `${base} · ${clean}`;
  }
  if ((kmVal >= 47 && kmVal <= 56) || (kmVal >= 45 && kmVal < 90 && clean.includes("50"))) {
    const base = "🌲 50公里组";
    return isGeneric ? base : `${base} · ${clean}`;
  }
  if (kmVal >= 45 && kmVal < 95) {
    const base = `🌲 ${Math.round(kmVal)}公里组`;
    return isGeneric ? base : `${base} · ${clean}`;
  }
  if (kmVal > 0) {
    const base = `🥾 ${Math.round(kmVal)}公里组`;
    return isGeneric ? base : `${base} · ${clean}`;
  }
  return clean ? `⛰️ ${clean}` : "⛰️ 完赛集结组";
}

export function getSquadGroupOptions(squad: any): string[] {
  if (Array.isArray(squad?.group_options) && squad.group_options.length > 0) {
    return squad.group_options.map((x: unknown) => String(x));
  }
  const cat = String(squad?.race_category || "").trim().toLowerCase();
  const parsed = parseDistances(squad?.distances ?? squad?.race_distances_json ?? squad?.distances_json);

  if (cat === "trail") {
    let specific = parsed.filter(
      (i) => i.label !== "越野跑" && i.label !== "越野赛" && (parsed.length > 1 || i.distance_km > 0)
    );
    if (specific.length === 1 && /^\d+(?:\.\d+)?K越野$/.test(specific[0].label)) {
      specific = [];
    }
    if (specific.length > 0) {
      const sorted = [...specific].sort((a, b) => b.distance_km - a.distance_km);
      const opts: string[] = [];
      for (const item of sorted) {
        const fmt = formatTrailDistanceGroup(item.label, item.distance_km);
        if (!opts.includes(fmt)) opts.push(fmt);
      }
      if (opts.length === 1 && !opts.includes("🏃 完赛集结组")) {
        opts.push("🏃 完赛集结组");
      }
      return opts;
    }
    return [...TRAIL_DEFAULT_GROUP_OPTIONS];
  }

  if (cat === "relay") {
    const specific = parsed.filter(
      (i) =>
        parsed.length >= 2 ||
        (i.label &&
          i.label !== "接力赛" &&
          i.label !== "人车接力赛" &&
          !/^\d+(?:\.\d+)?K人车接力$/.test(i.label))
    );
    if (specific.length > 0) {
      const distinctKms = new Set(
        specific
          .filter((i) => i.distance_km > 0)
          .map((i) => Math.round(i.distance_km * 100) / 100)
      );
      const includeKm = distinctKms.size > 1;
      const opts: string[] = [];
      for (const item of specific) {
        const lbl = item.label.trim();
        const icon = lbl.includes("商学院")
          ? "🏫"
          : /复旦|高校|校友|EMBA|MBA/i.test(lbl)
            ? "🎓"
            : lbl.includes("大众")
              ? "🏃"
              : lbl.includes("精英")
                ? "⚡"
                : "🤝";
        const txt = !lbl
          ? item.distance_km > 0
            ? `${icon} ${item.distance_km}km组`
            : `${icon} 全程接力组`
          : includeKm && item.distance_km > 0 && !/(?:km|k|公里)/i.test(lbl)
            ? `${icon} ${lbl} (${item.distance_km}km)`
            : `${icon} ${lbl}`;
        if (!opts.includes(txt)) opts.push(txt);
      }
      return opts;
    }
    return [...RELAY_DEFAULT_GROUP_OPTIONS];
  }

  if (cat === "half_marathon") return [...HALF_MARATHON_DEFAULT_GROUP_OPTIONS];
  if (cat === "10k") return [...TEN_K_DEFAULT_GROUP_OPTIONS];
  return [...MARATHON_DEFAULT_GROUP_OPTIONS];
}

export function getSquadGroupLabel(squad: any): string {
  if (squad?.group_selector_label) return String(squad.group_selector_label);
  const cat = String(squad?.race_category || "").trim().toLowerCase();
  if (cat === "trail") return "选择参赛赛程分组";
  if (cat === "relay") return "选择赛事组别";
  return "选择目标配速分组";
}

export function getSquadGroupPlaceholder(squad: any): string {
  const cat = String(squad?.race_category || "").trim().toLowerCase();
  if (cat === "trail") return "也可自定义赛程分组，例如：100英里 / 50公里组...";
  if (cat === "relay") return "也可自定义赛事组别，例如：商学院组 / 复旦组 / 大众跑团组...";
  return "也可自定义配速分组...";
}

export interface SquadGroupOptionItem {
  value: string;
  label: string;
  short_label?: string;
  stage?: string;
  category_tag?: string;
  distance_km?: number;
  elevation_gain_m?: number;
  start_date?: string;
  start_time?: string;
  is_night?: boolean;
}

export function getSquadGroupOptionItems(squad: any): SquadGroupOptionItem[] {
  if (Array.isArray(squad?.group_option_items) && squad.group_option_items.length > 0) {
    return squad.group_option_items.map((x: any) => ({
      value: String(x?.value || x?.label || ""),
      label: String(x?.label || x?.value || ""),
      short_label: x?.short_label ? String(x.short_label) : undefined,
      stage: x?.stage ? String(x.stage) : undefined,
      category_tag: x?.category_tag ? String(x.category_tag) : undefined,
      distance_km: Number(x?.distance_km || 0) || 0,
      elevation_gain_m: Number(x?.elevation_gain_m || 0) || 0,
      start_date: x?.start_date ? String(x.start_date) : undefined,
      start_time: x?.start_time ? String(x.start_time) : undefined,
      is_night: Boolean(x?.is_night),
    }));
  }
  return getSquadGroupOptions(squad).map((val) => ({
    value: val,
    label: val,
  }));
}

export function hasScheduledGroupOptions(items: SquadGroupOptionItem[]): boolean {
  return items.some((i) => Boolean(i.start_date || i.stage));
}

export function groupOptionItemsByStage(
  items: SquadGroupOptionItem[]
): Array<{ stage: string; items: SquadGroupOptionItem[] }> {
  const buckets: Array<{ stage: string; items: SquadGroupOptionItem[] }> = [];
  const idxMap = new Map<string, number>();
  for (const item of items) {
    const stage = String(item.stage || "赛事赛程分组").trim();
    const existingIdx = idxMap.get(stage);
    if (existingIdx !== undefined) {
      buckets[existingIdx].items.push(item);
    } else {
      idxMap.set(stage, buckets.length);
      buckets.push({ stage, items: [item] });
    }
  }
  return buckets;
}

export function formatShortScheduleBadge(item: SquadGroupOptionItem): string {
  const parts: string[] = [];
  if (item.start_date) {
    const mmdd = item.start_date.slice(5, 10).replace("-", "/");
    parts.push(item.start_time ? `${mmdd} ${item.start_time}` : mmdd);
  } else if (item.start_time) {
    parts.push(item.start_time);
  }
  if (item.distance_km && item.distance_km > 0) {
    parts.push(`${Math.round(item.distance_km)}km`);
  }
  if (item.elevation_gain_m && item.elevation_gain_m > 0) {
    parts.push(`↑${Math.round(item.elevation_gain_m)}m`);
  }
  return parts.join(" · ");
}

export function getSquadTargetTimePlaceholder(squad: any): string {
  const cat = String(squad?.race_category || "").trim().toLowerCase();
  if (cat === "trail") return "例如 12:00:00 或 安全完赛";
  return "例如 3:30:00";
}
