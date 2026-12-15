"""
Race Squad, Global Race Calendar & Open Group Run Store
Provides additive SQLite schema migrations, idempotent seed catalog,
Beijing-time lifecycle/auto-close transitions, 24h closing reminders,
race squad membership/event/race_plan sync, open plaza group runs,
and user race-squad creation requests.
"""

import hashlib
import ipaddress
import json
import logging
import os
import re
import socket
import threading
import time
import urllib.parse
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Tuple

import utils.local_store as ls_mod

logger = logging.getLogger("race_squad_store")

_CN_TZ = timezone(timedelta(hours=8))

OPEN_STANDALONE_CLUB_ID = "__open_standalone__"
VALID_RACE_CATEGORIES = ("marathon", "half_marathon", "10k", "trail", "relay")
VALID_REGIONS = ("china", "overseas")
VALID_CALENDAR_STATUSES = ("active", "postponed", "cancelled", "completed")
VALID_SQUAD_AUTO_STATES = ("none", "draft_created", "published", "ignored")

_CATEGORY_DEFAULT_KM = {
    "marathon": 42.195,
    "half_marathon": 21.0975,
    "10k": 10.0,
    "trail": 50.0,
    "relay": 50.0,
}

_CATEGORY_TO_RACE_PLAN_TYPE = {
    "marathon": "全马",
    "half_marathon": "半马",
    "10k": "10公里",
    "trail": "越野跑",
    "relay": "人车接力赛",
}

GENERIC_DEFAULT_LOGOS = {
    "",
    "/logo.png",
    "/static/logo-square.png",
    "/api/avatars/rgm-logo.png",
    "/api/avatars/default-club.svg",
    "/api/avatars/default-run.svg",
    "/api/avatars/default-avatar.svg",
}

_CURATED_CALENDAR_RACE_LOGOS: Dict[str, str] = {
    "cal_2026_chiang_mai_utmb": "/api/race-logos/chiang_mai_utmb.jpg",
    "cal_2026_shanghai_marathon": "/api/race-logos/shanghai_marathon.svg",
    "cal_2026_shanghai_westbund_10k": "/api/race-logos/westbund_10k.svg",
    "cal_2027_shanghai_10k_elite": "/api/race-logos/westbund_10k.svg",
    "cal_2026_dianshan_lake_relay": "/api/race-logos/dianshan_relay.svg",
}

_CATEGORY_FALLBACK_LOGOS: Dict[str, str] = {
    "marathon": "/api/race-logos/default_marathon.svg",
    "half_marathon": "/api/race-logos/default_half_marathon.svg",
    "10k": "/api/race-logos/default_10k.svg",
    "trail": "/api/race-logos/default_trail.svg",
    "relay": "/api/race-logos/default_relay.svg",
}


def is_generic_default_logo(logo_url: Optional[str]) -> bool:
    """Returns True when logo_url is empty or one of the generic platform placeholders."""
    val = str(logo_url or "").strip()
    if val in GENERIC_DEFAULT_LOGOS:
        return True
    return val.endswith("/rgm-logo.png") or val.endswith("/default-club.svg") or val.endswith("/default-run.svg")


_BLOCKED_SSRF_NETWORKS = (
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.0.0.0/24"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("ff00::/8"),
)

_NOISE_LOGO_TOKENS = (
    "supporter",
    "sponsor",
    "partner",
    "press-release",
    "qrcode",
    "qr_code",
    "wechat",
    "weixin",
    "weibo",
    "facebook",
    "twitter",
    "instagram",
    "youtube",
    "tiktok",
    "share-bg",
    "/ads/",
    "ad-",
    "footer",
)


def _encode_http_url(raw_url: str) -> str:
    """Percent-encodes spaces and non-ASCII characters in HTTP/HTTPS URLs cleanly."""
    parts = urllib.parse.urlsplit(str(raw_url or "").strip())
    path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/:@&+$,;=-._~")
    query = urllib.parse.quote_plus(urllib.parse.unquote_plus(parts.query), safe="=&/:+,;@-._~")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, query, ""))


def _is_safe_public_http_url(raw_url: str) -> bool:
    """Validates HTTP/HTTPS URL and blocks private/loopback/link-local hosts (SSRF guard)."""
    try:
        parsed = urllib.parse.urlparse(str(raw_url or "").strip())
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname.strip().lower()
        if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".internal"):
            return False
        # Reject raw IPv4/IPv6 literals pointing to non-public networks directly
        try:
            literal_ip = ipaddress.ip_address(host)
            if any(literal_ip in net for net in _BLOCKED_SSRF_NETWORKS) or not literal_ip.is_global:
                return False
        except ValueError:
            pass
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
        if not infos:
            return False
        for info in infos:
            ip_obj = ipaddress.ip_address(info[4][0])
            if any(ip_obj in net for net in _BLOCKED_SSRF_NETWORKS):
                return False
        return True
    except Exception:
        return False


def _extract_ico_image_bytes(raw: bytes) -> Tuple[Optional[str], Optional[bytes]]:
    """
    Validates an ICO binary payload (`\\x00\\x00\\x01\\x00`).
    If it embeds PNG frame(s), extracts the largest PNG as ('.png', png_bytes);
    otherwise returns ('.ico', raw). Returns (None, None) if invalid.
    """
    if not raw or len(raw) < 22 or raw[:4] != b"\x00\x00\x01\x00":
        return None, None
    count = int.from_bytes(raw[4:6], "little")
    if count < 1 or count > 64 or len(raw) < 6 + count * 16:
        return None, None

    best_png: Optional[bytes] = None
    best_dim = -1
    for i in range(count):
        entry = raw[6 + i * 16 : 6 + (i + 1) * 16]
        w = entry[0] or 256
        h = entry[1] or 256
        size = int.from_bytes(entry[8:12], "little")
        offset = int.from_bytes(entry[12:16], "little")
        if offset >= 6 + count * 16 and size > 16 and offset + size <= len(raw):
            chunk = raw[offset : offset + size]
            if chunk.startswith(b"\x89PNG\r\n\x1a\n"):
                dim = w * h
                if dim > best_dim:
                    best_dim = dim
                    best_png = chunk
    if best_png is not None:
        return ".png", best_png
    return ".ico", raw


class _RaceLogoHTMLParser(HTMLParser):
    """Collects ranked candidate logo/icon URLs from an official race web page."""

    def __init__(self, base_url: str) -> None:
        super().__init__()
        self.base_url = base_url
        self.apple_icons: List[str] = []
        self.logo_imgs: List[str] = []
        self.og_images: List[str] = []
        self.favicons: List[str] = []

    def _abs(self, val: Optional[str]) -> Optional[str]:
        s = str(val or "").strip()
        if not s or s.startswith("data:") or s.startswith("javascript:"):
            return None
        return _encode_http_url(urllib.parse.urljoin(self.base_url, s))

    def _is_noise(self, text: str) -> bool:
        low = text.lower()
        return any(tok in low for tok in _NOISE_LOGO_TOKENS)

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        attr_map = {str(k).lower(): str(v or "") for k, v in attrs if k}
        t = tag.lower()
        if t == "link":
            rel = attr_map.get("rel", "").lower()
            href = self._abs(attr_map.get("href"))
            if not href:
                return
            if "apple-touch-icon" in rel:
                self.apple_icons.append(href)
            elif "icon" in rel:
                if ".svg" in href.lower() or ".png" in href.lower() or any(sz in attr_map.get("sizes", "") for sz in ("192", "180", "144", "128", "96", "64")):
                    self.favicons.insert(0, href)
                else:
                    self.favicons.append(href)
        elif t == "meta":
            key = (attr_map.get("property") or attr_map.get("name") or "").lower()
            if key in ("og:image", "og:image:url", "twitter:image", "twitter:image:src"):
                cand = self._abs(attr_map.get("content"))
                if cand and not self._is_noise(cand):
                    self.og_images.append(cand)
        elif t == "img":
            src = self._abs(attr_map.get("src") or attr_map.get("data-src") or attr_map.get("data-original"))
            if not src:
                return
            hint = " ".join([
                attr_map.get("class", ""),
                attr_map.get("id", ""),
                attr_map.get("alt", ""),
                src,
            ]).lower()
            if self._is_noise(hint):
                return
            if any(k in hint for k in ("logo", "brand", "emblem", "header_logo", "site-logo")):
                if any(k in hint for k in ("header", "nav", "site", "main", "official")):
                    self.logo_imgs.insert(0, src)
                else:
                    self.logo_imgs.append(src)

    def ranked_candidates(self) -> List[str]:
        seen = set()
        out: List[str] = []
        for url in self.apple_icons + self.logo_imgs + self.favicons + self.og_images:
            if url not in seen:
                seen.add(url)
                out.append(url)
        return out


def fetch_official_race_logo_to_local(
    official_url: Optional[str],
    race_key: str = "",
    timeout: float = 5.0,
) -> Optional[str]:
    """
    Attempts to extract a race logo/emblem from an official website (`official_url`)
    and persist a validated copy under `backend/data/avatars/`, returning `/api/avatars/...`.
    Uses Chrome headers + SSL chain fallback + ICO PNG-extraction so Chinese & overseas
    official marathon/trail sites resolve reliably.
    """
    raw_url = str(official_url or "").strip()
    if not raw_url or not _is_safe_public_http_url(raw_url):
        return None

    try:
        import requests
        import urllib3
        from utils.security import validate_uploaded_image_bytes
    except Exception:
        return None

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }

    def _safe_get(target_url: str, *, allow_insecure_ssl: bool = False):
        session = requests.Session()
        session.headers.update(headers)
        try:
            resp = session.get(target_url, timeout=timeout, allow_redirects=True, verify=True)
            if not _is_safe_public_http_url(resp.url or target_url):
                return None, False
            return resp, False
        except requests.exceptions.SSLError:
            if not allow_insecure_ssl:
                return None, False
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
            resp = session.get(target_url, timeout=timeout, allow_redirects=True, verify=False)
            if not _is_safe_public_http_url(resp.url or target_url):
                return None, True
            return resp, True

    try:
        resp, used_insecure = _safe_get(raw_url, allow_insecure_ssl=True)
        if resp is None or resp.status_code >= 400:
            return None
        ctype = str(resp.headers.get("Content-Type") or "").lower()
        if "text/html" not in ctype and "application/xhtml" not in ctype and "<html" not in resp.text[:400].lower():
            return None
        final_url = resp.url or raw_url
        html_text = resp.text[:524288]
    except Exception:
        return None

    parser = _RaceLogoHTMLParser(final_url)
    try:
        parser.feed(html_text)
    except Exception:
        pass
    candidates = parser.ranked_candidates()[:8]
    for std_icon in ("/apple-touch-icon.png", "/favicon.ico"):
        std_abs = _encode_http_url(urllib.parse.urljoin(final_url, std_icon))
        if std_abs not in candidates:
            candidates.append(std_abs)

    avatars_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "avatars")
    os.makedirs(avatars_dir, exist_ok=True)
    key_hash = hashlib.md5(f"{raw_url}|{race_key}".encode("utf-8")).hexdigest()[:12]

    for img_url in candidates:
        if not _is_safe_public_http_url(img_url):
            continue
        try:
            img_resp, _ = _safe_get(img_url, allow_insecure_ssl=True)
            if img_resp is None or img_resp.status_code >= 400:
                continue
            img_ctype = str(img_resp.headers.get("Content-Type") or "").lower()
            img_bytes = img_resp.content[: 4 * 1024 * 1024 + 1]
            if len(img_bytes) > 4 * 1024 * 1024 or len(img_bytes) < 64:
                continue

            ext = None
            save_bytes = img_bytes
            if "svg" in img_ctype or img_url.lower().split("?", 1)[0].endswith(".svg"):
                txt_head = img_bytes[:20000].decode("utf-8", errors="ignore").lower()
                if "<svg" in txt_head and "<script" not in txt_head and "javascript:" not in txt_head:
                    ext = ".svg"
            elif img_bytes[:4] == b"\x00\x00\x01\x00":
                ext, extracted = _extract_ico_image_bytes(img_bytes)
                if extracted:
                    save_bytes = extracted
            else:
                try:
                    ext = validate_uploaded_image_bytes(img_bytes, img_url.split("?", 1)[0] or "logo.png")
                except Exception:
                    ext = None
            if not ext:
                continue

            filename = f"race_logo_{key_hash}{ext}"
            filepath = os.path.join(avatars_dir, filename)
            with open(filepath, "wb") as f:
                f.write(save_bytes)
            return f"/api/avatars/{filename}"
        except Exception:
            continue
    return None


def _match_builtin_race_logo(
    race_name: Optional[str],
    *,
    calendar_race_id: Optional[str] = None,
    race_category: Optional[str] = None,
    series_only: bool = False,
) -> Optional[str]:
    """Matches bundled official or curated series race logos by ID/name/category."""
    cal_id = str(calendar_race_id or "").strip()
    if cal_id and cal_id in _CURATED_CALENDAR_RACE_LOGOS:
        return _CURATED_CALENDAR_RACE_LOGOS[cal_id]

    low_name = str(race_name or "").strip().lower()
    if "chiang mai" in low_name or "清迈" in low_name:
        if "utmb" in low_name or "越野" in low_name or (race_category or "").lower() == "trail":
            return "/api/race-logos/chiang_mai_utmb.jpg"
    if "utmb" in low_name:
        return "/api/race-logos/utmb_series.svg"
    if "上海马拉松" in low_name or "shanghai marathon" in low_name or ("上马" in low_name and "半" not in low_name):
        return "/api/race-logos/shanghai_marathon.svg"
    if "西岸" in low_name or "westbund" in low_name:
        return "/api/race-logos/westbund_10k.svg"
    if "淀山湖" in low_name or "dianshan" in low_name:
        return "/api/race-logos/dianshan_relay.svg"
    if "戈壁" in low_name or "玄奘" in low_name or "gobi" in low_name:
        return "/api/race-logos/gobi_challenge.svg"
    if "越山向海" in low_name or "hood to coast" in low_name:
        return "/api/race-logos/hood_to_coast.svg"
    if any(k in low_name for k in ("东京马拉松", "波士顿马拉松", "伦敦马拉松", "柏林马拉松", "芝加哥马拉松", "纽约马拉松", "tokyo marathon", "boston marathon", "london marathon", "berlin marathon")):
        return "/api/race-logos/wmm_major.svg"

    if series_only:
        return None
    norm_cat = normalize_race_category(race_category or race_name)
    return _CATEGORY_FALLBACK_LOGOS.get(norm_cat, "/api/race-logos/default_marathon.svg")


def resolve_race_logo_url(
    race_name: Optional[str],
    *,
    calendar_race_id: Optional[str] = None,
    race_category: Optional[str] = None,
    official_url: Optional[str] = None,
    explicit_logo_url: Optional[str] = None,
    calendar_logo_url: Optional[str] = None,
    allow_remote_fetch: Optional[bool] = None,
) -> str:
    """
    Resolves the best available logo for a race squad:
      1. Explicit non-generic admin logo (`explicit_logo_url`)
      2. Calendar entry logo (`calendar_logo_url`)
      3. Curated bundled official logo (e.g. Chiang Mai UTMB)
      4. Live extraction from official website (`official_url`) when enabled
      5. Curated series emblem (UTMB, Shanghai Marathon, Gobi, HTC, WMM, etc.)
      6. Category-specific race emblem (trail / marathon / half_marathon / 10k / relay)
    """
    exp = str(explicit_logo_url or "").strip()
    if exp and not is_generic_default_logo(exp):
        return exp

    cal_logo = str(calendar_logo_url or "").strip()
    if cal_logo and not is_generic_default_logo(cal_logo):
        return cal_logo

    curated_exact = _match_builtin_race_logo(
        race_name,
        calendar_race_id=calendar_race_id,
        race_category=race_category,
        series_only=True,
    )
    # If exact Chiang Mai official raster logo matched, prefer it immediately
    if curated_exact == "/api/race-logos/chiang_mai_utmb.jpg":
        return curated_exact

    can_fetch = (not bool(os.environ.get("PYTEST_CURRENT_TEST"))) if allow_remote_fetch is None else bool(allow_remote_fetch)
    if can_fetch and official_url:
        fetched = fetch_official_race_logo_to_local(official_url, race_key=str(calendar_race_id or race_name or ""))
        if fetched:
            return fetched

    if curated_exact:
        return curated_exact

    return _match_builtin_race_logo(
        race_name,
        calendar_race_id=calendar_race_id,
        race_category=race_category,
        series_only=False,
    ) or "/api/race-logos/default_marathon.svg"

_CATEGORY_DEFAULT_TARGET_TIME = {
    "marathon": "4:00:00",
    "half_marathon": "2:00:00",
    "10k": "0:55:00",
    "trail": "8:00:00",
    "relay": "6:00:00",
}

_SCHEMA_LOCK = threading.Lock()
_SCHEMA_INIT_SIGNATURES: Dict[str, Tuple[Optional[int], Optional[int]]] = {}

_CLOSE_THROTTLE_LOCK = threading.Lock()
_CLOSE_LAST_RUN_BY_DB: Dict[str, float] = {}
_CLOSE_THROTTLE_SECONDS = 60.0

RACE_SQUAD_REGISTRATION_NOTICE = (
    "重要提醒：加入本赛事约跑团仅用于同场跑友集结、配速组队与训练交流，"
    "并不等同于正式完成赛事官方报名！请务必前往赛事官方报名链接或官方小程序完成正式报名与缴费。"
)


def build_default_registration_guide(
    race_name: Optional[str] = None,
    official_url: Optional[str] = None,
    registration_status: Optional[str] = None,
    source_summary: Optional[str] = None,
) -> str:
    """Builds a fallback official registration instruction when no custom guide was provided."""
    r_name = (race_name or "本赛事").strip()
    url = (official_url or "").strip()
    status = (registration_status or "").strip()
    src = (source_summary or "").strip()
    lines = [
        f"⚠️ 重要声明：加入【{r_name}】赛事参加者团/约跑仅用于跑友集结与训练交流，并不等同于正式完成官方报名。",
    ]
    if url:
        lines.append(f"【官方报名入口】{url}")
    elif src:
        lines.append(f"【官方发布渠道】请留意「{src}」官方报名通道。")
    else:
        lines.append("【官方报名入口】请通过赛事组委会官网、官方微信公众号或官方指定报名平台完成报名。")
    if status:
        lines.append(f"【当前报名状态】{status}（具体名额、抽签规则及截止时间以官方最新公告为准）。")
    lines.append("【注意事项】请跑友务必在官方渠道完成实名信息填报、缴费并领取参赛物资，以免影响正常参赛。")
    return "\n".join(lines)


# ─────────────────────────────────────────────────────────────────────────────
# Time, Normalization & Key Helpers
# ─────────────────────────────────────────────────────────────────────────────

def get_bj_now(now_bj: Optional[datetime] = None) -> datetime:
    """Normalizes None or an aware/naive datetime to naive China Standard Time (UTC+8)."""
    if now_bj is None:
        return datetime.now(_CN_TZ).replace(tzinfo=None)
    if now_bj.tzinfo is not None:
        return now_bj.astimezone(_CN_TZ).replace(tzinfo=None)
    return now_bj


def get_bj_iso(now_bj: Optional[datetime] = None) -> str:
    """Formats Beijing datetime as ISO-8601 string with +08:00 offset."""
    dt = get_bj_now(now_bj).replace(tzinfo=_CN_TZ)
    return dt.isoformat(timespec="seconds")


def parse_bj_datetime(
    dt_str: Optional[str],
    end_of_day_if_date_only: bool = False,
) -> Optional[datetime]:
    """Parses date or timestamp strings into naive Beijing datetime (UTC+8)."""
    raw = str(dt_str or "").strip()
    if not raw:
        return None
    if re.fullmatch(r"\d{4}[-/]\d{1,2}[-/]\d{1,2}", raw):
        norm = raw.replace("/", "-")
        try:
            d = datetime.strptime(norm, "%Y-%m-%d").date()
            return datetime(
                d.year,
                d.month,
                d.day,
                23 if end_of_day_if_date_only else 0,
                59 if end_of_day_if_date_only else 0,
                59 if end_of_day_if_date_only else 0,
            )
        except ValueError:
            return None

    clean = raw.replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(clean)
        if parsed.tzinfo is not None:
            return parsed.astimezone(_CN_TZ).replace(tzinfo=None)
        return parsed
    except Exception:
        pass

    clean_no_frac = raw.split(".")[0].replace("T", " ").strip()
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M"):
        try:
            return datetime.strptime(clean_no_frac, fmt)
        except ValueError:
            continue
    return None


def normalize_race_date(raw_date: Optional[str]) -> str:
    """Validates and normalizes a date string to YYYY-MM-DD."""
    s = str(raw_date or "").strip()[:10].replace("/", "-")
    if not re.fullmatch(r"\d{4}-\d{1,2}-\d{1,2}", s):
        raise ValueError(f"无效的赛事日期格式: {raw_date!r}（需为 YYYY-MM-DD）")
    parts = s.split("-")
    try:
        d = date(int(parts[0]), int(parts[1]), int(parts[2]))
    except ValueError as exc:
        raise ValueError(f"无效的赛事日期: {raw_date!r}") from exc
    return d.isoformat()


def normalize_race_start_time(raw_time: Optional[str], default: str = "07:00") -> str:
    """Normalizes race start time string to HH:MM."""
    s = str(raw_time or "").strip()
    if not s:
        return default
    m = re.search(r"(\d{1,2}):(\d{2})", s)
    if not m:
        return default
    hh, mm = int(m.group(1)), int(m.group(2))
    if 0 <= hh <= 23 and 0 <= mm <= 59:
        return f"{hh:02d}:{mm:02d}"
    return default


def normalize_race_category(
    raw_cat: Optional[str],
    distance_km: Optional[float] = None,
) -> str:
    """Maps Chinese/English category labels or distances to canonical enum values."""
    s = str(raw_cat or "").strip().lower()
    if s in VALID_RACE_CATEGORIES:
        return s
    if any(k in s for k in ("relay", "接力", "人车接力", "越山向海", "hood to coast", "htc")):
        return "relay"
    if any(k in s for k in ("trail", "越野", "山地", "utmb", "itra", "戈壁", "玄奘", "戈赛")):
        return "trail"
    if any(k in s for k in ("10k", "10公里", "10km", "ten_k")):
        return "10k"
    if any(k in s for k in ("half", "半马", "半程", "21k", "21.1", "hm")):
        return "half_marathon"
    if any(k in s for k in ("marathon", "全马", "全程", "42k", "42.195", "fm")):
        return "marathon"
    if distance_km is not None:
        try:
            d = float(distance_km)
            if d > 44.0:
                return "trail"
            if abs(d - 10.0) <= 2.5:
                return "10k"
            if abs(d - 21.0975) <= 4.0:
                return "half_marathon"
        except Exception:
            pass
    return "marathon"


def _normalize_region(raw_region: Optional[str], country: Optional[str] = None) -> str:
    s = str(raw_region or "").strip().lower()
    if s in VALID_REGIONS:
        return s
    c = str(country or "").strip().lower()
    if any(k in c for k in ("china", "中国", "香港", "澳门", "台湾", "hong kong", "taiwan", "macau")):
        return "china"
    if c:
        return "overseas"
    return "china"


def _normalize_distances_json(
    distances: Any,
    fallback_km: Optional[float],
    race_category: str,
) -> str:
    """Normalizes multi-distance descriptors into a JSON array string."""
    if isinstance(distances, str):
        raw_s = distances.strip()
        if raw_s.startswith("["):
            try:
                distances = json.loads(raw_s)
            except Exception:
                distances = None
        else:
            distances = None
    items: List[Dict[str, Any]] = []
    if isinstance(distances, list):
        for entry in distances:
            if isinstance(entry, dict):
                km_val = entry.get("distance_km") or entry.get("km")
                try:
                    km_num = round(float(km_val), 4)
                except Exception:
                    continue
                if km_num > 0:
                    entry_dict: Dict[str, Any] = {
                        "label": str(entry.get("label") or entry.get("name") or f"{km_num:g}km"),
                        "distance_km": km_num,
                    }
                    elev_val = entry.get("elevation_gain_m")
                    if elev_val is not None:
                        try:
                            ev_num = round(float(elev_val), 2)
                            if ev_num > 0:
                                entry_dict["elevation_gain_m"] = ev_num
                        except Exception:
                            pass
                    if entry.get("start_date"):
                        try:
                            entry_dict["start_date"] = normalize_race_date(str(entry["start_date"]))
                        except Exception:
                            pass
                    if entry.get("start_time"):
                        entry_dict["start_time"] = normalize_race_start_time(str(entry["start_time"]), default="")
                    if entry.get("stage"):
                        entry_dict["stage"] = str(entry["stage"]).strip()
                    if entry.get("category_tag"):
                        entry_dict["category_tag"] = str(entry["category_tag"]).strip()
                    if "is_night" in entry and entry.get("is_night") is not None:
                        entry_dict["is_night"] = bool(entry.get("is_night"))
                    items.append(entry_dict)
            else:
                try:
                    km_num = round(float(entry), 4)
                    if km_num > 0:
                        items.append({"label": f"{km_num:g}km", "distance_km": km_num})
                except Exception:
                    continue
    if not items:
        eff_km = float(fallback_km) if (fallback_km and float(fallback_km) > 0) else _CATEGORY_DEFAULT_KM.get(race_category, 42.195)
        label_map = {
            "marathon": "全程马拉松",
            "half_marathon": "半程马拉松",
            "10k": "10公里",
            "trail": f"{eff_km:g}K越野",
            "relay": f"{eff_km:g}K人车接力",
        }
        items = [{"label": label_map.get(race_category, f"{eff_km:g}km"), "distance_km": eff_km}]
    return json.dumps(items, ensure_ascii=False)


TRAIL_DEFAULT_GROUP_OPTIONS = [
    "🏔️ 100英里组 (168km)",
    "⛰️ 100公里组",
    "🌲 50公里组",
    "🥾 30公里组",
    "🏃 20公里及以下组",
]

RELAY_DEFAULT_GROUP_OPTIONS = [
    "🏫 商学院组",
    "🎓 高校/校友组",
    "🏃 大众跑团组",
    "⚡ 精英竞速组",
]

MARATHON_DEFAULT_GROUP_OPTIONS = [
    "🏃 完赛集结组",
    "⚡ 破3精英组 (4:15)",
    "🔥 330配速列车 (4:58)",
    "🚀 400配速列车 (5:41)",
    "💪 430配速列车 (6:24)",
    "🌈 500+欢乐完赛组",
]

HALF_MARATHON_DEFAULT_GROUP_OPTIONS = [
    "🏃 完赛集结组",
    "⚡ 破130精英组 (4:15)",
    "🔥 145配速列车 (4:58)",
    "🚀 200配速列车 (5:41)",
    "💪 215配速列车 (6:24)",
    "🌈 230+欢乐完赛组",
]

TEN_K_DEFAULT_GROUP_OPTIONS = [
    "🏃 完赛集结组",
    "⚡ 破40精英组 (4:00)",
    "🔥 45分配速组 (4:30)",
    "🚀 50分配速组 (5:00)",
    "💪 55分配速组 (5:30)",
    "🌈 60+欢乐完赛组",
]

_GENERIC_DIST_LABEL_RE = re.compile(
    r"^\s*\d+(?:\.\d+)?\s*(?:k|km|公里|英里|m|mile|miles)?\s*组?\s*$",
    re.IGNORECASE,
)


def get_race_group_selector_label(race_category: Optional[str]) -> str:
    """Returns category-appropriate selector heading for joining a race squad or primary event."""
    cat = (race_category or "").strip().lower()
    if cat == "trail":
        return "选择参赛赛程分组"
    if cat == "relay":
        return "选择赛事组别"
    return "选择目标配速分组"


def _format_relay_division_group(label: str, km: Optional[float], include_km: bool) -> str:
    """Formats a relay race division label cleanly with an appropriate icon."""
    clean_lbl = str(label or "").strip()
    km_val = float(km or 0.0)
    if "商学院" in clean_lbl:
        icon = "🏫"
    elif any(k in clean_lbl for k in ("复旦", "高校", "校友", "EMBA", "MBA")):
        icon = "🎓"
    elif "大众" in clean_lbl:
        icon = "🏃"
    elif "精英" in clean_lbl:
        icon = "⚡"
    else:
        icon = "🤝"
    if not clean_lbl:
        return f"{icon} {km_val:g}km组" if km_val > 0 else f"{icon} 全程接力组"
    if include_km and km_val > 0 and not re.search(r"(?:km|k|公里)", clean_lbl, re.IGNORECASE):
        return f"{icon} {clean_lbl} ({km_val:g}km)"
    return f"{icon} {clean_lbl}"


def build_race_pace_requirement_summary(
    race_category: Optional[str],
    distances: Any = None,
    distance_km: Any = None,
) -> str:
    """Returns a concise summary of course divisions/schedules or pace groups for club_events.pace_requirement."""
    cat = (race_category or "").strip().lower()
    if cat in ("trail", "relay"):
        items = build_race_group_option_items(cat, distances, distance_km)
        if cat == "trail" and any(i.get("stage") and i.get("start_date") for i in items):
            stage_buckets: List[str] = []
            seen_stages: List[str] = []
            by_stage: Dict[str, List[Dict[str, Any]]] = {}
            for item in items:
                st = str(item.get("stage") or "赛事日程").strip()
                if st not in by_stage:
                    by_stage[st] = []
                    seen_stages.append(st)
                by_stage[st].append(item)
            for st in seen_stages:
                sub = by_stage[st]
                dates = sorted({str(i.get("start_date") or "")[:10] for i in sub if i.get("start_date")})
                date_span = ""
                if len(dates) == 1:
                    date_span = dates[0][5:].replace("-", "/")
                elif len(dates) >= 2:
                    d0 = dates[0][5:].replace("-", "/")
                    d1 = dates[-1][5:].replace("-", "/")
                    date_span = f"{d0}-{d1}"
                tag_tokens: List[str] = []
                by_tag: Dict[str, List[Dict[str, Any]]] = {}
                tag_order: List[str] = []
                for i in sub:
                    tg = str(i.get("category_tag") or "").strip() or f"{int(round(float(i.get('distance_km') or 0)))}K"
                    if tg not in by_tag:
                        by_tag[tg] = []
                        tag_order.append(tg)
                    by_tag[tg].append(i)
                for tg in tag_order:
                    t_items = by_tag[tg]
                    has_day = any((not x.get("is_night")) and ("白天" in str(x.get("label") or "") or "夜" in " ".join(str(y.get("label") or "") for y in t_items)) for x in t_items)
                    has_night = any(bool(x.get("is_night")) for x in t_items)
                    if has_day and has_night:
                        first_night = next((idx for idx, x in enumerate(t_items) if x.get("is_night")), 99)
                        first_day = next((idx for idx, x in enumerate(t_items) if not x.get("is_night")), 99)
                        suffix = "夜/白" if first_night < first_day else "白/夜"
                        tag_tokens.append(f"{tg}{suffix}")
                    elif has_night:
                        tag_tokens.append(f"{tg}夜")
                    else:
                        tag_tokens.append(tg)
                st_compact = st.replace(" · ", "·")
                detail = f"{date_span}: {'·'.join(tag_tokens)}" if date_span else "·".join(tag_tokens)
                stage_buckets.append(f"{st_compact}({detail})")
            if stage_buckets:
                return " / ".join(stage_buckets)

        cleaned = [
            re.sub(r"^[^\u4e00-\u9fffA-Za-z0-9]+", "", str(i.get("value") or "")).strip()
            for i in items
            if str(i.get("value") or "").strip()
        ]
        summary = " / ".join(c for c in cleaned[:5] if c)
        if summary:
            return summary
    return "全配速分组集结"


def _parse_distances_list(distances: Any) -> List[Dict[str, Any]]:
    """Parses raw distances list or JSON string into normalized dicts with label, distance_km, and optional schedule."""
    raw = distances
    if isinstance(raw, str):
        s = raw.strip()
        if s.startswith("["):
            try:
                raw = json.loads(s)
            except Exception:
                raw = None
        else:
            raw = None
    out: List[Dict[str, Any]] = []
    if not isinstance(raw, list):
        return out
    for entry in raw:
        if isinstance(entry, dict):
            lbl = str(entry.get("label") or entry.get("name") or "").strip()
            km_raw = entry.get("distance_km") if entry.get("distance_km") is not None else entry.get("km")
            try:
                km_val = float(km_raw) if km_raw is not None else 0.0
            except Exception:
                km_val = 0.0
            if not lbl and km_val > 0:
                lbl = f"{km_val:g}km"
            if lbl or km_val > 0:
                d_out: Dict[str, Any] = {"label": lbl, "distance_km": km_val}
                if entry.get("elevation_gain_m") is not None:
                    try:
                        ev_num = float(entry.get("elevation_gain_m"))
                        if ev_num > 0:
                            d_out["elevation_gain_m"] = ev_num
                    except Exception:
                        pass
                if entry.get("start_date"):
                    d_out["start_date"] = str(entry["start_date"]).strip()[:10]
                if entry.get("start_time"):
                    d_out["start_time"] = str(entry["start_time"]).strip()[:5]
                if entry.get("stage"):
                    d_out["stage"] = str(entry["stage"]).strip()
                if entry.get("category_tag"):
                    d_out["category_tag"] = str(entry["category_tag"]).strip()
                if "is_night" in entry and entry.get("is_night") is not None:
                    d_out["is_night"] = bool(entry.get("is_night"))
                out.append(d_out)
        else:
            try:
                km_val = float(entry)
            except Exception:
                continue
            if km_val > 0:
                out.append({"label": f"{km_val:g}km", "distance_km": km_val})
    return out


def _format_trail_distance_group(label: str, km: Optional[float]) -> str:
    """Formats a trail race distance division into a readable Chinese group label (100英里组, 100公里组, etc.)."""
    clean_label = str(label or "").strip()
    km_val = float(km or 0.0)
    if km_val <= 0 and clean_label:
        m = re.search(r"(\d+(?:\.\d+)?)\s*(英里|mile|miles|k|km|公里)?", clean_label, re.IGNORECASE)
        if m:
            num = float(m.group(1))
            unit = (m.group(2) or "").lower()
            km_val = num * 1.60934 if unit in ("英里", "mile", "miles") else num

    is_generic = bool(_GENERIC_DIST_LABEL_RE.match(clean_label)) or clean_label in ("越野跑", "越野赛", "")
    if km_val >= 150:
        base = "🏔️ 100英里组"
        if is_generic or "100英里" in clean_label:
            return base
        return f"{base} · {clean_label}"
    if (95 <= km_val <= 108) or (km_val >= 90 and "100" in clean_label):
        base = "⛰️ 100公里组"
        if is_generic or clean_label in ("100K百公里", "百公里", "百公里组"):
            return base
        return f"{base} · {clean_label}"
    if km_val > 108:
        base = f"⛰️ {int(round(km_val))}公里组"
        return base if is_generic else f"{base} · {clean_label}"
    if (47 <= km_val <= 56) or (45 <= km_val < 90 and "50" in clean_label):
        base = "🌲 50公里组"
        return base if is_generic else f"{base} · {clean_label}"
    if 45 <= km_val < 95:
        base = f"🌲 {int(round(km_val))}公里组"
        return base if is_generic else f"{base} · {clean_label}"
    if km_val > 0:
        base = f"🥾 {int(round(km_val))}公里组"
        return base if is_generic else f"{base} · {clean_label}"
    return f"⛰️ {clean_label}" if clean_label else "⛰️ 完赛集结组"


def _build_scheduled_trail_option_item(item: Dict[str, Any]) -> Dict[str, Any]:
    """Formats a single trail race division that carries start_date/start_time/stage metadata."""
    lbl = str(item.get("label") or "").strip()
    km_val = float(item.get("distance_km") or 0.0)
    elev_val = float(item.get("elevation_gain_m") or 0.0)
    start_date = str(item.get("start_date") or "").strip()[:10]
    start_time = str(item.get("start_time") or "").strip()[:5]
    stage = str(item.get("stage") or "").strip()
    cat_tag = str(item.get("category_tag") or "").strip()
    is_night = bool(item.get("is_night")) or ("夜间" in lbl) or ("night" in lbl.lower())

    if is_night:
        icon = "🌙"
    elif cat_tag == "100M" or km_val >= 150:
        icon = "🏔️"
    elif cat_tag == "100K" or km_val >= 90:
        icon = "⛰️"
    elif cat_tag == "50K" or km_val >= 45:
        icon = "🌲"
    else:
        icon = "🥾"

    mm_dd = start_date[5:].replace("-", "/") if len(start_date) == 10 else start_date
    short_stage = stage.split("·")[0].strip() if stage else ""
    when_parts = [p for p in (short_stage, mm_dd, start_time) if p]
    when = " ".join(when_parts)
    tag_prefix = f"{cat_tag} · " if cat_tag else ""
    km_suffix = f" ({int(round(km_val))}km)" if km_val > 0 else ""
    short_label = f"{tag_prefix}{lbl}"
    value = f"{icon} [{when}] {short_label}{km_suffix}" if when else f"{icon} {short_label}{km_suffix}"
    return {
        "value": value,
        "label": lbl or short_label,
        "short_label": short_label,
        "stage": stage,
        "category_tag": cat_tag,
        "distance_km": km_val,
        "elevation_gain_m": elev_val,
        "start_date": start_date,
        "start_time": start_time,
        "is_night": is_night,
    }


def build_race_group_option_items(
    race_category: Optional[str],
    distances: Any = None,
    distance_km: Any = None,
) -> List[Dict[str, Any]]:
    """Builds structured category-aware group items (with optional schedule date/time/stage)."""
    cat = (race_category or "").strip().lower()
    parsed = _parse_distances_list(distances)

    if cat == "trail":
        specific = [
            item
            for item in parsed
            if item.get("label") not in ("越野跑", "越野赛")
            and (len(parsed) > 1 or float(item.get("distance_km") or 0) > 0)
        ]
        if len(specific) == 1 and re.fullmatch(r"\d+(?:\.\d+)?K越野", str(specific[0].get("label") or "")):
            specific = []
        if specific:
            has_schedule = any(bool(i.get("start_date")) for i in specific)
            indexed = list(enumerate(specific))
            if has_schedule:
                indexed.sort(
                    key=lambda pair: (
                        str(pair[1].get("start_date") or "9999-99-99"),
                        str(pair[1].get("start_time") or "99:99"),
                        -float(pair[1].get("distance_km") or 0.0),
                        pair[0],
                    )
                )
            else:
                indexed.sort(key=lambda pair: (-float(pair[1].get("distance_km") or 0.0), pair[0]))

            out_items: List[Dict[str, Any]] = []
            seen = set()
            for _, item in indexed:
                if has_schedule:
                    obj = _build_scheduled_trail_option_item(item)
                else:
                    fmt = _format_trail_distance_group(item.get("label") or "", item.get("distance_km"))
                    obj = {
                        "value": fmt,
                        "label": str(item.get("label") or fmt),
                        "short_label": fmt,
                        "stage": str(item.get("stage") or ""),
                        "category_tag": str(item.get("category_tag") or ""),
                        "distance_km": float(item.get("distance_km") or 0.0),
                        "elevation_gain_m": float(item.get("elevation_gain_m") or 0.0),
                        "start_date": str(item.get("start_date") or ""),
                        "start_time": str(item.get("start_time") or ""),
                        "is_night": bool(item.get("is_night")),
                    }
                if obj["value"] not in seen:
                    seen.add(obj["value"])
                    out_items.append(obj)
            if not has_schedule and len(out_items) == 1 and "🏃 完赛集结组" not in seen:
                out_items.append({
                    "value": "🏃 完赛集结组",
                    "label": "完赛集结组",
                    "short_label": "完赛集结组",
                    "stage": "",
                    "category_tag": "",
                    "distance_km": float(distance_km or 0.0),
                    "elevation_gain_m": 0.0,
                    "start_date": "",
                    "start_time": "",
                    "is_night": False,
                })
            return out_items
        return [
            {
                "value": opt,
                "label": opt,
                "short_label": opt,
                "stage": "",
                "category_tag": "",
                "distance_km": 0.0,
                "elevation_gain_m": 0.0,
                "start_date": "",
                "start_time": "",
                "is_night": False,
            }
            for opt in TRAIL_DEFAULT_GROUP_OPTIONS
        ]

    if cat == "relay":
        specific = [
            item
            for item in parsed
            if len(parsed) >= 2
            or (
                item.get("label")
                and item.get("label") not in ("接力赛", "人车接力赛")
                and not re.fullmatch(r"\d+(?:\.\d+)?K人车接力", str(item.get("label") or ""))
            )
        ]
        if specific:
            distinct_kms = {
                round(float(item.get("distance_km") or 0.0), 2)
                for item in specific
                if float(item.get("distance_km") or 0.0) > 0
            }
            include_km = len(distinct_kms) > 1
            out_items = []
            seen = set()
            for item in specific:
                txt = _format_relay_division_group(
                    item.get("label") or "",
                    item.get("distance_km"),
                    include_km=include_km,
                )
                if txt not in seen:
                    seen.add(txt)
                    out_items.append({
                        "value": txt,
                        "label": str(item.get("label") or txt),
                        "short_label": txt,
                        "stage": str(item.get("stage") or ""),
                        "category_tag": str(item.get("category_tag") or ""),
                        "distance_km": float(item.get("distance_km") or 0.0),
                        "elevation_gain_m": float(item.get("elevation_gain_m") or 0.0),
                        "start_date": str(item.get("start_date") or ""),
                        "start_time": str(item.get("start_time") or ""),
                        "is_night": bool(item.get("is_night")),
                    })
            return out_items
        raw_opts = RELAY_DEFAULT_GROUP_OPTIONS
    elif cat == "half_marathon":
        raw_opts = HALF_MARATHON_DEFAULT_GROUP_OPTIONS
    elif cat == "10k":
        raw_opts = TEN_K_DEFAULT_GROUP_OPTIONS
    else:
        raw_opts = MARATHON_DEFAULT_GROUP_OPTIONS

    return [
        {
            "value": opt,
            "label": opt,
            "short_label": opt,
            "stage": "",
            "category_tag": "",
            "distance_km": float(distance_km or 0.0),
            "elevation_gain_m": 0.0,
            "start_date": "",
            "start_time": "",
            "is_night": False,
        }
        for opt in raw_opts
    ]


def build_race_group_options(
    race_category: Optional[str],
    distances: Any = None,
    distance_km: Any = None,
) -> List[str]:
    """Builds category-aware group choices (distance divisions for trail/relay, pace groups for road)."""
    return [str(item["value"]) for item in build_race_group_option_items(race_category, distances, distance_km)]


def resolve_race_division_schedule(
    pace_group: str,
    distances: Any,
    fallback_km: float,
    fallback_date: str = "",
    fallback_time: str = "07:00",
    fallback_elev: float = 0.0,
    race_category: Optional[str] = "trail",
) -> Dict[str, Any]:
    """Resolves matched division label, stage, distance_km, elevation_gain_m, start_date, start_time, and meet_time."""
    pg = str(pace_group or "").strip()
    fb_date = str(fallback_date or "").strip()[:10]
    fb_time = normalize_race_start_time(fallback_time, default="07:00") if fallback_time else "07:00"
    fb_km = float(fallback_km or 0.0)
    fb_elev = float(fallback_elev or 0.0)
    default_meta: Dict[str, Any] = {
        "matched": False,
        "label": pg,
        "stage": "",
        "distance_km": fb_km,
        "elevation_gain_m": fb_elev,
        "start_date": fb_date,
        "start_time": fb_time if fb_date else "",
        "meet_time": f"{fb_date} {fb_time}".strip() if fb_date else "",
        "has_custom_schedule": False,
    }
    if not pg:
        return default_meta

    def _build_matched(
        label: str,
        raw_dist: Any,
        raw_elev: Any,
        raw_date: Any,
        raw_time: Any,
        stage: str = "",
    ) -> Dict[str, Any]:
        dist_km = float(raw_dist or 0.0) or fb_km
        elev_m = float(raw_elev or 0.0) or fb_elev
        div_date = str(raw_date or "").strip()[:10]
        div_time_raw = str(raw_time or "").strip()
        div_time = normalize_race_start_time(div_time_raw, default=fb_time) if div_time_raw else ""
        eff_date = div_date or fb_date
        eff_time = div_time or (fb_time if eff_date else "")
        meet_time = f"{eff_date} {eff_time}".strip() if eff_date else ""
        has_custom = bool(
            div_date
            or div_time
            or (dist_km > 0 and fb_km > 0 and abs(dist_km - fb_km) > 0.05)
        )
        return {
            "matched": True,
            "label": str(label or pg),
            "stage": str(stage or ""),
            "distance_km": dist_km,
            "elevation_gain_m": elev_m,
            "start_date": eff_date,
            "start_time": div_time,
            "meet_time": meet_time,
            "has_custom_schedule": has_custom,
        }

    items = build_race_group_option_items(race_category, distances, fb_km)
    # 1. Exact value / label / short_label match
    for item in items:
        val = str(item.get("value") or "").strip()
        lbl = str(item.get("label") or "").strip()
        short_lbl = str(item.get("short_label") or "").strip()
        if pg == val or (lbl and pg == lbl) or (short_lbl and pg == short_lbl):
            return _build_matched(
                lbl or val or pg,
                item.get("distance_km"),
                item.get("elevation_gain_m"),
                item.get("start_date"),
                item.get("start_time"),
                str(item.get("stage") or ""),
            )
    # 2. Substring match (check longest labels first so e.g. 'Pagoda 50 夜间组' wins cleanly)
    for item in sorted(items, key=lambda x: len(str(x.get("label") or "")), reverse=True):
        lbl = str(item.get("label") or "").strip()
        if lbl and lbl.lower() in pg.lower():
            return _build_matched(
                lbl,
                item.get("distance_km"),
                item.get("elevation_gain_m"),
                item.get("start_date"),
                item.get("start_time"),
                str(item.get("stage") or ""),
            )
    # 3. Distance heuristic fallback
    parsed = _parse_distances_list(distances)
    if parsed:
        if "100英里" in pg or "168" in pg or "160" in pg:
            miles_candidates = [i for i in parsed if float(i.get("distance_km") or 0) >= 150]
            if miles_candidates:
                best = max(miles_candidates, key=lambda x: float(x.get("distance_km") or 0))
                return _build_matched(
                    str(best.get("label") or pg),
                    best.get("distance_km"),
                    best.get("elevation_gain_m"),
                    best.get("start_date"),
                    best.get("start_time"),
                    str(best.get("stage") or ""),
                )
        m = re.search(r"(\d+(?:\.\d+)?)\s*(英里|mile|miles|公里|km|k)", pg, re.IGNORECASE)
        if m:
            num = float(m.group(1))
            unit = (m.group(2) or "").lower()
            target_km = num * 1.60934 if unit in ("英里", "mile", "miles") else num
            best = min(
                (i for i in parsed if float(i.get("distance_km") or 0) > 0),
                key=lambda i: abs(float(i["distance_km"]) - target_km),
                default=None,
            )
            if best and abs(float(best["distance_km"]) - target_km) <= 15.0:
                return _build_matched(
                    str(best.get("label") or pg),
                    best.get("distance_km"),
                    best.get("elevation_gain_m"),
                    best.get("start_date"),
                    best.get("start_time"),
                    str(best.get("stage") or ""),
                )
            if target_km > 0:
                default_meta["distance_km"] = round(target_km, 2)
    return default_meta


def _resolve_selected_group_meta(
    pace_group: str,
    distances: Any,
    fallback_km: float,
    fallback_date: str = "",
    fallback_elev: float = 0.0,
    race_category: Optional[str] = "trail",
) -> Dict[str, Any]:
    """Resolves division distance_km, elevation_gain_m, start_date, start_time, and stage from selected group."""
    res = resolve_race_division_schedule(
        pace_group=pace_group,
        distances=distances,
        fallback_km=fallback_km,
        fallback_date=fallback_date,
        fallback_time="",
        fallback_elev=fallback_elev,
        race_category=race_category,
    )
    return {
        "distance_km": float(res["distance_km"]),
        "elevation_gain_m": float(res["elevation_gain_m"]),
        "start_date": str(res["start_date"] or ""),
        "start_time": str(res["start_time"] or ""),
        "stage": str(res["stage"] or ""),
    }


def _resolve_selected_group_distance_km(
    pace_group: str,
    distances: Any,
    fallback_km: float,
) -> float:
    """Compatibility wrapper returning resolved km for selected race group."""
    return float(_resolve_selected_group_meta(pace_group, distances, fallback_km)["distance_km"])


def get_latest_race_division_date(distances: Any, fallback_date: str = "") -> str:
    """Returns the latest YYYY-MM-DD start_date across all divisions, or fallback_date."""
    dates: List[str] = []
    fb = str(fallback_date or "").strip()[:10]
    if re.match(r"^\d{4}-\d{2}-\d{2}$", fb):
        dates.append(fb)
    for item in _parse_distances_list(distances):
        sd = str(item.get("start_date") or "").strip()[:10]
        if re.match(r"^\d{4}-\d{2}-\d{2}$", sd):
            dates.append(sd)
    return max(dates) if dates else ""


def apply_viewer_race_division_schedule(
    ev: Dict[str, Any],
    viewer_pace_group: Optional[str],
    *,
    distances: Any = None,
    race_category: Optional[str] = None,
    fallback_km: Any = None,
    fallback_date: str = "",
    fallback_elev: float = 0.0,
) -> bool:
    """
    In-memory personalization of a race-squad event dict (`meet_time`, `start_date`, `target_km`)
    according to the viewer's chosen `pace_group` division. Never mutates the shared DB row.
    """
    ev.setdefault("is_personalized_schedule", False)
    pg = str(viewer_pace_group or "").strip()
    is_race_evt = bool(ev.get("is_race_primary") or ev.get("club_type") == "race_squad" or ev.get("_club_type") == "race_squad")
    if not pg or not is_race_evt:
        return False

    parsed = _parse_distances_list(distances)
    if not parsed:
        return False

    ev.setdefault("default_meet_time", ev.get("meet_time") or "")
    ev.setdefault("default_start_date", ev.get("start_date") or "")
    ev.setdefault("default_target_km", ev.get("target_km"))

    raw_mt = str(ev.get("meet_time") or "").strip().replace("T", " ")
    fb_time = "07:00"
    if " " in raw_mt:
        fb_time = normalize_race_start_time(raw_mt.split(" ", 1)[1][:5], default="07:00")
    eff_fb_date = str(fallback_date or ev.get("start_date") or raw_mt or "").strip()[:10]
    eff_fb_km = float(fallback_km or ev.get("target_km") or 42.195)
    eff_cat = normalize_race_category(
        race_category or ev.get("race_category") or ev.get("club_name") or ev.get("title"),
        distance_km=eff_fb_km,
    )
    meta = resolve_race_division_schedule(
        pg,
        distances,
        eff_fb_km,
        fallback_date=eff_fb_date,
        fallback_time=fb_time,
        fallback_elev=fallback_elev,
        race_category=eff_cat,
    )
    if not meta.get("matched"):
        return False

    if meta.get("meet_time"):
        ev["meet_time"] = meta["meet_time"]
    if meta.get("start_date"):
        ev["start_date"] = meta["start_date"]
    if float(meta.get("distance_km") or 0.0) > 0:
        ev["target_km"] = round(float(meta["distance_km"]), 2)
    ev["selected_division_meta"] = meta
    ev["is_personalized_schedule"] = bool(meta.get("has_custom_schedule"))
    return True


def load_calendar_schedule_map(cursor, calendar_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    """Batch-loads calendar schedule metadata for a list of calendar_race_ids."""
    clean_ids = sorted({str(cid).strip() for cid in calendar_ids if str(cid or "").strip()})
    if not clean_ids or not _table_exists(cursor, "global_race_calendar"):
        return {}
    ph = ",".join(["?"] * len(clean_ids))
    cursor.execute(
        f"""
        SELECT id, race_category, distances_json, distance_km, elevation_gain_m, race_date, race_start_time, race_level
        FROM global_race_calendar
        WHERE id IN ({ph})
        """,
        clean_ids,
    )
    return {str(r["id"]): dict(r) for r in cursor.fetchall()}


def load_race_club_schedule_context(cursor, club_id: str) -> Dict[str, Any]:
    """Loads club & linked calendar schedule context needed to personalize race divisions."""
    if not club_id:
        return {}
    cursor.execute(
        """
        SELECT id, name, logo_url, club_type, race_name, race_date, race_end_date, race_start_time,
               race_distance_km, race_distances_json, race_location, city, calendar_race_id
        FROM clubs
        WHERE id = ?
        LIMIT 1
        """,
        (club_id,),
    )
    row = cursor.fetchone()
    if not row:
        return {}
    ctx = dict(row)
    cal_id = str(ctx.get("calendar_race_id") or "").strip()
    if cal_id:
        cal_map = load_calendar_schedule_map(cursor, [cal_id])
        cal = cal_map.get(cal_id)
        if cal:
            ctx["race_category"] = cal.get("race_category")
            ctx["elevation_gain_m"] = cal.get("elevation_gain_m")
            ctx["race_level"] = cal.get("race_level")
            if not _parse_distances_list(ctx.get("race_distances_json")) and cal.get("distances_json"):
                ctx["race_distances_json"] = cal.get("distances_json")
            if not ctx.get("race_distance_km") and cal.get("distance_km"):
                ctx["race_distance_km"] = cal.get("distance_km")
    if not ctx.get("race_category"):
        ctx["race_category"] = normalize_race_category(
            ctx.get("race_name") or ctx.get("name"),
            distance_km=ctx.get("race_distance_km"),
        )
    return ctx


def sync_race_squad_member_plan(
    cursor,
    club_id: str,
    user_id: str,
    pace_group: str,
    *,
    target_time: Optional[str] = None,
    create_if_missing: bool = False,
    now_iso: Optional[str] = None,
    club_data: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """
    Syncs a member's `race_plans` entry (race_date, distance_km, elevation_gain_m, start_time, stage, race_group)
    to their selected division when joining or updating their group in a race squad.
    """
    if not club_id or not user_id or not _table_exists(cursor, "race_plans"):
        return None
    club = dict(club_data) if club_data is not None else load_race_club_schedule_context(cursor, club_id)
    if not club or (club.get("club_type") or "") != "race_squad":
        return None
    if not _parse_distances_list(club.get("race_distances_json")) and club.get("calendar_race_id"):
        cal_map = load_calendar_schedule_map(cursor, [str(club["calendar_race_id"])])
        cal = cal_map.get(str(club["calendar_race_id"]))
        if cal:
            if not club.get("race_distances_json") and cal.get("distances_json"):
                club["race_distances_json"] = cal.get("distances_json")
            if not club.get("race_category") and cal.get("race_category"):
                club["race_category"] = cal.get("race_category")
            if not club.get("elevation_gain_m") and cal.get("elevation_gain_m"):
                club["elevation_gain_m"] = cal.get("elevation_gain_m")

    pg_val = str(pace_group or "").strip()
    if not pg_val:
        return None
    eff_now = now_iso or get_bj_iso()
    r_name = club.get("race_name") or club.get("name") or "赛事"
    base_r_date = normalize_race_date(club.get("race_date") or ls_mod.get_beijing_today().isoformat())
    r_cat = club.get("race_category") or normalize_race_category(r_name, distance_km=club.get("race_distance_km"))
    r_type = _CATEGORY_TO_RACE_PLAN_TYPE.get(r_cat, "全马")
    eff_target = (target_time or "").strip() or _CATEGORY_DEFAULT_TARGET_TIME.get(r_cat, "3:30:00")
    default_dist_km = float(club.get("race_distance_km") or _CATEGORY_DEFAULT_KM.get(r_cat, 42.195))
    default_elev_m = float(club.get("elevation_gain_m") or 0)
    group_meta = _resolve_selected_group_meta(
        pg_val,
        club.get("race_distances_json"),
        default_dist_km,
        fallback_date=base_r_date,
        fallback_elev=default_elev_m,
        race_category=r_cat,
    )
    dist_km = float(group_meta["distance_km"])
    elev_m = float(group_meta["elevation_gain_m"])
    r_date = normalize_race_date(group_meta["start_date"] or base_r_date)

    # First locate an existing plan linked to this race squad club_id (handles multi-date division switches cleanly)
    cursor.execute(
        "SELECT id, target_time, race_info, race_date, name FROM race_plans WHERE user_id = ?",
        (user_id,),
    )
    all_plans = cursor.fetchall()
    ex_plan = None
    for row in all_plans:
        try:
            info = json.loads(row["race_info"] or "{}")
            if isinstance(info, dict) and str(info.get("race_squad_club_id") or "") == str(club_id):
                ex_plan = row
                break
        except Exception:
            continue
    if ex_plan is None:
        r_name_lower = r_name.strip().lower()
        for row in all_plans:
            p_name = str(row["name"] or "").strip().lower()
            p_date = str(row["race_date"] or "")[:10]
            if p_name == r_name_lower and p_date in (r_date, base_r_date):
                ex_plan = row
                break

    base_info = {
        "race_distance_km": dist_km,
        "elevation_gain_m": elev_m,
        "location": club.get("race_location") or club.get("city") or "",
        "race_level": club.get("race_level") or "",
        "race_group": pg_val,
        "start_time": group_meta.get("start_time") or "",
        "stage": group_meta.get("stage") or "",
        "race_squad_club_id": club_id,
        "calendar_race_id": club.get("calendar_race_id"),
    }
    if ex_plan is not None:
        race_plan_id = str(ex_plan["id"])
        try:
            merged_info = json.loads(ex_plan["race_info"] or "{}")
            if not isinstance(merged_info, dict):
                merged_info = {}
        except Exception:
            merged_info = {}
        merged_info.update(base_info)
        new_target = (target_time or "").strip() or ex_plan["target_time"] or eff_target
        cursor.execute(
            """
            UPDATE race_plans
            SET race_date = ?, target_time = ?, race_info = ?
            WHERE id = ?
            """,
            (r_date, new_target, json.dumps(merged_info, ensure_ascii=False), race_plan_id),
        )
        return race_plan_id

    if not create_if_missing:
        return None

    race_plan_id = f"race_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    cursor.execute(
        """
        INSERT INTO race_plans (
            id, user_id, name, race_type, race_date, target_time,
            priority, created_at, race_info, status
        )
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'upcoming')
        """,
        (
            race_plan_id,
            user_id,
            r_name,
            r_type,
            r_date,
            eff_target,
            eff_now,
            json.dumps(base_info, ensure_ascii=False),
        ),
    )
    return race_plan_id


def build_canonical_race_key(race_name: str, race_date: str) -> str:
    """Builds a stable deduplication key from normalized race name and YYYY-MM-DD date."""
    norm_date = normalize_race_date(race_date)
    clean_name = re.sub(r"[\s\-_·•・,，.。()（）\[\]【】'\"!！?？:：/]+", "", str(race_name or "").strip().lower())
    # Strip duplicate leading/trailing year if repeated so slight naming differences still dedup
    return f"{norm_date}::{clean_name}"


def compute_auto_close_at(race_date: str, race_end_date: Optional[str] = None) -> str:
    """
    Computes the automatic closing timestamp in Beijing Time (UTC+8):
    (race_end_date or race_date) + 7 days at 23:59:59.
    """
    base_str = (race_end_date or "").strip() or (race_date or "").strip()
    norm_base = normalize_race_date(base_str)
    base_d = date.fromisoformat(norm_base)
    close_d = base_d + timedelta(days=7)
    return f"{close_d.isoformat()} 23:59:59"


def compute_race_phase(
    club_row: Dict[str, Any],
    now_bj: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Computes lifecycle phase ('upcoming' | 'post_race' | 'closed') along with
    days_until_start and days_until_close relative to Beijing time.
    """
    now_dt = get_bj_now(now_bj)
    today_d = now_dt.date()

    status = str(club_row.get("status") or "active").strip().lower()
    closed_at = str(club_row.get("closed_at") or "").strip()

    raw_race_date = str(club_row.get("race_date") or club_row.get("start_date") or "").strip()
    race_date_str = ""
    start_d: Optional[date] = None
    if raw_race_date:
        try:
            race_date_str = normalize_race_date(raw_race_date)
            start_d = date.fromisoformat(race_date_str)
        except ValueError:
            race_date_str = raw_race_date[:10]

    raw_end_date = str(club_row.get("race_end_date") or club_row.get("end_date") or "").strip()
    race_end_str = race_date_str
    if raw_end_date:
        try:
            race_end_str = normalize_race_date(raw_end_date)
        except ValueError:
            pass

    auto_close_str = str(club_row.get("auto_close_at") or "").strip()
    if not auto_close_str and (race_end_str or race_date_str):
        auto_close_str = compute_auto_close_at(race_date_str or race_end_str, race_end_str or None)

    close_dt = parse_bj_datetime(auto_close_str, end_of_day_if_date_only=True)

    is_closed = (
        status in ("closed", "ended")
        or bool(closed_at)
        or (close_dt is not None and now_dt >= close_dt)
    )

    if is_closed:
        phase = "closed"
    else:
        start_time_str = str(club_row.get("race_start_time") or "").strip()
        if not start_time_str and club_row.get("meet_time"):
            mt = str(club_row["meet_time"]).strip().replace("T", " ")
            if " " in mt:
                start_time_str = mt.split(" ", 1)[1][:5]
        start_time_str = normalize_race_start_time(start_time_str, default="07:00")
        start_dt = parse_bj_datetime(f"{race_date_str} {start_time_str}") if race_date_str else None
        if start_dt is not None and now_dt < start_dt:
            phase = "upcoming"
        elif start_d is not None and today_d < start_d:
            phase = "upcoming"
        else:
            phase = "post_race"

    days_until_start = (start_d - today_d).days if start_d is not None else None
    days_until_close = (close_dt.date() - today_d).days if close_dt is not None else None

    return {
        "phase": phase,
        "days_until_start": days_until_start,
        "days_until_close": days_until_close,
        "is_closed": phase == "closed",
        "race_date": race_date_str or None,
        "race_end_date": race_end_str or None,
        "auto_close_at": auto_close_str or None,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Schema Migrations & FK Safety Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _table_exists(cursor, table_name: str) -> bool:
    cursor.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        (table_name,),
    )
    return cursor.fetchone() is not None


def _add_missing_columns(cursor, table_name: str, columns: List[Tuple[str, str]]) -> None:
    if not _table_exists(cursor, table_name):
        return
    cursor.execute(f"PRAGMA table_info({table_name})")
    existing = {row[1] for row in cursor.fetchall()}
    for col_name, col_ddl in columns:
        if col_name not in existing:
            cursor.execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}")


def _ensure_system_owner_profile(cursor, preferred_uid: Optional[str] = None) -> str:
    """
    Ensures a valid system/super-admin profile row exists in `profiles` so
    FK references on `clubs.owner_id` always succeed even when PRAGMA foreign_keys=ON.
    """
    if not _table_exists(cursor, "profiles"):
        return preferred_uid or "u_df65d9a588c9"

    candidates: List[str] = []
    if preferred_uid:
        candidates.append(preferred_uid)
    candidates.extend(["u_df65d9a588c9", "admin", "super_admin", "u_wx_0f769b6cfb"])

    for cid in candidates:
        cursor.execute("SELECT id FROM profiles WHERE id = ? LIMIT 1", (cid,))
        row = cursor.fetchone()
        if row:
            return str(row[0])

    target_uid = preferred_uid or "u_df65d9a588c9"
    now_iso = get_bj_iso()
    cursor.execute(
        """
        INSERT OR IGNORE INTO profiles (id, display_name, avatar_url, updated_at, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (target_uid, "万跑赛事官", "/api/avatars/rgm-logo.png", now_iso, now_iso),
    )
    return target_uid


def _ensure_minimal_profile(cursor, user_id: str) -> None:
    """Ensures a minimal profile row exists for FK safety when PRAGMA foreign_keys=ON."""
    if not _table_exists(cursor, "profiles"):
        return
    cursor.execute("SELECT 1 FROM profiles WHERE id = ? LIMIT 1", (user_id,))
    if cursor.fetchone():
        return
    now_iso = get_bj_iso()
    cursor.execute(
        """
        INSERT OR IGNORE INTO profiles (id, display_name, avatar_url, updated_at, created_at)
        VALUES (?, ?, '/api/avatars/default-avatar.svg', ?, ?)
        """,
        (user_id, f"跑者_{user_id[-4:]}", now_iso, now_iso),
    )


def _ensure_open_standalone_club(cursor, owner_id: Optional[str] = None) -> None:
    """
    Ensures the hidden sentinel club row `__open_standalone__` exists in `clubs`
    so `club_events.club_id` foreign key constraints remain valid under PRAGMA foreign_keys=ON.
    """
    if not _table_exists(cursor, "clubs"):
        return
    cursor.execute("SELECT 1 FROM clubs WHERE id = ? LIMIT 1", (OPEN_STANDALONE_CLUB_ID,))
    if cursor.fetchone():
        return
    sys_owner = _ensure_system_owner_profile(cursor, preferred_uid=owner_id)
    now_iso = get_bj_iso()
    cursor.execute(
        """
        INSERT OR IGNORE INTO clubs (
            id, org_id, name, logo_url, description, city, owner_id, created_at,
            join_mode, status, club_type, location_unrestricted
        )
        VALUES (?, NULL, '公开约跑广场', '/api/avatars/default-run.svg',
                '全平台公开约跑活动默认载体', '全国', ?, ?, 'free', 'locked', 'system_standalone', 1)
        """,
        (OPEN_STANDALONE_CLUB_ID, sys_owner, now_iso),
    )


def init_race_hub_schema(cursor) -> None:
    """
    Applies additive schema migrations for race squads, open plaza group runs,
    global race calendar, crawler sync logs, and user race-squad requests.
    Safe and idempotent across repeated invocations.
    """
    _add_missing_columns(
        cursor,
        "clubs",
        [
            ("club_type", "TEXT DEFAULT 'regular'"),
            ("race_name", "TEXT"),
            ("race_date", "TEXT"),
            ("race_end_date", "TEXT"),
            ("race_start_time", "TEXT"),
            ("race_distance_km", "REAL"),
            ("race_distances_json", "TEXT"),
            ("race_location", "TEXT"),
            ("location_unrestricted", "INTEGER DEFAULT 0"),
            ("auto_close_at", "TEXT"),
            ("closed_at", "TEXT"),
            ("calendar_race_id", "TEXT"),
        ],
    )

    _add_missing_columns(
        cursor,
        "club_events",
        [
            ("is_race_primary", "INTEGER DEFAULT 0"),
            ("open_scope", "TEXT DEFAULT 'club_only'"),
            ("publish_to_plaza", "INTEGER DEFAULT 0"),
            ("auto_archive_at", "TEXT"),
            ("auto_close_at", "TEXT"),
            ("closed_at", "TEXT"),
            ("city", "TEXT"),
        ],
    )

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS global_race_calendar (
            id TEXT PRIMARY KEY,
            canonical_key TEXT UNIQUE,
            race_name TEXT NOT NULL,
            race_name_en TEXT,
            race_category TEXT NOT NULL CHECK(race_category IN ('marathon', 'half_marathon', '10k', 'trail', 'relay')),
            country TEXT,
            region TEXT NOT NULL CHECK(region IN ('china', 'overseas')),
            city TEXT,
            location TEXT,
            race_date TEXT NOT NULL,
            race_end_date TEXT,
            race_start_time TEXT,
            distance_km REAL,
            distances_json TEXT,
            elevation_gain_m REAL,
            race_level TEXT,
            registration_status TEXT,
            official_url TEXT,
            registration_guide TEXT,
            registration_qr_url TEXT,
            registration_pay_qr_url TEXT,
            source_summary TEXT,
            description TEXT,
            status TEXT DEFAULT 'active' CHECK(status IN ('active', 'postponed', 'cancelled', 'completed')),
            linked_club_id TEXT,
            squad_auto_state TEXT DEFAULT 'none' CHECK(squad_auto_state IN ('none', 'draft_created', 'published', 'ignored')),
            date_changed_alert INTEGER DEFAULT 0,
            last_verified_at TEXT,
            created_at TEXT,
            updated_at TEXT
        )
        """
    )

    # Upgrade legacy 4-category CHECK constraint ('marathon','half_marathon','10k','trail') losslessly to include 'relay'
    cursor.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='global_race_calendar'"
    )
    grc_meta = cursor.fetchone()
    if grc_meta and grc_meta[0] and "'relay'" not in str(grc_meta[0]):
        cursor.execute("PRAGMA table_info(global_race_calendar)")
        existing_grc_cols = {str(r[1]) for r in cursor.fetchall()}
        cursor.execute(
            """
            CREATE TABLE global_race_calendar_new (
                id TEXT PRIMARY KEY,
                canonical_key TEXT UNIQUE,
                race_name TEXT NOT NULL,
                race_name_en TEXT,
                race_category TEXT NOT NULL CHECK(race_category IN ('marathon', 'half_marathon', '10k', 'trail', 'relay')),
                country TEXT,
                region TEXT NOT NULL CHECK(region IN ('china', 'overseas')),
                city TEXT,
                location TEXT,
                race_date TEXT NOT NULL,
                race_end_date TEXT,
                race_start_time TEXT,
                distance_km REAL,
                distances_json TEXT,
                elevation_gain_m REAL,
                race_level TEXT,
                registration_status TEXT,
                official_url TEXT,
                registration_guide TEXT,
                registration_qr_url TEXT,
                registration_pay_qr_url TEXT,
                source_summary TEXT,
                description TEXT,
                status TEXT DEFAULT 'active' CHECK(status IN ('active', 'postponed', 'cancelled', 'completed')),
                linked_club_id TEXT,
                squad_auto_state TEXT DEFAULT 'none' CHECK(squad_auto_state IN ('none', 'draft_created', 'published', 'ignored')),
                date_changed_alert INTEGER DEFAULT 0,
                last_verified_at TEXT,
                created_at TEXT,
                updated_at TEXT
            )
            """
        )
        ordered_grc_cols = [
            "id", "canonical_key", "race_name", "race_name_en", "race_category",
            "country", "region", "city", "location", "race_date", "race_end_date",
            "race_start_time", "distance_km", "distances_json", "elevation_gain_m",
            "race_level", "registration_status", "official_url", "registration_guide",
            "registration_qr_url", "registration_pay_qr_url", "source_summary",
            "description", "status", "linked_club_id", "squad_auto_state",
            "date_changed_alert", "last_verified_at", "created_at", "updated_at",
        ]
        copy_cols = ", ".join(c for c in ordered_grc_cols if c in existing_grc_cols)
        cursor.execute(
            f"INSERT INTO global_race_calendar_new ({copy_cols}) SELECT {copy_cols} FROM global_race_calendar"
        )
        cursor.execute("DROP TABLE global_race_calendar")
        cursor.execute("ALTER TABLE global_race_calendar_new RENAME TO global_race_calendar")

    _add_missing_columns(
        cursor,
        "global_race_calendar",
        [
            ("registration_guide", "TEXT"),
            ("registration_qr_url", "TEXT"),
            ("registration_pay_qr_url", "TEXT"),
            ("logo_url", "TEXT"),
        ],
    )

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS race_calendar_sync_runs (
            id TEXT PRIMARY KEY,
            trigger_source TEXT,
            started_at TEXT,
            finished_at TEXT,
            added_count INTEGER DEFAULT 0,
            updated_count INTEGER DEFAULT 0,
            drafts_created INTEGER DEFAULT 0,
            status TEXT,
            summary_json TEXT,
            error_message TEXT
        )
        """
    )

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS race_squad_requests (
            id TEXT PRIMARY KEY,
            requester_uid TEXT NOT NULL,
            race_name TEXT NOT NULL,
            race_date TEXT NOT NULL,
            race_start_time TEXT,
            race_city TEXT,
            race_category TEXT,
            race_distance_km REAL,
            description TEXT,
            status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
            approved_club_id TEXT,
            admin_note TEXT,
            created_at TEXT,
            reviewed_at TEXT
        )
        """
    )

    index_statements = [
        "CREATE INDEX IF NOT EXISTS idx_grc_date_status ON global_race_calendar(race_date, status)",
        "CREATE INDEX IF NOT EXISTS idx_grc_region_cat ON global_race_calendar(region, race_category, race_date)",
        "CREATE INDEX IF NOT EXISTS idx_grc_squad_state ON global_race_calendar(squad_auto_state, race_date)",
        "CREATE INDEX IF NOT EXISTS idx_rsr_status_created ON race_squad_requests(status, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_rsr_requester ON race_squad_requests(requester_uid, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_rcsr_started ON race_calendar_sync_runs(started_at DESC)",
    ]
    if _table_exists(cursor, "clubs"):
        index_statements.extend([
            "CREATE INDEX IF NOT EXISTS idx_clubs_type_status_date ON clubs(club_type, status, race_date)",
            "CREATE INDEX IF NOT EXISTS idx_clubs_calendar_race ON clubs(calendar_race_id)",
        ])
    if _table_exists(cursor, "club_events"):
        index_statements.extend([
            "CREATE INDEX IF NOT EXISTS idx_club_events_open_scope ON club_events(open_scope, status, meet_time)",
            "CREATE INDEX IF NOT EXISTS idx_club_events_race_primary ON club_events(club_id, is_race_primary)",
        ])

    for sql in index_statements:
        cursor.execute(sql)

    sys_owner = _ensure_system_owner_profile(cursor)
    _ensure_open_standalone_club(cursor, owner_id=sys_owner)


def _db_file_signature(db_path: str) -> Tuple[Optional[int], Optional[int]]:
    try:
        st = os.stat(db_path)
        return (st.st_dev, st.st_ino)
    except OSError:
        return (None, None)


def ensure_race_hub_schema(conn=None) -> None:
    """Ensures race-hub schema exists on the active DB_PATH (fast cached per DB inode)."""
    if conn is not None:
        init_race_hub_schema(conn.cursor())
        return

    db_path = os.path.abspath(str(ls_mod.DB_PATH))
    sig = _db_file_signature(db_path)
    with _SCHEMA_LOCK:
        cached_sig = _SCHEMA_INIT_SIGNATURES.get(db_path)
        if cached_sig is not None and cached_sig == sig and sig != (None, None):
            with ls_mod.db_connect() as check_conn:
                c_chk = check_conn.cursor()
                if _table_exists(c_chk, "global_race_calendar"):
                    c_chk.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='global_race_calendar'")
                    grc_sql_row = c_chk.fetchone()
                    has_relay_check = bool(grc_sql_row and grc_sql_row[0] and "'relay'" in str(grc_sql_row[0]))
                    c_chk.execute("PRAGMA table_info(global_race_calendar)")
                    grc_cols = {r[1] for r in c_chk.fetchall()}
                    c_chk.execute("PRAGMA table_info(club_events)")
                    ev_cols = {r[1] for r in c_chk.fetchall()}
                    if has_relay_check and "registration_guide" in grc_cols and (not ev_cols or "city" in ev_cols):
                        return
        with ls_mod.db_connect() as c_init:
            init_race_hub_schema(c_init.cursor())
            c_init.commit()
        _SCHEMA_INIT_SIGNATURES[db_path] = _db_file_signature(db_path)


def _get_super_admin_notify_uids(cursor) -> List[str]:
    """Collects canonical super admin UIDs present in profiles (always including u_df65d9a588c9)."""
    sys_uid = _ensure_system_owner_profile(cursor)
    uids = {sys_uid}
    if _table_exists(cursor, "profiles"):
        known = sorted(set(ls_mod.LocalStore.SUPER_ADMIN_UIDS) | {"rgm_super_admin"})
        ph = ",".join("?" for _ in known)
        cursor.execute(f"SELECT id FROM profiles WHERE id IN ({ph})", tuple(known))
        for row in cursor.fetchall():
            if row and row[0]:
                uids.add(str(row[0]))
    return sorted(uids)


def _insert_notification_deduped(
    cursor,
    user_id: str,
    title: str,
    content: str,
    notif_type: str,
    dedup_key: str,
    now_iso: Optional[str] = None,
) -> bool:
    """Inserts a system notification at most once per (user_id, type, activity_id)."""
    if not _table_exists(cursor, "system_notifications"):
        return False
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id)
    _ensure_minimal_profile(cursor, canonical_uid)
    cursor.execute(
        "SELECT 1 FROM system_notifications WHERE user_id = ? AND type = ? AND activity_id = ? LIMIT 1",
        (canonical_uid, notif_type, dedup_key),
    )
    if cursor.fetchone():
        return False
    nid = f"notif_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    ts = now_iso or get_bj_iso()
    cursor.execute(
        """
        INSERT INTO system_notifications (
            id, user_id, activity_id, title, content, type, wechat_sent, wechat_errmsg, is_read, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 0, ?)
        """,
        (nid, canonical_uid, dedup_key, title, content, notif_type, ts),
    )
    return True


# ─────────────────────────────────────────────────────────────────────────────
# Initial Seed Catalog (~21 Real China & Global Races + 2 Active Race Squads)
# ─────────────────────────────────────────────────────────────────────────────

SEEDED_RACE_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "cal_2026_shanghai_marathon",
        "club_id": "club_race_sh_marathon_2026",
        "seed_active_squad": True,
        "race_name": "2026 上海马拉松",
        "race_name_en": "2026 Shanghai Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "上海",
        "location": "外滩金牛广场",
        "race_date": "2026-12-06",
        "race_start_time": "07:00",
        "distance_km": 42.195,
        "distances": [
            {"label": "全程马拉松", "distance_km": 42.195},
            {"label": "健身跑", "distance_km": 5.0},
        ],
        "elevation_gain_m": 45.0,
        "race_level": "世界白金标",
        "registration_status": "已抽签",
        "official_url": "https://www.shang-ma.com",
        "registration_guide": (
            "【官方报名渠道】上海马拉松官方网站（https://www.shang-ma.com）或「上马」官方 App / 微信小程序。\n"
            "【参赛资格提醒】加入本约跑团仅用于上马同场跑友集结与赛前备战交流，并不等同于拥有上马参赛名额，须通过官方抽签或直通通道缴费确认。"
        ),
        "source_summary": "上海马拉松官网官方竞赛规程",
        "description": "世界田联白金标赛事，外滩金牛广场起跑，途经南京东路、静安寺、新天地、徐汇滨江至徐家汇体育公园，全线平坦顺滑。",
    },
    {
        "id": "cal_2026_shanghai_westbund_10k",
        "club_id": "club_race_sh_westbund10k_2026",
        "seed_active_squad": True,
        "race_name": "2026 上海西岸10K",
        "race_name_en": "2026 Shanghai West Bund 10K",
        "race_category": "10k",
        "country": "中国",
        "region": "china",
        "city": "上海",
        "location": "上海西岸（徐汇滨江）",
        "race_date": "2026-12-27",
        "race_start_time": "08:18",
        "distance_km": 10.0,
        "distances": [{"label": "10公里", "distance_km": 10.0}],
        "elevation_gain_m": 15.0,
        "race_level": "品牌精英路跑",
        "registration_status": "报名中",
        "official_url": "https://www.westbund.com",
        "registration_guide": (
            "【官方报名渠道】请前往上海西岸官网（https://www.westbund.com）及西岸赛事官方微信公众号/小程序完成实名报名与缴费。\n"
            "【参赛资格提醒】加入本约跑团仅用于西岸10K跑友配速集结，并不等同于完成官方赛事报名，请务必单独在官方通道完成报名。"
        ),
        "source_summary": "上海西岸（徐汇滨江）官方赛事公告",
        "description": "12月27日（周日）上午8:18，2026上海西岸10K，焕新登场，10公里跑，活力满满地冲向2027！",
    },
    {
        "id": "cal_2026_chiang_mai_utmb",
        "race_name": "2026 Chiang Mai Thailand by UTMB",
        "race_name_en": "Chiang Mai Thailand by UTMB 2026",
        "race_category": "trail",
        "country": "泰国",
        "region": "overseas",
        "city": "清迈",
        "location": "清迈因他暖山国家公园 (第一周) / 清迈PAO公园 (第二周)",
        "race_date": "2026-11-28",
        "race_end_date": "2026-12-06",
        "race_start_time": "07:00",
        "distance_km": 173.0,
        "distances": [
            {
                "label": "Pagoda 50 白天组",
                "distance_km": 57.0,
                "elevation_gain_m": 3600.0,
                "start_date": "2026-11-28",
                "start_time": "07:00",
                "stage": "第一周 · 因他暖山",
                "category_tag": "50K",
                "is_night": False,
            },
            {
                "label": "Pagoda 50 夜间组",
                "distance_km": 57.0,
                "elevation_gain_m": 3600.0,
                "start_date": "2026-11-28",
                "start_time": "18:00",
                "stage": "第一周 · 因他暖山",
                "category_tag": "50K",
                "is_night": True,
            },
            {
                "label": "Inthanon 20",
                "distance_km": 20.0,
                "elevation_gain_m": 800.0,
                "start_date": "2026-11-29",
                "start_time": "07:00",
                "stage": "第一周 · 因他暖山",
                "category_tag": "20K",
                "is_night": False,
            },
            {
                "label": "Elephant 100",
                "distance_km": 100.0,
                "elevation_gain_m": 5500.0,
                "start_date": "2026-12-04",
                "start_time": "08:00",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "100K",
                "is_night": False,
            },
            {
                "label": "Chiang Dao 160",
                "distance_km": 173.0,
                "elevation_gain_m": 9800.0,
                "start_date": "2026-12-04",
                "start_time": "10:00",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "100M",
                "is_night": False,
            },
            {
                "label": "Hmong 50 白天组",
                "distance_km": 63.0,
                "elevation_gain_m": 3000.0,
                "start_date": "2026-12-05",
                "start_time": "06:00",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "50K",
                "is_night": False,
            },
            {
                "label": "Suthep 20 夜间组",
                "distance_km": 26.0,
                "elevation_gain_m": 1100.0,
                "start_date": "2026-12-05",
                "start_time": "16:00",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "20K",
                "is_night": True,
            },
            {
                "label": "Hmong 50 夜间组",
                "distance_km": 63.0,
                "elevation_gain_m": 3000.0,
                "start_date": "2026-12-05",
                "start_time": "18:00",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "50K",
                "is_night": True,
            },
            {
                "label": "Suthep 20 白天组",
                "distance_km": 26.0,
                "elevation_gain_m": 1100.0,
                "start_date": "2026-12-06",
                "start_time": "06:30",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "20K",
                "is_night": False,
            },
            {
                "label": "Chedi 20",
                "distance_km": 17.0,
                "elevation_gain_m": 700.0,
                "start_date": "2026-12-06",
                "start_time": "07:30",
                "stage": "第二周 · 清迈PAO",
                "category_tag": "20K",
                "is_night": False,
            },
        ],
        "elevation_gain_m": 9800.0,
        "race_level": "UTMB亚洲大满贯",
        "registration_status": "已截止",
        "official_url": "https://chiangmai.utmb.world",
        "source_summary": "UTMB World Series 亚太区大满贯官方赛历",
        "description": (
            "UTMB世界系列赛亚太区大满贯双周赛（11/28-12/06）："
            "第一周于因他暖山举办 Pagoda 50 白天组/夜间组、Inthanon 20；"
            "第二周于清迈PAO与清道山举办 Chiang Dao 160、Elephant 100、Hmong 50 白天组/夜间组、Suthep 20 夜间组/白天组与 Chedi 20。"
        ),
    },
    {
        "id": "cal_2026_guangzhou_marathon",
        "race_name": "2026 广州马拉松",
        "race_name_en": "2026 Guangzhou Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "广州",
        "location": "天河体育中心",
        "race_date": "2026-12-13",
        "race_start_time": "07:30",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 60.0,
        "race_level": "国际金标",
        "registration_status": "已抽签",
        "official_url": "https://www.guangzhou-marathon.com",
        "source_summary": "广州马拉松组委会官方赛历",
        "description": "世界田联金标赛事，沿珠江一江两岸平坦赛道畅跑，天河体育中心起跑至花城广场冲线。",
    },
    {
        "id": "cal_2026_shenzhen_marathon",
        "race_name": "2026 深圳马拉松",
        "race_name_en": "2026 Shenzhen Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "深圳",
        "location": "市民中心广场",
        "race_date": "2026-12-06",
        "race_start_time": "07:30",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 88.0,
        "race_level": "国际金标",
        "registration_status": "已抽签",
        "official_url": "https://shenzhenmarathon.org.cn",
        "source_summary": "深圳马拉松官网(shenzhenmarathon.org.cn)官方公告核验",
        "description": "市民中心广场起跑，串联深南大道、深圳湾滨海长廊至宝安海滨广场。",
    },
    {
        "id": "cal_2027_xiamen_marathon",
        "race_name": "2027 厦门马拉松",
        "race_name_en": "2027 Xiamen Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "厦门",
        "location": "厦门国际会展中心",
        "race_date": "2027-01-10",
        "race_start_time": "07:00",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 125.0,
        "race_level": "世界白金标",
        "registration_status": "报名已截止",
        "official_url": "https://www.xmim.org",
        "source_summary": "厦门马拉松官网(xmim.org)2027竞赛规程核验",
        "description": "新年开年白金标全马，沿最美环岛路海滨折返，冬季气候温和适宜长距离。",
    },
    {
        "id": "cal_2027_hong_kong_marathon",
        "race_name": "2027 渣打香港马拉松",
        "race_name_en": "2027 Standard Chartered Hong Kong Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "香港",
        "location": "尖沙咀弥敦道 -> 维多利亚公园",
        "race_date": "2027-01-17",
        "race_start_time": "06:00",
        "distance_km": 42.195,
        "distances": [
            {"label": "全程马拉松", "distance_km": 42.195},
            {"label": "半程马拉松", "distance_km": 21.0975},
            {"label": "10公里", "distance_km": 10.0},
        ],
        "elevation_gain_m": 260.0,
        "race_level": "国际金标",
        "registration_status": "已抽签",
        "official_url": "https://www.hkmarathon.com",
        "source_summary": "香港田径总会渣打马拉松官网",
        "description": "跨越昂船洲大桥与西区海底隧道的经典三桥三隧城市赛道，终点维多利亚公园。",
    },
    {
        "id": "cal_2027_hk100_trail",
        "race_name": "2027 香港100超级越野赛 (HK100)",
        "race_name_en": "2027 Vibram Hong Kong 100",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "香港",
        "location": "西贡北潭涌 -> 大帽山扶轮公园",
        "race_date": "2027-01-23",
        "race_end_date": "2027-01-24",
        "race_start_time": "08:00",
        "distance_km": 103.0,
        "distances": [
            {"label": "HK100百公里", "distance_km": 103.0},
            {"label": "The Half", "distance_km": 56.0},
            {"label": "The Third", "distance_km": 33.0},
        ],
        "elevation_gain_m": 5300.0,
        "race_level": "世界越野巡回赛",
        "registration_status": "已抽签",
        "official_url": "https://www.hk100-ultra.com",
        "source_summary": "HK100 官方赛事日历",
        "description": "沿麦理浩径穿越西湾沙滩、马鞍山、针山、草山并登顶大帽山，亚洲开年旗舰百公里越野。",
    },
    {
        "id": "cal_2027_tokyo_marathon",
        "race_name": "2027 东京马拉松",
        "race_name_en": "2027 Tokyo Marathon",
        "race_category": "marathon",
        "country": "日本",
        "region": "overseas",
        "city": "东京",
        "location": "东京都厅前 -> 东京站行幸大道",
        "race_date": "2027-03-07",
        "race_start_time": "09:10",
        "distance_km": 42.195,
        "distances": [
            {"label": "全程马拉松", "distance_km": 42.195},
            {"label": "10.7公里", "distance_km": 10.7},
        ],
        "elevation_gain_m": 38.0,
        "race_level": "世界马拉松大满贯",
        "registration_status": "已抽签",
        "official_url": "https://www.marathon.tokyo",
        "source_summary": "Abbott World Marathon Majors 官方赛历",
        "description": "世界马拉松大满贯亚洲站，东京都厅起跑经浅草雷门、银座至皇居外苑行幸大道。",
    },
    {
        "id": "cal_2027_suzhou_marathon",
        "race_name": "2027 苏州马拉松",
        "race_name_en": "2027 Suzhou Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "苏州",
        "location": "狮山文化广场",
        "race_date": "2027-03-14",
        "race_start_time": "07:30",
        "distance_km": 42.195,
        "distances": [
            {"label": "全程马拉松", "distance_km": 42.195},
            {"label": "半程马拉松", "distance_km": 21.0975},
        ],
        "elevation_gain_m": 68.0,
        "race_level": "国内 A 类认证",
        "registration_status": "待官宣",
        "official_url": "https://www.suzhou-marathon.com",
        "source_summary": "苏州马拉松组委会参考档期（2027正式日期尚待官宣）",
        "description": "串联高新区、姑苏古城护城河与金鸡湖景区，早春气候温润宜跑。",
    },
    {
        "id": "cal_2027_chongqing_marathon",
        "race_name": "2027 重庆马拉松",
        "race_name_en": "2027 Chongqing Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "重庆",
        "location": "南滨路海棠烟雨公园",
        "race_date": "2027-01-10",
        "race_start_time": "08:00",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 42.0,
        "race_level": "国际金标",
        "registration_status": "已抽签",
        "official_url": "https://www.cqmarathon.com",
        "source_summary": "重庆马拉松官网赛历",
        "description": "全程沿长江南滨路、巴滨路平直折返，坡度极缓，西南地区破PB高速赛道。",
    },
    {
        "id": "cal_2027_wuxi_marathon",
        "race_name": "2027 无锡马拉松",
        "race_name_en": "2027 Wuxi Marathon",
        "race_category": "marathon",
        "country": "中国",
        "region": "china",
        "city": "无锡",
        "location": "太湖大道隐秀路口",
        "race_date": "2027-03-14",
        "race_start_time": "07:00",
        "distance_km": 42.195,
        "distances": [
            {"label": "全程马拉松", "distance_km": 42.195},
            {"label": "半程马拉松", "distance_km": 21.0975},
        ],
        "elevation_gain_m": 38.0,
        "race_level": "国际金标",
        "registration_status": "即将开启",
        "official_url": "https://www.wuximarathon.com",
        "source_summary": "汇跑赛事无锡马拉松官网(wuximarathon.com)核验",
        "description": "国内著名破三高速樱花赛道，途经十里芳堤、鼋头渚樱花林与尚贤河湿地。",
    },
    {
        "id": "cal_2027_nanjing_xianlin_hm",
        "race_name": "2027 南京仙林半程马拉松",
        "race_name_en": "2027 Nanjing Xianlin Half Marathon",
        "race_category": "half_marathon",
        "country": "中国",
        "region": "china",
        "city": "南京",
        "location": "仙林羊山公园西门",
        "race_date": "2027-02-28",
        "race_start_time": "08:00",
        "distance_km": 21.0975,
        "distances": [{"label": "半程马拉松", "distance_km": 21.0975}],
        "elevation_gain_m": 95.0,
        "race_level": "国内 A1 类认证",
        "registration_status": "待报名",
        "official_url": "https://www.nj-halfmarathon.com",
        "source_summary": "南京仙林半程马拉松官网公告核验",
        "description": "串联仙林大学城林荫大道与羊山湖风光，春季半马口碑赛事。",
    },
    {
        "id": "cal_2027_shanghai_half_marathon",
        "race_name": "2027 上海半程马拉松",
        "race_name_en": "2027 Shanghai Half Marathon",
        "race_category": "half_marathon",
        "country": "中国",
        "region": "china",
        "city": "上海",
        "location": "浦东东方明珠丰和路 -> 东方体育中心",
        "race_date": "2027-03-21",
        "race_start_time": "07:00",
        "distance_km": 21.0975,
        "distances": [{"label": "半程马拉松", "distance_km": 21.0975}],
        "elevation_gain_m": 25.0,
        "race_level": "国际金标",
        "registration_status": "待报名",
        "official_url": "https://www.shang-ma.com",
        "source_summary": "世界田联及上马网(shang-ma.com)官方赛历核验",
        "description": "陆家嘴东方明珠起跑，沿世博大道、前滩滨江直抵东方体育中心，赛道平坦宽阔。",
    },
    {
        "id": "cal_2027_boston_marathon",
        "race_name": "2027 波士顿马拉松",
        "race_name_en": "2027 Boston Marathon",
        "race_category": "marathon",
        "country": "美国",
        "region": "overseas",
        "city": "波士顿",
        "location": "Hopkinton -> Boylston Street",
        "race_date": "2027-04-19",
        "race_start_time": "10:00",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 248.0,
        "race_level": "世界马拉松大满贯",
        "registration_status": "BQ达标报名",
        "official_url": "https://www.baa.org",
        "source_summary": "B.A.A. 官方爱国者日赛历",
        "description": "世界最古老城市马拉松，点对点经典丘陵赛道，32km 心碎坡决胜。",
    },
    {
        "id": "cal_2027_london_marathon",
        "race_name": "2027 伦敦马拉松",
        "race_name_en": "2027 TCS London Marathon",
        "race_category": "marathon",
        "country": "英国",
        "region": "overseas",
        "city": "伦敦",
        "location": "格林威治公园 -> 白金汉宫林荫大道",
        "race_date": "2027-04-24",
        "race_end_date": "2027-04-25",
        "race_start_time": "09:30",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 60.0,
        "race_level": "世界马拉松大满贯",
        "registration_status": "抽签中",
        "official_url": "https://www.londonmarathonevents.co.uk",
        "source_summary": "London Marathon官网(londonmarathonevents.co.uk)2027双日赛历核验",
        "description": "格林威治起跑，途经伦敦塔桥、金丝雀码头、泰晤士河畔，终点白金汉宫前。",
    },
    {
        "id": "cal_2027_chongli_168",
        "race_name": "2027 崇礼168超级越野赛",
        "race_name_en": "2027 Chongli 168 Ultra Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "张家口",
        "location": "崇礼庆典广场",
        "race_date": "2027-07-09",
        "race_end_date": "2027-07-11",
        "race_start_time": "08:00",
        "distance_km": 102.5,
        "distances": [
            {"label": "UTC-168", "distance_km": 168.5},
            {"label": "GTC-100", "distance_km": 102.5},
            {"label": "MTC-50", "distance_km": 51.8},
            {"label": "TTC-30", "distance_km": 31.2},
        ],
        "elevation_gain_m": 4850.0,
        "race_level": "国内顶级百英里越野",
        "registration_status": "待报名",
        "official_url": "https://www.chongli168.com",
        "source_summary": "崇礼168超级越野赛官方赛历",
        "description": "盛夏亚高原冬奥雪场大环线，串联雪如意、云顶、太舞与万龙高山草甸。",
    },
    {
        "id": "cal_2027_utmb_mont_blanc",
        "race_name": "2027 环勃朗峰超级越野赛 (UTMB)",
        "race_name_en": "2027 Dacia UTMB Mont-Blanc",
        "race_category": "trail",
        "country": "法国",
        "region": "overseas",
        "city": "霞慕尼",
        "location": "Chamonix Place du Triangle de l'Amitié",
        "race_date": "2027-08-22",
        "race_end_date": "2027-08-28",
        "race_start_time": "18:00",
        "distance_km": 171.0,
        "distances": [
            {"label": "UTMB", "distance_km": 171.0},
            {"label": "TDS", "distance_km": 148.0},
            {"label": "CCC", "distance_km": 101.0},
            {"label": "OCC", "distance_km": 57.0},
        ],
        "elevation_gain_m": 9963.0,
        "race_level": "UTMB全球总决赛",
        "registration_status": "Running Stones抽签",
        "official_url": "https://montblanc.utmb.world",
        "source_summary": "UTMB Mont-Blanc官网(montblanc.utmb.world)2027赛历核验（主赛8月25日起跑）",
        "description": "世界越野跑最高殿堂，霞慕尼起终点跨越法意瑞三国环绕勃朗峰。",
    },
    {
        "id": "cal_2027_berlin_marathon",
        "race_name": "2027 柏林马拉松",
        "race_name_en": "2027 BMW Berlin Marathon",
        "race_category": "marathon",
        "country": "德国",
        "region": "overseas",
        "city": "柏林",
        "location": "六月十七日大街 -> 勃兰登堡门",
        "race_date": "2027-09-26",
        "race_start_time": "09:15",
        "distance_km": 42.195,
        "distances": [{"label": "全程马拉松", "distance_km": 42.195}],
        "elevation_gain_m": 28.0,
        "race_level": "世界马拉松大满贯",
        "registration_status": "待抽签",
        "official_url": "https://www.bmw-berlin-marathon.com",
        "source_summary": "Abbott World Marathon Majors 官方赛历",
        "description": "全球最快世界纪录诞生地，初秋凉爽气候与极速平坦城市赛道。",
    },
    {
        "id": "cal_2027_shanghai_10k_elite",
        "race_name": "2027 上海10公里精英赛",
        "race_name_en": "2027 Shanghai 10K Elite",
        "race_category": "10k",
        "country": "中国",
        "region": "china",
        "city": "上海",
        "location": "普陀光复西路（半马苏河）",
        "race_date": "2027-10-17",
        "race_start_time": "07:30",
        "distance_km": 10.0,
        "distances": [{"label": "10公里精英赛", "distance_km": 10.0}],
        "elevation_gain_m": 15.0,
        "race_level": "国际金标10K",
        "registration_status": "待报名",
        "official_url": "https://www.shang-ma.com",
        "source_summary": "上马系列赛官方赛历",
        "description": "世界田联金标10公里路跑赛事，沿苏州河半马苏河公园极速竞速赛道。",
    },
    {
        "id": "cal_2026_dianshan_lake_relay",
        "club_id": "club_race_dianshan_relay_2026",
        "seed_active_squad": True,
        "race_name": "2026第六届商学院环淀山湖人车接力赛",
        "race_name_en": "2026 6th Business School Dianshan Lake Relay",
        "race_category": "relay",
        "country": "中国",
        "region": "china",
        "city": "昆山",
        "location": "昆山淀山湖喜来登酒店（全程沿淀山湖和太浦河一线）",
        "race_date": "2026-12-19",
        "race_end_date": "2026-12-19",
        "race_start_time": "07:30",
        "distance_km": 86.0,
        "distances": [
            {"label": "商学院组", "distance_km": 86.0},
            {"label": "复旦组", "distance_km": 86.0},
            {"label": "大众跑团组", "distance_km": 86.0},
        ],
        "elevation_gain_m": 120.0,
        "race_level": "商学院人车接力",
        "registration_status": "报名中",
        "official_url": "https://rgm.vanpower.net/api/avatars/race_dianshan_2026_reg_guide.pdf",
        "registration_qr_url": "/api/avatars/race_dianshan_2026_saike_mp.png",
        "registration_pay_qr_url": "/api/avatars/race_dianshan_2026_pay_qr.png",
        "registration_guide": (
            "【官方报名通道】微信扫描「东软赛客」小程序码完成报名（设商学院组、复旦组、大众跑团组）\n"
            "【报名时间】2026-11-02 开放报名 ～ 2026-12-18 截止报名（2026-12-19 开枪起跑）\n"
            "【1. 队长建队流程】扫码进入东软赛客小程序 → 选择对应组别（商学院组/复旦组/大众跑团组）→ 新建队伍并填写团队信息 → "
            "在「加入您的团队是否需要邀请码」栏选择「是」并妥善保存邀请码发给队员（注：即便队长本人参赛，亦须将其信息填写至队员信息栏内）。\n"
            "【2. 队员报名流程】扫码进入东软赛客小程序 → 点击「立即报名」→ 选择本队 → 输入队长提供的邀请码 → 填写个人信息并提交。\n"
            "【3. 报名费支付】微信扫描官方收款码支付报名费：每队 ¥1495 元（即 ¥299 元/人），支付时请备注「队伍名称 + 姓名 + 手机号」。\n"
            "【4. 确认名单与换人】队长可在赛客小程序报名订单中查看队伍信息；如需更换队员，须在 11月30日 12:00 前联系组委会完成申请。\n"
            "【5. 签署《参赛声明》】报名提交后，请在赛客小程序首页点击「电子签名」，输入报名时使用的证件号完成《参赛声明》签署。"
        ),
        "source_summary": "复旦大学EMBA户外运动协会 / 商学院跑团联盟赛事公告",
        "description": (
            "主题：接力示范区，领跑长三角。主办：复旦大学EMBA户外运动协会；承办：商学院跑团联盟、复旦EMBA户外运动协会·精英跑团；"
            "运营：康多美(上海)科技发展有限公司。起终点昆山淀山湖喜来登酒店，全程沿淀山湖和太浦河一线约86km"
            "（5棒次：17.6km / 18.2km / 17.85km / 17.2km / 15.9km），设商学院组、复旦组、大众跑团组（300+人）。"
            "官方报名请通过东软赛客小程序扫码报名（每队¥1495元/即¥299元/人），加入本约跑团并不等同于官方报名。"
        ),
    },
    {
        "id": "cal_2027_gobi_challenge_21",
        "race_name": "2027 玄奘之路商学院戈壁挑战赛（戈21）",
        "race_name_en": "2027 Xuanzang Road Gobi Challenge (Gobi 21)",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "敦煌",
        "location": "甘肃敦煌 / 瓜州阿育王寺至戈壁清泉",
        "race_date": "2027-05-01",
        "race_end_date": "2027-05-04",
        "race_start_time": "07:00",
        "distance_km": 121.0,
        "distances": [
            {"label": "四天三夜戈壁全程", "distance_km": 121.0},
            {"label": "单日赛段平均", "distance_km": 32.0},
        ],
        "elevation_gain_m": 980.0,
        "race_level": "商学院戈壁挑战赛",
        "registration_status": "组队备赛中",
        "official_url": "https://www.xuanzang.com.cn",
        "registration_guide": (
            "【官方报名渠道】玄奘之路官方网站（https://www.xuanzang.com.cn）及各参战商学院戈友会/户外协会统一选拔组队申报。\n"
            "【特别提醒】在本平台添加到个人备赛或加入约跑团仅用于训练统筹与交流，并不等同于获得正式戈赛参赛资格。"
        ),
        "source_summary": "玄奘之路商学院戈壁挑战赛官方赛历",
        "description": "中国最具影响力的商学院多日戈壁耐力挑战赛，四天三夜穿越锁阳城、疏勒河、盐碱地与黑戈壁约121km。",
    },
    {
        "id": "cal_2027_hood_to_coast_zjk",
        "race_name": "2027 越山向海人车接力中国赛·张家口站",
        "race_name_en": "2027 BMW Hood to Coast China - Zhangjiakou",
        "race_category": "relay",
        "country": "中国",
        "region": "china",
        "city": "张家口",
        "location": "张家口塞那都跑马场 -> 崇礼太舞滑雪小镇",
        "race_date": "2027-07-03",
        "race_end_date": "2027-07-04",
        "race_start_time": "04:00",
        "distance_km": 142.8,
        "distances": [
            {"label": "大众组", "distance_km": 142.8},
            {"label": "商学院组", "distance_km": 142.8},
            {"label": "跑团精英组", "distance_km": 142.8},
        ],
        "elevation_gain_m": 1850.0,
        "race_level": "国际标杆人车接力",
        "registration_status": "待报名",
        "official_url": "https://www.hoodtocoast.cn",
        "registration_guide": (
            "【官方报名渠道】越山向海人车接力官网（https://www.hoodtocoast.cn）及官方公众号/小程序（5人1车组队报名及抽签/直通）。\n"
            "【特别提醒】在本平台加入约跑团仅用于找队友拼队与赛前拉练，并不等同于官方赛事报名。"
        ),
        "source_summary": "越山向海人车接力中国赛官方赛历",
        "description": "5人1车昼夜交替接力穿越草原天路与崇礼山谷，中国规模最大的人车接力品牌赛事。",
    },
    {
        "id": "cal_2027_gobi_friendship",
        "race_name": "2027 商学院戈壁友谊赛",
        "race_name_en": "2027 Business School Gobi Friendship Race",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "敦煌",
        "location": "甘肃敦煌瓜州戈壁",
        "race_date": "2027-10-01",
        "race_end_date": "2027-10-03",
        "race_start_time": "07:30",
        "distance_km": 88.0,
        "distances": [
            {"label": "三天两夜友谊赛全程", "distance_km": 88.0},
            {"label": "百公里进阶组", "distance_km": 108.0},
        ],
        "elevation_gain_m": 680.0,
        "race_level": "商学院戈壁友谊赛",
        "registration_status": "待报名",
        "official_url": "",
        "registration_guide": (
            "【官方报名渠道】请通过各商学院戈友联盟或赛事组委会官方通知完成团队报名、物资准备与免责签署。\n"
            "【特别提醒】在本平台加入约跑/添加备赛仅用于个人训练规划与跑友交流，并不等同于官方正式报名。"
        ),
        "source_summary": "商学院戈壁联盟秋季友谊赛历",
        "description": "商学院戈友秋季多日戈壁拉练与友谊赛，三天两夜沙漠戈壁团队背靠背耐力体验。",
    },
    {
        "id": "cal_2027_chaigu_tangsi",
        "race_name": "2027 柴古唐斯括苍越野赛",
        "race_name_en": "2027 ChaiGu TangSi Kuocang Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "台州",
        "location": "临海兴善门广场",
        "race_date": "2027-10-30",
        "race_end_date": "2027-10-31",
        "race_start_time": "05:30",
        "distance_km": 55.0,
        "distances": [
            {"label": "115K组", "distance_km": 115.0},
            {"label": "85K组", "distance_km": 85.0},
            {"label": "55K组", "distance_km": 55.0},
            {"label": "26K九峰组", "distance_km": 26.0},
        ],
        "elevation_gain_m": 2962.0,
        "race_level": "国内专业竞技越野",
        "registration_status": "待报名",
        "official_url": "https://www.chaigutangsi.com",
        "source_summary": "柴古唐斯括苍越野赛官方赛历",
        "description": "兴善门起跑串联江南古长城与括苍山国家森林公园，国内竞技水平最高越野赛之一。",
    },
    {
        "id": "cal_2027_hood_to_coast_hainan",
        "race_name": "2027 越山向海人车接力中国赛·海南站",
        "race_name_en": "2027 Hood to Coast China - Hainan",
        "race_category": "relay",
        "country": "中国",
        "region": "china",
        "city": "琼海",
        "location": "海南博鳌 / 陵水海岸线",
        "race_date": "2027-12-04",
        "race_end_date": "2027-12-05",
        "race_start_time": "00:00",
        "distance_km": 140.0,
        "distances": [
            {"label": "大众组", "distance_km": 140.0},
            {"label": "商学院组", "distance_km": 140.0},
            {"label": "跑团精英组", "distance_km": 140.0},
        ],
        "elevation_gain_m": 320.0,
        "race_level": "国际标杆人车接力",
        "registration_status": "待报名",
        "official_url": "https://www.hoodtocoast.cn",
        "source_summary": "越山向海人车接力中国赛官方赛历",
        "description": "冬季跨夜滨海人车接力收官之战，5人1车沿海南椰林海岸线昼夜接力奔赴终点。",
    },
    # ── 最酷越野赛报名 (zuicool.com / 「最酷越野赛报名」微信小程序) 收录赛事 ──
    {
        "id": "cal_2026_salomon_daqinggu_trail",
        "race_name": "2026 SALOMON GO野·大清谷迎羊越野赛",
        "race_name_en": "2026 SALOMON GO Daqinggu Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "杭州",
        "location": "浙江杭州西湖区大清谷",
        "race_date": "2026-12-27",
        "race_start_time": "08:00",
        "distance_km": 20.0,
        "distances": [{"label": "20K迎新越野组", "distance_km": 20.0}],
        "elevation_gain_m": 850.0,
        "race_level": "品牌社区越野赛",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或登录最酷网（https://zuicool.com）搜索本赛事完成官方报名。\n"
            "【特别提醒】加入本平台赛事约跑团仅用于跑友集结与训练交流，并不等同于在最酷平台完成官方报名。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "SALOMON GO野杭州大清谷冬季越野派对，穿梭西湖西山茶园竹林山径。",
    },
    {
        "id": "cal_2026_jinxiu_trail",
        "race_name": "2026 金秀越野赛",
        "race_name_en": "2026 Jinxiu Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "来宾",
        "location": "广西来宾市金秀瑶族自治县",
        "race_date": "2026-12-27",
        "race_start_time": "07:00",
        "distance_km": 50.0,
        "distances": [
            {"label": "50K瑶山秘境组", "distance_km": 50.0},
            {"label": "30K组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 2400.0,
        "race_level": "ITRA认证越野赛",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或访问最酷网（https://zuicool.com）查询组别与官方报名通道。\n"
            "【特别提醒】加入本平台约跑团不等同于官方赛事报名，请务必通过最酷小程序完成缴费与资格审核。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "大瑶山世界瑶都原始森林山径赛道，冬日暖南山野长距离耐力挑战。",
    },
    {
        "id": "cal_2026_hk_nye_trail",
        "race_name": "2026-2027 香港跨年越野赛 (逐光50KM)",
        "race_name_en": "2026-2027 Hong Kong NYE Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "香港",
        "location": "香港岛大潭郊野公园",
        "race_date": "2026-12-31",
        "race_end_date": "2027-01-01",
        "race_start_time": "20:00",
        "distance_km": 50.0,
        "distances": [{"label": "逐光50KM", "distance_km": 50.0}],
        "elevation_gain_m": 2200.0,
        "race_level": "跨年夜间越野",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或访问最酷网（https://zuicool.com）完成实名报名。\n"
            "【特别提醒】加入约跑团仅用于同行配速集结与交通拼伴，并不等同于正式获得参赛名额。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "跨年倒计时起跑的港岛山海夜战，大潭郊野公园与紫罗兰山夜色巡航。",
    },
    {
        "id": "cal_2027_guangzhou_100_fuga",
        "race_name": "2027 凯乐石FUGA广州100越野赛",
        "race_name_en": "2027 KAILAS FUGA Guangzhou 100",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "广州",
        "location": "广州白云山 / 白云区体育中心",
        "race_date": "2027-01-15",
        "race_end_date": "2027-01-17",
        "race_start_time": "06:00",
        "distance_km": 100.0,
        "distances": [
            {"label": "100K组", "distance_km": 100.0},
            {"label": "60K组", "distance_km": 60.0},
            {"label": "30K组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 4800.0,
        "race_level": "ITRA/KAILAS跑山旗舰赛",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序「最酷越野赛报名」或凯乐石跑山赛官方小程序 / 最酷网（https://zuicool.com）报名及上传体检/完赛证明。\n"
            "【特别提醒】加入约跑团仅用于赛前拉练与跑友交流，并不等同于官方赛事报名。"
        ),
        "source_summary": "最酷越野赛报名小程序 / 凯乐石FUGA官方",
        "description": "华南冬日城市中央百公里经典越野赛，串联白云山、帽峰山与都市天际线。",
    },
    {
        "id": "cal_2027_jingshan_trail",
        "race_name": "2027 第三届「酷爱山野·朝圣径山」越野赛",
        "race_name_en": "2027 Jingshan Pilgrimage Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "杭州",
        "location": "浙江杭州余杭/临安径山古道",
        "race_date": "2027-01-17",
        "race_start_time": "07:30",
        "distance_km": 30.0,
        "distances": [
            {"label": "30K朝圣组", "distance_km": 30.0},
            {"label": "18K入门组", "distance_km": 18.0},
        ],
        "elevation_gain_m": 1450.0,
        "race_level": "江南古道越野赛",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或访问最酷网（https://zuicool.com）完成在线报名。\n"
            "【特别提醒】加入本约跑团不等同于官方报名，请务必在最酷平台核对参赛包领取及检录通知。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "沿着千年径山古道石阶穿梭万亩竹海至径山寺，江浙沪热门冬日越野赛。",
    },
    {
        "id": "cal_2027_panda_shudaoshan",
        "race_name": "2027 熊猫蜀道山超级越野赛",
        "race_name_en": "2027 Panda Shudaoshan Ultra Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "成都",
        "location": "四川成都彭州龙门山",
        "race_date": "2027-03-26",
        "race_end_date": "2027-03-28",
        "race_start_time": "06:00",
        "distance_km": 100.0,
        "distances": [
            {"label": "100K组", "distance_km": 100.0},
            {"label": "50K组", "distance_km": 50.0},
            {"label": "30K组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 5200.0,
        "race_level": "西南旗舰竞技越野",
        "registration_status": "最酷/官网报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序「最酷越野赛报名」、最酷网（https://zuicool.com）或柴古唐斯/熊猫蜀道山官方通道报名。\n"
            "【特别提醒】加入本约跑团不等同于官方赛事报名，请按官方要求提交资格审查与缴费。"
        ),
        "source_summary": "最酷越野赛报名小程序 / 柴古团队",
        "description": "柴古唐斯团队打造的西南高海拔旗舰越野赛，挑战龙门山陡峭云海赛道。",
    },
    {
        "id": "cal_2027_huangshan_huizhou_100",
        "race_name": "2027 黄山徽州古城百公里越野赛",
        "race_name_en": "2027 Huangshan Huizhou 100 Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "黄山",
        "location": "安徽黄山歙县徽州古城",
        "race_date": "2027-03-28",
        "race_end_date": "2027-03-29",
        "race_start_time": "06:30",
        "distance_km": 100.0,
        "distances": [
            {"label": "100K百公里", "distance_km": 100.0},
            {"label": "50K古道组", "distance_km": 50.0},
            {"label": "30K阳产组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 4300.0,
        "race_level": "ITRA认证徽州经典越野",
        "registration_status": "最酷待报名",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或访问最酷网（https://zuicool.com）完成报名。\n"
            "【特别提醒】加入约跑团不等同于官方赛事报名，请前往最酷小程序核验名额与强制装备清单。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "春意徽州古村落与油菜花梯田穿行，徽州古城起终点ITRA认证百公里赛事。",
    },
    {
        "id": "cal_2027_moganshan_utmb",
        "race_name": "2027 莫干山越野赛 by UTMB",
        "race_name_en": "2027 Ultra-Trail Moganshan by UTMB",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "湖州",
        "location": "浙江湖州德清莫干山",
        "race_date": "2027-04-16",
        "race_end_date": "2027-04-18",
        "race_start_time": "06:00",
        "distance_km": 70.0,
        "distances": [
            {"label": "70K组", "distance_km": 70.0},
            {"label": "50K组", "distance_km": 50.0},
            {"label": "30K组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 3200.0,
        "race_level": "UTMB World Series",
        "registration_status": "最酷/UTMB报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】通过 UTMB 官网或微信小程序「最酷越野赛报名」（https://zuicool.com）完成中国区通道实名报名。\n"
            "【特别提醒】加入本平台约跑团仅用于跑友组队备赛，并不等同于官方赛事报名与Running Stones获取资格。"
        ),
        "source_summary": "最酷越野赛报名小程序 / UTMB World Series",
        "description": "长三角竹海江南顶流UTMB系列赛，跑感顺畅、夜段补给完善，收获Running Stones积分。",
    },
    {
        "id": "cal_2027_dalian_100",
        "race_name": "2027 安踏冠军大连100越野赛",
        "race_name_en": "2027 Dalian 100 Ultra Trail",
        "race_category": "trail",
        "country": "中国",
        "region": "china",
        "city": "大连",
        "location": "辽宁大连傅家庄公园",
        "race_date": "2027-05-22",
        "race_end_date": "2027-05-23",
        "race_start_time": "06:00",
        "distance_km": 100.0,
        "distances": [
            {"label": "100K环海组", "distance_km": 100.0},
            {"label": "50K组", "distance_km": 50.0},
            {"label": "30K组", "distance_km": 30.0},
        ],
        "elevation_gain_m": 4100.0,
        "race_level": "北方环海百公里经典赛",
        "registration_status": "最酷报名中",
        "official_url": "https://zuicool.com",
        "registration_guide": (
            "【官方报名平台】微信小程序搜索「最酷越野赛报名」或访问最酷网（https://zuicool.com）完成在线报名。\n"
            "【特别提醒】加入本约跑团不等同于官方报名，请务必在官方渠道完成资格验证与缴费。"
        ),
        "source_summary": "最酷越野赛报名小程序 / zuicool.com",
        "description": "中国历史最悠久的环海山径百公里越野赛之一，串联大连滨海路绝壁与山海栈道。",
    },
]


# ─────────────────────────────────────────────────────────────────────────────
# Internal Shared Race Squad Creation & Enrichment Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _find_unclosed_race_squad(
    cursor,
    race_name: str,
    race_date: str,
    exclude_club_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    norm_date = normalize_race_date(race_date)
    clean_name = str(race_name or "").strip().lower()
    if exclude_club_id:
        cursor.execute(
            """
            SELECT * FROM clubs
            WHERE club_type = 'race_squad'
              AND COALESCE(status, 'active') != 'closed'
              AND LOWER(TRIM(COALESCE(race_name, name))) = ?
              AND SUBSTR(COALESCE(race_date, ''), 1, 10) = ?
              AND id != ?
            LIMIT 1
            """,
            (clean_name, norm_date, exclude_club_id),
        )
    else:
        cursor.execute(
            """
            SELECT * FROM clubs
            WHERE club_type = 'race_squad'
              AND COALESCE(status, 'active') != 'closed'
              AND LOWER(TRIM(COALESCE(race_name, name))) = ?
              AND SUBSTR(COALESCE(race_date, ''), 1, 10) = ?
            LIMIT 1
            """,
            (clean_name, norm_date),
        )
    row = cursor.fetchone()
    return dict(row) if row else None


def _get_or_ensure_primary_event(
    cursor,
    club_dict: Dict[str, Any],
    now_iso: Optional[str] = None,
) -> str:
    """Finds the primary race-day club_events row for a race squad, or creates it if missing."""
    club_id = str(club_dict["id"])
    cursor.execute(
        "SELECT id FROM club_events WHERE club_id = ? AND is_race_primary = 1 LIMIT 1",
        (club_id,),
    )
    existing = cursor.fetchone()
    if existing:
        return str(existing[0])

    race_name = club_dict.get("race_name") or club_dict.get("name") or "赛事主会场"
    race_date = normalize_race_date(club_dict.get("race_date") or ls_mod.get_beijing_today().isoformat())
    race_end_date = club_dict.get("race_end_date") or race_date
    start_time = normalize_race_start_time(club_dict.get("race_start_time"), default="07:00")
    auto_close_at = club_dict.get("auto_close_at") or compute_auto_close_at(race_date, race_end_date)
    dist_km = float(club_dict.get("race_distance_km") or 42.195)
    location = club_dict.get("race_location") or club_dict.get("city") or "赛事起点"
    owner_id = club_dict.get("owner_id") or _ensure_system_owner_profile(cursor)
    eff_cat = normalize_race_category(club_dict.get("race_category") or race_name, distance_km=dist_km)
    pace_req = build_race_pace_requirement_summary(
        eff_cat,
        club_dict.get("race_distances_json") or club_dict.get("distances"),
        dist_km,
    )
    event_id = f"race_evt_{club_id}_{uuid.uuid4().hex[:6]}"
    ts = now_iso or get_bj_iso()
    eff_cover = str(club_dict.get("logo_url") or "").strip() or "/api/avatars/default-run.svg"

    cursor.execute(
        """
        INSERT INTO club_events (
            id, club_id, title, event_type, start_date, end_date, target_km, rules,
            meet_time, location, location_detail, cover_image, pace_requirement,
            creator_id, status, max_participants, created_at, visibility_mode,
            is_race_primary, open_scope, publish_to_plaza, auto_archive_at, auto_close_at
        )
        VALUES (?, ?, ?, 'group_run', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', 0, ?, 'public', 1, 'club_only', 0, ?, ?)
        """,
        (
            event_id,
            club_id,
            f"{race_name} · 赛事日集结",
            race_date,
            race_end_date,
            dist_km,
            (
                "⚠️ 重要提醒：加入本赛事约跑并不等同于官方赛事报名，请务必通过官方报名链接或官方小程序完成正式报名与缴费。\n"
                + (club_dict.get("description") or f"{race_name} 官方赛事跑团主日集结与完赛战报打卡")
            ),
            f"{race_date} {start_time}",
            location,
            club_dict.get("city") or "",
            eff_cover,
            pace_req,
            owner_id,
            ts,
            auto_close_at,
            auto_close_at,
        ),
    )
    return event_id


def _create_race_squad_in_conn(
    cursor,
    *,
    race_name: str,
    race_date: str,
    race_end_date: Optional[str] = None,
    race_start_time: Optional[str] = "07:00",
    race_category: Optional[str] = "marathon",
    race_distance_km: Optional[float] = None,
    distances: Any = None,
    race_city: Optional[str] = "",
    race_location: Optional[str] = "",
    description: Optional[str] = "",
    logo_url: Optional[str] = None,
    owner_id: Optional[str] = None,
    status: str = "active",
    calendar_race_id: Optional[str] = None,
    club_id: Optional[str] = None,
    now_iso: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Single source of truth for creating a `race_squad` club, its primary race-day
    `club_events` row, and bidirectional `global_race_calendar` linkage.
    """
    clean_name = str(race_name or "").strip()
    if not clean_name:
        raise ValueError("赛事名称不能为空")

    norm_date = normalize_race_date(race_date)
    norm_end_date = normalize_race_date(race_end_date) if (race_end_date and str(race_end_date).strip()) else norm_date
    if norm_end_date < norm_date:
        norm_end_date = norm_date
    norm_time = normalize_race_start_time(race_start_time, default="07:00")
    norm_cat = normalize_race_category(race_category, distance_km=race_distance_km)
    eff_km = float(race_distance_km) if (race_distance_km and float(race_distance_km) > 0) else _CATEGORY_DEFAULT_KM[norm_cat]
    distances_json = _normalize_distances_json(distances, eff_km, norm_cat)
    auto_close_at = compute_auto_close_at(norm_date, norm_end_date)

    eff_status = str(status or "active").strip().lower()
    if eff_status not in ("active", "pending_publish"):
        raise ValueError("赛事跑团初始状态仅支持 active 或 pending_publish")

    # Enforce duplicate (race_name, race_date) guard for unclosed squads
    dup = _find_unclosed_race_squad(cursor, clean_name, norm_date, exclude_club_id=club_id)
    if dup:
        raise ValueError(f"已存在未关闭的同日同赛事跑团：【{clean_name}】({norm_date})")

    eff_owner = _ensure_system_owner_profile(cursor, preferred_uid=owner_id)
    eff_club_id = club_id or f"race_club_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    eff_city = (race_city or "").strip() or "全国"
    eff_location = (race_location or "").strip() or eff_city
    eff_desc = (description or "").strip() or f"{clean_name} 官方赛事跑团，不限地域自由集结，赛后7天自动归档保留全部个人记录。"
    cal_logo_url = None
    cal_official_url = None
    if calendar_race_id and _table_exists(cursor, "global_race_calendar"):
        cursor.execute(
            "SELECT logo_url, official_url FROM global_race_calendar WHERE id = ? LIMIT 1",
            (calendar_race_id,),
        )
        cal_logo_row = cursor.fetchone()
        if cal_logo_row:
            cal_logo_url = cal_logo_row["logo_url"]
            cal_official_url = cal_logo_row["official_url"]
    eff_logo = resolve_race_logo_url(
        clean_name,
        calendar_race_id=calendar_race_id,
        race_category=norm_cat,
        official_url=cal_official_url,
        explicit_logo_url=logo_url,
        calendar_logo_url=cal_logo_url,
    )
    if calendar_race_id and is_generic_default_logo(cal_logo_url) and eff_logo and _table_exists(cursor, "global_race_calendar"):
        cursor.execute(
            "UPDATE global_race_calendar SET logo_url = ? WHERE id = ? AND COALESCE(TRIM(logo_url), '') = ''",
            (eff_logo, calendar_race_id),
        )
    ts = now_iso or get_bj_iso()

    # Generate unique invite code safely
    invite_code = ls_mod.generate_invite_code()
    for _ in range(8):
        cursor.execute("SELECT 1 FROM clubs WHERE invite_code = ? LIMIT 1", (invite_code,))
        if not cursor.fetchone():
            break
        invite_code = ls_mod.generate_invite_code()

    cursor.execute(
        """
        INSERT INTO clubs (
            id, org_id, name, logo_url, description, city, invite_code, owner_id,
            created_at, join_mode, status, club_type, race_name, race_date, race_end_date,
            race_start_time, race_distance_km, race_distances_json, race_location,
            location_unrestricted, auto_close_at, closed_at, calendar_race_id
        )
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'free', ?, 'race_squad', ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL, ?)
        """,
        (
            eff_club_id,
            clean_name,
            eff_logo,
            eff_desc,
            eff_city,
            invite_code,
            eff_owner,
            ts,
            eff_status,
            clean_name,
            norm_date,
            norm_end_date,
            norm_time,
            eff_km,
            distances_json,
            eff_location,
            auto_close_at,
            calendar_race_id,
        ),
    )

    club_dict = {
        "id": eff_club_id,
        "org_id": None,
        "name": clean_name,
        "logo_url": eff_logo,
        "description": eff_desc,
        "city": eff_city,
        "owner_id": eff_owner,
        "created_at": ts,
        "join_mode": "free",
        "status": eff_status,
        "club_type": "race_squad",
        "race_name": clean_name,
        "race_date": norm_date,
        "race_end_date": norm_end_date,
        "race_start_time": norm_time,
        "race_distance_km": eff_km,
        "race_distances_json": distances_json,
        "race_location": eff_location,
        "location_unrestricted": 1,
        "auto_close_at": auto_close_at,
        "closed_at": None,
        "calendar_race_id": calendar_race_id,
    }
    primary_event_id = _get_or_ensure_primary_event(cursor, club_dict, now_iso=ts)
    club_dict["primary_event_id"] = primary_event_id

    if calendar_race_id:
        auto_state = "published" if eff_status == "active" else "draft_created"
        cursor.execute(
            """
            UPDATE global_race_calendar
            SET linked_club_id = ?, squad_auto_state = ?, updated_at = ?
            WHERE id = ?
            """,
            (eff_club_id, auto_state, ts, calendar_race_id),
        )

    club_dict["phase_info"] = compute_race_phase(club_dict)
    return club_dict


def _enrich_race_squad_row(
    cursor,
    row_dict: Dict[str, Any],
    canonical_uid: Optional[str] = None,
    now_dt: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Attaches phase, member count, primary event metadata, and viewer membership flags."""
    club_id = str(row_dict["id"])
    row_dict.pop("invite_code", None)
    phase_info = compute_race_phase(row_dict, now_bj=now_dt)
    row_dict["phase"] = phase_info["phase"]
    row_dict["days_until_start"] = phase_info["days_until_start"]
    row_dict["days_until_close"] = phase_info["days_until_close"]
    row_dict["is_closed"] = phase_info["is_closed"]
    row_dict["phase_info"] = phase_info

    try:
        row_dict["distances"] = json.loads(row_dict.get("race_distances_json") or "[]")
    except Exception:
        row_dict["distances"] = []

    cursor.execute(
        "SELECT COUNT(*) FROM club_memberships WHERE club_id = ? AND status = 'active'",
        (club_id,),
    )
    row_dict["member_count"] = int((cursor.fetchone() or [0])[0] or 0)

    cursor.execute(
        """
        SELECT id, title, meet_time, start_date, end_date, target_km, location, status
        FROM club_events
        WHERE club_id = ? AND is_race_primary = 1
        LIMIT 1
        """,
        (club_id,),
    )
    ev_row = cursor.fetchone()
    primary_event_id = str(ev_row["id"]) if ev_row else None
    row_dict["primary_event_id"] = primary_event_id
    row_dict["primary_event"] = dict(ev_row) if ev_row else None

    if primary_event_id:
        cursor.execute(
            "SELECT COUNT(*) FROM club_event_participants WHERE event_id = ? AND status = 'joined'",
            (primary_event_id,),
        )
        row_dict["participant_count"] = int((cursor.fetchone() or [0])[0] or 0)
    else:
        row_dict["participant_count"] = 0

    is_member = False
    is_joined = False
    if canonical_uid:
        cursor.execute(
            "SELECT 1 FROM club_memberships WHERE club_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
            (club_id, canonical_uid),
        )
        is_member = cursor.fetchone() is not None
        if primary_event_id:
            cursor.execute(
                "SELECT 1 FROM club_event_participants WHERE event_id = ? AND user_id = ? AND status = 'joined' LIMIT 1",
                (primary_event_id, canonical_uid),
            )
            is_joined = cursor.fetchone() is not None
    row_dict["is_member"] = is_member
    row_dict["is_joined_primary_event"] = is_joined
    cal_id = row_dict.get("calendar_race_id")
    if cal_id and (
        "official_url" not in row_dict
        or "registration_guide" not in row_dict
        or "registration_status" not in row_dict
    ):
        cursor.execute(
            """
            SELECT race_category, region, country, elevation_gain_m, race_level,
                   distances_json, registration_status, official_url, registration_guide,
                   registration_qr_url, registration_pay_qr_url, date_changed_alert
            FROM global_race_calendar
            WHERE id = ?
            LIMIT 1
            """,
            (cal_id,),
        )
        cal_row = cursor.fetchone()
        if cal_row:
            cal_d = dict(cal_row)
            cal_dist_json = cal_d.pop("distances_json", None)
            if (not row_dict.get("distances")) and cal_dist_json:
                try:
                    row_dict["distances"] = json.loads(cal_dist_json)
                    row_dict["race_distances_json"] = cal_dist_json
                except Exception:
                    pass
            for k, v in cal_d.items():
                if row_dict.get(k) in (None, ""):
                    row_dict[k] = v
    row_dict["group_options"] = build_race_group_options(
        row_dict.get("race_category"),
        row_dict.get("distances") or row_dict.get("race_distances_json"),
        row_dict.get("race_distance_km"),
    )
    row_dict["group_option_items"] = build_race_group_option_items(
        row_dict.get("race_category"),
        row_dict.get("distances") or row_dict.get("race_distances_json"),
        row_dict.get("race_distance_km"),
    )
    row_dict["group_selector_label"] = get_race_group_selector_label(row_dict.get("race_category"))
    row_dict["registration_notice"] = RACE_SQUAD_REGISTRATION_NOTICE
    if not str(row_dict.get("registration_guide") or "").strip():
        row_dict["registration_guide"] = build_default_registration_guide(
            race_name=row_dict.get("race_name") or row_dict.get("name"),
            official_url=row_dict.get("official_url"),
            registration_status=row_dict.get("registration_status"),
        )
    return row_dict


# ─────────────────────────────────────────────────────────────────────────────
# Pillar A: Idempotent Seed Function
# ─────────────────────────────────────────────────────────────────────────────

def seed_initial_race_catalog_and_squads() -> Dict[str, Any]:
    """
    Idempotently seeds ~21 upcoming China & Global races into `global_race_calendar`
    and ensures `2026 上海马拉松` and `2026 上海西岸10K` exist as active `race_squad`
    clubs with primary race-day `club_events` rows linked bidirectionally.
    """
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    catalog_added = 0
    squads_added = 0
    seeded_club_ids: List[str] = []

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        sys_owner = _ensure_system_owner_profile(cursor)

        for item in SEEDED_RACE_CATALOG:
            cal_id = item["id"]
            race_name = item["race_name"]
            race_date = item["race_date"]
            race_end_date = item.get("race_end_date")
            c_key = build_canonical_race_key(race_name, race_date)
            distances_json = _normalize_distances_json(
                item.get("distances"),
                item.get("distance_km"),
                item["race_category"],
            )

            cursor.execute(
                "SELECT id, linked_club_id, squad_auto_state, distances_json FROM global_race_calendar WHERE id = ? OR canonical_key = ? LIMIT 1",
                (cal_id, c_key),
            )
            existing_cal = cursor.fetchone()
            if not existing_cal:
                cursor.execute(
                    """
                    INSERT INTO global_race_calendar (
                        id, canonical_key, race_name, race_name_en, race_category,
                        country, region, city, location, race_date, race_end_date,
                        race_start_time, distance_km, distances_json, elevation_gain_m,
                        race_level, registration_status, official_url, registration_guide,
                        registration_qr_url, registration_pay_qr_url, source_summary,
                        description, status, linked_club_id, squad_auto_state,
                        date_changed_alert, last_verified_at, created_at, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, 'none', 0, ?, ?, ?)
                    """,
                    (
                        cal_id,
                        c_key,
                        race_name,
                        item.get("race_name_en"),
                        item["race_category"],
                        item.get("country"),
                        item["region"],
                        item.get("city"),
                        item.get("location"),
                        race_date,
                        race_end_date,
                        item.get("race_start_time") or "07:00",
                        item.get("distance_km"),
                        distances_json,
                        item.get("elevation_gain_m"),
                        item.get("race_level"),
                        item.get("registration_status"),
                        item.get("official_url"),
                        item.get("registration_guide"),
                        item.get("registration_qr_url"),
                        item.get("registration_pay_qr_url"),
                        item.get("source_summary"),
                        item.get("description"),
                        now_iso,
                        now_iso,
                        now_iso,
                    ),
                )
                catalog_added += 1
                eff_cal_id = cal_id
                linked_cid = None
            else:
                eff_cal_id = str(existing_cal["id"])
                linked_cid = existing_cal["linked_club_id"]
                seed_dists = _parse_distances_list(distances_json)
                existing_dists = _parse_distances_list(existing_cal["distances_json"])
                if len(seed_dists) > len(existing_dists):
                    cursor.execute(
                        "UPDATE global_race_calendar SET distances_json = ?, updated_at = ? WHERE id = ?",
                        (distances_json, now_iso, eff_cal_id),
                    )
                if linked_cid:
                    cursor.execute("SELECT race_distances_json FROM clubs WHERE id = ? LIMIT 1", (linked_cid,))
                    cl_drow = cursor.fetchone()
                    cl_dists = _parse_distances_list(cl_drow[0] if cl_drow else None)
                    if len(seed_dists) > len(cl_dists):
                        cursor.execute(
                            "UPDATE clubs SET race_distances_json = ? WHERE id = ?",
                            (distances_json, linked_cid),
                        )
                # Backfill new official registration URL/guide/QR fields on existing seeded rows when empty
                if any(item.get(k) for k in ("official_url", "registration_guide", "registration_qr_url", "registration_pay_qr_url")):
                    cursor.execute(
                        """
                        UPDATE global_race_calendar
                        SET official_url = COALESCE(NULLIF(TRIM(official_url), ''), ?),
                            registration_guide = COALESCE(NULLIF(TRIM(registration_guide), ''), ?),
                            registration_qr_url = COALESCE(NULLIF(TRIM(registration_qr_url), ''), ?),
                            registration_pay_qr_url = COALESCE(NULLIF(TRIM(registration_pay_qr_url), ''), ?),
                            updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            item.get("official_url") or "",
                            item.get("registration_guide") or "",
                            item.get("registration_qr_url") or "",
                            item.get("registration_pay_qr_url") or "",
                            now_iso,
                            eff_cal_id,
                        ),
                    )
                if eff_cal_id == "cal_2026_chiang_mai_utmb":
                    cur_cm_raw = str(existing_cal["distances_json"] or "")
                    if "Pagoda 50" not in cur_cm_raw or "start_date" not in cur_cm_raw:
                        cm_date = race_date
                        cm_end = race_end_date or cm_date
                        cm_time = item.get("race_start_time") or "07:00"
                        cm_loc = item.get("location") or ""
                        cm_desc = item.get("description") or ""
                        cursor.execute(
                            """
                            UPDATE global_race_calendar
                            SET race_date = ?, race_end_date = ?, race_start_time = ?,
                                location = ?, distances_json = ?, description = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (cm_date, cm_end, cm_time, cm_loc, distances_json, cm_desc, now_iso, eff_cal_id),
                        )
                        if linked_cid:
                            cm_close = compute_auto_close_at(cm_date, cm_end)
                            cursor.execute(
                                """
                                UPDATE clubs
                                SET race_date = ?, race_end_date = ?, race_start_time = ?,
                                    race_location = ?, race_distances_json = ?, description = ?, auto_close_at = ?
                                WHERE id = ?
                                """,
                                (cm_date, cm_end, cm_time, cm_loc, distances_json, cm_desc, cm_close, linked_cid),
                            )
                            cm_pace_req = build_race_pace_requirement_summary("trail", distances_json, item.get("distance_km"))
                            cursor.execute(
                                """
                                UPDATE club_events
                                SET start_date = ?, end_date = ?, meet_time = ?, location = ?,
                                    pace_requirement = ?, auto_archive_at = ?, auto_close_at = ?
                                WHERE club_id = ? AND is_race_primary = 1
                                """,
                                (cm_date, cm_end, f"{cm_date} {cm_time}", cm_loc, cm_pace_req, cm_close, cm_close, linked_cid),
                            )
                if eff_cal_id == "cal_2026_dianshan_lake_relay":
                    if item.get("description"):
                        cursor.execute("SELECT description FROM global_race_calendar WHERE id = ?", (eff_cal_id,))
                        cur_desc_row = cursor.fetchone()
                        cur_desc = str(cur_desc_row[0] or "") if cur_desc_row else ""
                        if "东软赛客" not in cur_desc:
                            cursor.execute(
                                "UPDATE global_race_calendar SET description = ?, updated_at = ? WHERE id = ?",
                                (item["description"], now_iso, eff_cal_id),
                            )
                    if "商学院组" not in str(existing_cal["distances_json"] or ""):
                        cursor.execute(
                            "UPDATE global_race_calendar SET distances_json = ?, updated_at = ? WHERE id = ?",
                            (distances_json, now_iso, eff_cal_id),
                        )
                    if linked_cid:
                        cursor.execute("SELECT race_distances_json FROM clubs WHERE id = ? LIMIT 1", (linked_cid,))
                        ds_cl_row = cursor.fetchone()
                        if ds_cl_row is not None and "商学院组" not in str(ds_cl_row[0] or ""):
                            cursor.execute(
                                "UPDATE clubs SET race_distances_json = ? WHERE id = ?",
                                (distances_json, linked_cid),
                            )
                _OFFICIAL_SEED_DATE_CORRECTIONS = {
                    "cal_2026_shenzhen_marathon": {"stale_dates": ("2026-12-20",), "stale_times": (), "stale_reg": ()},
                    "cal_2027_xiamen_marathon": {"stale_dates": ("2027-01-03",), "stale_times": ("07:30",), "stale_reg": ()},
                    "cal_2027_chongqing_marathon": {"stale_dates": ("2027-03-21",), "stale_times": ("07:30",), "stale_reg": ("即将开启",)},
                    "cal_2027_suzhou_marathon": {"stale_dates": (), "stale_times": (), "stale_reg": ("即将开启",)},
                    "cal_2027_wuxi_marathon": {"stale_dates": ("2027-03-28",), "stale_times": (), "stale_reg": ()},
                    "cal_2027_nanjing_xianlin_hm": {"stale_dates": ("2027-04-11",), "stale_times": ("07:30",), "stale_reg": ()},
                    "cal_2027_shanghai_half_marathon": {"stale_dates": ("2027-04-18",), "stale_times": (), "stale_reg": ()},
                    "cal_2027_london_marathon": {"stale_dates": ("2027-04-25",), "stale_times": (), "stale_reg": ()},
                    "cal_2027_utmb_mont_blanc": {"stale_dates": ("2027-08-27",), "stale_times": (), "stale_reg": ()},
                }
                if eff_cal_id in _OFFICIAL_SEED_DATE_CORRECTIONS:
                    corr = _OFFICIAL_SEED_DATE_CORRECTIONS[eff_cal_id]
                    seed_time = item.get("race_start_time") or "07:00"
                    seed_reg = item.get("registration_status") or ""
                    seed_src = item.get("source_summary") or ""
                    cursor.execute(
                        "SELECT race_date, race_end_date, race_start_time, registration_status, source_summary, canonical_key, status FROM global_race_calendar WHERE id = ?",
                        (eff_cal_id,),
                    )
                    cal_chk = cursor.fetchone()
                    if cal_chk is not None:
                        cur_date = str(cal_chk[0] or "")
                        cur_end = str(cal_chk[1] or "")
                        cur_start = str(cal_chk[2] or "")
                        cur_reg = str(cal_chk[3] or "")
                        cur_src = str(cal_chk[4] or "")
                        cur_key = str(cal_chk[5] or "")
                        cur_status = str(cal_chk[6] or "active")
                        seed_end_str = str(race_end_date or "")
                        needs_fix = (
                            cur_date in corr["stale_dates"]
                            or cur_date != race_date
                            or cur_end != seed_end_str
                            or cur_start in corr["stale_times"]
                            or cur_start != seed_time
                            or (seed_reg and cur_reg in corr["stale_reg"])
                            or (seed_src and cur_src != seed_src)
                            or cur_key != c_key
                        )
                        if needs_fix:
                            eff_c_key = c_key
                            if c_key != cur_key:
                                cursor.execute(
                                    "SELECT id FROM global_race_calendar WHERE canonical_key = ? AND id != ? LIMIT 1",
                                    (c_key, eff_cal_id),
                                )
                                if cursor.fetchone():
                                    eff_c_key = cur_key
                            today_d_str = get_bj_now().date().isoformat()
                            eff_cal_status = cur_status
                            if eff_cal_id == "cal_2026_shenzhen_marathon" and (race_end_date or race_date) < today_d_str:
                                eff_cal_status = "completed"
                            cursor.execute(
                                """
                                UPDATE global_race_calendar
                                SET canonical_key = ?, race_date = ?, race_end_date = ?,
                                    race_start_time = ?, registration_status = ?, source_summary = ?,
                                    status = ?, last_verified_at = ?, updated_at = ?
                                WHERE id = ?
                                """,
                                (
                                    eff_c_key,
                                    race_date,
                                    race_end_date,
                                    seed_time,
                                    seed_reg or cur_reg,
                                    seed_src or cur_src,
                                    eff_cal_status,
                                    now_iso,
                                    now_iso,
                                    eff_cal_id,
                                ),
                            )
                            if linked_cid:
                                _sync_linked_race_squad_from_calendar(
                                    cursor,
                                    linked_club_id=linked_cid,
                                    race_date=race_date,
                                    race_end_date=race_end_date,
                                    race_start_time=seed_time,
                                    now_iso=now_iso,
                                )
                                if eff_cal_status == "completed":
                                    cq_close = compute_auto_close_at(race_date, race_end_date)
                                    cursor.execute(
                                        "UPDATE clubs SET status = 'closed', closed_at = COALESCE(NULLIF(closed_at, ''), ?) WHERE id = ?",
                                        (cq_close, linked_cid),
                                    )
                                    cursor.execute(
                                        "UPDATE club_events SET status = 'archived', closed_at = COALESCE(NULLIF(closed_at, ''), ?) WHERE club_id = ? AND is_race_primary = 1",
                                        (cq_close, linked_cid),
                                    )

            if item.get("seed_active_squad"):
                target_club_id = item["club_id"]
                cursor.execute(
                    """
                    SELECT * FROM clubs
                    WHERE id = ?
                       OR calendar_race_id = ?
                       OR (club_type = 'race_squad' AND LOWER(TRIM(COALESCE(race_name, name))) = ? AND SUBSTR(COALESCE(race_date, ''), 1, 10) = ?)
                    LIMIT 1
                    """,
                    (target_club_id, eff_cal_id, race_name.strip().lower(), race_date),
                )
                existing_club = cursor.fetchone()
                if not existing_club:
                    created = _create_race_squad_in_conn(
                        cursor,
                        club_id=target_club_id,
                        race_name=race_name,
                        race_date=race_date,
                        race_end_date=race_end_date,
                        race_start_time=item.get("race_start_time") or "07:00",
                        race_category=item["race_category"],
                        race_distance_km=item.get("distance_km"),
                        distances=item.get("distances"),
                        race_city=item.get("city") or "",
                        race_location=item.get("location") or "",
                        description=item.get("description") or "",
                        owner_id=sys_owner,
                        status="active",
                        calendar_race_id=eff_cal_id,
                        now_iso=now_iso,
                    )
                    squads_added += 1
                    seeded_club_ids.append(created["id"])
                else:
                    ex_dict = dict(existing_club)
                    ex_cid = str(ex_dict["id"])
                    prim_ev_id = _get_or_ensure_primary_event(cursor, ex_dict, now_iso=now_iso)
                    if prim_ev_id:
                        cursor.execute("SELECT rules FROM club_events WHERE id = ? LIMIT 1", (prim_ev_id,))
                        ev_rules_row = cursor.fetchone()
                        cur_rules = str(ev_rules_row[0] or "") if ev_rules_row else ""
                        if "不等同于官方" not in cur_rules:
                            new_rules = (
                                "⚠️ 重要提醒：加入本赛事约跑并不等同于官方赛事报名，请务必通过官方报名链接或官方小程序完成正式报名与缴费。\n"
                                + cur_rules
                            ).strip()
                            cursor.execute("UPDATE club_events SET rules = ? WHERE id = ?", (new_rules, prim_ev_id))
                    if not linked_cid:
                        cursor.execute(
                            """
                            UPDATE global_race_calendar
                            SET linked_club_id = ?, squad_auto_state = 'published', updated_at = ?
                            WHERE id = ?
                            """,
                            (ex_cid, now_iso, eff_cal_id),
                        )
                    if not ex_dict.get("calendar_race_id"):
                        cursor.execute(
                            "UPDATE clubs SET calendar_race_id = ? WHERE id = ?",
                            (eff_cal_id, ex_cid),
                        )
                    seeded_club_ids.append(ex_cid)

        # Backfill existing trail/relay primary events whose pace_requirement still says '全配速分组集结'
        cursor.execute(
            """
            SELECT e.id AS event_id, e.pace_requirement, e.target_km,
                   c.race_name, c.name AS club_name, c.race_distance_km, c.race_distances_json,
                   g.race_category, g.distances_json AS cal_distances_json, g.distance_km AS cal_distance_km
            FROM club_events e
            JOIN clubs c ON e.club_id = c.id
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE e.is_race_primary = 1
              AND c.club_type = 'race_squad'
              AND (e.pace_requirement IS NULL OR TRIM(e.pace_requirement) = '' OR TRIM(e.pace_requirement) = '全配速分组集结')
            """
        )
        for ev_row in cursor.fetchall():
            eff_dist = ev_row["cal_distance_km"] or ev_row["race_distance_km"] or ev_row["target_km"]
            eff_cat = normalize_race_category(
                ev_row["race_category"] or ev_row["race_name"] or ev_row["club_name"],
                distance_km=eff_dist,
            )
            if eff_cat in ("trail", "relay"):
                new_req = build_race_pace_requirement_summary(
                    eff_cat,
                    ev_row["cal_distances_json"] or ev_row["race_distances_json"],
                    eff_dist,
                )
                if new_req and new_req != "全配速分组集结":
                    cursor.execute(
                        "UPDATE club_events SET pace_requirement = ? WHERE id = ?",
                        (new_req, ev_row["event_id"]),
                    )

        # Backfill race logos on calendar entries & race_squad clubs that still hold empty/generic logos
        cursor.execute(
            "SELECT id, race_name, race_category, official_url, logo_url FROM global_race_calendar"
        )
        for g_row in cursor.fetchall():
            cur_cal_logo = g_row["logo_url"]
            if is_generic_default_logo(cur_cal_logo):
                resolved_cal_logo = resolve_race_logo_url(
                    g_row["race_name"],
                    calendar_race_id=g_row["id"],
                    race_category=g_row["race_category"],
                    official_url=g_row["official_url"],
                    allow_remote_fetch=False,
                )
                cursor.execute(
                    "UPDATE global_race_calendar SET logo_url = ? WHERE id = ?",
                    (resolved_cal_logo, g_row["id"]),
                )

        cursor.execute(
            """
            SELECT c.id, c.race_name, c.name, c.logo_url, c.calendar_race_id, c.race_distance_km,
                   g.race_category AS cal_cat, g.official_url AS cal_url, g.logo_url AS cal_logo
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE c.club_type = 'race_squad'
            """
        )
        for sq_row in cursor.fetchall():
            cur_sq_logo = sq_row["logo_url"]
            # Also upgrade chiang_mai if still using generic logo or old series svg
            is_cm_upgrade = (
                sq_row["calendar_race_id"] == "cal_2026_chiang_mai_utmb"
                and cur_sq_logo in (None, "", "/api/avatars/rgm-logo.png", "/api/race-logos/utmb_series.svg", "/api/race-logos/default_trail.svg")
            )
            if is_generic_default_logo(cur_sq_logo) or is_cm_upgrade:
                eff_cat = normalize_race_category(
                    sq_row["cal_cat"] or sq_row["race_name"] or sq_row["name"],
                    distance_km=sq_row["race_distance_km"],
                )
                resolved_sq_logo = resolve_race_logo_url(
                    sq_row["race_name"] or sq_row["name"],
                    calendar_race_id=sq_row["calendar_race_id"],
                    race_category=eff_cat,
                    official_url=sq_row["cal_url"],
                    calendar_logo_url=sq_row["cal_logo"],
                    allow_remote_fetch=False,
                )
                cursor.execute("UPDATE clubs SET logo_url = ? WHERE id = ?", (resolved_sq_logo, sq_row["id"]))
                cursor.execute(
                    """
                    UPDATE club_events
                    SET cover_image = ?
                    WHERE club_id = ? AND is_race_primary = 1
                      AND (cover_image IS NULL OR TRIM(cover_image) IN ('', '/api/avatars/default-run.svg', '/api/avatars/rgm-logo.png'))
                    """,
                    (resolved_sq_logo, sq_row["id"]),
                )

        # Clean up known hallucinated dead-domain 10K rows from early ungrounded crawls (never touch linked squads)
        cursor.execute(
            """
            DELETE FROM global_race_calendar
            WHERE (linked_club_id IS NULL OR TRIM(linked_club_id) = '')
              AND official_url IN (
                  'https://www.westbund10k.com',
                  'https://www.beijing10k.org',
                  'https://www.hzwestlake10k.com',
                  'https://www.szbay10k.com',
                  'https://www.njxwh10k.com'
              )
            """
        )

        conn.commit()

    return {
        "success": True,
        "catalog_added": catalog_added,
        "catalog_total": len(SEEDED_RACE_CATALOG),
        "squads_added": squads_added,
        "seeded_club_ids": seeded_club_ids,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Pillar B: Auto-Close Engine & 24h Closing-Soon Reminders
# ─────────────────────────────────────────────────────────────────────────────

def close_expired_race_squads_and_open_runs(
    now_bj: Optional[datetime] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """
    Throttled (60s per DB_PATH unless force=True) lifecycle sweep that closes
    expired `race_squad` clubs and `open_public` events without ever deleting
    user profiles, activities, race_plans, or points.
    """
    ensure_race_hub_schema()
    db_key = os.path.abspath(str(ls_mod.DB_PATH))
    now_mono = time.monotonic()

    if not force:
        with _CLOSE_THROTTLE_LOCK:
            last_ts = _CLOSE_LAST_RUN_BY_DB.get(db_key)
            if last_ts is not None and (now_mono - last_ts) < _CLOSE_THROTTLE_SECONDS:
                return {
                    "throttled": True,
                    "closed_squads": 0,
                    "archived_events": 0,
                    "closed_open_events": 0,
                    "closed_squad_ids": [],
                    "closed_event_ids": [],
                }
            _CLOSE_LAST_RUN_BY_DB[db_key] = now_mono
    else:
        with _CLOSE_THROTTLE_LOCK:
            _CLOSE_LAST_RUN_BY_DB[db_key] = now_mono

    now_dt = get_bj_now(now_bj)
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    closed_squad_ids: List[str] = []
    archived_events = 0
    closed_open_ids: List[str] = []

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()

        # 1. Close expired race_squad clubs and archive their events
        cursor.execute(
            """
            SELECT id, race_date, race_end_date, auto_close_at, calendar_race_id, status
            FROM clubs
            WHERE club_type = 'race_squad'
              AND COALESCE(status, 'active') IN ('active', 'pending_publish')
            """
        )
        for row in cursor.fetchall():
            close_str = (row["auto_close_at"] or "").strip()
            if not close_str and (row["race_end_date"] or row["race_date"]):
                try:
                    close_str = compute_auto_close_at(
                        row["race_date"] or row["race_end_date"],
                        row["race_end_date"],
                    )
                except ValueError:
                    close_str = ""
            close_dt = parse_bj_datetime(close_str, end_of_day_if_date_only=True)
            if close_dt is not None and now_dt >= close_dt:
                cid = str(row["id"])
                cursor.execute(
                    """
                    UPDATE clubs
                    SET status = 'closed',
                        closed_at = COALESCE(NULLIF(closed_at, ''), ?)
                    WHERE id = ?
                    """,
                    (now_str, cid),
                )
                cursor.execute(
                    """
                    UPDATE club_events
                    SET status = 'archived',
                        closed_at = COALESCE(NULLIF(closed_at, ''), ?)
                    WHERE club_id = ?
                      AND COALESCE(LOWER(status), 'upcoming') NOT IN ('archived', 'completed', 'ended', 'closed')
                    """,
                    (now_str, cid),
                )
                archived_events += max(0, int(cursor.rowcount or 0))
                if row["calendar_race_id"]:
                    cursor.execute(
                        """
                        UPDATE global_race_calendar
                        SET status = 'completed', updated_at = ?
                        WHERE id = ? AND status = 'active'
                        """,
                        (now_str, row["calendar_race_id"]),
                    )
                closed_squad_ids.append(cid)

        # 2. Close expired open_public events
        cursor.execute(
            """
            SELECT id, start_date, end_date, meet_time, auto_close_at, auto_archive_at, status
            FROM club_events
            WHERE open_scope = 'open_public'
              AND COALESCE(LOWER(status), 'upcoming') NOT IN ('closed', 'archived', 'completed', 'ended')
            """
        )
        for ev in cursor.fetchall():
            close_str = (ev["auto_close_at"] or "").strip() or (ev["auto_archive_at"] or "").strip()
            if not close_str:
                base_date = (ev["end_date"] or ev["start_date"] or "").strip()
                if not base_date and ev["meet_time"]:
                    base_date = str(ev["meet_time"]).strip()[:10]
                if base_date:
                    try:
                        close_str = compute_auto_close_at(base_date, ev["end_date"])
                    except ValueError:
                        close_str = ""
            close_dt = parse_bj_datetime(close_str, end_of_day_if_date_only=True)
            if close_dt is not None and now_dt >= close_dt:
                eid = str(ev["id"])
                cursor.execute(
                    """
                    UPDATE club_events
                    SET status = 'closed',
                        closed_at = COALESCE(NULLIF(closed_at, ''), ?)
                    WHERE id = ?
                    """,
                    (now_str, eid),
                )
                closed_open_ids.append(eid)

        conn.commit()

    return {
        "throttled": False,
        "closed_squads": len(closed_squad_ids),
        "archived_events": archived_events,
        "closed_open_events": len(closed_open_ids),
        "closed_squad_ids": closed_squad_ids,
        "closed_event_ids": closed_open_ids,
    }


def send_closing_soon_reminders(now_bj: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Sends idempotent 24-hour pre-close warnings for active race squads and open_public
    group runs. Deduplicated per (user_id, type, activity_id) so each user receives
    at most one reminder per club/event.
    """
    ensure_race_hub_schema()
    now_dt = get_bj_now(now_bj)
    horizon_dt = now_dt + timedelta(hours=24)
    now_iso = get_bj_iso(now_dt)

    sent_squad = 0
    sent_event = 0

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()

        # 1. Active race squads within 24h before auto_close_at
        cursor.execute(
            """
            SELECT id, name, race_name, race_date, race_end_date, auto_close_at
            FROM clubs
            WHERE club_type = 'race_squad'
              AND COALESCE(status, 'active') = 'active'
            """
        )
        for club in cursor.fetchall():
            close_str = (club["auto_close_at"] or "").strip()
            if not close_str and club["race_date"]:
                try:
                    close_str = compute_auto_close_at(club["race_date"], club["race_end_date"])
                except ValueError:
                    close_str = ""
            close_dt = parse_bj_datetime(close_str, end_of_day_if_date_only=True)
            if close_dt is None or not (now_dt < close_dt <= horizon_dt):
                continue

            cid = str(club["id"])
            title_name = club["race_name"] or club["name"] or "赛事跑团"
            cursor.execute(
                """
                SELECT DISTINCT user_id FROM (
                    SELECT user_id FROM club_memberships WHERE club_id = ? AND status = 'active'
                    UNION
                    SELECT p.user_id
                    FROM club_event_participants p
                    JOIN club_events e ON p.event_id = e.id
                    WHERE e.club_id = ? AND p.status = 'joined'
                )
                """,
                (cid, cid),
            )
            member_uids = [str(r[0]) for r in cursor.fetchall() if r and r[0]]
            dedup_key = f"race_squad_closing:{cid}"
            for uid in member_uids:
                inserted = _insert_notification_deduped(
                    cursor,
                    uid,
                    f"⏰ 赛事跑团即将关闭：{title_name}",
                    (
                        f"【{title_name}】赛事跑团将于 {close_str} 自动关闭归档。"
                        "您的个人运动记录、完赛成绩、积分与赛事计划将100%永久保留。"
                    ),
                    "race_squad_closing_soon",
                    dedup_key,
                    now_iso=now_iso,
                )
                if inserted:
                    sent_squad += 1

        # 2. Active open_public events within 24h before auto_close_at
        cursor.execute(
            """
            SELECT id, title, start_date, end_date, meet_time, auto_close_at, auto_archive_at
            FROM club_events
            WHERE open_scope = 'open_public'
              AND COALESCE(LOWER(status), 'upcoming') NOT IN ('closed', 'archived', 'completed', 'ended')
            """
        )
        for ev in cursor.fetchall():
            close_str = (ev["auto_close_at"] or "").strip() or (ev["auto_archive_at"] or "").strip()
            if not close_str:
                base_date = (ev["end_date"] or ev["start_date"] or "").strip()
                if not base_date and ev["meet_time"]:
                    base_date = str(ev["meet_time"]).strip()[:10]
                if base_date:
                    try:
                        close_str = compute_auto_close_at(base_date, ev["end_date"])
                    except ValueError:
                        close_str = ""
            close_dt = parse_bj_datetime(close_str, end_of_day_if_date_only=True)
            if close_dt is None or not (now_dt < close_dt <= horizon_dt):
                continue

            eid = str(ev["id"])
            ev_title = ev["title"] or "公开约跑"
            cursor.execute(
                "SELECT DISTINCT user_id FROM club_event_participants WHERE event_id = ? AND status = 'joined'",
                (eid,),
            )
            part_uids = [str(r[0]) for r in cursor.fetchall() if r and r[0]]
            dedup_key = f"open_run_closing:{eid}"
            for uid in part_uids:
                inserted = _insert_notification_deduped(
                    cursor,
                    uid,
                    f"⏰ 公开约跑即将关闭：{ev_title}",
                    f"您报名的公开约跑【{ev_title}】将于 {close_str} 自动关闭，请及时查看战报与互动。",
                    "open_run_closing_soon",
                    dedup_key,
                    now_iso=now_iso,
                )
                if inserted:
                    sent_event += 1

        conn.commit()

    return {
        "sent_squad_reminders": sent_squad,
        "sent_event_reminders": sent_event,
        "total_sent": sent_squad + sent_event,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Pillar C: Race Squad Store Operations
# ─────────────────────────────────────────────────────────────────────────────

def create_race_squad(
    *,
    race_name: str,
    race_date: str,
    race_end_date: Optional[str] = None,
    race_start_time: Optional[str] = "07:00",
    race_category: Optional[str] = "marathon",
    race_distance_km: Optional[float] = None,
    distances: Any = None,
    race_city: Optional[str] = "",
    race_location: Optional[str] = "",
    description: Optional[str] = "",
    logo_url: Optional[str] = None,
    owner_id: Optional[str] = None,
    status: str = "active",
    calendar_race_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Creates a platform race squad club enforcing org_id=None, location_unrestricted=1, and join_mode='free'."""
    ensure_race_hub_schema()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        squad = _create_race_squad_in_conn(
            cursor,
            race_name=race_name,
            race_date=race_date,
            race_end_date=race_end_date,
            race_start_time=race_start_time,
            race_category=race_category,
            race_distance_km=race_distance_km,
            distances=distances,
            race_city=race_city,
            race_location=race_location,
            description=description,
            logo_url=logo_url,
            owner_id=owner_id,
            status=status,
            calendar_race_id=calendar_race_id,
        )
        conn.commit()
        return squad


def publish_race_squad(club_id: str, admin_uid: Optional[str] = None) -> Dict[str, Any]:
    """Publishes a `pending_publish` race squad to `active` and updates linked calendar state."""
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM clubs WHERE id = ? AND club_type = 'race_squad' LIMIT 1",
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")
        club = dict(row)
        if club.get("status") == "closed":
            raise ValueError("该赛事跑团已关闭，无法重新发布")

        dup = _find_unclosed_race_squad(
            cursor,
            club.get("race_name") or club.get("name") or "",
            club.get("race_date") or "",
            exclude_club_id=club_id,
        )
        if dup and dup.get("status") == "active":
            raise ValueError("已存在同日同赛事的已发布赛事跑团")

        cursor.execute("UPDATE clubs SET status = 'active' WHERE id = ?", (club_id,))
        _get_or_ensure_primary_event(cursor, club, now_iso=now_iso)
        if club.get("calendar_race_id"):
            cursor.execute(
                """
                UPDATE global_race_calendar
                SET squad_auto_state = 'published', linked_club_id = ?, updated_at = ?
                WHERE id = ?
                """,
                (club_id, now_iso, club["calendar_race_id"]),
            )
        conn.commit()
        cursor.execute("SELECT * FROM clubs WHERE id = ?", (club_id,))
        return _enrich_race_squad_row(cursor, dict(cursor.fetchone()))


def close_race_squad(club_id: str) -> Dict[str, Any]:
    """Closes a race squad immediately and archives its club events without deleting member data."""
    ensure_race_hub_schema()
    now_str = get_bj_now().strftime("%Y-%m-%d %H:%M:%S")
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM clubs WHERE id = ? AND club_type = 'race_squad' LIMIT 1",
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")

        cursor.execute(
            "UPDATE clubs SET status = 'closed', closed_at = COALESCE(NULLIF(closed_at, ''), ?) WHERE id = ?",
            (now_str, club_id),
        )
        cursor.execute(
            """
            UPDATE club_events
            SET status = 'archived', closed_at = COALESCE(NULLIF(closed_at, ''), ?)
            WHERE club_id = ?
              AND COALESCE(LOWER(status), 'upcoming') NOT IN ('archived', 'completed', 'ended', 'closed')
            """,
            (now_str, club_id),
        )
        conn.commit()
        cursor.execute("SELECT * FROM clubs WHERE id = ?", (club_id,))
        return _enrich_race_squad_row(cursor, dict(cursor.fetchone()))


def update_race_squad(club_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Super Admin update for an existing `race_squad` club (name, race_date, race_end_date,
    race_start_time, race_distance_km, distances, city, race_location, auto_close_at,
    description, logo_url, status) and synchronizes its primary race-day event.
    """
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    now_str = get_bj_now().strftime("%Y-%m-%d %H:%M:%S")

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM clubs WHERE id = ? AND club_type = 'race_squad' LIMIT 1",
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")
        cur_club = dict(row)

        new_race_name = str(
            data.get("race_name") if data.get("race_name") is not None else (cur_club.get("race_name") or cur_club.get("name") or "")
        ).strip()
        if not new_race_name:
            raise ValueError("赛事名称不能为空")
        new_club_name = str(data.get("name") if data.get("name") is not None else new_race_name).strip() or new_race_name

        new_race_date = (
            normalize_race_date(data["race_date"])
            if data.get("race_date") is not None
            else normalize_race_date(cur_club.get("race_date") or ls_mod.get_beijing_today().isoformat())
        )
        if "race_end_date" in data:
            raw_end = str(data.get("race_end_date") or "").strip()
            new_end_date = normalize_race_date(raw_end) if raw_end else new_race_date
        else:
            new_end_date = cur_club.get("race_end_date") or new_race_date
        if new_end_date < new_race_date:
            new_end_date = new_race_date

        new_start_time = (
            normalize_race_start_time(data["race_start_time"], default="07:00")
            if data.get("race_start_time") is not None
            else normalize_race_start_time(cur_club.get("race_start_time"), default="07:00")
        )

        new_dist_km = (
            float(data["race_distance_km"])
            if data.get("race_distance_km") is not None
            else float(cur_club.get("race_distance_km") or 42.195)
        )
        if new_dist_km <= 0:
            raise ValueError("赛事距离必须大于 0")

        if "distances" in data or "race_distances_json" in data:
            raw_dists = data.get("distances") if "distances" in data else data.get("race_distances_json")
            inferred_cat = normalize_race_category(data.get("race_category"), distance_km=new_dist_km)
            new_distances_json = _normalize_distances_json(raw_dists, new_dist_km, inferred_cat)
        else:
            new_distances_json = cur_club.get("race_distances_json")

        new_city = str(data.get("city") if data.get("city") is not None else (cur_club.get("city") or "")).strip() or "全国"
        new_location = str(
            data.get("race_location") if data.get("race_location") is not None else (cur_club.get("race_location") or new_city)
        ).strip()
        new_desc = str(data.get("description") if data.get("description") is not None else (cur_club.get("description") or "")).strip()
        old_logo = str(cur_club.get("logo_url") or "").strip()
        if "logo_url" in data and data.get("logo_url") is not None:
            cand_logo = str(data.get("logo_url") or "").strip()
            if cand_logo:
                new_logo = cand_logo
            else:
                cal_url_for_reset = None
                if cur_club.get("calendar_race_id"):
                    cursor.execute(
                        "SELECT official_url FROM global_race_calendar WHERE id = ? LIMIT 1",
                        (cur_club["calendar_race_id"],),
                    )
                    cal_u_row = cursor.fetchone()
                    if cal_u_row:
                        cal_url_for_reset = cal_u_row["official_url"]
                new_logo = resolve_race_logo_url(
                    new_race_name,
                    calendar_race_id=cur_club.get("calendar_race_id"),
                    race_category=data.get("race_category"),
                    official_url=cal_url_for_reset,
                    allow_remote_fetch=False,
                )
        else:
            new_logo = old_logo or resolve_race_logo_url(
                new_race_name,
                calendar_race_id=cur_club.get("calendar_race_id"),
                race_category=data.get("race_category"),
                allow_remote_fetch=False,
            )

        raw_status = str(data.get("status") if data.get("status") is not None else (cur_club.get("status") or "active")).strip().lower()
        if raw_status not in ("active", "pending_publish", "closed", "paused", "locked"):
            raise ValueError("无效的赛事跑团状态")

        if raw_status != "closed":
            dup = _find_unclosed_race_squad(cursor, new_race_name, new_race_date, exclude_club_id=club_id)
            if dup:
                raise ValueError(f"已存在未关闭的同日同赛事跑团：【{new_race_name}】({new_race_date})")

        if data.get("auto_close_at") is not None and str(data.get("auto_close_at") or "").strip():
            parsed_close = parse_bj_datetime(str(data["auto_close_at"]), end_of_day_if_date_only=True)
            if not parsed_close:
                raise ValueError(f"无效的 auto_close_at 格式: {data['auto_close_at']!r}")
            new_auto_close_at = parsed_close.strftime("%Y-%m-%d %H:%M:%S")
        elif ("race_date" in data or "race_end_date" in data) and "auto_close_at" not in data:
            new_auto_close_at = compute_auto_close_at(new_race_date, new_end_date)
        else:
            new_auto_close_at = cur_club.get("auto_close_at") or compute_auto_close_at(new_race_date, new_end_date)

        new_closed_at = cur_club.get("closed_at")
        if raw_status == "closed":
            new_closed_at = new_closed_at or now_str
        elif cur_club.get("status") == "closed" and raw_status in ("active", "pending_publish"):
            new_closed_at = None

        cursor.execute(
            """
            UPDATE clubs
            SET name = ?,
                race_name = ?,
                race_date = ?,
                race_end_date = ?,
                race_start_time = ?,
                race_distance_km = ?,
                race_distances_json = ?,
                city = ?,
                race_location = ?,
                description = ?,
                logo_url = ?,
                auto_close_at = ?,
                closed_at = ?,
                status = ?
            WHERE id = ?
            """,
            (
                new_club_name,
                new_race_name,
                new_race_date,
                new_end_date,
                new_start_time,
                new_dist_km,
                new_distances_json,
                new_city,
                new_location,
                new_desc,
                new_logo,
                new_auto_close_at,
                new_closed_at,
                raw_status,
                club_id,
            ),
        )

        cursor.execute("SELECT * FROM clubs WHERE id = ?", (club_id,))
        updated_club = dict(cursor.fetchone())
        primary_ev_id = _get_or_ensure_primary_event(cursor, updated_club, now_iso=now_iso)
        ev_status = "archived" if raw_status == "closed" else "upcoming"
        cursor.execute(
            """
            UPDATE club_events
            SET title = ?,
                start_date = ?,
                end_date = ?,
                meet_time = ?,
                target_km = ?,
                location = ?,
                location_detail = ?,
                rules = ?,
                auto_archive_at = ?,
                auto_close_at = ?,
                closed_at = ?,
                status = ?
            WHERE id = ?
            """,
            (
                f"{new_race_name} · 赛事日集结",
                new_race_date,
                new_end_date,
                f"{new_race_date} {new_start_time}",
                new_dist_km,
                new_location,
                new_city,
                new_desc,
                new_auto_close_at,
                new_auto_close_at,
                new_closed_at,
                ev_status,
                primary_ev_id,
            ),
        )
        if raw_status == "closed":
            cursor.execute(
                """
                UPDATE club_events
                SET status = 'archived', closed_at = COALESCE(NULLIF(closed_at, ''), ?)
                WHERE club_id = ? AND COALESCE(LOWER(status), 'upcoming') NOT IN ('archived', 'completed', 'ended', 'closed')
                """,
                (now_str, club_id),
            )

        if updated_club.get("calendar_race_id"):
            cal_state = "published" if raw_status == "active" else ("draft_created" if raw_status == "pending_publish" else None)
            if cal_state:
                cursor.execute(
                    "UPDATE global_race_calendar SET squad_auto_state = ?, updated_at = ? WHERE id = ?",
                    (cal_state, now_iso, updated_club["calendar_race_id"]),
                )
            if "logo_url" in data and new_logo:
                cursor.execute(
                    "UPDATE global_race_calendar SET logo_url = ?, updated_at = ? WHERE id = ?",
                    (new_logo, now_iso, updated_club["calendar_race_id"]),
                )

        if "logo_url" in data and new_logo:
            cursor.execute("SELECT cover_image FROM club_events WHERE id = ? LIMIT 1", (primary_ev_id,))
            ev_cov_row = cursor.fetchone()
            cur_cov = str(ev_cov_row["cover_image"] or "").strip() if ev_cov_row else ""
            if not cur_cov or is_generic_default_logo(cur_cov) or cur_cov == old_logo:
                cursor.execute("UPDATE club_events SET cover_image = ? WHERE id = ?", (new_logo, primary_ev_id))

        conn.commit()
        cursor.execute(
            """
            SELECT c.*, g.race_category, g.region, g.country, g.elevation_gain_m,
                   g.race_level, g.registration_status, g.official_url,
                   g.registration_guide, g.registration_qr_url, g.registration_pay_qr_url,
                   g.date_changed_alert
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE c.id = ?
            """,
            (club_id,),
        )
        return _enrich_race_squad_row(cursor, dict(cursor.fetchone()))


def ignore_race_squad_draft(club_id: str) -> Dict[str, Any]:
    """
    Deletes a `pending_publish` race squad draft (and its events/draft memberships)
    and marks its linked `global_race_calendar` entry as `squad_auto_state = 'ignored'`.
    """
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, status, calendar_race_id FROM clubs WHERE id = ? AND club_type = 'race_squad' LIMIT 1",
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")
        if row["status"] != "pending_publish":
            raise ValueError("仅待发布草稿（pending_publish）支持忽略删除，已发布跑团请使用关闭操作")

        cal_id = row["calendar_race_id"]
        if _table_exists(cursor, "club_event_comments"):
            cursor.execute(
                "DELETE FROM club_event_comments WHERE club_id = ? OR event_id IN (SELECT id FROM club_events WHERE club_id = ?)",
                (club_id, club_id),
            )
        if _table_exists(cursor, "club_event_participants"):
            cursor.execute(
                "DELETE FROM club_event_participants WHERE club_id = ? OR event_id IN (SELECT id FROM club_events WHERE club_id = ?)",
                (club_id, club_id),
            )
        cursor.execute("DELETE FROM club_events WHERE club_id = ?", (club_id,))
        cursor.execute("DELETE FROM club_memberships WHERE club_id = ?", (club_id,))
        if _table_exists(cursor, "coach_assignments"):
            cursor.execute("DELETE FROM coach_assignments WHERE club_id = ?", (club_id,))
        if _table_exists(cursor, "training_plans"):
            cursor.execute("UPDATE training_plans SET club_id = NULL WHERE club_id = ?", (club_id,))
        cursor.execute("DELETE FROM clubs WHERE id = ?", (club_id,))

        if cal_id:
            cursor.execute(
                """
                UPDATE global_race_calendar
                SET linked_club_id = NULL, squad_auto_state = 'ignored', updated_at = ?
                WHERE id = ?
                """,
                (now_iso, cal_id),
            )
        cursor.execute(
            """
            UPDATE global_race_calendar
            SET linked_club_id = NULL, squad_auto_state = 'ignored', updated_at = ?
            WHERE linked_club_id = ?
            """,
            (now_iso, club_id),
        )
        conn.commit()

    return {
        "success": True,
        "deleted_club_id": club_id,
        "calendar_race_id": cal_id,
        "squad_auto_state": "ignored",
    }


def clone_race_squad(
    club_id: str,
    *,
    race_date: str,
    race_name: Optional[str] = None,
    race_start_time: Optional[str] = None,
    race_end_date: Optional[str] = None,
    status: str = "active",
    admin_uid: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Clones an existing (typically closed/past) race squad into a new edition/year
    with updated `race_date`, `race_start_time`, and `race_name`.
    """
    ensure_race_hub_schema()
    new_date = normalize_race_date(race_date)
    now_iso = get_bj_iso()

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT c.*, g.race_category, g.country, g.region, g.elevation_gain_m,
                   g.race_level, g.official_url
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE c.id = ? AND c.club_type = 'race_squad'
            LIMIT 1
            """,
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("源赛事跑团不存在")
        src = dict(row)

        src_name = str(src.get("race_name") or src.get("name") or "").strip()
        if race_name and str(race_name).strip():
            new_name = str(race_name).strip()
        else:
            new_year = new_date[:4]
            if re.search(r"\b20\d{2}\b", src_name):
                new_name = re.sub(r"\b20\d{2}\b", new_year, src_name, count=1)
            elif re.match(r"^20\d{2}", src_name):
                new_name = re.sub(r"^20\d{2}", new_year, src_name, count=1)
            else:
                new_name = f"{new_year} {src_name}"

        if race_end_date and str(race_end_date).strip():
            new_end_date = normalize_race_date(race_end_date)
        else:
            try:
                src_s = date.fromisoformat(normalize_race_date(src.get("race_date") or new_date))
                src_e = date.fromisoformat(normalize_race_date(src.get("race_end_date") or src_s.isoformat()))
                span_days = max(0, (src_e - src_s).days)
                new_end_date = (date.fromisoformat(new_date) + timedelta(days=span_days)).isoformat()
            except Exception:
                new_end_date = new_date

        new_time = normalize_race_start_time(race_start_time or src.get("race_start_time"), default="07:00")
        dist_km = float(src.get("race_distance_km") or 42.195)
        cat = src.get("race_category") or normalize_race_category(None, distance_km=dist_km)

        cal_res = upsert_calendar_race(
            {
                "race_name": new_name,
                "race_date": new_date,
                "race_end_date": new_end_date if new_end_date != new_date else None,
                "race_start_time": new_time,
                "race_category": cat,
                "country": src.get("country") or "中国",
                "region": src.get("region") or "china",
                "city": src.get("city") or "",
                "location": src.get("race_location") or src.get("city") or "",
                "distance_km": dist_km,
                "distances": src.get("race_distances_json"),
                "elevation_gain_m": src.get("elevation_gain_m"),
                "race_level": src.get("race_level"),
                "official_url": src.get("official_url"),
                "description": src.get("description") or "",
                "source_summary": "从历史赛事跑团克隆新届",
            },
            cursor=cursor,
            now_iso=now_iso,
        )

        cloned = _create_race_squad_in_conn(
            cursor,
            race_name=new_name,
            race_date=new_date,
            race_end_date=new_end_date,
            race_start_time=new_time,
            race_category=cat,
            race_distance_km=dist_km,
            distances=src.get("race_distances_json"),
            race_city=src.get("city") or "",
            race_location=src.get("race_location") or "",
            description=src.get("description") or "",
            logo_url=src.get("logo_url"),
            owner_id=admin_uid or src.get("owner_id"),
            status=status,
            calendar_race_id=cal_res["id"],
            now_iso=now_iso,
        )
        conn.commit()
        return cloned


def list_race_squads(
    user_id: Optional[str] = None,
    status_filter: Optional[str] = "active",
    include_pending: bool = False,
    include_closed: bool = False,
    search: Optional[str] = None,
    category: Optional[str] = None,
    city: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Lists race_squad clubs. `pending_publish` drafts remain strictly invisible unless
    `include_pending=True` (super admin only).
    """
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id) if user_id else None
    now_dt = get_bj_now()

    where_clauses = ["c.club_type = 'race_squad'"]
    params: List[Any] = []

    if not include_pending:
        where_clauses.append("COALESCE(c.status, 'active') != 'pending_publish'")

    if status_filter and status_filter != "all":
        sf = status_filter.strip().lower()
        if sf == "pending_publish" and not include_pending:
            return []
        where_clauses.append("COALESCE(c.status, 'active') = ?")
        params.append(sf)
    elif not include_closed:
        where_clauses.append("COALESCE(c.status, 'active') != 'closed'")

    if city and city.strip() not in ("", "全部", "all", "All"):
        where_clauses.append("(c.city LIKE ? OR COALESCE(c.race_location, '') LIKE ?)")
        city_kw = f"%{city.strip()}%"
        params.extend([city_kw, city_kw])

    if search and search.strip():
        kw = f"%{search.strip()}%"
        where_clauses.append(
            "(c.name LIKE ? OR COALESCE(c.race_name, '') LIKE ? OR COALESCE(c.city, '') LIKE ? OR COALESCE(c.description, '') LIKE ?)"
        )
        params.extend([kw, kw, kw, kw])

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT c.*, g.race_category, g.region, g.country, g.elevation_gain_m,
                   g.race_level, g.registration_status, g.official_url,
                   g.registration_guide, g.registration_qr_url, g.registration_pay_qr_url,
                   g.date_changed_alert
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE {' AND '.join(where_clauses)}
            ORDER BY c.race_date ASC, c.created_at DESC
            """,
            tuple(params),
        )
        rows = cursor.fetchall()
        results: List[Dict[str, Any]] = []
        cat_filter = normalize_race_category(category) if (category and category.strip().lower() not in ("", "all", "全部")) else None
        for r in rows:
            d = dict(r)
            if cat_filter:
                row_cat = d.get("race_category") or normalize_race_category(None, distance_km=d.get("race_distance_km"))
                if row_cat != cat_filter:
                    continue
            results.append(_enrich_race_squad_row(cursor, d, canonical_uid=canonical_uid, now_dt=now_dt))
        return results


def get_race_squad_detail(
    club_id: str,
    user_id: Optional[str] = None,
    is_admin: bool = False,
) -> Dict[str, Any]:
    """Returns enriched race squad detail including members and primary race-day event."""
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id) if user_id else None
    now_dt = get_bj_now()

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT c.*, g.race_category, g.region, g.country, g.elevation_gain_m,
                   g.race_level, g.registration_status, g.official_url,
                   g.registration_guide, g.registration_qr_url, g.registration_pay_qr_url,
                   g.date_changed_alert
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE c.id = ? AND c.club_type = 'race_squad'
            LIMIT 1
            """,
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")
        d = dict(row)
        if d.get("status") == "pending_publish" and not is_admin:
            raise ValueError("赛事跑团尚未发布")

        enriched = _enrich_race_squad_row(cursor, d, canonical_uid=canonical_uid, now_dt=now_dt)

        cursor.execute(
            """
            SELECT m.user_id, m.role, m.joined_at, p.display_name, p.avatar_url
            FROM club_memberships m
            LEFT JOIN profiles p ON m.user_id = p.id
            WHERE m.club_id = ? AND m.status = 'active'
            ORDER BY m.joined_at ASC
            LIMIT 100
            """,
            (club_id,),
        )
        members = []
        for mr in cursor.fetchall():
            md = dict(mr)
            md["display_name"] = md.get("display_name") or f"跑友_{str(md['user_id'])[-4:]}"
            members.append(md)
        enriched["members"] = members

        primary_ev_id = enriched.get("primary_event_id")
        participants = []
        if primary_ev_id:
            cursor.execute(
                """
                SELECT ep.user_id, ep.pace_group, ep.runner_role, ep.joined_at,
                       p.display_name, p.avatar_url
                FROM club_event_participants ep
                LEFT JOIN profiles p ON ep.user_id = p.id
                WHERE ep.event_id = ? AND ep.status = 'joined'
                ORDER BY ep.joined_at ASC
                LIMIT 100
                """,
                (primary_ev_id,),
            )
            for pr in cursor.fetchall():
                pd = dict(pr)
                pd["display_name"] = pd.get("display_name") or f"跑友_{str(pd['user_id'])[-4:]}"
                participants.append(pd)
        enriched["primary_event_participants"] = participants
        return enriched


def join_race_squad(
    club_id: str,
    user_id: str,
    pace_group: Optional[str] = None,
    target_time: Optional[str] = None,
    sync_race_plan: bool = True,
) -> Dict[str, Any]:
    """
    Joins an active race_squad club, automatically joins its primary race-day event,
    and optionally upserts a corresponding `race_plans` target entry.
    """
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id)
    if not canonical_uid:
        raise ValueError("缺少有效的用户ID")

    now_iso = get_bj_iso()
    race_plan_id: Optional[str] = None

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT c.*, g.race_category, g.elevation_gain_m, g.race_level,
                   g.registration_status, g.official_url, g.registration_guide,
                   g.registration_qr_url, g.registration_pay_qr_url
            FROM clubs c
            LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
            WHERE c.id = ? AND c.club_type = 'race_squad'
            LIMIT 1
            """,
            (club_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事跑团不存在")
        club = dict(row)

        if club.get("status") == "pending_publish":
            raise ValueError("该赛事跑团尚未发布，暂不可加入")
        phase_info = compute_race_phase(club)
        if club.get("status") in ("closed", "paused", "locked") or phase_info["is_closed"]:
            close_expired_race_squads_and_open_runs(force=True)
            raise ValueError("该赛事跑团已过赛后关闭时间，无法继续加入")

        _ensure_minimal_profile(cursor, canonical_uid)

        # 1. Join race squad club
        cursor.execute(
            """
            INSERT INTO club_memberships (id, club_id, user_id, role, status, joined_at, privacy_consent)
            VALUES (?, ?, ?, 'member', 'active', ?, 1)
            ON CONFLICT(club_id, user_id) DO UPDATE SET
                status = 'active',
                privacy_consent = 1
            """,
            (f"{club_id}_{canonical_uid}", club_id, canonical_uid, now_iso),
        )

        # 2. Auto-join primary race-day event
        primary_event_id = _get_or_ensure_primary_event(cursor, club, now_iso=now_iso)
        group_opts = build_race_group_options(
            club.get("race_category"),
            club.get("race_distances_json"),
            club.get("race_distance_km"),
        )
        pg_val = (pace_group or "").strip() or (group_opts[0] if group_opts else "🏃 完赛集结组")
        cursor.execute(
            """
            INSERT INTO club_event_participants (
                id, event_id, club_id, user_id, joined_at, status, pace_group, runner_role, checkin_note
            )
            VALUES (?, ?, ?, ?, ?, 'joined', ?, '🏃 参赛跑友', '')
            ON CONFLICT(event_id, user_id) DO UPDATE SET
                status = 'joined',
                pace_group = COALESCE(NULLIF(?, ''), club_event_participants.pace_group)
            """,
            (f"part_{int(time.time() * 1000)}_{uuid.uuid4().hex[:4]}", primary_event_id, club_id, canonical_uid, now_iso, pg_val, pace_group or ""),
        )

        # 3. Optionally sync to race_plans
        if sync_race_plan:
            race_plan_id = sync_race_squad_member_plan(
                cursor,
                club_id,
                canonical_uid,
                pg_val,
                target_time=target_time,
                create_if_missing=True,
                now_iso=now_iso,
                club_data=club,
            )

        # 4. Always record an idempotent official registration reminder notification
        r_disp = club.get("race_name") or club.get("name") or "该赛事"
        off_url = (club.get("official_url") or "").strip()
        reg_hint = f"官方报名/流程链接：{off_url}。" if off_url else "请在赛事详情查看官方报名渠道/扫码入口。"
        _insert_notification_deduped(
            cursor,
            canonical_uid,
            f"⚠️ 重要报名提醒：加入约跑团不等同官方报名【{r_disp}】",
            (
                f"您已成功加入【{r_disp}】赛事参加者团（用于跑友集结、配速组队与交流）。"
                f"请注意：加入本约跑团并不等同于完成官方赛事报名！请务必及时前往官方报名渠道完成正式报名与缴费。{reg_hint}"
            ),
            "race_squad_reg_reminder",
            f"race_squad_reg_reminder:{club_id}",
            now_iso=now_iso,
        )

        conn.commit()

    return {
        "success": True,
        "club_id": club_id,
        "club_name": club.get("name"),
        "primary_event_id": primary_event_id,
        "race_plan_id": race_plan_id,
        "joined_club": True,
        "joined_event": True,
        "synced_race_plan": bool(sync_race_plan and race_plan_id),
        "phase": phase_info["phase"],
        "registration_notice": RACE_SQUAD_REGISTRATION_NOTICE,
        "registration_status": club.get("registration_status") or "",
        "official_url": club.get("official_url") or "",
        "registration_guide": (
            (club.get("registration_guide") or "").strip()
            or build_default_registration_guide(
                race_name=club.get("race_name") or club.get("name"),
                official_url=club.get("official_url"),
                registration_status=club.get("registration_status"),
            )
        ),
        "registration_qr_url": club.get("registration_qr_url") or "",
        "registration_pay_qr_url": club.get("registration_pay_qr_url") or "",
    }


def leave_race_squad(club_id: str, user_id: str) -> Dict[str, Any]:
    """Removes a member from a race squad and cancels their primary event registration."""
    ensure_race_hub_schema()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id)
    with ls_mod.db_connect() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM club_memberships WHERE club_id = ? AND user_id = ? AND role != 'owner'",
            (club_id, canonical_uid),
        )
        cursor.execute(
            """
            UPDATE club_event_participants
            SET status = 'cancelled'
            WHERE club_id = ? AND user_id = ?
            """,
            (club_id, canonical_uid),
        )
        conn.commit()
    return {"success": True, "club_id": club_id, "is_member": False}


# ─────────────────────────────────────────────────────────────────────────────
# Pillar C: Open Group Runs (公开约跑广场)
# ─────────────────────────────────────────────────────────────────────────────

def _resolve_open_run_close_at(ev_row: Dict[str, Any]) -> Optional[str]:
    close_str = str(ev_row.get("auto_close_at") or "").strip() or str(ev_row.get("auto_archive_at") or "").strip()
    if close_str:
        return close_str
    base_date = str(ev_row.get("end_date") or ev_row.get("start_date") or "").strip()
    if not base_date and ev_row.get("meet_time"):
        base_date = str(ev_row["meet_time"]).strip()[:10]
    if base_date:
        try:
            return compute_auto_close_at(base_date, ev_row.get("end_date"))
        except ValueError:
            return None
    return None


def _is_open_run_closed(ev_row: Dict[str, Any], now_dt: Optional[datetime] = None) -> bool:
    cur_dt = get_bj_now(now_dt)
    st = str(ev_row.get("status") or "upcoming").strip().lower()
    if st in ("closed", "archived", "completed", "ended") or bool(ev_row.get("closed_at")):
        return True
    close_str = _resolve_open_run_close_at(ev_row)
    close_dt = parse_bj_datetime(close_str, end_of_day_if_date_only=True) if close_str else None
    return bool(close_dt is not None and cur_dt >= close_dt)


def create_open_group_run(creator_uid: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Creates an `open_public` group run visible on the public open-run plaza.
    Supports standalone events (`OPEN_STANDALONE_CLUB_ID`) as well as club-hosted open runs.
    """
    ensure_race_hub_schema()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(creator_uid)
    if not canonical_uid:
        raise ValueError("缺少创建人身份标识")

    title = str(data.get("title") or "").strip()
    if not title:
        raise ValueError("请输入约跑标题")

    req_club_id = str(data.get("club_id") or "").strip()
    is_standalone = not req_club_id or req_club_id == OPEN_STANDALONE_CLUB_ID
    eff_club_id = OPEN_STANDALONE_CLUB_ID if is_standalone else req_club_id

    meet_time_raw = str(data.get("meet_time") or "").strip()
    start_date_raw = str(data.get("start_date") or "").strip()
    if meet_time_raw:
        mt_dt = parse_bj_datetime(meet_time_raw)
        if mt_dt is None:
            raise ValueError(f"无效的集合时间格式: {meet_time_raw!r}")
        start_date_str = mt_dt.date().isoformat()
        meet_time_str = mt_dt.strftime("%Y-%m-%d %H:%M")
    elif start_date_raw:
        start_date_str = normalize_race_date(start_date_raw)
        start_t = normalize_race_start_time(data.get("start_time"), default="07:30")
        meet_time_str = f"{start_date_str} {start_t}"
    else:
        default_d = (get_bj_now() + timedelta(days=1)).date().isoformat()
        start_date_str = default_d
        meet_time_str = f"{default_d} 07:30"

    end_date_raw = str(data.get("end_date") or "").strip()
    end_date_str = normalize_race_date(end_date_raw) if end_date_raw else start_date_str

    raw_auto_close = str(data.get("auto_close_at") or "").strip()
    if raw_auto_close:
        parsed_close = parse_bj_datetime(raw_auto_close, end_of_day_if_date_only=True)
        if not parsed_close:
            raise ValueError(f"无效的自动关闭时间: {raw_auto_close!r}")
        auto_close_str = parsed_close.strftime("%Y-%m-%d %H:%M:%S")
    else:
        auto_close_str = compute_auto_close_at(start_date_str, end_date_str)

    now_iso = get_bj_iso()
    event_id = f"openrun_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    target_km = float(data.get("target_km") or 10.0)
    max_participants = max(0, int(data.get("max_participants") or 0))
    location = str(data.get("location") or "").strip() or "城市跑步集合点"
    location_detail = str(data.get("location_detail") or "").strip()
    city = str(data.get("city") or "").strip()
    pace_req = str(data.get("pace_requirement") or "").strip() or "全配速欢迎"
    rules = str(data.get("rules") or data.get("description") or "").strip() or "自由公开约跑，欢迎同城跑友一起安全快乐奔跑！"
    publish_to_plaza = 1 if bool(data.get("publish_to_plaza", False)) else 0

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        _ensure_minimal_profile(cursor, canonical_uid)

        if is_standalone:
            _ensure_open_standalone_club(cursor)
        else:
            cursor.execute("SELECT id, status, city FROM clubs WHERE id = ? LIMIT 1", (eff_club_id,))
            c_row = cursor.fetchone()
            if not c_row:
                raise ValueError("指定的所属跑团不存在")
            if c_row["status"] in ("paused", "locked", "closed"):
                raise ValueError("该跑团当前状态不可发布新公开约跑")
            if not city:
                city = str(c_row["city"] or "").strip()

        cursor.execute(
            """
            INSERT INTO club_events (
                id, club_id, title, event_type, start_date, end_date, target_km, rules,
                meet_time, location, location_detail, city, latitude, longitude, cover_image,
                pace_requirement, creator_id, status, max_participants, created_at,
                repeat_rule, visibility_mode, recap_note,
                is_race_primary, open_scope, publish_to_plaza, auto_archive_at, auto_close_at, closed_at
            )
            VALUES (?, ?, ?, 'group_run', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?, 'none', ?, '', 0, 'open_public', ?, ?, ?, NULL)
            """,
            (
                event_id,
                eff_club_id,
                title,
                start_date_str,
                end_date_str,
                target_km,
                rules,
                meet_time_str,
                location,
                location_detail,
                city,
                data.get("latitude"),
                data.get("longitude"),
                data.get("cover_image") or "/api/avatars/default-run.svg",
                pace_req,
                canonical_uid,
                max_participants,
                now_iso,
                data.get("visibility_mode") or "public",
                publish_to_plaza,
                auto_close_str,
                auto_close_str,
            ),
        )

        cursor.execute(
            """
            INSERT OR IGNORE INTO club_event_participants (
                id, event_id, club_id, user_id, joined_at, status, pace_group, runner_role
            )
            VALUES (?, ?, ?, ?, ?, 'joined', '🏃 有氧组', '🐰 发起人')
            """,
            (f"part_{int(time.time() * 1000)}_{uuid.uuid4().hex[:4]}", event_id, eff_club_id, canonical_uid, now_iso),
        )
        conn.commit()

    return get_open_group_run_detail(event_id, user_id=canonical_uid)


def list_open_group_runs(
    user_id: Optional[str] = None,
    city: Optional[str] = None,
    search: Optional[str] = None,
    include_closed: bool = False,
    joined_only: bool = False,
) -> List[Dict[str, Any]]:
    """
    Lists `open_public` group runs.
    - By default (`joined_only=False`), returns only runs with `publish_to_plaza = 1`.
    - When `joined_only=True`, returns active `open_public` runs joined by `user_id`
      regardless of `publish_to_plaza` (including direct-link/QR runs).
    """
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id) if user_id else None
    if joined_only and not canonical_uid:
        return []
    now_dt = get_bj_now()

    where_clauses = [
        "e.open_scope = 'open_public'",
        "(e.club_id = ? OR COALESCE(c.status, 'active') NOT IN ('closed', 'pending_publish'))",
    ]
    params: List[Any] = [OPEN_STANDALONE_CLUB_ID]

    if joined_only:
        where_clauses.append(
            "EXISTS (SELECT 1 FROM club_event_participants ep_j WHERE ep_j.event_id = e.id AND ep_j.user_id = ? AND ep_j.status = 'joined')"
        )
        params.append(canonical_uid)
    else:
        where_clauses.append("COALESCE(e.publish_to_plaza, 0) = 1")

    if not include_closed:
        where_clauses.append("COALESCE(LOWER(e.status), 'upcoming') NOT IN ('closed', 'archived', 'completed', 'ended')")

    if city and city.strip() not in ("", "全部", "all", "All"):
        ck = f"%{city.strip()}%"
        where_clauses.append(
            "(COALESCE(e.city, '') LIKE ? OR COALESCE(e.location, '') LIKE ? OR COALESCE(e.location_detail, '') LIKE ? OR (e.club_id != ? AND COALESCE(c.city, '') LIKE ?))"
        )
        params.extend([ck, ck, ck, OPEN_STANDALONE_CLUB_ID, ck])

    if search and search.strip():
        sk = f"%{search.strip()}%"
        where_clauses.append("(e.title LIKE ? OR COALESCE(e.location, '') LIKE ? OR COALESCE(e.rules, '') LIKE ? OR COALESCE(c.name, '') LIKE ?)")
        params.extend([sk, sk, sk, sk])

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT e.*,
                   c.name AS club_name,
                   c.city AS club_city,
                   c.logo_url AS club_logo,
                   c.club_type AS club_type,
                   pr.display_name AS creator_name,
                   pr.avatar_url AS creator_avatar,
                   (SELECT COUNT(*) FROM club_event_participants ep WHERE ep.event_id = e.id AND ep.status = 'joined') AS participant_count
            FROM club_events e
            LEFT JOIN clubs c ON e.club_id = c.id
            LEFT JOIN profiles pr ON e.creator_id = pr.id
            WHERE {' AND '.join(where_clauses)}
            ORDER BY CASE WHEN e.meet_time IS NOT NULL AND e.meet_time != '' THEN e.meet_time ELSE e.start_date END ASC
            """,
            tuple(params),
        )
        rows = cursor.fetchall()

        joined_ids = set()
        if canonical_uid and rows:
            eids = [str(r["id"]) for r in rows]
            ph = ",".join("?" for _ in eids)
            cursor.execute(
                f"SELECT event_id FROM club_event_participants WHERE user_id = ? AND status = 'joined' AND event_id IN ({ph})",
                tuple([canonical_uid] + eids),
            )
            joined_ids = {str(r[0]) for r in cursor.fetchall()}

        items: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            is_closed = _is_open_run_closed(d, now_dt=now_dt)
            if is_closed and not include_closed:
                continue
            d["is_closed"] = is_closed
            d["publish_to_plaza"] = bool(d.get("publish_to_plaza"))
            d["is_standalone"] = d.get("club_id") == OPEN_STANDALONE_CLUB_ID
            d["city"] = (str(d.get("city") or "").strip()) or ("" if d["is_standalone"] else str(d.get("club_city") or "").strip())
            if d["is_standalone"]:
                d["club_name"] = "公开约跑广场"
            d["creator_name"] = d.get("creator_name") or "跑友发起人"
            d["creator_avatar"] = d.get("creator_avatar") or "/api/avatars/default-avatar.svg"
            d["participant_count"] = int(d.get("participant_count") or 0)
            d["is_joined"] = str(d["id"]) in joined_ids
            d["auto_close_at"] = _resolve_open_run_close_at(d)
            items.append(d)
        return items


def get_open_group_run_detail(
    event_id: str,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Returns detailed metadata and participants for an open_public group run,
    or a clean closed payload if the run has closed/expired.
    """
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id) if user_id else None
    now_dt = get_bj_now()

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT e.*,
                   c.name AS club_name,
                   c.city AS club_city,
                   c.logo_url AS club_logo,
                   pr.display_name AS creator_name,
                   pr.avatar_url AS creator_avatar
            FROM club_events e
            LEFT JOIN clubs c ON e.club_id = c.id
            LEFT JOIN profiles pr ON e.creator_id = pr.id
            WHERE e.id = ? AND e.open_scope = 'open_public'
            LIMIT 1
            """,
            (event_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("公开约跑活动不存在或已下架")

        ev = dict(row)
        is_standalone = ev.get("club_id") == OPEN_STANDALONE_CLUB_ID
        ev["is_standalone"] = is_standalone
        ev["city"] = (str(ev.get("city") or "").strip()) or ("" if is_standalone else str(ev.get("club_city") or "").strip())
        if is_standalone:
            ev["club_name"] = "公开约跑广场"
        ev["creator_name"] = ev.get("creator_name") or "跑友发起人"
        ev["creator_avatar"] = ev.get("creator_avatar") or "/api/avatars/default-avatar.svg"
        ev["auto_close_at"] = _resolve_open_run_close_at(ev)
        ev["publish_to_plaza"] = bool(ev.get("publish_to_plaza"))

        cursor.execute(
            """
            SELECT ep.id AS participant_id, ep.user_id, ep.joined_at, ep.pace_group,
                   ep.runner_role, ep.checkin_note, COALESCE(ep.likes_count, 0) AS likes_count,
                   p.display_name, p.avatar_url
            FROM club_event_participants ep
            LEFT JOIN profiles p ON ep.user_id = p.id
            WHERE ep.event_id = ? AND ep.status = 'joined'
            ORDER BY ep.joined_at ASC
            """,
            (event_id,),
        )
        part_rows = cursor.fetchall()
        is_joined = any(canonical_uid and str(r["user_id"]) == canonical_uid for r in part_rows)
        is_closed = _is_open_run_closed(ev, now_dt=now_dt)

        if is_closed:
            return {
                "id": ev["id"],
                "club_id": ev["club_id"],
                "club_name": ev["club_name"],
                "is_standalone": is_standalone,
                "city": ev["city"],
                "title": ev["title"],
                "meet_time": ev.get("meet_time"),
                "start_date": ev.get("start_date"),
                "end_date": ev.get("end_date"),
                "location": ev.get("location"),
                "target_km": ev.get("target_km"),
                "status": "closed",
                "is_closed": True,
                "can_join": False,
                "closed_at": ev.get("closed_at") or ev.get("auto_close_at"),
                "auto_close_at": ev.get("auto_close_at"),
                "participant_count": len(part_rows),
                "is_joined": is_joined,
                "participants": [],
                "message": "该公开约跑已结束并关闭",
            }

        participants = []
        for idx, pr_row in enumerate(part_rows):
            pd = dict(pr_row)
            pd["join_order"] = idx + 1
            pd["display_name"] = pd.get("display_name") or f"跑友{idx + 1}"
            pd["pace_group"] = pd.get("pace_group") or "🏃 有氧组"
            pd["runner_role"] = pd.get("runner_role") or "🏃 跟跑团员"
            participants.append(pd)

        ev["is_closed"] = False
        ev["can_join"] = True
        ev["is_joined"] = is_joined
        ev["participant_count"] = len(participants)
        ev["participants"] = participants
        return ev


def join_open_group_run(
    event_id: str,
    user_id: str,
    pace_group: Optional[str] = None,
    runner_role: Optional[str] = None,
    checkin_note: Optional[str] = None,
) -> Dict[str, Any]:
    """Joins an active open_public group run without forcing club membership for standalone plaza runs."""
    ensure_race_hub_schema()
    close_expired_race_squads_and_open_runs()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id)
    if not canonical_uid:
        raise ValueError("缺少有效的用户ID")

    now_iso = get_bj_iso()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM club_events WHERE id = ? AND open_scope = 'open_public' LIMIT 1",
            (event_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("公开约跑活动不存在")
        ev = dict(row)
        if _is_open_run_closed(ev):
            close_expired_race_squads_and_open_runs(force=True)
            raise ValueError("该公开约跑已结束并关闭，无法继续报名")

        max_p = int(ev.get("max_participants") or 0)
        if max_p > 0:
            cursor.execute(
                "SELECT COUNT(*) FROM club_event_participants WHERE event_id = ? AND status = 'joined' AND user_id != ?",
                (event_id, canonical_uid),
            )
            cur_p = int((cursor.fetchone() or [0])[0] or 0)
            if cur_p >= max_p:
                raise ValueError(f"该公开约跑已满员（限 {max_p} 人）")

        _ensure_minimal_profile(cursor, canonical_uid)
        pg_val = (pace_group or "").strip() or "🏃 有氧组"
        role_val = (runner_role or "").strip() or "🏃 跟跑跑友"
        note_val = (checkin_note or "").strip()

        cursor.execute(
            """
            INSERT INTO club_event_participants (
                id, event_id, club_id, user_id, joined_at, status, pace_group, runner_role, checkin_note
            )
            VALUES (?, ?, ?, ?, ?, 'joined', ?, ?, ?)
            ON CONFLICT(event_id, user_id) DO UPDATE SET
                status = 'joined',
                pace_group = COALESCE(NULLIF(?, ''), club_event_participants.pace_group),
                runner_role = COALESCE(NULLIF(?, ''), club_event_participants.runner_role),
                checkin_note = CASE WHEN ? != '' THEN ? ELSE club_event_participants.checkin_note END
            """,
            (
                f"part_{int(time.time() * 1000)}_{uuid.uuid4().hex[:4]}",
                event_id,
                ev["club_id"],
                canonical_uid,
                now_iso,
                pg_val,
                role_val,
                note_val,
                pace_group or "",
                runner_role or "",
                note_val,
                note_val,
            ),
        )
        conn.commit()

    return get_open_group_run_detail(event_id, user_id=canonical_uid)


def leave_open_group_run(event_id: str, user_id: str) -> Dict[str, Any]:
    """Cancels a user's participation in an open_public group run."""
    ensure_race_hub_schema()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(user_id)
    with ls_mod.db_connect() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE club_event_participants
            SET status = 'cancelled'
            WHERE event_id = ? AND user_id = ?
            """,
            (event_id, canonical_uid),
        )
        conn.commit()
    return {"success": True, "event_id": event_id, "is_joined": False}


# ─────────────────────────────────────────────────────────────────────────────
# Global Race Calendar Queries & Admin Operations
# ─────────────────────────────────────────────────────────────────────────────

def list_global_race_calendar(
    *,
    region: Optional[str] = None,
    category: Optional[str] = None,
    month: Optional[str] = None,
    search: Optional[str] = None,
    status: Optional[str] = "active",
    include_all_statuses: bool = False,
    squad_auto_state: Optional[str] = None,
    date_changed_alert: Optional[bool] = None,
    include_draft_info: bool = False,
    limit: int = 100,
    offset: int = 0,
) -> Dict[str, Any]:
    """Queries `global_race_calendar` with region, category, month, status, draft-state, and keyword filters."""
    ensure_race_hub_schema()
    where_clauses: List[str] = []
    params: List[Any] = []

    if not include_all_statuses and status and status.strip().lower() != "all":
        where_clauses.append("g.status = ?")
        params.append(status.strip().lower())

    if region and region.strip().lower() in VALID_REGIONS:
        where_clauses.append("g.region = ?")
        params.append(region.strip().lower())

    if category and category.strip().lower() not in ("", "all", "全部"):
        where_clauses.append("g.race_category = ?")
        params.append(normalize_race_category(category))

    if month and month.strip():
        m_clean = month.strip()[:7]
        where_clauses.append("g.race_date LIKE ?")
        params.append(f"{m_clean}%")

    if squad_auto_state and squad_auto_state.strip().lower() in VALID_SQUAD_AUTO_STATES:
        where_clauses.append("g.squad_auto_state = ?")
        params.append(squad_auto_state.strip().lower())

    if date_changed_alert is not None:
        where_clauses.append("COALESCE(g.date_changed_alert, 0) = ?")
        params.append(1 if date_changed_alert else 0)

    if search and search.strip():
        sk = f"%{search.strip()}%"
        where_clauses.append(
            "(g.race_name LIKE ? OR COALESCE(g.race_name_en, '') LIKE ? OR COALESCE(g.city, '') LIKE ? OR COALESCE(g.country, '') LIKE ? OR COALESCE(g.location, '') LIKE ?)"
        )
        params.extend([sk, sk, sk, sk, sk])

    where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
    eff_limit = max(1, min(500, int(limit or 100)))
    eff_offset = max(0, int(offset or 0))

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(f"SELECT COUNT(*) FROM global_race_calendar g {where_sql}", tuple(params))
        total = int((cursor.fetchone() or [0])[0] or 0)

        cursor.execute(
            f"""
            SELECT g.*, c.status AS linked_club_status, c.name AS linked_club_name
            FROM global_race_calendar g
            LEFT JOIN clubs c ON g.linked_club_id = c.id
            {where_sql}
            ORDER BY g.race_date ASC, g.race_name ASC
            LIMIT ? OFFSET ?
            """,
            tuple(params + [eff_limit, eff_offset]),
        )
        items = []
        for r in cursor.fetchall():
            d = dict(r)
            try:
                d["distances"] = json.loads(d.get("distances_json") or "[]")
            except Exception:
                d["distances"] = []
            # Never expose pending_publish draft club IDs to non-admin public responses
            if d.get("linked_club_status") == "pending_publish":
                d["has_active_squad"] = False
                if not include_draft_info:
                    d["linked_club_id"] = None
                    d["linked_club_name"] = None
                    d["linked_club_status"] = None
            else:
                d["has_active_squad"] = bool(d.get("linked_club_id") and d.get("linked_club_status") == "active")
            d["registration_notice"] = RACE_SQUAD_REGISTRATION_NOTICE
            if not str(d.get("registration_guide") or "").strip():
                d["registration_guide"] = build_default_registration_guide(
                    race_name=d.get("race_name"),
                    official_url=d.get("official_url"),
                    registration_status=d.get("registration_status"),
                    source_summary=d.get("source_summary"),
                )
            items.append(d)

    return {"races": items, "total": total, "limit": eff_limit, "offset": eff_offset}


def get_calendar_race(race_id: str) -> Dict[str, Any]:
    """Returns a single entry from `global_race_calendar`."""
    ensure_race_hub_schema()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT g.*, c.status AS linked_club_status, c.name AS linked_club_name
            FROM global_race_calendar g
            LEFT JOIN clubs c ON g.linked_club_id = c.id
            WHERE g.id = ?
            LIMIT 1
            """,
            (race_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事日历条目不存在")
        d = dict(row)
        try:
            d["distances"] = json.loads(d.get("distances_json") or "[]")
        except Exception:
            d["distances"] = []
        d["registration_notice"] = RACE_SQUAD_REGISTRATION_NOTICE
        if not str(d.get("registration_guide") or "").strip():
            d["registration_guide"] = build_default_registration_guide(
                race_name=d.get("race_name"),
                official_url=d.get("official_url"),
                registration_status=d.get("registration_status"),
                source_summary=d.get("source_summary"),
            )
        return d


def _sync_linked_race_squad_from_calendar(
    cursor,
    *,
    linked_club_id: Optional[str],
    race_date: str,
    race_end_date: Optional[str],
    race_start_time: Optional[str],
    location: Optional[str] = None,
    now_iso: Optional[str] = None,
) -> None:
    """Propagates updated calendar race date/time/location/auto_close_at to its linked squad and primary event."""
    cid = str(linked_club_id or "").strip()
    if not cid:
        return
    eff_time = normalize_race_start_time(race_start_time, default="07:00")
    auto_close = compute_auto_close_at(race_date, race_end_date)
    if location is not None and str(location).strip():
        loc_val = str(location).strip()
        cursor.execute(
            """
            UPDATE clubs
            SET race_date = ?, race_end_date = ?, race_start_time = ?,
                race_location = ?, auto_close_at = ?
            WHERE id = ?
            """,
            (race_date, race_end_date, eff_time, loc_val, auto_close, cid),
        )
        cursor.execute(
            """
            UPDATE club_events
            SET start_date = ?, end_date = ?, meet_time = ?,
                location = ?, auto_archive_at = ?, auto_close_at = ?
            WHERE club_id = ? AND is_race_primary = 1
            """,
            (race_date, race_end_date or race_date, f"{race_date} {eff_time}", loc_val, auto_close, auto_close, cid),
        )
    else:
        cursor.execute(
            """
            UPDATE clubs
            SET race_date = ?, race_end_date = ?, race_start_time = ?,
                auto_close_at = ?
            WHERE id = ?
            """,
            (race_date, race_end_date, eff_time, auto_close, cid),
        )
        cursor.execute(
            """
            UPDATE club_events
            SET start_date = ?, end_date = ?, meet_time = ?,
                auto_archive_at = ?, auto_close_at = ?
            WHERE club_id = ? AND is_race_primary = 1
            """,
            (race_date, race_end_date or race_date, f"{race_date} {eff_time}", auto_close, auto_close, cid),
        )


def upsert_calendar_race(
    race_data: Dict[str, Any],
    cursor=None,
    now_iso: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Inserts or updates a `global_race_calendar` entry deduplicated by `canonical_key`.
    If an existing entry with a `linked_club_id` shifts `race_date`, sets `date_changed_alert=1`.
    """
    own_conn = cursor is None
    if own_conn:
        ensure_race_hub_schema()
        conn = ls_mod.db_connect()
        conn.row_factory = ls_mod.sqlite3.Row
        cur = conn.cursor()
    else:
        conn = None
        cur = cursor

    try:
        race_name = str(race_data.get("race_name") or "").strip()
        if not race_name:
            raise ValueError("race_name 不能为空")
        race_date = normalize_race_date(race_data.get("race_date"))
        end_raw = str(race_data.get("race_end_date") or "").strip()
        race_end_date = normalize_race_date(end_raw) if end_raw else None
        race_start_time = normalize_race_start_time(race_data.get("race_start_time"), default="07:00")
        distance_km = float(race_data["distance_km"]) if race_data.get("distance_km") else None
        race_category = normalize_race_category(race_data.get("race_category"), distance_km=distance_km)
        if not distance_km:
            distance_km = _CATEGORY_DEFAULT_KM[race_category]
        region = _normalize_region(race_data.get("region"), race_data.get("country"))
        distances_json = _normalize_distances_json(race_data.get("distances") or race_data.get("distances_json"), distance_km, race_category)
        status = str(race_data.get("status") or "active").strip().lower()
        if status not in VALID_CALENDAR_STATUSES:
            status = "active"
        c_key = build_canonical_race_key(race_name, race_date)
        ts = now_iso or get_bj_iso()

        # Match either by explicit existing id, canonical_key, or same normalized name within same year (for date changes)
        existing_row = None
        if race_data.get("id"):
            cur.execute("SELECT * FROM global_race_calendar WHERE id = ? LIMIT 1", (race_data["id"],))
            existing_row = cur.fetchone()
        if not existing_row:
            cur.execute("SELECT * FROM global_race_calendar WHERE canonical_key = ? LIMIT 1", (c_key,))
            existing_row = cur.fetchone()
        if not existing_row:
            year_prefix = race_date[:4]
            clean_target = re.sub(r"[\s\-_·•・,，.。()（）\[\]【】]+", "", race_name.lower())
            cur.execute("SELECT * FROM global_race_calendar WHERE SUBSTR(race_date, 1, 4) = ?", (year_prefix,))
            for cand in cur.fetchall():
                cand_clean = re.sub(r"[\s\-_·•・,，.。()（）\[\]【】]+", "", str(cand["race_name"] or "").lower())
                if cand_clean == clean_target:
                    existing_row = cand
                    break

        if not existing_row:
            cal_id = race_data.get("id") or f"cal_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
            eff_cal_logo = resolve_race_logo_url(
                race_name,
                calendar_race_id=cal_id,
                race_category=race_category,
                official_url=race_data.get("official_url"),
                explicit_logo_url=race_data.get("logo_url"),
            )
            cur.execute(
                """
                INSERT INTO global_race_calendar (
                    id, canonical_key, race_name, race_name_en, race_category,
                    country, region, city, location, race_date, race_end_date,
                    race_start_time, distance_km, distances_json, elevation_gain_m,
                    race_level, registration_status, official_url, registration_guide,
                    registration_qr_url, registration_pay_qr_url, logo_url, source_summary,
                    description, status, linked_club_id, squad_auto_state,
                    date_changed_alert, last_verified_at, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'none', 0, ?, ?, ?)
                """,
                (
                    cal_id,
                    c_key,
                    race_name,
                    race_data.get("race_name_en"),
                    race_category,
                    race_data.get("country") or ("中国" if region == "china" else ""),
                    region,
                    race_data.get("city"),
                    race_data.get("location"),
                    race_date,
                    race_end_date,
                    race_start_time,
                    distance_km,
                    distances_json,
                    race_data.get("elevation_gain_m"),
                    race_data.get("race_level"),
                    race_data.get("registration_status"),
                    race_data.get("official_url"),
                    race_data.get("registration_guide"),
                    race_data.get("registration_qr_url"),
                    race_data.get("registration_pay_qr_url"),
                    eff_cal_logo,
                    race_data.get("source_summary"),
                    race_data.get("description"),
                    status,
                    ts,
                    ts,
                    ts,
                ),
            )
            if own_conn and conn is not None:
                conn.commit()
            return {"action": "added", "id": cal_id, "date_changed": False, "linked_club_id": None}

        ex = dict(existing_row)
        cal_id = str(ex["id"])
        date_changed = (ex.get("race_date") != race_date) or (status in ("postponed", "cancelled") and ex.get("status") != status)
        date_alert = 1 if (date_changed and ex.get("linked_club_id")) else int(ex.get("date_changed_alert") or 0)

        # Prevent canonical_key collision if another record already owns c_key
        eff_key = c_key
        if c_key != ex.get("canonical_key"):
            cur.execute("SELECT id FROM global_race_calendar WHERE canonical_key = ? AND id != ? LIMIT 1", (c_key, cal_id))
            if cur.fetchone():
                eff_key = ex.get("canonical_key")

        cur.execute(
            """
            UPDATE global_race_calendar
            SET canonical_key = ?,
                race_name_en = COALESCE(NULLIF(?, ''), race_name_en),
                race_category = ?,
                country = COALESCE(NULLIF(?, ''), country),
                region = ?,
                city = COALESCE(NULLIF(?, ''), city),
                location = COALESCE(NULLIF(?, ''), location),
                race_date = ?,
                race_end_date = COALESCE(?, race_end_date),
                race_start_time = COALESCE(NULLIF(?, ''), race_start_time),
                distance_km = COALESCE(?, distance_km),
                distances_json = COALESCE(?, distances_json),
                elevation_gain_m = COALESCE(?, elevation_gain_m),
                race_level = COALESCE(NULLIF(?, ''), race_level),
                registration_status = COALESCE(NULLIF(?, ''), registration_status),
                official_url = COALESCE(NULLIF(?, ''), official_url),
                registration_guide = COALESCE(NULLIF(?, ''), registration_guide),
                registration_qr_url = COALESCE(NULLIF(?, ''), registration_qr_url),
                registration_pay_qr_url = COALESCE(NULLIF(?, ''), registration_pay_qr_url),
                logo_url = COALESCE(NULLIF(?, ''), logo_url),
                source_summary = COALESCE(NULLIF(?, ''), source_summary),
                description = COALESCE(NULLIF(?, ''), description),
                status = ?,
                date_changed_alert = ?,
                last_verified_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                eff_key,
                race_data.get("race_name_en"),
                race_category,
                race_data.get("country"),
                region,
                race_data.get("city"),
                race_data.get("location"),
                race_date,
                race_end_date,
                race_start_time,
                distance_km,
                distances_json,
                race_data.get("elevation_gain_m"),
                race_data.get("race_level"),
                race_data.get("registration_status"),
                race_data.get("official_url"),
                race_data.get("registration_guide"),
                race_data.get("registration_qr_url"),
                race_data.get("registration_pay_qr_url"),
                race_data.get("logo_url"),
                race_data.get("source_summary"),
                race_data.get("description"),
                status,
                date_alert,
                ts,
                ts,
                cal_id,
            ),
        )
        if date_changed and ex.get("linked_club_id"):
            for admin_uid in _get_super_admin_notify_uids(cur):
                _insert_notification_deduped(
                    cur,
                    admin_uid,
                    f"⚠️ 赛事日期/状态变更提醒：{ex['race_name']}",
                    f"赛事日历监测到【{ex['race_name']}】日期/状态变更（{ex.get('race_date')} -> {race_date}, 状态={status}），已关联跑团 {ex['linked_club_id']} 请及时核查。",
                    "race_date_changed_alert",
                    f"cal_date_chg:{cal_id}:{race_date}:{status}",
                    now_iso=ts,
                )
        if ex.get("linked_club_id"):
            schedule_or_loc_changed = (
                date_changed
                or (ex.get("race_end_date") != race_end_date)
                or (race_start_time and ex.get("race_start_time") != race_start_time)
                or (race_data.get("location") and ex.get("location") != race_data.get("location"))
            )
            if schedule_or_loc_changed:
                _sync_linked_race_squad_from_calendar(
                    cur,
                    linked_club_id=ex.get("linked_club_id"),
                    race_date=race_date,
                    race_end_date=race_end_date,
                    race_start_time=race_start_time or ex.get("race_start_time"),
                    location=race_data.get("location"),
                    now_iso=ts,
                )
        if own_conn and conn is not None:
            conn.commit()
        return {
            "action": "updated",
            "id": cal_id,
            "date_changed": date_changed,
            "linked_club_id": ex.get("linked_club_id"),
        }
    finally:
        if own_conn and conn is not None:
            conn.close()


def update_calendar_race(race_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Super Admin update/reschedule for an existing `global_race_calendar` entry by `id`.
    Recomputes `canonical_key` safely and updates `date_changed_alert` when dates shift.
    """
    ensure_race_hub_schema()
    now_iso = get_bj_iso()

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM global_race_calendar WHERE id = ? LIMIT 1", (race_id,))
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事日历条目不存在")
        ex = dict(row)

        new_name = str(data.get("race_name") if data.get("race_name") is not None else ex["race_name"]).strip()
        if not new_name:
            raise ValueError("赛事名称不能为空")
        new_date = normalize_race_date(data["race_date"]) if data.get("race_date") is not None else ex["race_date"]

        if "race_end_date" in data:
            raw_end = str(data.get("race_end_date") or "").strip()
            new_end_date = normalize_race_date(raw_end) if raw_end else None
        else:
            new_end_date = ex.get("race_end_date")

        new_time = (
            normalize_race_start_time(data["race_start_time"], default="07:00")
            if data.get("race_start_time") is not None
            else (ex.get("race_start_time") or "07:00")
        )
        new_dist = float(data["distance_km"]) if data.get("distance_km") is not None else ex.get("distance_km")
        new_cat = (
            normalize_race_category(data["race_category"], distance_km=new_dist)
            if data.get("race_category") is not None
            else ex["race_category"]
        )
        new_country = data["country"] if "country" in data else ex.get("country")
        new_region = (
            _normalize_region(data.get("region"), new_country)
            if ("region" in data or "country" in data)
            else ex["region"]
        )
        new_distances_json = (
            _normalize_distances_json(
                data.get("distances") if "distances" in data else data.get("distances_json"),
                new_dist,
                new_cat,
            )
            if ("distances" in data or "distances_json" in data)
            else ex.get("distances_json")
        )

        new_status = str(data.get("status") if data.get("status") is not None else (ex.get("status") or "active")).strip().lower()
        if new_status not in VALID_CALENDAR_STATUSES:
            raise ValueError("无效的日历赛事状态")

        new_auto_state = str(
            data.get("squad_auto_state") if data.get("squad_auto_state") is not None else (ex.get("squad_auto_state") or "none")
        ).strip().lower()
        if new_auto_state not in VALID_SQUAD_AUTO_STATES:
            raise ValueError("无效的自动建团状态")

        new_c_key = build_canonical_race_key(new_name, new_date)
        if new_c_key != ex.get("canonical_key"):
            cursor.execute(
                "SELECT id FROM global_race_calendar WHERE canonical_key = ? AND id != ? LIMIT 1",
                (new_c_key, race_id),
            )
            if cursor.fetchone():
                raise ValueError(f"已存在相同赛事与日期的日历条目：【{new_name}】({new_date})")

        date_changed = (ex.get("race_date") != new_date) or (new_status in ("postponed", "cancelled") and ex.get("status") != new_status)
        if "date_changed_alert" in data and data["date_changed_alert"] is not None:
            new_alert = 1 if bool(data["date_changed_alert"]) else 0
        elif date_changed and ex.get("linked_club_id"):
            new_alert = 1
        else:
            new_alert = int(ex.get("date_changed_alert") or 0)

        cursor.execute(
            """
            UPDATE global_race_calendar
            SET canonical_key = ?,
                race_name = ?,
                race_name_en = ?,
                race_category = ?,
                country = ?,
                region = ?,
                city = ?,
                location = ?,
                race_date = ?,
                race_end_date = ?,
                race_start_time = ?,
                distance_km = ?,
                distances_json = ?,
                elevation_gain_m = ?,
                race_level = ?,
                registration_status = ?,
                official_url = ?,
                registration_guide = ?,
                registration_qr_url = ?,
                registration_pay_qr_url = ?,
                source_summary = ?,
                description = ?,
                status = ?,
                squad_auto_state = ?,
                date_changed_alert = ?,
                last_verified_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                new_c_key,
                new_name,
                data.get("race_name_en") if "race_name_en" in data else ex.get("race_name_en"),
                new_cat,
                new_country,
                new_region,
                data.get("city") if "city" in data else ex.get("city"),
                data.get("location") if "location" in data else ex.get("location"),
                new_date,
                new_end_date,
                new_time,
                new_dist,
                new_distances_json,
                data.get("elevation_gain_m") if "elevation_gain_m" in data else ex.get("elevation_gain_m"),
                data.get("race_level") if "race_level" in data else ex.get("race_level"),
                data.get("registration_status") if "registration_status" in data else ex.get("registration_status"),
                data.get("official_url") if "official_url" in data else ex.get("official_url"),
                data.get("registration_guide") if "registration_guide" in data else ex.get("registration_guide"),
                data.get("registration_qr_url") if "registration_qr_url" in data else ex.get("registration_qr_url"),
                data.get("registration_pay_qr_url") if "registration_pay_qr_url" in data else ex.get("registration_pay_qr_url"),
                data.get("source_summary") if "source_summary" in data else ex.get("source_summary"),
                data.get("description") if "description" in data else ex.get("description"),
                new_status,
                new_auto_state,
                new_alert,
                now_iso,
                now_iso,
                race_id,
            ),
        )
        new_loc = data.get("location") if "location" in data else ex.get("location")
        if ex.get("linked_club_id") and (
            date_changed
            or (ex.get("race_end_date") != new_end_date)
            or (ex.get("race_start_time") != new_time)
            or (ex.get("location") != new_loc)
        ):
            _sync_linked_race_squad_from_calendar(
                cursor,
                linked_club_id=ex.get("linked_club_id"),
                race_date=new_date,
                race_end_date=new_end_date,
                race_start_time=new_time,
                location=new_loc,
                now_iso=now_iso,
            )
        conn.commit()

    return get_calendar_race(race_id)


def create_squad_from_calendar_race(
    calendar_race_id: str,
    publish: bool = False,
    admin_uid: Optional[str] = None,
) -> Dict[str, Any]:
    """Creates or publishes a race_squad from a `global_race_calendar` entry."""
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM global_race_calendar WHERE id = ? LIMIT 1", (calendar_race_id,))
        row = cursor.fetchone()
        if not row:
            raise ValueError("赛事日历条目不存在")
        cal = dict(row)

        if cal.get("linked_club_id"):
            cursor.execute("SELECT * FROM clubs WHERE id = ? LIMIT 1", (cal["linked_club_id"],))
            existing_club = cursor.fetchone()
            if existing_club:
                ex_d = dict(existing_club)
                if publish and ex_d.get("status") == "pending_publish":
                    conn.commit()
                    return publish_race_squad(ex_d["id"], admin_uid=admin_uid)
                if ex_d.get("status") == "active" and cal.get("squad_auto_state") != "published":
                    cursor.execute(
                        "UPDATE global_race_calendar SET squad_auto_state = 'published', updated_at = ? WHERE id = ?",
                        (now_iso, calendar_race_id),
                    )
                    conn.commit()
                return _enrich_race_squad_row(cursor, ex_d)

        existing_dup = _find_unclosed_race_squad(cursor, cal["race_name"], cal["race_date"])
        if existing_dup:
            cid = str(existing_dup["id"])
            new_state = "published" if existing_dup.get("status") == "active" else "draft_created"
            cursor.execute(
                "UPDATE global_race_calendar SET linked_club_id = ?, squad_auto_state = ?, updated_at = ? WHERE id = ?",
                (cid, new_state, now_iso, calendar_race_id),
            )
            cursor.execute("UPDATE clubs SET calendar_race_id = COALESCE(calendar_race_id, ?) WHERE id = ?", (calendar_race_id, cid))
            conn.commit()
            if publish and existing_dup.get("status") == "pending_publish":
                return publish_race_squad(cid, admin_uid=admin_uid)
            return _enrich_race_squad_row(cursor, existing_dup)

        squad = _create_race_squad_in_conn(
            cursor,
            race_name=cal["race_name"],
            race_date=cal["race_date"],
            race_end_date=cal.get("race_end_date"),
            race_start_time=cal.get("race_start_time") or "07:00",
            race_category=cal.get("race_category"),
            race_distance_km=cal.get("distance_km"),
            distances=cal.get("distances_json"),
            race_city=cal.get("city") or "",
            race_location=cal.get("location") or "",
            description=cal.get("description") or "",
            logo_url=cal.get("logo_url"),
            owner_id=admin_uid,
            status="active" if publish else "pending_publish",
            calendar_race_id=calendar_race_id,
            now_iso=now_iso,
        )
        conn.commit()
        return _enrich_race_squad_row(cursor, squad)


def ignore_calendar_race(calendar_race_id: str) -> Dict[str, Any]:
    """Marks a calendar race as `squad_auto_state='ignored'` so auto-draft generation skips it."""
    ensure_race_hub_schema()
    now_iso = get_bj_iso()
    with ls_mod.db_connect() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE global_race_calendar SET squad_auto_state = 'ignored', updated_at = ? WHERE id = ?",
            (now_iso, calendar_race_id),
        )
        if cursor.rowcount == 0:
            raise ValueError("赛事日历条目不存在")
        conn.commit()
    return {"success": True, "id": calendar_race_id, "squad_auto_state": "ignored"}


def open_upcoming_race_squads(
    days: int = 90,
    calendar_race_ids: Optional[List[str]] = None,
    publish: bool = True,
    include_ignored: bool = False,
    admin_uid: Optional[str] = None,
    now_bj: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Super Admin batch one-click helper: opens/publishes race squads for all upcoming
    calendar races within `days` days (default 90 / 3 months) or an explicit list of
    `calendar_race_ids`. Skips already-published active squads idempotently.
    """
    ensure_race_hub_schema()
    now_dt = get_bj_now(now_bj)
    today_str = now_dt.date().isoformat()
    horizon_str = (now_dt.date() + timedelta(days=max(1, int(days or 90)))).isoformat()

    target_ids: List[str] = []
    opened_squads: List[Dict[str, Any]] = []
    already_published_count = 0
    errors: List[Dict[str, str]] = []

    if calendar_race_ids:
        seen = set()
        for cid in calendar_race_ids:
            clean = str(cid or "").strip()
            if clean and clean not in seen:
                seen.add(clean)
                target_ids.append(clean)
    else:
        with ls_mod.db_connect() as conn:
            conn.row_factory = ls_mod.sqlite3.Row
            cursor = conn.cursor()
            ignored_clause = "" if include_ignored else "AND COALESCE(g.squad_auto_state, 'none') != 'ignored'"
            cursor.execute(
                f"""
                SELECT g.id, g.squad_auto_state, c.status AS linked_status
                FROM global_race_calendar g
                LEFT JOIN clubs c ON g.linked_club_id = c.id
                WHERE g.status = 'active'
                  AND COALESCE(NULLIF(g.race_end_date, ''), g.race_date) >= ?
                  AND g.race_date <= ?
                  {ignored_clause}
                ORDER BY g.race_date ASC, g.race_name ASC
                """,
                (today_str, horizon_str),
            )
            for r in cursor.fetchall():
                if r["squad_auto_state"] == "published" and r["linked_status"] == "active":
                    already_published_count += 1
                    continue
                target_ids.append(str(r["id"]))

    for cal_id in target_ids:
        try:
            with ls_mod.db_connect() as conn:
                conn.row_factory = ls_mod.sqlite3.Row
                row = conn.execute(
                    """
                    SELECT g.squad_auto_state, c.status AS linked_status
                    FROM global_race_calendar g
                    LEFT JOIN clubs c ON g.linked_club_id = c.id
                    WHERE g.id = ?
                    LIMIT 1
                    """,
                    (cal_id,),
                ).fetchone()
            if row and row["squad_auto_state"] == "published" and row["linked_status"] == "active":
                already_published_count += 1
                continue

            sq = create_squad_from_calendar_race(cal_id, publish=publish, admin_uid=admin_uid)
            opened_squads.append(sq)
        except Exception as exc:
            errors.append({"calendar_race_id": cal_id, "error": str(exc)})

    return {
        "success": True,
        "window_days": int(days or 90),
        "horizon_end_date": horizon_str,
        "opened_count": len(opened_squads),
        "already_published_count": already_published_count,
        "errors": errors,
        "squads": opened_squads,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Pillar C: User Race Squad Requests (申请建团)
# ─────────────────────────────────────────────────────────────────────────────

def submit_race_squad_request(requester_uid: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Submits a user request to create an official race squad for an unlisted race.
    Prevents duplicate requests when an unclosed race squad already exists or when
    the same user already has a pending request for the same (race_name, race_date).
    """
    ensure_race_hub_schema()
    canonical_uid = ls_mod.LocalStore.resolve_user_id(requester_uid)
    if not canonical_uid:
        raise ValueError("缺少申请人身份标识")

    race_name = str(data.get("race_name") or "").strip()
    if not race_name:
        raise ValueError("请填写赛事名称")
    race_date = normalize_race_date(data.get("race_date"))
    race_start_time = normalize_race_start_time(data.get("race_start_time"), default="07:00")
    race_city = str(data.get("race_city") or "").strip()
    dist_km = float(data["race_distance_km"]) if data.get("race_distance_km") else None
    race_category = normalize_race_category(data.get("race_category"), distance_km=dist_km)
    if not dist_km:
        dist_km = _CATEGORY_DEFAULT_KM[race_category]
    description = str(data.get("description") or "").strip()

    now_iso = get_bj_iso()
    req_id = f"rreq_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        _ensure_minimal_profile(cursor, canonical_uid)

        # Duplicate check 1: an unclosed race squad already exists
        existing_squad = _find_unclosed_race_squad(cursor, race_name, race_date)
        if existing_squad:
            if existing_squad.get("status") == "active":
                raise ValueError(f"赛事跑团【{existing_squad['name']}】已开放集结，您可以直接加入！")
            raise ValueError(f"赛事【{race_name}】({race_date}) 已有建团计划待发布，请留意上线通知")

        # Duplicate check 2: same requester already has a pending request for (race_name, race_date)
        cursor.execute(
            """
            SELECT id FROM race_squad_requests
            WHERE requester_uid = ?
              AND LOWER(TRIM(race_name)) = ?
              AND SUBSTR(race_date, 1, 10) = ?
              AND status = 'pending'
            LIMIT 1
            """,
            (canonical_uid, race_name.lower(), race_date),
        )
        if cursor.fetchone():
            raise ValueError(f"您已提交过【{race_name}】({race_date}) 的建团申请，请勿重复提交")

        cursor.execute(
            """
            INSERT INTO race_squad_requests (
                id, requester_uid, race_name, race_date, race_start_time, race_city,
                race_category, race_distance_km, description, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
            """,
            (
                req_id,
                canonical_uid,
                race_name,
                race_date,
                race_start_time,
                race_city,
                race_category,
                dist_km,
                description,
                now_iso,
            ),
        )
        conn.commit()
        cursor.execute("SELECT * FROM race_squad_requests WHERE id = ?", (req_id,))
        return dict(cursor.fetchone())


def list_race_squad_requests(
    status: Optional[str] = None,
    requester_uid: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Lists user race-squad creation requests with requester display names."""
    ensure_race_hub_schema()
    where_clauses: List[str] = []
    params: List[Any] = []
    if status and status.strip().lower() not in ("", "all"):
        where_clauses.append("r.status = ?")
        params.append(status.strip().lower())
    if requester_uid:
        canon_uid = ls_mod.LocalStore.resolve_user_id(requester_uid)
        where_clauses.append("r.requester_uid = ?")
        params.append(canon_uid)

    where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT r.*, p.display_name AS requester_name, p.avatar_url AS requester_avatar
            FROM race_squad_requests r
            LEFT JOIN profiles p ON r.requester_uid = p.id
            {where_sql}
            ORDER BY r.created_at DESC
            """,
            tuple(params),
        )
        return [dict(r) for r in cursor.fetchall()]


def review_race_squad_request(
    request_id: str,
    action: str,
    admin_uid: Optional[str] = None,
    admin_note: Optional[str] = None,
    override_data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Reviews a pending race-squad request.
    - On 'approve': creates (or links existing unclosed) active `race_squad` club + primary
      event, marks all matching pending requests for (race_name, race_date) as approved,
      and notifies every matching requester.
    - On 'reject': marks the request rejected with optional admin_note.
    """
    ensure_race_hub_schema()
    norm_action = str(action or "").strip().lower()
    if norm_action in ("approve", "approved"):
        is_approve = True
    elif norm_action in ("reject", "rejected"):
        is_approve = False
    else:
        raise ValueError("无效的审核操作（仅支持 approve 或 reject）")

    now_iso = get_bj_iso()
    ovr = override_data or {}

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM race_squad_requests WHERE id = ? LIMIT 1", (request_id,))
        req_row = cursor.fetchone()
        if not req_row:
            raise ValueError("建团申请记录不存在")
        req = dict(req_row)
        if req.get("status") != "pending":
            raise ValueError("该建团申请已处理，无法重复审核")

        if not is_approve:
            cursor.execute(
                """
                UPDATE race_squad_requests
                SET status = 'rejected', admin_note = ?, reviewed_at = ?
                WHERE id = ?
                """,
                (admin_note or "", now_iso, request_id),
            )
            _insert_notification_deduped(
                cursor,
                req["requester_uid"],
                f"赛事跑团申请未通过：{req['race_name']}",
                f"您申请建立的【{req['race_name']}】({req['race_date']}) 暂未通过审核。{('备注：' + admin_note) if admin_note else ''}",
                "race_squad_request_rejected",
                f"race_req_rejected:{request_id}",
                now_iso=now_iso,
            )
            conn.commit()
            return {
                "success": True,
                "request_id": request_id,
                "status": "rejected",
                "admin_note": admin_note or "",
            }

        eff_name = str(ovr.get("race_name") or req["race_name"]).strip()
        eff_date = normalize_race_date(ovr.get("race_date") or req["race_date"])
        eff_time = normalize_race_start_time(ovr.get("race_start_time") or req.get("race_start_time"), default="07:00")
        eff_city = str(ovr.get("race_city") or req.get("race_city") or "").strip()
        eff_dist = float(ovr.get("race_distance_km") or req.get("race_distance_km") or 0) or None
        eff_cat = normalize_race_category(ovr.get("race_category") or req.get("race_category"), distance_km=eff_dist)
        eff_desc = str(ovr.get("description") or req.get("description") or "").strip()
        eff_loc = str(ovr.get("race_location") or eff_city or "赛事起点").strip()

        # Check matching calendar entry
        c_key = build_canonical_race_key(eff_name, eff_date)
        cursor.execute(
            "SELECT id FROM global_race_calendar WHERE canonical_key = ? LIMIT 1",
            (c_key,),
        )
        cal_row = cursor.fetchone()
        cal_id = str(cal_row["id"]) if cal_row else None

        existing_squad = _find_unclosed_race_squad(cursor, eff_name, eff_date)
        if existing_squad:
            club_id = str(existing_squad["id"])
            if existing_squad.get("status") == "pending_publish":
                cursor.execute("UPDATE clubs SET status = 'active' WHERE id = ?", (club_id,))
            _get_or_ensure_primary_event(cursor, existing_squad, now_iso=now_iso)
            if cal_id:
                cursor.execute(
                    "UPDATE global_race_calendar SET linked_club_id = ?, squad_auto_state = 'published', updated_at = ? WHERE id = ?",
                    (club_id, now_iso, cal_id),
                )
            cursor.execute("SELECT * FROM clubs WHERE id = ?", (club_id,))
            squad = _enrich_race_squad_row(cursor, dict(cursor.fetchone()))
        else:
            if not cal_id:
                cal_upsert = upsert_calendar_race(
                    {
                        "race_name": eff_name,
                        "race_date": eff_date,
                        "race_start_time": eff_time,
                        "race_category": eff_cat,
                        "distance_km": eff_dist or _CATEGORY_DEFAULT_KM[eff_cat],
                        "city": eff_city,
                        "location": eff_loc,
                        "region": "china",
                        "description": eff_desc,
                        "source_summary": "跑友申请审核通过收录",
                    },
                    cursor=cursor,
                    now_iso=now_iso,
                )
                cal_id = cal_upsert["id"]

            squad = _create_race_squad_in_conn(
                cursor,
                race_name=eff_name,
                race_date=eff_date,
                race_start_time=eff_time,
                race_category=eff_cat,
                race_distance_km=eff_dist,
                race_city=eff_city,
                race_location=eff_loc,
                description=eff_desc,
                owner_id=admin_uid,
                status="active",
                calendar_race_id=cal_id,
                now_iso=now_iso,
            )
            club_id = squad["id"]

        # Approve all matching pending requests for the same (race_name, race_date)
        orig_name_lower = str(req["race_name"]).strip().lower()
        orig_date = normalize_race_date(req["race_date"])
        cursor.execute(
            """
            SELECT id, requester_uid FROM race_squad_requests
            WHERE status = 'pending'
              AND (
                  id = ?
                  OR (LOWER(TRIM(race_name)) = ? AND SUBSTR(race_date, 1, 10) = ?)
                  OR (LOWER(TRIM(race_name)) = ? AND SUBSTR(race_date, 1, 10) = ?)
              )
            """,
            (request_id, orig_name_lower, orig_date, eff_name.lower(), eff_date),
        )
        matched_rows = cursor.fetchall()
        matched_ids = [str(r["id"]) for r in matched_rows]
        matched_uids = sorted({str(r["requester_uid"]) for r in matched_rows if r["requester_uid"]})

        if matched_ids:
            ph = ",".join("?" for _ in matched_ids)
            cursor.execute(
                f"""
                UPDATE race_squad_requests
                SET status = 'approved',
                    approved_club_id = ?,
                    admin_note = ?,
                    reviewed_at = ?
                WHERE id IN ({ph})
                """,
                tuple([club_id, admin_note or "", now_iso] + matched_ids),
            )

        notified_uids: List[str] = []
        for r_uid in matched_uids:
            sent = _insert_notification_deduped(
                cursor,
                r_uid,
                f"🎉 赛事跑团已上线：【{eff_name}】",
                f"您申请的【{eff_name}】({eff_date}) 赛事跑团已审核通过并正式开放！点击即可一键加入赛前集结。",
                "race_squad_request_approved",
                f"race_squad_approved:{club_id}",
                now_iso=now_iso,
            )
            if sent:
                notified_uids.append(r_uid)

        conn.commit()

    return {
        "success": True,
        "request_id": request_id,
        "status": "approved",
        "approved_request_ids": matched_ids,
        "notified_uids": notified_uids,
        "club": squad,
    }
