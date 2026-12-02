<template>
  <view v-if="visible" class="cmr-mask" :class="[themeClass, fontScaleClass]" @click="$emit('close')">
    <view class="cmr-dialog" @click.stop>
      <view class="cmr-handle"></view>
      <view class="cmr-header">
        <view class="cmr-head-left">
          <text class="cmr-title">🎯 {{ clubName }} · 跑量目标与规则</text>
          <text class="cmr-sub">未完成 ¥{{ rule.shortfall_rate_x ?? 0 }}/km{{ Number(rule.shortfall_cap_yuan || 0) > 0 ? ` (封顶¥${rule.shortfall_cap_yuan})` : '' }} · 超额 ¥{{ rule.excess_rate_y ?? 0 }}/km{{ Number(rule.excess_cap_yuan || 0) > 0 ? ` (封顶¥${rule.excess_cap_yuan})` : '' }} · 仅团长可执行</text>
        </view>
        <view class="cmr-close-btn" @click="$emit('close')">✕</view>
      </view>

      <!-- Month bar -->
      <view class="cmr-month-bar">
        <text class="cmr-month-lbl">统计月份</text>
        <picker mode="date" fields="month" :value="ym" @change="onMonthChange">
          <view class="cmr-month-pill">
            <text>{{ ym }} ▾</text>
          </view>
        </picker>
      </view>

      <!-- Segmented Tabs -->
      <view class="cmr-tabs">
        <view class="cmr-tab" :class="{ active: tab === 'my_target' }" @click="tab = 'my_target'">
          我的目标
        </view>
        <view class="cmr-tab" :class="{ active: tab === 'settlement' }" @click="tab = 'settlement'">
          全团结算 ({{ summary.total_members || 0 }})
        </view>
        <view v-if="viewerIsOwner" class="cmr-tab" :class="{ active: tab === 'config' }" @click="tab = 'config'">
          规则设定
        </view>
      </view>

      <scroll-view scroll-y class="cmr-scroll">
        <view class="cmr-scroll-inner">
        <view v-if="loading && !overview" class="cmr-empty">
          <text>正在加载跑量目标与结算数据...</text>
        </view>

        <!-- TAB 1: MY TARGET -->
        <template v-else-if="tab === 'my_target'">
          <view class="cmr-card cmr-rule-banner">
            <view class="cmr-card-head">
              <text class="cmr-card-title">📋 本团补偿规则说明</text>
              <text class="cmr-status-pill" :class="rule.enabled ? 'excess' : 'no_target'">
                {{ rule.enabled ? (rule.target_mode === 'club_fixed' ? '统一固定目标' : '队员自设目标') : '未开启' }}
              </text>
            </view>
            <text class="cmr-muted">未完成每公里折算 {{ rule.shortfall_rate_x ?? 0 }} 元（{{ Number(rule.shortfall_cap_yuan || 0) > 0 ? `封顶 ${rule.shortfall_cap_yuan} 元` : "不封顶" }}）· 超额每公里折算 {{ rule.excess_rate_y ?? 0 }} 元（{{ Number(rule.excess_cap_yuan || 0) > 0 ? `封顶 ${rule.excess_cap_yuan} 元` : "不封顶" }}）（里程与金额均四舍五入取整）</text>
            <text v-if="rule.compensation_note" class="cmr-notice">{{ rule.compensation_note }}</text>
          </view>

          <view class="cmr-card">
            <text class="cmr-card-title">🎯 {{ ym }} 我的跑量目标</text>
            <view v-if="!rule.enabled" class="cmr-box-tip">
              <text class="cmr-muted">当前跑团尚未开启月度跑量规则，请联系团长开启配置。</text>
            </view>
            <view v-else-if="rule.target_mode === 'club_fixed'" class="cmr-box-tip">
              <text class="cmr-big-num">{{ rule.fixed_target_km }} km</text>
              <text class="cmr-muted">由团长设定的全团固定月度目标</text>
            </view>
            <view v-else-if="myTargetInfo.locked" class="cmr-box-tip">
              <text class="cmr-big-num">{{ myTargetInfo.effective_target_km || 0 }} km</text>
              <text class="cmr-warn">🔒 本月已由团长执行规则结算，目标已锁定不可更改</text>
            </view>
            <template v-else>
              <view class="cmr-field">
                <text class="cmr-field-lbl">设定本月目标跑量 (km，四舍五入取整)</text>
                <input v-model="myTargetInput" type="number" class="cmr-input" placeholder-style="color: #71717A;" placeholder="如：100" />
                <view class="cmr-pill-row" style="margin-bottom: 0;">
                  <view
                    v-for="preset in [50, 100, 150, 200, 300]"
                    :key="preset"
                    class="cmr-pill"
                    :class="{ active: Number(myTargetInput) === preset }"
                    @click="myTargetInput = String(preset)"
                  >
                    {{ preset }}k
                  </view>
                </view>
              </view>
              <view class="cmr-field" style="margin-bottom: 0;">
                <text class="cmr-field-lbl">备注（选填）</text>
                <input v-model="myTargetNote" class="cmr-input" placeholder-style="color: #71717A;" placeholder="备战目标说明" />
              </view>
              <button class="cmr-btn-primary" :disabled="savingTarget" @click="saveMyTarget">
                {{ savingTarget ? '保存中...' : `保存 ${ym} 跑量目标` }}
              </button>
            </template>
          </view>

          <view v-if="mySettlement" class="cmr-card">
            <view class="cmr-card-head">
              <text class="cmr-card-title">📈 本月完成与折算结果</text>
              <text class="cmr-status-pill" :class="mySettlement.result_type">{{ resultLabel(mySettlement.result_type) }}</text>
            </view>
            <view class="cmr-kpi-row-2">
              <view class="cmr-kpi">
                <text class="cmr-kpi-num">{{ mySettlement.actual_km }} / {{ mySettlement.target_km }} km</text>
                <text class="cmr-kpi-lbl">实跑(四舍五入) / 目标 · 原 {{ mySettlement.raw_actual_km }}k</text>
              </view>
              <view class="cmr-kpi">
                <text class="cmr-kpi-num" :style="{ color: mySettlement.shortfall_yuan > 0 ? 'var(--rgm-red, #F87171)' : mySettlement.excess_yuan > 0 ? 'var(--rgm-green, #34D399)' : '' }">
                  ¥{{ mySettlement.shortfall_yuan > 0 ? mySettlement.shortfall_yuan : mySettlement.excess_yuan || 0 }}
                </text>
                <text class="cmr-kpi-lbl">
                  {{ mySettlement.shortfall_km > 0 ? `未完成 ${mySettlement.shortfall_km}k 折算${mySettlement.shortfall_capped ? '（封顶）' : ''}` : mySettlement.excess_km > 0 ? `超额 ${mySettlement.excess_km}k 折算${mySettlement.excess_capped ? '（封顶）' : ''}` : '刚好达标' }}
                </text>
              </view>
            </view>
            <text v-if="executedRun" class="cmr-muted" style="margin-top: 10rpx;">
              ✅ 团长已于 {{ String(executedRun.executed_at || '').slice(0, 16).replace('T', ' ') }} 执行结算 · 状态：{{ settleLabel(mySettlement.settlement_status) }}
            </text>
          </view>
        </template>

        <!-- TAB 2: SETTLEMENT -->
        <template v-else-if="tab === 'settlement'">
          <view class="cmr-kpi-row">
            <view class="cmr-kpi">
              <text class="cmr-kpi-num" style="color: var(--rgm-green, #34D399);">{{ summary.completed_count || 0 }}/{{ summary.total_members || 0 }}</text>
              <text class="cmr-kpi-lbl">达标人数</text>
            </view>
            <view class="cmr-kpi">
              <text class="cmr-kpi-num" style="color: var(--rgm-red, #F87171);">¥{{ summary.total_shortfall_yuan || 0 }}</text>
              <text class="cmr-kpi-lbl">未完成折算</text>
            </view>
            <view class="cmr-kpi">
              <text class="cmr-kpi-num" style="color: var(--rgm-brand-text, #FC4C02);">¥{{ summary.total_excess_yuan || 0 }}</text>
              <text class="cmr-kpi-lbl">超额折算</text>
            </view>
            <view class="cmr-kpi">
              <text class="cmr-kpi-num">{{ executedRun ? '已执行' : '预估' }}</text>
              <text class="cmr-kpi-lbl">结算状态</text>
            </view>
          </view>

          <view class="cmr-pill-row">
            <view
              v-for="opt in filterOptions"
              :key="opt.value || 'all'"
              class="cmr-pill"
              :class="{ active: resultFilter === opt.value }"
              @click="resultFilter = opt.value"
            >
              {{ opt.label }}
            </view>
          </view>

          <view v-if="viewerIsOwner" class="cmr-owner-actions">
            <button class="cmr-btn-primary" style="margin-top: 0; flex: 1;" :disabled="executing || !rule.enabled" @click="executeRule">
              {{ executing ? '结算中...' : executedRun ? '⚡ 重新核算并更新' : '⚡ 团长执行本月结算' }}
            </button>
            <button class="cmr-btn-sec" @click="exportCsv">📥 导出 CSV</button>
          </view>

          <view v-for="it in filteredItems" :key="it.user_id" class="cmr-card">
            <view class="cmr-mem-top">
              <view style="flex: 1; min-width: 0;">
                <text class="cmr-mem-name">{{ it.display_name }}</text>
                <text class="cmr-muted">
                  目标 {{ it.target_km }} km · 实跑 {{ it.actual_km }} km (原 {{ it.raw_actual_km }} km)
                </text>
                <text v-if="it.shortfall_km > 0" class="cmr-warn">未完成 {{ it.shortfall_km }} km → 应补 ¥{{ it.shortfall_yuan }}<text v-if="it.shortfall_capped">（封顶）</text></text>
                <text v-else-if="it.excess_km > 0" class="cmr-notice">超额 {{ it.excess_km }} km → 折算 ¥{{ it.excess_yuan }}<text v-if="it.excess_capped">（封顶）</text></text>
              </view>
              <view style="display: flex; flex-direction: column; align-items: flex-end; gap: 6rpx;">
                <text class="cmr-status-pill" :class="it.result_type">{{ resultLabel(it.result_type) }}</text>
                <text v-if="executedRun && it.settlement_status !== 'none'" class="cmr-status-pill" :class="it.settlement_status">
                  {{ settleLabel(it.settlement_status) }}
                </text>
              </view>
            </view>

            <view v-if="viewerIsOwner && executedRun && it.id && it.settlement_status !== 'none'" class="cmr-mem-actions">
              <button v-if="it.settlement_status === 'pending'" class="cmr-btn-ok" @click="markItem(it.id, 'settled')">✓ 标已结清</button>
              <button v-if="it.settlement_status === 'pending'" class="cmr-btn-sec" @click="markItem(it.id, 'waived')">免除</button>
              <button v-else class="cmr-btn-sec" @click="markItem(it.id, 'pending')">重置待结</button>
            </view>
          </view>
        </template>

        <!-- TAB 3: CONFIG (CAPTAIN ONLY) -->
        <template v-else-if="tab === 'config' && viewerIsOwner">
          <view class="cmr-card">
            <view class="cmr-switch-row">
              <view style="flex: 1; padding-right: 14rpx;">
                <text class="cmr-card-title" style="margin-bottom: 4rpx;">开启跑团跑量目标与规则</text>
                <text class="cmr-muted">仅跑团团长可设定并执行规则</text>
              </view>
              <switch :checked="Boolean(ruleForm.enabled)" color="#FC4C02" style="transform: scale(0.82); transform-origin: right center;" @change="(e: any) => (ruleForm.enabled = Boolean(e.detail.value))" />
            </view>

            <view class="cmr-field">
              <text class="cmr-field-lbl">目标模式</text>
              <view class="cmr-pill-row" style="margin: 4rpx 0 0;">
                <view class="cmr-pill" :class="{ active: ruleForm.target_mode !== 'club_fixed' }" @click="ruleForm.target_mode = 'member_self'">
                  🙋 队员每月自设
                </view>
                <view class="cmr-pill" :class="{ active: ruleForm.target_mode === 'club_fixed' }" @click="ruleForm.target_mode = 'club_fixed'">
                  🏛️ 跑团固定目标
                </view>
              </view>
            </view>

            <view v-if="ruleForm.target_mode === 'club_fixed'" class="cmr-field">
              <text class="cmr-field-lbl">跑团统一固定月跑量目标 (km)</text>
              <input v-model.number="ruleForm.fixed_target_km" type="number" class="cmr-input" placeholder-style="color: #71717A;" placeholder="100" />
            </view>
            <view v-else class="cmr-field">
              <text class="cmr-field-lbl">未自设时默认兜底目标 (km，填 0 表示按无目标)</text>
              <input v-model.number="ruleForm.default_target_km" type="number" class="cmr-input" placeholder-style="color: #71717A;" placeholder="0" />
            </view>

            <view class="cmr-two-col">
              <view class="cmr-col">
                <text class="cmr-field-lbl">未完成折算 x (元/km)</text>
                <input v-model="ruleForm.shortfall_rate_x" type="digit" class="cmr-input" placeholder-style="color: #71717A;" placeholder="2" />
              </view>
              <view class="cmr-col">
                <text class="cmr-field-lbl">超额折算 y (元/km)</text>
                <input v-model="ruleForm.excess_rate_y" type="digit" class="cmr-input" placeholder-style="color: #71717A;" placeholder="0" />
              </view>
            </view>

            <view class="cmr-two-col">
              <view class="cmr-col">
                <text class="cmr-field-lbl">未完成封顶 (元，0不封顶)</text>
                <input v-model="ruleForm.shortfall_cap_yuan" type="number" class="cmr-input" placeholder-style="color: #71717A;" placeholder="0" />
              </view>
              <view class="cmr-col">
                <text class="cmr-field-lbl">超额封顶 (元，0不封顶)</text>
                <input v-model="ruleForm.excess_cap_yuan" type="number" class="cmr-input" placeholder-style="color: #71717A;" placeholder="0" />
              </view>
            </view>

            <view class="cmr-field">
              <text class="cmr-field-lbl">适用成员范围</text>
              <view class="cmr-pill-row" style="margin: 4rpx 0 0;">
                <view class="cmr-pill" :class="{ active: ruleForm.member_scope !== 'primary_only' }" @click="ruleForm.member_scope = 'all'">全部活跃成员</view>
                <view class="cmr-pill" :class="{ active: ruleForm.member_scope === 'primary_only' }" @click="ruleForm.member_scope = 'primary_only'">仅主跑团成员</view>
              </view>
            </view>

            <view class="cmr-field">
              <text class="cmr-field-lbl">补偿方案说明</text>
              <textarea v-model="ruleForm.compensation_note" class="cmr-textarea" placeholder-style="color: #71717A;" placeholder="说明补偿款项用途或超额激励规则..." />
            </view>

            <view class="cmr-preview-box">
              <text class="cmr-preview-txt">公式预览（以差额 15km 为例）：未完成应补 ¥{{ previewShortfall }} · 超额折算 ¥{{ previewExcess }}</text>
            </view>

            <button class="cmr-btn-primary" :disabled="savingRule" @click="saveRuleConfig">
              {{ savingRule ? '保存中...' : '保存跑团规则设置' }}
            </button>
          </view>
        </template>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { API_BASE_URL, request } from "../utils/api";
import { fontScaleClass, themeClass } from "../utils/theme";

const props = defineProps<{
  visible: boolean;
  clubId: string;
  clubName: string;
  userId: string;
  isOwner: boolean;
}>();

defineEmits<{ (e: "close"): void }>();

function defaultYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const tab = ref<"my_target" | "settlement" | "config">("my_target");
const ym = ref<string>(defaultYm());
const loading = ref(false);
const overview = ref<any>(null);
const resultFilter = ref("");

const myTargetInput = ref("100");
const myTargetNote = ref("");
const savingTarget = ref(false);
const executing = ref(false);
const savingRule = ref(false);

const ruleForm = ref<any>({
  enabled: false,
  target_mode: "member_self",
  fixed_target_km: 100,
  default_target_km: 0,
  shortfall_rate_x: 2,
  excess_rate_y: 0,
  shortfall_cap_yuan: 0,
  excess_cap_yuan: 0,
  member_scope: "all",
  trail_mode: "include",
  compensation_note: "",
});

const viewerIsOwner = computed(() => Boolean(overview.value?.viewer_is_owner ?? props.isOwner));
const rule = computed(() => overview.value?.rule || ruleForm.value);
const executedRun = computed(() => overview.value?.executed_run || null);
const summary = computed(() => executedRun.value || overview.value?.live_preview?.summary || {});
const myTargetInfo = computed(() => overview.value?.my_target || {});
const mySettlement = computed(() => overview.value?.my_settlement || null);
const previewShortfall = computed(() => {
  const raw = Math.round(15 * Math.max(0, Number(ruleForm.value.shortfall_rate_x || 0)));
  const cap = Math.max(0, Math.round(Number(ruleForm.value.shortfall_cap_yuan || 0)));
  return cap > 0 ? Math.min(raw, cap) : raw;
});
const previewExcess = computed(() => {
  const raw = Math.round(15 * Math.max(0, Number(ruleForm.value.excess_rate_y || 0)));
  const cap = Math.max(0, Math.round(Number(ruleForm.value.excess_cap_yuan || 0)));
  return cap > 0 ? Math.min(raw, cap) : raw;
});

const filteredItems = computed(() => {
  const list = (executedRun.value || overview.value?.live_preview)?.items || [];
  if (!resultFilter.value) return list;
  return list.filter((it: any) => it.result_type === resultFilter.value);
});

const filterOptions = [
  { label: "全部", value: "" },
  { label: "未完成", value: "shortfall" },
  { label: "超额", value: "excess" },
  { label: "刚好", value: "exact" },
  { label: "未设", value: "no_target" },
];

function resultLabel(rt?: string): string {
  if (rt === "excess") return "超额完成";
  if (rt === "exact") return "刚好达标";
  if (rt === "shortfall") return "未完成目标";
  return "未设目标";
}

function settleLabel(st?: string): string {
  if (st === "settled") return "✅ 已结清";
  if (st === "waived") return "已免除";
  if (st === "pending") return "⏳ 待结算";
  return "无需结算";
}

async function fetchOverview() {
  if (!props.visible || !props.clubId || !props.userId) return;
  loading.value = true;
  try {
    const res: any = await request(
      `/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/overview?operator_uid=${encodeURIComponent(props.userId)}&ym=${encodeURIComponent(ym.value)}`
    );
    overview.value = res || {};
    if (res?.rule) ruleForm.value = { ...res.rule };
    const mt = res?.my_target;
    if (mt) {
      const initKm = mt.explicit_target_km ?? mt.effective_target_km ?? 100;
      myTargetInput.value = String(initKm > 0 ? initKm : 100);
      myTargetNote.value = mt.note || "";
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || "加载失败", icon: "none" });
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.visible, props.clubId],
  () => {
    if (props.visible) {
      tab.value = "my_target";
      fetchOverview();
    }
  },
  { immediate: true }
);

function onMonthChange(e: any) {
  const val = String(e?.detail?.value || "").slice(0, 7);
  if (val) {
    ym.value = val;
    fetchOverview();
  }
}

async function saveMyTarget() {
  if (savingTarget.value) return;
  const num = Number(myTargetInput.value);
  if (Number.isNaN(num) || num < 0) {
    uni.showToast({ title: "请输入有效公里数", icon: "none" });
    return;
  }
  savingTarget.value = true;
  try {
    await request(`/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/my-target`, "POST", {
      user_id: props.userId,
      ym: ym.value,
      target_km: num,
      note: myTargetNote.value,
    });
    uni.showToast({ title: "本月目标已保存 ✓", icon: "success" });
    await fetchOverview();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "保存失败", icon: "none" });
  } finally {
    savingTarget.value = false;
  }
}

async function saveRuleConfig() {
  if (savingRule.value) return;
  savingRule.value = true;
  try {
    await request(`/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/config`, "PUT", {
      operator_uid: props.userId,
      ...ruleForm.value,
      shortfall_rate_x: Math.max(0, Number(ruleForm.value.shortfall_rate_x) || 0),
      excess_rate_y: Math.max(0, Number(ruleForm.value.excess_rate_y) || 0),
      shortfall_cap_yuan: Math.max(0, Math.round(Number(ruleForm.value.shortfall_cap_yuan) || 0)),
      excess_cap_yuan: Math.max(0, Math.round(Number(ruleForm.value.excess_cap_yuan) || 0)),
    });
    uni.showToast({ title: "规则已保存 ✓", icon: "success" });
    await fetchOverview();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "仅跑团团长可设定规则", icon: "none" });
  } finally {
    savingRule.value = false;
  }
}

function executeRule() {
  if (executing.value) return;
  uni.showModal({
    title: "确认执行月度结算",
    content: `确认由团长执行 ${ym.value} 跑量规则结算并发送通知吗？执行后本月目标将锁定。`,
    success: async (mRes) => {
      if (!mRes.confirm) return;
      executing.value = true;
      try {
        await request(`/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/execute`, "POST", {
          operator_uid: props.userId,
          ym: ym.value,
          notify_members: true,
        });
        uni.showToast({ title: "已完成本月结算 ✓", icon: "success" });
        await fetchOverview();
      } catch (err: any) {
        uni.showToast({ title: err?.message || "执行失败", icon: "none" });
      } finally {
        executing.value = false;
      }
    },
  });
}

async function markItem(itemId: string, status: "settled" | "waived" | "pending") {
  try {
    await request(
      `/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/settlements/${encodeURIComponent(itemId)}/mark`,
      "POST",
      { operator_uid: props.userId, status }
    );
    uni.showToast({ title: "结算状态已更新 ✓", icon: "success" });
    await fetchOverview();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "操作失败", icon: "none" });
  }
}

function exportCsv() {
  const url = `${API_BASE_URL}/api/team/${encodeURIComponent(props.clubId)}/mileage-rule/export?operator_uid=${encodeURIComponent(props.userId)}&ym=${encodeURIComponent(ym.value)}`;
  uni.showLoading({ title: "正在生成台账..." });
  uni.downloadFile({
    url,
    success: (res) => {
      uni.hideLoading();
      if (res.statusCode === 200) {
        uni.openDocument({
          filePath: res.tempFilePath,
          showMenu: true,
          fail: () => {
            uni.setClipboardData({
              data: url,
              success: () => uni.showToast({ title: "已复制下载链接", icon: "none" }),
            });
          },
        });
      }
    },
    fail: () => {
      uni.hideLoading();
      uni.setClipboardData({
        data: url,
        success: () => uni.showToast({ title: "已复制下载链接", icon: "none" }),
      });
    },
  });
}
</script>

<style scoped>
.cmr-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10050;
  background: rgba(0, 0, 0, 0.72);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: stretch;
  --rgm-text: var(--rgm-ink);
  --rgm-text-2: var(--rgm-ink-2);
  --rgm-text-3: var(--rgm-ink-3);
}
.cmr-dialog {
  width: 100%;
  height: 86vh;
  max-height: 86vh;
  background: var(--rgm-card, #141418);
  border-top-left-radius: 32rpx;
  border-top-right-radius: 32rpx;
  border-top: 1rpx solid var(--rgm-line-solid, #27272F);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: constant(safe-area-inset-bottom);
  padding-bottom: env(safe-area-inset-bottom);
  box-sizing: border-box;
}
.cmr-handle {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: var(--rgm-line-2, rgba(255, 255, 255, 0.22));
  margin: 14rpx auto 4rpx;
  flex-shrink: 0;
}
.cmr-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16rpx;
  padding: 18rpx 28rpx 18rpx;
  border-bottom: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
}
.cmr-head-left { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6rpx; }
.cmr-title { font-size: 33rpx; font-weight: 800; color: var(--rgm-ink, #F4F4F6); line-height: 1.3; }
.cmr-sub { font-size: 22rpx; color: var(--rgm-ink-2, #A1A1AA); line-height: 1.35; }
.cmr-close-btn {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  background: var(--rgm-card-2, #1B1B22);
  color: var(--rgm-ink-2, #A1A1AA);
  font-size: 28rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.cmr-month-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16rpx 28rpx 0;
  flex-shrink: 0;
}
.cmr-month-lbl { font-size: 24rpx; font-weight: 700; color: var(--rgm-ink-2, #A1A1AA); }
.cmr-month-pill {
  padding: 10rpx 24rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-2, #1B1B22);
  border: 1rpx solid var(--rgm-line-2, rgba(255, 255, 255, 0.12));
  color: var(--rgm-ink, #F4F4F6);
  font-size: 24rpx;
  font-weight: 800;
}
.cmr-tabs {
  display: flex;
  gap: 8rpx;
  margin: 14rpx 28rpx 12rpx;
  padding: 6rpx;
  border-radius: 18rpx;
  background: var(--rgm-bg, #0B0B0E);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
}
.cmr-tab {
  flex: 1;
  height: 68rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  padding: 0 8rpx;
  border-radius: 14rpx;
  font-size: 25rpx;
  font-weight: 700;
  background: transparent;
  color: var(--rgm-ink-2, #A1A1AA);
  border: none;
}
.cmr-tab.active { background: var(--rgm-brand, #FC4C02); color: #FFFFFF; }
.cmr-scroll { flex: 1; height: 0; min-height: 0; width: 100%; }
.cmr-scroll-inner { padding: 10rpx 28rpx 48rpx; box-sizing: border-box; }
.cmr-card {
  background: var(--rgm-card-2, #1B1B22);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
  border-radius: 22rpx;
  padding: 26rpx 28rpx;
  margin-bottom: 20rpx;
}
.cmr-rule-banner { border-color: var(--rgm-brand-line, rgba(252, 76, 2, 0.35)); }
.cmr-card-head { display: flex; justify-content: space-between; align-items: center; gap: 12rpx; margin-bottom: 10rpx; }
.cmr-card-title { font-size: 30rpx; font-weight: 800; color: var(--rgm-ink, #F4F4F6); display: block; margin-bottom: 8rpx; }
.cmr-muted { font-size: 24rpx; color: var(--rgm-ink-2, #A1A1AA); display: block; line-height: 1.45; }
.cmr-notice { font-size: 24rpx; color: var(--rgm-green, #34D399); display: block; margin-top: 8rpx; line-height: 1.45; font-weight: 700; }
.cmr-warn { font-size: 24rpx; color: var(--rgm-red, #F87171); display: block; margin-top: 8rpx; font-weight: 700; }
.cmr-box-tip { padding: 14rpx 0; }
.cmr-big-num { font-size: 46rpx; font-weight: 900; color: var(--rgm-brand, #FC4C02); display: block; margin-bottom: 6rpx; }
.cmr-field { margin: 0 0 22rpx; }
.cmr-field-lbl { font-size: 24rpx; color: var(--rgm-ink-2, #D4D4D8); font-weight: 700; display: block; margin-bottom: 10rpx; line-height: 1.35; }
.cmr-two-col { display: flex; gap: 16rpx; margin-bottom: 22rpx; }
.cmr-col { flex: 1; min-width: 0; }
.cmr-input {
  width: 100%;
  height: 82rpx;
  min-height: 82rpx;
  line-height: 82rpx;
  background: var(--rgm-bg, #0B0B0E);
  border: 2rpx solid var(--rgm-line-2, rgba(255, 255, 255, 0.14));
  border-radius: 16rpx;
  padding: 0 24rpx;
  font-size: 27rpx;
  color: var(--rgm-ink, #F4F4F6);
  box-sizing: border-box;
}
.cmr-textarea {
  width: 100%;
  min-height: 156rpx;
  height: 156rpx;
  line-height: 1.55;
  background: var(--rgm-bg, #0B0B0E);
  border: 2rpx solid var(--rgm-line-2, rgba(255, 255, 255, 0.14));
  border-radius: 16rpx;
  padding: 20rpx 24rpx;
  font-size: 26rpx;
  color: var(--rgm-ink, #F4F4F6);
  box-sizing: border-box;
}
.cmr-preview-box {
  background: var(--rgm-brand-tint, rgba(252, 76, 2, 0.14));
  border: 1rpx solid var(--rgm-brand-line, rgba(252, 76, 2, 0.35));
  border-radius: 14rpx;
  padding: 16rpx 20rpx;
  margin-top: 4rpx;
}
.cmr-preview-txt { font-size: 23rpx; font-weight: 700; color: var(--rgm-brand-text, #FF7843); line-height: 1.45; }
.cmr-pill-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin: 12rpx 0 16rpx; }
.cmr-pill {
  padding: 12rpx 22rpx;
  border-radius: 999rpx;
  font-size: 24rpx;
  font-weight: 700;
  background: var(--rgm-card, #141418);
  color: var(--rgm-ink-2, #A1A1AA);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.1));
}
.cmr-pill.active { background: var(--rgm-brand-tint, rgba(252, 76, 2, 0.18)); color: var(--rgm-brand-text, #FC4C02); border-color: var(--rgm-brand-line, rgba(252, 76, 2, 0.45)); }
.cmr-status-pill { font-size: 22rpx; font-weight: 800; padding: 6rpx 16rpx; border-radius: 999rpx; background: var(--rgm-tint-2, rgba(255, 255, 255, 0.08)); color: var(--rgm-ink, #E4E4E7); flex-shrink: 0; }
.cmr-status-pill.excess, .cmr-status-pill.exact, .cmr-status-pill.settled { background: var(--rgm-green-tint, rgba(16, 185, 129, 0.2)); color: var(--rgm-green, #34D399); }
.cmr-status-pill.shortfall { background: var(--rgm-red-tint, rgba(239, 68, 68, 0.2)); color: var(--rgm-red, #F87171); }
.cmr-status-pill.pending { background: var(--rgm-amber-tint, rgba(245, 158, 11, 0.2)); color: var(--rgm-amber, #FBBF24); }
.cmr-kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12rpx; margin-bottom: 16rpx; }
.cmr-kpi-row-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12rpx; margin-top: 8rpx; }
.cmr-kpi { background: var(--rgm-card, #141418); border: 1rpx solid var(--rgm-line); border-radius: 16rpx; padding: 18rpx 10rpx; text-align: center; }
.cmr-kpi-num { font-size: 30rpx; font-weight: 900; color: var(--rgm-ink, #F4F4F6); display: block; }
.cmr-kpi-lbl { font-size: 21rpx; color: var(--rgm-ink-2, #A1A1AA); display: block; margin-top: 4rpx; }
.cmr-owner-actions { display: flex; gap: 12rpx; margin-bottom: 18rpx; align-items: center; }
.cmr-mem-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12rpx; }
.cmr-mem-name { font-size: 28rpx; font-weight: 800; color: var(--rgm-ink, #F4F4F6); display: block; margin-bottom: 4rpx; }
.cmr-mem-actions { display: flex; gap: 12rpx; margin-top: 14rpx; flex-wrap: wrap; }
.cmr-switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 16rpx;
  margin-bottom: 18rpx;
  border-bottom: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
}
.cmr-btn-primary {
  width: 100%;
  height: 86rpx;
  line-height: 86rpx;
  padding: 0 28rpx;
  margin: 22rpx 0 0;
  background: var(--rgm-brand, #FC4C02);
  color: #FFFFFF;
  border-radius: 18rpx;
  font-size: 28rpx;
  font-weight: 800;
  border: none;
  text-align: center;
  box-sizing: border-box;
}
.cmr-btn-primary::after { border: none; }
.cmr-btn-sec {
  height: 76rpx;
  line-height: 76rpx;
  padding: 0 22rpx;
  margin: 0;
  background: var(--rgm-card, rgba(255, 255, 255, 0.08));
  color: var(--rgm-ink, #F4F4F6);
  border-radius: 16rpx;
  font-size: 24rpx;
  font-weight: 700;
  border: 1rpx solid var(--rgm-line-2, rgba(255, 255, 255, 0.14));
  box-sizing: border-box;
}
.cmr-btn-sec::after { border: none; }
.cmr-btn-ok { background: var(--rgm-green, #10B981); color: #FFFFFF; border-radius: 14rpx; font-size: 24rpx; font-weight: 800; padding: 14rpx 20rpx; line-height: 1.2; border: none; margin: 0; }
.cmr-empty { padding: 80rpx 0; text-align: center; color: var(--rgm-ink-2, #A1A1AA); font-size: 28rpx; }
</style>
