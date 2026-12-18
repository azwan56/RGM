<template>
  <view class="pt-page" :class="themeClass">
    <!-- Hero Balance Card -->
    <view class="pt-hero rgm-card">
      <view class="pt-hero-top">
        <view>
          <text class="pt-hero-eyebrow">✨ 万跑积分账户</text>
          <view class="pt-hero-main-row">
            <text class="pt-hero-num">{{ meData.lifetime_points ?? 0 }}</text>
            <text class="pt-hero-unit">累计总积分</text>
          </view>
        </view>
        <button
          class="pt-sync-btn"
          :disabled="recalculating"
          @tap="handleRecalculate"
        >
          {{ recalculating ? '同步中...' : '🔄 重算同步' }}
        </button>
      </view>

      <view class="pt-stats-grid">
        <view class="pt-stat-cell">
          <text class="pt-stat-val">{{ meData.available_points ?? 0 }}</text>
          <text class="pt-stat-lbl">可用积分</text>
        </view>
        <view class="pt-stat-cell">
          <text class="pt-stat-val">{{ meData.month_points ?? 0 }}</text>
          <text class="pt-stat-lbl">本月新增</text>
        </view>
        <view class="pt-stat-cell">
          <text class="pt-stat-val">{{ meData.year_points ?? 0 }}</text>
          <text class="pt-stat-lbl">本年累计</text>
        </view>
      </view>

      <!-- Source Breakdown Chips -->
      <view class="pt-breakdown-row">
        <view v-for="item in breakdownChips" :key="item.key" class="pt-breakdown-chip">
          <text class="pt-bd-label">{{ item.label }}</text>
          <text class="pt-bd-val">+{{ item.points }}</text>
        </view>
      </view>
      <text v-if="meData.points_start_date" class="pt-since-note">
        自 {{ meData.points_start_date }} 起自动统计并同步 Garmin / 跑步记录
      </text>
    </view>

    <!-- Collapsible 6-Rule Card -->
    <view class="pt-rules-card rgm-card">
      <view class="pt-rules-header" @tap="rulesExpanded = !rulesExpanded">
        <view class="pt-rules-title-wrap">
          <text class="pt-rules-title">📖 万跑积分规则说明（{{ rulesList.length || 6 }}条）</text>
          <text class="pt-rules-sub" v-if="!rulesExpanded">点击展开查看四舍五入、越野爬升、赛事双倍与绑表规则</text>
        </view>
        <text class="pt-rules-arrow">{{ rulesExpanded ? '▴ 收起' : '▾ 展开' }}</text>
      </view>

      <view v-if="rulesExpanded" class="pt-rules-body">
        <text v-if="rulesData.rounding_desc" class="pt-rules-rounding">
          ⚖️ {{ rulesData.rounding_desc }}
        </text>
        <view v-for="(r, idx) in rulesList" :key="r.id || idx" class="pt-rule-item">
          <view class="pt-rule-head">
            <text class="pt-rule-name">{{ idx + 1 }}. {{ r.title }}</text>
            <text class="pt-rule-badge">{{ r.points_label }}</text>
          </view>
          <text v-if="r.formula" class="pt-rule-formula">{{ r.formula }}</text>
          <text v-if="r.description" class="pt-rule-desc">{{ r.description }}</text>
        </view>
        <view v-if="spendRulesList.length > 0" style="margin-top: 16rpx; padding-top: 14rpx; border-top: 1rpx solid rgba(255,255,255,0.08);">
          <text class="pt-rules-rounding" style="color: #fbbf24;">💸 积分消费与门槛规则（仅扣可用积分，不影响累计榜）</text>
          <view v-for="(sr, sidx) in spendRulesList" :key="sr.id || sidx" class="pt-rule-item">
            <view class="pt-rule-head">
              <text class="pt-rule-name">{{ sidx + 1 }}. {{ sr.title }}</text>
              <text class="pt-rule-badge" style="color: #f87171;">{{ sr.cost_label }}</text>
            </view>
            <text v-if="sr.formula" class="pt-rule-formula">{{ sr.formula }}</text>
            <text v-if="sr.description" class="pt-rule-desc">{{ sr.description }}</text>
          </view>
        </view>
      </view>
    </view>

    <!-- Segmented Tabs: 积分明细 vs 全平台积分榜 -->
    <view class="rgm-seg-bar pt-seg-bar">
      <view
        class="rgm-seg-item"
        :class="{ active: activeTab === 'ledger' }"
        @tap="switchTab('ledger')"
      >
        <text>📜 积分明细</text>
      </view>
      <view
        class="rgm-seg-item"
        :class="{ active: activeTab === 'leaderboard' }"
        @tap="switchTab('leaderboard')"
      >
        <text>🏆 全平台积分榜</text>
      </view>
    </view>

    <!-- TAB 1: 积分明细 -->
    <view v-if="activeTab === 'ledger'" class="pt-section">
      <scroll-view scroll-x class="pt-chips-scroll" :show-scrollbar="false">
        <view class="pt-chips-row">
          <view
            v-for="opt in sourceFilters"
            :key="opt.value || 'all'"
            class="pt-chip"
            :class="{ active: selectedSourceType === opt.value }"
            @tap="selectSourceType(opt.value)"
          >
            <text>{{ opt.label }}</text>
          </view>
        </view>
      </scroll-view>

      <view v-if="loadingLedger && entries.length === 0" class="pt-loading">
        <text>正在加载积分明细...</text>
      </view>
      <view v-else-if="entries.length === 0" class="pt-empty rgm-card">
        <text class="pt-empty-icon">✨</text>
        <text class="pt-empty-title">暂无积分明细记录</text>
        <text class="pt-empty-desc">绑定 Garmin 手表立得 +100 分，日常跑步与完赛均自动计分</text>
        <button class="pt-sync-outline" @tap="handleRecalculate">立即同步历史记录</button>
      </view>
      <view v-else class="pt-ledger-list">
        <view v-for="entry in entries" :key="entry.id" class="pt-entry-card rgm-card">
          <view class="pt-entry-top">
            <view class="pt-entry-title-wrap">
              <text class="pt-entry-tag">{{ sourceTypeLabel(entry.source_type) }}</text>
              <text class="pt-entry-title">{{ entry.title || sourceTypeLabel(entry.source_type) }}</text>
            </view>
            <text
              class="pt-entry-points"
              :class="Number(entry.points) >= 0 ? 'is-plus' : 'is-minus'"
            >
              {{ Number(entry.points) >= 0 ? `+${entry.points}` : entry.points }}
            </text>
          </view>

          <text v-if="entry.formula_desc" class="pt-entry-formula">{{ entry.formula_desc }}</text>

          <view class="pt-entry-meta">
            <text v-if="entry.event_date">{{ entry.event_date }}</text>
            <text v-if="entry.distance_km"> · {{ Number(entry.distance_km).toFixed(2) }}km</text>
            <text v-if="entry.elevation_gain_m"> · 爬升 {{ Math.round(entry.elevation_gain_m) }}m</text>
          </view>
        </view>

        <view v-if="entries.length < totalCount" class="pt-load-more-wrap">
          <button
            class="pt-load-more-btn"
            :disabled="loadingLedger"
            @tap="loadMoreLedger"
          >
            {{ loadingLedger ? '加载中...' : `加载更多 (${entries.length}/${totalCount})` }}
          </button>
        </view>
      </view>
    </view>

    <!-- TAB 2: 全平台积分榜 -->
    <view v-else class="pt-section">
      <view class="pt-range-row">
        <view
          v-for="rg in rangeOptions"
          :key="rg.value"
          class="pt-range-pill"
          :class="{ active: leaderboardRange === rg.value }"
          @tap="selectRange(rg.value)"
        >
          <text>{{ rg.label }}</text>
        </view>
      </view>

      <!-- My Rank Card -->
      <view v-if="myRankEntry" class="pt-my-rank rgm-card">
        <view class="pt-my-rank-left">
          <text class="pt-my-rank-badge">#{{ myRankEntry.rank }}</text>
          <view>
            <text class="pt-my-rank-name">{{ myRankEntry.display_name || '我' }}</text>
            <text class="pt-my-rank-sub">累计总积分 {{ myRankEntry.lifetime_points ?? 0 }}</text>
          </view>
        </view>
        <view class="pt-my-rank-right">
          <text class="pt-my-rank-pts">{{ myRankEntry.points }}</text>
          <text class="pt-my-rank-unit">本期积分</text>
        </view>
      </view>

      <view v-if="loadingBoard" class="pt-loading">
        <text>正在加载全平台积分榜...</text>
      </view>
      <view v-else-if="leaderboard.length === 0" class="pt-empty rgm-card">
        <text class="pt-empty-icon">🏆</text>
        <text class="pt-empty-title">本期暂无上榜数据</text>
        <text class="pt-empty-desc">快去跑步打卡或同步 Garmin 记录抢占榜单吧</text>
      </view>
      <view v-else class="pt-board-list">
        <view
          v-for="row in leaderboard"
          :key="row.user_id"
          class="pt-board-row rgm-card"
          :class="{ 'is-me': row.user_id === currentUid }"
        >
          <text class="pt-rank-num" :class="rankMedalClass(row.rank)">
            {{ row.rank <= 3 ? ['🥇', '🥈', '🥉'][row.rank - 1] : row.rank }}
          </text>
          <image
            class="pt-avatar"
            :src="resolveAssetUrl(row.avatar_url) || '/static/logo-square.png'"
            mode="aspectFill"
          />
          <view class="pt-board-info">
            <text class="pt-board-name">{{ row.display_name || '跑者' }}</text>
            <text class="pt-board-sub">总积分 {{ row.lifetime_points ?? row.points }}</text>
          </view>
          <view class="pt-board-pts-wrap">
            <text class="pt-board-pts">{{ row.points }}</text>
            <text class="pt-board-pts-lbl">积分</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { onLoad, onShow, onPullDownRefresh, onShareAppMessage } from "@dcloudio/uni-app";
import {
  request,
  getStoredUser,
  silentCheckExistingWechatUser,
  resolveAssetUrl,
} from "../../utils/api";
import { themeClass, currentTheme, applySystemTheme } from "../../utils/theme";

const PAGE_LIMIT = 20;

const activeTab = ref<"ledger" | "leaderboard">("ledger");
const rulesExpanded = ref(false);
const recalculating = ref(false);
const currentUid = ref("");

const meData = ref<any>({
  lifetime_points: 0,
  available_points: 0,
  month_points: 0,
  year_points: 0,
  breakdown_by_source: {},
});

const rulesData = ref<any>({});
const rulesList = ref<any[]>([]);
const spendRulesList = computed(() =>
  Array.isArray(rulesData.value?.spend_rules) ? rulesData.value.spend_rules : []
);

// Ledger state
const selectedSourceType = ref("");
const entries = ref<any[]>([]);
const totalCount = ref(0);
const offset = ref(0);
const loadingLedger = ref(false);

// Leaderboard state
const leaderboardRange = ref<"month" | "year" | "all">("month");
const leaderboard = ref<any[]>([]);
const myRankEntry = ref<any>(null);
const loadingBoard = ref(false);

const sourceFilters = [
  { label: "全部", value: "" },
  { label: "跑步打卡", value: "run_activity" },
  { label: "赛事双倍", value: "race_finish_bonus" },
  { label: "绑表奖励", value: "watch_bind_welcome" },
  { label: "教练点评", value: "coach_critique" },
  { label: "开团消费", value: "club_create_spend" },
  { label: "跑团批量消费", value: "club_plan_spend" },
  { label: "积分退回", value: "points_refund" },
];

const rangeOptions: Array<{ label: string; value: "month" | "year" | "all" }> = [
  { label: "本月", value: "month" },
  { label: "本年", value: "year" },
  { label: "总榜", value: "all" },
];

const breakdownChips = computed(() => {
  const bd = meData.value?.breakdown_by_source || {};
  return [
    { key: "run_activity", label: "跑步", points: bd.run_activity?.points ?? 0 },
    { key: "race_finish_bonus", label: "赛事双倍", points: bd.race_finish_bonus?.points ?? 0 },
    { key: "watch_bind_welcome", label: "绑表", points: bd.watch_bind_welcome?.points ?? 0 },
    { key: "coach_critique", label: "教练点评", points: bd.coach_critique?.points ?? 0 },
  ];
});

function sourceTypeLabel(st?: string): string {
  if (st === "run_activity") return "🏃 跑步打卡";
  if (st === "race_finish_bonus") return "🏅 赛事双倍";
  if (st === "watch_bind_welcome") return "⌚ 绑表奖励";
  if (st === "coach_critique") return "💬 教练点评";
  if (st === "club_create_spend") return "🏁 开设跑团";
  if (st === "club_plan_spend") return "📋 跑团批量排课";
  if (st && st.endsWith("_plan_spend")) return "📋 周期定制计划";
  if (st === "points_refund") return "↩️ 失败退还积分";
  if (st === "redeem") return "🎁 积分兑换";
  if (st === "admin_adjust") return "⚙️ 系统调整";
  return "✨ 积分记录";
}

function rankMedalClass(rank: number): string {
  if (rank === 1) return "is-gold";
  if (rank === 2) return "is-silver";
  if (rank === 3) return "is-bronze";
  return "";
}

async function resolveUid(): Promise<string> {
  const u = getStoredUser();
  if (u?.id && u.id !== "runner_001") {
    currentUid.value = u.id;
    return u.id;
  }
  try {
    const existing = await silentCheckExistingWechatUser();
    if (existing?.id) {
      currentUid.value = existing.id;
      return existing.id;
    }
  } catch {}
  return u?.id || "";
}

async function loadRules() {
  try {
    const res: any = await request("/api/points/rules");
    rulesData.value = res || {};
    rulesList.value = Array.isArray(res?.rules) ? res.rules : [];
  } catch {}
}

async function loadMe(reset = true) {
  const uid = currentUid.value || (await resolveUid());
  if (!uid) return;
  if (reset) offset.value = 0;
  loadingLedger.value = true;
  try {
    const qs: string[] = [
      `uid=${encodeURIComponent(uid)}`,
      `limit=${PAGE_LIMIT}`,
      `offset=${offset.value}`,
    ];
    if (selectedSourceType.value) {
      qs.push(`source_type=${encodeURIComponent(selectedSourceType.value)}`);
    }
    const res: any = await request(`/api/points/me?${qs.join("&")}`);
    meData.value = res || {};
    totalCount.value = Number(res?.total_count || 0);
    const batch = Array.isArray(res?.entries) ? res.entries : [];
    entries.value = reset ? batch : [...entries.value, ...batch];
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载积分明细失败", icon: "none" });
  } finally {
    loadingLedger.value = false;
  }
}

async function loadLeaderboard() {
  loadingBoard.value = true;
  try {
    const uid = currentUid.value || getStoredUser()?.id || "";
    const qs: string[] = [
      "scope=platform",
      `time_range=${encodeURIComponent(leaderboardRange.value)}`,
      "limit=50",
    ];
    if (uid) qs.push(`uid=${encodeURIComponent(uid)}`);
    const res: any = await request(`/api/points/leaderboard?${qs.join("&")}`);
    leaderboard.value = Array.isArray(res?.leaderboard) ? res.leaderboard : [];
    myRankEntry.value = res?.my_entry || null;
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载积分榜失败", icon: "none" });
  } finally {
    loadingBoard.value = false;
  }
}

async function handleRecalculate() {
  const uid = await resolveUid();
  if (!uid || uid === "runner_001") {
    uni.showToast({ title: "请先微信登录", icon: "none" });
    return;
  }
  if (recalculating.value) return;
  recalculating.value = true;
  try {
    const res: any = await request(
      `/api/points/recalculate/${encodeURIComponent(uid)}`,
      "POST"
    );
    uni.showToast({
      title: `同步完成，总积分 ${res?.lifetime_points ?? 0}`,
      icon: "success",
    });
    await Promise.all([loadMe(true), loadLeaderboard()]);
  } catch (e: any) {
    uni.showToast({ title: e?.message || "重算同步失败", icon: "none" });
  } finally {
    recalculating.value = false;
  }
}

function selectSourceType(val: string) {
  selectedSourceType.value = val;
  loadMe(true);
}

function loadMoreLedger() {
  if (loadingLedger.value || entries.value.length >= totalCount.value) return;
  offset.value += PAGE_LIMIT;
  loadMe(false);
}

function switchTab(tab: "ledger" | "leaderboard") {
  activeTab.value = tab;
  if (tab === "leaderboard") loadLeaderboard();
  else loadMe(true);
}

function selectRange(val: "month" | "year" | "all") {
  leaderboardRange.value = val;
  loadLeaderboard();
}

onLoad((opts: any) => {
  if (opts?.tab === "leaderboard") activeTab.value = "leaderboard";
  resolveUid().then(() => {
    loadRules();
    loadMe(true);
    if (activeTab.value === "leaderboard") loadLeaderboard();
  });
});

onShow(() => {
  applySystemTheme(currentTheme.value);
});

onPullDownRefresh(async () => {
  await Promise.all([loadRules(), loadMe(true), loadLeaderboard()]);
  uni.stopPullDownRefresh();
});

onShareAppMessage(() => ({
  title: `✨ 我的万跑总积分 ${meData.value?.lifetime_points ?? 0} 分 · 全平台排行榜`,
  path: "/pages/points/points",
}));
</script>

<style scoped>
.pt-page {
  min-height: 100vh;
  background: var(--rgm-bg);
  color: var(--rgm-text);
  padding: 20rpx 24rpx 64rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.pt-hero {
  padding: 26rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.pt-hero-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12rpx;
}

.pt-hero-eyebrow {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: var(--rgm-brand);
}

.pt-hero-main-row {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  margin-top: 6rpx;
}

.pt-hero-num {
  font-size: 64rpx;
  font-weight: 900;
  color: var(--rgm-text);
  line-height: 1.05;
}

.pt-hero-unit {
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.pt-sync-btn {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  font-size: 24rpx;
  font-weight: 700;
  padding: 0 22rpx;
  height: 62rpx;
  line-height: 62rpx;
  border-radius: 999rpx;
  border: none;
  margin: 0;
}

.pt-stats-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12rpx;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  border-radius: 16rpx;
  padding: 16rpx 12rpx;
}

.pt-stat-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}

.pt-stat-val {
  font-size: 32rpx;
  font-weight: 800;
  color: var(--rgm-text);
}

.pt-stat-lbl {
  font-size: 21rpx;
  color: var(--rgm-text-3);
}

.pt-breakdown-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.pt-breakdown-chip {
  display: flex;
  align-items: center;
  gap: 8rpx;
  background: var(--rgm-tint);
  padding: 6rpx 14rpx;
  border-radius: 999rpx;
}

.pt-bd-label {
  font-size: 22rpx;
  color: var(--rgm-text-2);
}

.pt-bd-val {
  font-size: 22rpx;
  font-weight: 700;
  color: var(--rgm-brand);
}

.pt-since-note {
  font-size: 21rpx;
  color: var(--rgm-text-3);
}

.pt-rules-card {
  padding: 20rpx 24rpx;
}

.pt-rules-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12rpx;
}

.pt-rules-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  flex: 1;
}

.pt-rules-title {
  font-size: 27rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.pt-rules-sub {
  font-size: 22rpx;
  color: var(--rgm-text-3);
}

.pt-rules-arrow {
  font-size: 23rpx;
  color: var(--rgm-brand);
  font-weight: 600;
  white-space: nowrap;
}

.pt-rules-body {
  margin-top: 16rpx;
  padding-top: 16rpx;
  border-top: 1rpx solid var(--rgm-line);
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.pt-rules-rounding {
  font-size: 22rpx;
  color: var(--rgm-amber);
  background: var(--rgm-card-2);
  padding: 10rpx 14rpx;
  border-radius: 10rpx;
}

.pt-rule-item {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  background: var(--rgm-card-2);
  border-radius: 12rpx;
  padding: 14rpx 16rpx;
}

.pt-rule-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10rpx;
}

.pt-rule-name {
  font-size: 25rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.pt-rule-badge {
  font-size: 21rpx;
  font-weight: 700;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
}

.pt-rule-formula {
  font-size: 22rpx;
  color: var(--rgm-green);
  font-weight: 600;
}

.pt-rule-desc {
  font-size: 22rpx;
  color: var(--rgm-text-2);
  line-height: 1.45;
}

.pt-section {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.pt-chips-scroll {
  width: 100%;
  white-space: nowrap;
}

.pt-chips-row {
  display: inline-flex;
  gap: 10rpx;
}

.pt-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.pt-chip.active {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  border-color: var(--rgm-brand);
  font-weight: 700;
}

.pt-loading {
  text-align: center;
  padding: 64rpx 0;
  font-size: 25rpx;
  color: var(--rgm-text-3);
}

.pt-empty {
  padding: 56rpx 28rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  text-align: center;
}

.pt-empty-icon {
  font-size: 52rpx;
}

.pt-empty-title {
  font-size: 29rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.pt-empty-desc {
  font-size: 23rpx;
  color: var(--rgm-text-3);
}

.pt-sync-outline {
  margin-top: 8rpx;
  background: transparent;
  color: var(--rgm-brand);
  border: 1rpx solid var(--rgm-brand);
  border-radius: 14rpx;
  font-size: 25rpx;
  height: 68rpx;
  line-height: 68rpx;
  padding: 0 28rpx;
}

.pt-ledger-list,
.pt-board-list {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.pt-entry-card {
  padding: 20rpx 22rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.pt-entry-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12rpx;
}

.pt-entry-title-wrap {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10rpx;
  flex: 1;
}

.pt-entry-tag {
  font-size: 20rpx;
  font-weight: 700;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
}

.pt-entry-title {
  font-size: 27rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.pt-entry-points {
  font-size: 32rpx;
  font-weight: 900;
  white-space: nowrap;
}

.pt-entry-points.is-plus {
  color: var(--rgm-green);
}

.pt-entry-points.is-minus {
  color: var(--rgm-red);
}

.pt-entry-formula {
  font-size: 23rpx;
  color: var(--rgm-text-2);
}

.pt-entry-meta {
  font-size: 21rpx;
  color: var(--rgm-text-3);
}

.pt-load-more-wrap {
  padding-top: 6rpx;
}

.pt-load-more-btn {
  background: var(--rgm-card);
  color: var(--rgm-text-2);
  border: 1rpx solid var(--rgm-line);
  border-radius: 14rpx;
  font-size: 25rpx;
  height: 74rpx;
  line-height: 74rpx;
}

.pt-range-row {
  display: flex;
  gap: 12rpx;
}

.pt-range-pill {
  flex: 1;
  text-align: center;
  padding: 12rpx 0;
  border-radius: 12rpx;
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  font-size: 25rpx;
  color: var(--rgm-text-2);
}

.pt-range-pill.active {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  border-color: var(--rgm-brand);
  font-weight: 700;
}

.pt-my-rank {
  padding: 18rpx 22rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-color: var(--rgm-brand);
}

.pt-my-rank-left {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.pt-my-rank-badge {
  font-size: 30rpx;
  font-weight: 900;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 8rpx 16rpx;
  border-radius: 12rpx;
}

.pt-my-rank-name {
  display: block;
  font-size: 27rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.pt-my-rank-sub {
  display: block;
  font-size: 21rpx;
  color: var(--rgm-text-3);
}

.pt-my-rank-right {
  text-align: right;
}

.pt-my-rank-pts {
  display: block;
  font-size: 34rpx;
  font-weight: 900;
  color: var(--rgm-brand);
}

.pt-my-rank-unit {
  display: block;
  font-size: 20rpx;
  color: var(--rgm-text-3);
}

.pt-board-row {
  padding: 18rpx 20rpx;
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.pt-board-row.is-me {
  border-color: var(--rgm-brand);
  background: var(--rgm-tint);
}

.pt-rank-num {
  width: 52rpx;
  text-align: center;
  font-size: 28rpx;
  font-weight: 800;
  color: var(--rgm-text-2);
}

.pt-avatar {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  background: var(--rgm-card-2);
  flex-shrink: 0;
}

.pt-board-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
  min-width: 0;
}

.pt-board-name {
  font-size: 27rpx;
  font-weight: 700;
  color: var(--rgm-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pt-board-sub {
  font-size: 21rpx;
  color: var(--rgm-text-3);
}

.pt-board-pts-wrap {
  text-align: right;
}

.pt-board-pts {
  display: block;
  font-size: 30rpx;
  font-weight: 900;
  color: var(--rgm-text);
}

.pt-board-pts-lbl {
  display: block;
  font-size: 20rpx;
  color: var(--rgm-text-3);
}
</style>
