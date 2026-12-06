<template>
  <view v-if="visible" class="psc-mask" :class="[themeClass, { 'psc-light': isVolt }]" @click="handleClose" @touchmove.stop.prevent>
    <view class="psc-dialog" @click.stop>
      <!-- Top Header -->
      <view class="psc-header">
        <view class="psc-title-wrap">
          <text class="psc-title">{{ cardMode === 'race' ? '🏅 完赛分享卡' : '📸 打卡分享卡' }}</text>
        </view>
        <view class="psc-close" @click="handleClose">✕</view>
      </view>

      <!-- Scrollable Controls + Live Poster Preview -->
      <scroll-view scroll-y class="psc-scroll">
        <!-- 1. Photo & Overlay Toolbar -->
        <view class="psc-controls-card">
          <!-- Mode Switcher: Daily Workout vs Completed Race -->
          <view v-if="completedRaces.length > 0" class="psc-control-group">
            <text class="psc-ctrl-label">🏆 类型：</text>
            <view class="psc-pill-row">
              <view
                class="psc-pill"
                :class="{ active: cardMode === 'workout' }"
                @click="handleSwitchCardMode('workout')"
              >
                🏃 日常训练打卡
              </view>
              <view
                class="psc-pill race-pill"
                :class="{ active: cardMode === 'race' }"
                @click="handleSwitchCardMode('race')"
              >
                🏅 完赛战报 ({{ completedRaces.length }})
              </view>
            </view>
          </view>

          <!-- Completed Races Selector (when in race mode) -->
          <view v-if="cardMode === 'race' && completedRaces.length > 0" class="psc-control-group">
            <text class="psc-ctrl-label">🏅 选择赛事：</text>
            <scroll-view scroll-x class="psc-runs-scroll">
              <view class="psc-runs-row">
                <view
                  v-for="rc in completedRaces"
                  :key="rc.id"
                  class="psc-run-chip race-chip"
                  :class="{ active: currentRaceId === String(rc.id) }"
                  @click="handleSelectRace(String(rc.id))"
                >
                  {{ rc.label }}
                </view>
              </view>
            </scroll-view>
          </view>

          <!-- Recent Runs Selector (when in workout mode) -->
          <view v-if="cardMode === 'workout' && recentRuns.length > 1" class="psc-control-group">
            <text class="psc-ctrl-label">🏃 跑步记录：</text>
            <scroll-view scroll-x class="psc-runs-scroll">
              <view class="psc-runs-row">
                <view
                  v-for="r in recentRuns"
                  :key="r.id"
                  class="psc-run-chip"
                  :class="{ active: currentActivityId === r.id }"
                  @click="handleSelectRun(r.id)"
                >
                  {{ r.label }}
                </view>
              </view>
            </scroll-view>
          </view>

          <!-- Poster Visual Style & Typography Switchers -->
          <view class="psc-control-group">
            <text class="psc-ctrl-label">🎨 卡片风格：</text>
            <view class="psc-pill-row">
              <view
                v-for="st in cardStyleOptions"
                :key="st.key"
                class="psc-pill"
                :class="{ active: cardStyle === st.key }"
                @click="setCardStyle(st.key)"
              >
                {{ st.label }}
              </view>
            </view>
          </view>

          <view class="psc-control-group">
            <text class="psc-ctrl-label">🔤 字体风格：</text>
            <view class="psc-pill-row">
              <view
                v-for="ft in fontStyleOptions"
                :key="ft.key"
                class="psc-pill"
                :class="{ active: fontStyle === ft.key }"
                @click="setFontStyle(ft.key)"
              >
                {{ ft.label }}
              </view>
            </view>
          </view>

          <!-- Photo Picker Row -->
          <view class="psc-photo-bar">
            <button class="psc-photo-btn primary" @click="handleChoosePhoto">
              <text class="btn-ic">🖼️</text>
              <text>{{ userPhotoPath ? "更换照片" : "选择照片 / 拍照" }}</text>
            </button>
            <button v-if="userPhotoPath" class="psc-photo-btn ghost" @click="handleClearPhoto">
              默认背景
            </button>
          </view>

          <view v-if="(cardStyle === 'revival' || cardStyle === 'zine') && userPhotoPath" class="psc-photo-bar psc-revive-bar">
            <button class="psc-photo-btn revive" :disabled="revivingPhoto" @click="handleStyleRedraw()">
              <text>{{
                cardStyle === "zine"
                  ? revivingPhoto
                    ? "📰 正在生成志画..."
                    : zinePhotoPath
                    ? "🔄 重新生成志画"
                    : "📰 转为极简志画"
                  : revivingPhoto
                  ? "🎨 正在绘制水彩..."
                  : revivedPhotoPath
                  ? "🔄 重新绘制水彩"
                  : "🎨 转为水彩手绘"
              }}</text>
            </button>
            <button v-if="cardStyle === 'zine' ? zinePhotoPath : revivedPhotoPath" class="psc-photo-btn ghost" @click="toggleUseStyledPhoto">
              {{ cardStyle === "zine" ? (useZinePhoto ? "看原图" : "看志画") : useRevivedPhoto ? "看原图" : "看手绘" }}
            </button>
          </view>

          <!-- Smart Face Centering & Vertical Framing Controls (visible when user photo is loaded) -->
          <view v-if="userPhotoPath" class="psc-control-group psc-face-box">
            <view class="psc-label-between">
              <text class="psc-ctrl-label">
                🎯 构图：
                <text class="psc-face-status">
                  {{ detectingFace ? "正在识别人脸位置..." : (faceDetected ? "✨ 已识别人脸" : "✨ 已锁定头部") }}
                </text>
              </text>
            </view>
            <view class="psc-pill-row">
              <view
                class="psc-pill"
                :class="{ active: focusPreset === 'auto' }"
                @click="applyFocusPreset('auto')"
              >
                🤖 自动人脸置中
              </view>
              <view
                class="psc-pill"
                :class="{ active: focusPreset === 'top' }"
                @click="applyFocusPreset('top')"
              >
                ⬆️ 露头顶
              </view>
              <view
                class="psc-pill"
                :class="{ active: focusPreset === 'upper' }"
                @click="applyFocusPreset('upper')"
              >
                👤 头部黄金位
              </view>
              <view
                class="psc-pill"
                :class="{ active: focusPreset === 'center' }"
                @click="applyFocusPreset('center')"
              >
                ⏺️ 几何正中
              </view>
              <view
                class="psc-pill"
                :class="{ active: focusPreset === 'bottom' }"
                @click="applyFocusPreset('bottom')"
              >
                ⬇️ 偏下全身
              </view>
            </view>
            <!-- Smooth Vertical Fine-Tune Slider -->
            <view class="psc-slider-row">
              <text class="psc-slider-lbl">上下微调</text>
              <slider
                class="psc-slider"
                :value="Math.round(photoFocusY * 100)"
                min="0"
                max="100"
                step="2"
                activeColor="#FC4C02"
                :backgroundColor="isVolt ? '#E5E7EB' : 'rgba(255,255,255,0.14)'"
                block-color="#FC4C02"
                block-size="18"
                @change="handleFocusSliderChange"
              />
              <text class="psc-slider-val">{{ Math.round(photoFocusY * 100) }}%</text>
            </view>
          </view>

          <!-- Overlay Mode Switcher (Map + Telemetry + Elevation on Photo) -->
          <view v-if="cardStyle === 'revival' || cardStyle === 'zine'" class="psc-control-group">
            <text class="psc-ctrl-label">🗺️ 图文排版：</text>
            <view class="psc-revival-hint">
              {{
                cardStyle === "zine"
                  ? "📰 极简志画模版采用复古植物纤维手工纸感与左下角彩色孔版拼贴构图，数据、随笔与落款轻盈分布于四周留白处，图文完全分离。"
                  : "🎨 纸感手绘模版自动保持白纸留白与图文分离，主要数据与教练手写评语排版在插画上下空白纸面，绝不遮挡画面。"
              }}
            </view>
          </view>
          <template v-else>
          <view class="psc-control-group">
            <text class="psc-ctrl-label">🗺️ 叠加图层：</text>
            <view class="psc-pill-row">
              <view
                class="psc-pill"
                :class="{ active: overlayMode === 'both' }"
                @click="setOverlayMode('both')"
              >
                🗺️+⛰️ 轨迹+海拔
              </view>
              <view
                class="psc-pill"
                :class="{ active: overlayMode === 'telemetry' }"
                @click="setOverlayMode('telemetry')"
              >
                ⚡ 间歇/配速心率
              </view>
              <view
                class="psc-pill"
                :class="{ active: overlayMode === 'map' }"
                @click="setOverlayMode('map')"
              >
                🗺️ 仅轨迹
              </view>
              <view
                class="psc-pill"
                :class="{ active: overlayMode === 'elevation' }"
                @click="setOverlayMode('elevation')"
              >
                ⛰️ 仅海拔
              </view>
              <view
                class="psc-pill"
                :class="{ active: overlayMode === 'none' }"
                @click="setOverlayMode('none')"
              >
                ✨ 纯净大片
              </view>
            </view>
          </view>

          <!-- Track Position Switcher -->
          <view v-if="overlayMode === 'both' || overlayMode === 'map'" class="psc-control-group">
            <text class="psc-ctrl-label">📍 轨迹位置：</text>
            <view class="psc-pill-row">
              <view
                class="psc-pill"
                :class="{ active: trackPosition === 'corner' }"
                @click="setTrackPosition('corner')"
              >
                右上角
              </view>
              <view
                class="psc-pill"
                :class="{ active: trackPosition === 'center' }"
                @click="setTrackPosition('center')"
              >
                居中大图
              </view>
            </view>
          </view>
          </template>

          <!-- Canova Commentary Switcher + Compact Plan Tag Toggle -->
          <view class="psc-control-group">
            <view class="psc-label-between">
              <text class="psc-ctrl-label">📝 打卡寄语：</text>
              <text class="psc-edit-toggle" @click="showCustomEdit = !showCustomEdit">
                {{ showCustomEdit ? "收起编辑 ▴" : "✍️ 微调文字" }}
              </text>
            </view>
            <view class="psc-pill-row">
              <view
                v-for="opt in commentaryOptions"
                :key="opt.key"
                class="psc-pill"
                :class="{ active: activeCommentaryKey === opt.key }"
                @click="handleSelectCommentary(opt)"
              >
                {{ opt.label }}
              </view>
            </view>
            <textarea
              v-if="showCustomEdit && activeCommentaryKey !== 'none'"
              v-model="customCommentary"
              class="psc-commentary-input"
              maxlength="80"
              placeholder="可自定义一句跑步寄语..."
              @blur="renderPosterCanvas"
            />
          </view>
        </view>

        <!-- 2. Generated Poster Image Preview -->
        <view class="psc-preview-container">
          <view v-if="loading || rendering" class="psc-loading-box">
            <view class="psc-spinner" />
            <text class="psc-loading-text">{{ loading ? "正在加载数据..." : "正在生成卡片..." }}</text>
          </view>

          <image
            v-if="posterImageUrl"
            :src="posterImageUrl"
            class="psc-poster-img"
            mode="widthFix"
            :show-menu-by-longpress="true"
            @click="handlePreviewFullImage"
          />

          <text v-if="posterImageUrl" class="psc-preview-hint">
            点击放大 · 长按转发/保存
          </text>
        </view>
      </scroll-view>

      <!-- Bottom Action Bar -->
      <view class="psc-footer">
        <button class="psc-action-btn share-btn" :disabled="!posterImageUrl || rendering" @click="handleShareImage">
          📲 转发
        </button>
        <button class="psc-action-btn save-btn" :disabled="!posterImageUrl || rendering" @click="handleSaveToAlbum">
          💾 保存
        </button>
      </view>

      <!-- Offscreen High-Res Canvas (750 x 1260) -->
      <canvas
        canvas-id="personalSharePosterCanvas"
        id="personalSharePosterCanvas"
        class="psc-hidden-canvas"
      />
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, getCurrentInstance, onBeforeUnmount } from "vue";
import { API_BASE_URL, request, getStoredUser, getActiveClubId, setTabBarHidden } from "../utils/api";
import { isVolt, themeClass } from "../utils/theme";
import { trackModal, trackClick } from "../utils/telemetry";

const props = defineProps<{
  visible: boolean;
  activityId?: string;
  targetDate?: string;
  raceId?: string;
  targetUid?: string;
}>();

const emit = defineEmits(["close"]);
const instance = getCurrentInstance();

const loading = ref(false);
const rendering = ref(false);
const shareData = ref<any>(null);

watch(
  () => props.visible,
  (val, oldVal) => {
    if (val && !oldVal) {
      trackModal("share_card", "打开朋友圈打卡战报卡片", "open", {
        activity_id: props.activityId || undefined,
        race_id: props.raceId || undefined,
      });
    } else if (!val && oldVal) {
      trackModal("share_card", "关闭朋友圈打卡战报卡片", "close");
    }
  }
);

// Workout vs Completed Race Mode
const cardMode = ref<"workout" | "race">("workout");
const recentRuns = ref<any[]>([]);
const completedRaces = ref<any[]>([]);
const currentActivityId = ref<string>("");
const currentRaceId = ref<string>("");

// User Photo & Smart Face Focus State
const userPhotoPath = ref<string>("");
const userPhotoWidth = ref<number>(0);
const userPhotoHeight = ref<number>(0);
const photoFocusX = ref<number>(0.5);
const photoFocusY = ref<number>(0.18);
const autoFocusX = ref<number>(0.5);
const autoFocusY = ref<number>(0.18);
const faceDetected = ref<boolean>(false);
const detectingFace = ref<boolean>(false);
const focusPreset = ref<"auto" | "top" | "upper" | "center" | "bottom">("auto");
const hasCustomSelectedPhoto = ref<boolean>(false);
const userPhotoBase64 = ref<string>("");
const revivedPhotoPath = ref<string>("");
const revivedPhotoBase64 = ref<string>("");
const revivedPhotoWidth = ref<number>(0);
const revivedPhotoHeight = ref<number>(0);
const revivingPhoto = ref<boolean>(false);
const useRevivedPhoto = ref<boolean>(false);
const zinePhotoPath = ref<string>("");
const zinePhotoBase64 = ref<string>("");
const zinePhotoWidth = ref<number>(0);
const zinePhotoHeight = ref<number>(0);
const useZinePhoto = ref<boolean>(false);

// Poster Style & Typography Options
type PosterStyleKey = "revival" | "zine" | "neon";
type FontStyleKey = "handwriting" | "athletic" | "bold";

const cardStyleOptions: Array<{ key: PosterStyleKey; label: string }> = [
  { key: "revival", label: "🎨 纸感手绘" },
  { key: "zine", label: "📰 极简志画" },
  { key: "neon", label: "⚡ 赛博黑金" },
];
const fontStyleOptions: Array<{ key: FontStyleKey; label: string }> = [
  { key: "handwriting", label: "✍️ 文艺手写" },
  { key: "athletic", label: "⚡ 速度斜体" },
  { key: "bold", label: "💪 现代黑体" },
];

const cardStyle = ref<PosterStyleKey>("revival");
const fontStyle = ref<FontStyleKey>("handwriting");
const handwritingFontsLoaded = ref<boolean>(false);
let handwritingFontsPromise: Promise<void> | null = null;

function ensureHandwritingFontsLoaded(): Promise<void> {
  if (handwritingFontsLoaded.value) return Promise.resolve();
  if (handwritingFontsPromise) return handwritingFontsPromise;

  handwritingFontsPromise = new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    if (typeof wx !== "undefined" && typeof wx.loadFontFace === "function") {
      const loadOne = (family: string, url: string) =>
        new Promise<void>((resOne) => {
          try {
            wx.loadFontFace({
              family,
              source: `url("${url}")`,
              global: true,
              scopes: ["webview", "native"],
              success: () => resOne(),
              fail: () => resOne(),
            });
          } catch (_) {
            resOne();
          }
        });

      const timer = setTimeout(() => {
        resolve();
      }, 2800);

      Promise.all([
        loadOne("RGMHandwriting", `${API_BASE_URL}/api/poster-assets/fonts/LongCang-Regular.ttf`),
        loadOne("RGMHandwritingEn", `${API_BASE_URL}/api/poster-assets/fonts/PatrickHand-Regular.ttf`),
      ]).then(() => {
        clearTimeout(timer);
        handwritingFontsLoaded.value = true;
        resolve();
      });
      return;
    }
    // #endif
    handwritingFontsLoaded.value = true;
    resolve();
  });
  return handwritingFontsPromise;
}

// Overlay Controls
const overlayMode = ref<"both" | "telemetry" | "map" | "elevation" | "none">("both");
const trackPosition = ref<"corner" | "center">("corner");
const showDailyPlan = ref<boolean>(false);

// Canova Commentary State
const commentaryOptions = ref<Array<{ key: string; label: string; text: string }>>([]);
const activeCommentaryKey = ref<string>("punchy");
const customCommentary = ref<string>("");
const showCustomEdit = ref(false);

// Generated Poster Temp File Path
const posterImageUrl = ref<string>("");

watch(
  () => [props.visible, props.raceId, props.activityId, props.targetUid],
  async ([val]) => {
    setTabBarHidden(Boolean(val), "share_card");
    if (val) {
      ensureHandwritingFontsLoaded().then(() => {
        if (props.visible && shareData.value && (cardStyle.value === "revival" || fontStyle.value === "handwriting")) {
          renderPosterCanvas();
        }
      });
      if (props.raceId) {
        cardMode.value = "race";
        currentRaceId.value = String(props.raceId);
        currentActivityId.value = "";
        await fetchShareCardData("", undefined, currentRaceId.value);
      } else {
        cardMode.value = "workout";
        currentRaceId.value = "";
        currentActivityId.value = props.activityId || "";
        await fetchShareCardData(currentActivityId.value, props.targetDate, "");
      }
    }
  },
  { immediate: true }
);

watch(isVolt, () => {
  if (props.visible && shareData.value) {
    renderPosterCanvas();
  }
});

function handleClose() {
  setTabBarHidden(false, "share_card");
  emit("close");
}

onBeforeUnmount(() => {
  setTabBarHidden(false, "share_card");
});

function setCardStyle(style: PosterStyleKey) {
  cardStyle.value = style;
  if (style === "revival") {
    fontStyle.value = "handwriting";
    ensureHandwritingFontsLoaded();
    if (userPhotoPath.value && !revivedPhotoBase64.value && !revivingPhoto.value) {
      handleStyleRedraw(undefined, "revival");
    }
  } else if (style === "zine") {
    if (userPhotoPath.value && !zinePhotoBase64.value && !revivingPhoto.value) {
      handleStyleRedraw(undefined, "zine");
    }
  }
  renderPosterCanvas();
}

function setFontStyle(style: FontStyleKey) {
  fontStyle.value = style;
  if (style === "handwriting") {
    ensureHandwritingFontsLoaded();
  }
  renderPosterCanvas();
}

function setOverlayMode(mode: "both" | "telemetry" | "map" | "elevation" | "none") {
  overlayMode.value = mode;
  if (mode === "telemetry" && activeCommentaryKey.value !== "none") {
    const ivOpt = commentaryOptions.value.find((o) => o.key === "interval");
    if (ivOpt) {
      activeCommentaryKey.value = ivOpt.key;
      customCommentary.value = ivOpt.text;
    }
  }
  renderPosterCanvas();
}

function setTrackPosition(pos: "corner" | "center") {
  trackPosition.value = pos;
  renderPosterCanvas();
}

function setShowDailyPlan(val: boolean) {
  if (showDailyPlan.value === val) return;
  showDailyPlan.value = val;
  renderPosterCanvas();
}

function handleHideCommentary() {
  activeCommentaryKey.value = "none";
  showCustomEdit.value = false;
  renderPosterCanvas();
}

async function handleSwitchCardMode(mode: "workout" | "race") {
  if (mode === cardMode.value) return;
  cardMode.value = mode;
  if (mode === "race") {
    const firstRaceId = currentRaceId.value || (completedRaces.value[0]?.id ? String(completedRaces.value[0].id) : "");
    currentRaceId.value = firstRaceId;
    await fetchShareCardData("", undefined, firstRaceId);
  } else {
    currentRaceId.value = "";
    const actId = currentActivityId.value || (recentRuns.value[0]?.id ? String(recentRuns.value[0].id) : "");
    await fetchShareCardData(actId, props.targetDate, "");
  }
}

async function handleSelectRun(actId: string) {
  if (!actId || (actId === currentActivityId.value && cardMode.value === "workout")) return;
  cardMode.value = "workout";
  currentActivityId.value = actId;
  currentRaceId.value = "";
  await fetchShareCardData(actId, undefined, "");
}

async function handleSelectRace(rId: string) {
  if (!rId || (rId === currentRaceId.value && cardMode.value === "race")) return;
  cardMode.value = "race";
  currentRaceId.value = rId;
  hasCustomSelectedPhoto.value = false;
  userPhotoBase64.value = "";
  revivedPhotoPath.value = "";
  revivedPhotoBase64.value = "";
  useRevivedPhoto.value = false;
  zinePhotoPath.value = "";
  zinePhotoBase64.value = "";
  zinePhotoWidth.value = 0;
  zinePhotoHeight.value = 0;
  useZinePhoto.value = false;
  await fetchShareCardData("", undefined, rId);
}

function handleSelectCommentary(opt: { key: string; label: string; text: string }) {
  activeCommentaryKey.value = opt.key;
  customCommentary.value = opt.text;
  renderPosterCanvas();
}

function applyFocusPreset(preset: "auto" | "top" | "upper" | "center" | "bottom") {
  focusPreset.value = preset;
  if (preset === "auto") {
    photoFocusX.value = autoFocusX.value;
    photoFocusY.value = autoFocusY.value;
  } else if (preset === "top") {
    photoFocusY.value = 0.06;
  } else if (preset === "upper") {
    photoFocusY.value = 0.18;
  } else if (preset === "center") {
    photoFocusY.value = 0.5;
  } else if (preset === "bottom") {
    photoFocusY.value = 0.78;
  }
  renderPosterCanvas();
}

function handleFocusSliderChange(e: any) {
  const val = Number(e?.detail?.value ?? 18);
  focusPreset.value = "upper";
  photoFocusY.value = Math.max(0, Math.min(1, val / 100));
  renderPosterCanvas();
}

/**
 * Reads local image file as base64 and calls backend OpenCV face focus detector
 */
function detectFaceFocusFromLocalPath(localPath: string, imgW: number, imgH: number, autoRevive = false) {
  // Set immediate smart portrait default (0.18 for vertical portrait photos so head is never cropped)
  const initialY = imgH > imgW * 1.05 ? 0.16 : 0.26;
  photoFocusX.value = 0.5;
  photoFocusY.value = initialY;
  autoFocusX.value = 0.5;
  autoFocusY.value = initialY;
  faceDetected.value = false;
  focusPreset.value = "auto";

  // #ifdef MP-WEIXIN
  try {
    if (typeof wx !== "undefined" && wx.getFileSystemManager) {
      detectingFace.value = true;
      const fs = wx.getFileSystemManager();
      fs.readFile({
        filePath: localPath,
        encoding: "base64",
        success: async (fileRes: any) => {
          try {
            const b64 = fileRes.data;
            if (!b64) {
              detectingFace.value = false;
              return;
            }
            userPhotoBase64.value = b64;
            if (autoRevive && (cardStyle.value === "revival" || cardStyle.value === "zine")) {
              handleStyleRedraw(b64, cardStyle.value);
            }
            const res: any = await request("/api/miniapp/detect-face-focus", "POST", {
              image_base64: b64,
            });
            detectingFace.value = false;
            if (res && res.success) {
              autoFocusX.value = typeof res.focus_x === "number" ? res.focus_x : 0.5;
              autoFocusY.value = typeof res.focus_y === "number" ? res.focus_y : initialY;
              faceDetected.value = !!res.face_detected;
              if (focusPreset.value === "auto") {
                photoFocusX.value = autoFocusX.value;
                photoFocusY.value = autoFocusY.value;
              }
            }
            if (focusPreset.value === "auto" || cardStyle.value === "revival" || cardStyle.value === "zine") {
              renderPosterCanvas();
            }
          } catch (_) {
            detectingFace.value = false;
            if (cardStyle.value === "revival" || cardStyle.value === "zine") {
              renderPosterCanvas();
            }
          }
        },
        fail: () => {
          detectingFace.value = false;
        },
      });
    }
  } catch (_) {
    detectingFace.value = false;
  }
  // #endif
}

function handleChoosePhoto() {
  uni.chooseImage({
    count: 1,
    sizeType: ["compressed", "original"],
    sourceType: ["album", "camera"],
    success: (res) => {
      const path = res.tempFilePaths?.[0];
      if (!path) return;
      hasCustomSelectedPhoto.value = true;
      userPhotoBase64.value = "";
      revivedPhotoPath.value = "";
      revivedPhotoBase64.value = "";
      revivedPhotoWidth.value = 0;
      revivedPhotoHeight.value = 0;
      useRevivedPhoto.value = false;
      zinePhotoPath.value = "";
      zinePhotoBase64.value = "";
      zinePhotoWidth.value = 0;
      zinePhotoHeight.value = 0;
      useZinePhoto.value = false;
      const shouldAutoRevive = cardStyle.value === "revival" || cardStyle.value === "zine";
      uni.getImageInfo({
        src: path,
        success: (info) => {
          const finalPath = info.path || path;
          const w = info.width || 800;
          const h = info.height || 1000;
          userPhotoPath.value = finalPath;
          userPhotoWidth.value = w;
          userPhotoHeight.value = h;
          detectFaceFocusFromLocalPath(finalPath, w, h, shouldAutoRevive);
          renderPosterCanvas();
        },
        fail: () => {
          userPhotoPath.value = path;
          userPhotoWidth.value = 800;
          userPhotoHeight.value = 1000;
          detectFaceFocusFromLocalPath(path, 800, 1000, shouldAutoRevive);
          renderPosterCanvas();
        },
      });
    },
  });
}

function handleClearPhoto() {
  hasCustomSelectedPhoto.value = false;
  userPhotoPath.value = "";
  userPhotoBase64.value = "";
  userPhotoWidth.value = 0;
  userPhotoHeight.value = 0;
  revivedPhotoPath.value = "";
  revivedPhotoBase64.value = "";
  revivedPhotoWidth.value = 0;
  revivedPhotoHeight.value = 0;
  useRevivedPhoto.value = false;
  zinePhotoPath.value = "";
  zinePhotoBase64.value = "";
  zinePhotoWidth.value = 0;
  zinePhotoHeight.value = 0;
  useZinePhoto.value = false;
  faceDetected.value = false;
  renderPosterCanvas();
}

function toggleUseStyledPhoto() {
  if (cardStyle.value === "zine") {
    if (!zinePhotoPath.value && !zinePhotoBase64.value) return;
    useZinePhoto.value = !useZinePhoto.value;
  } else {
    if (!revivedPhotoPath.value && !revivedPhotoBase64.value) return;
    useRevivedPhoto.value = !useRevivedPhoto.value;
  }
  renderPosterCanvas();
}

async function performStyleRedrawRequest(b64: string, targetStyle?: "revival" | "zine") {
  const effStyle: "revival" | "zine" = targetStyle || (cardStyle.value === "zine" ? "zine" : "revival");
  revivingPhoto.value = true;
  try {
    const res: any = await request("/api/miniapp/revive-photo", "POST", {
      image_base64: b64,
      style: effStyle,
    });
    if (res?.success && res?.image_base64) {
      const localPath = await writeBase64ToLocalFile(res.image_base64, effStyle === "zine" ? "psc_zine" : "psc_revived");
      if (effStyle === "zine") {
        zinePhotoBase64.value = res.image_base64;
        if (localPath) {
          zinePhotoPath.value = localPath;
        }
        zinePhotoWidth.value = 1024;
        zinePhotoHeight.value = 1024;
        useZinePhoto.value = true;
        cardStyle.value = "zine";
      } else {
        revivedPhotoBase64.value = res.image_base64;
        if (localPath) {
          revivedPhotoPath.value = localPath;
        }
        revivedPhotoWidth.value = 1024;
        revivedPhotoHeight.value = 1024;
        useRevivedPhoto.value = true;
        cardStyle.value = "revival";
        fontStyle.value = "handwriting";
      }
      renderPosterCanvas();
      uni.showToast({
        title: effStyle === "zine" ? "✨ 极简志画已完成" : "✨ 水彩手绘已完成",
        icon: "success",
      });
    } else {
      uni.showToast({ title: effStyle === "zine" ? "志画绘制失败，请重试" : "水彩绘制失败，请重试", icon: "none" });
    }
  } catch (e) {
    console.error("handleStyleRedraw error:", e);
    uni.showToast({ title: effStyle === "zine" ? "志画绘制失败，请重试" : "水彩绘制失败，请重试", icon: "none" });
  } finally {
    revivingPhoto.value = false;
  }
}

function handleStyleRedraw(preloadedB64?: string, targetStyle?: "revival" | "zine") {
  const effStyle: "revival" | "zine" = targetStyle || (cardStyle.value === "zine" ? "zine" : "revival");
  if (revivingPhoto.value) return;
  const cachedB64 = typeof preloadedB64 === "string" && preloadedB64 ? preloadedB64 : userPhotoBase64.value;
  if (cachedB64) {
    performStyleRedrawRequest(cachedB64, effStyle);
    return;
  }
  if (!userPhotoPath.value) return;
  // #ifdef MP-WEIXIN
  if (typeof wx !== "undefined" && wx.getFileSystemManager) {
    revivingPhoto.value = true;
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath: userPhotoPath.value,
      encoding: "base64",
      success: (fileRes: any) => {
        const b64 = fileRes?.data;
        if (!b64) {
          revivingPhoto.value = false;
          return;
        }
        userPhotoBase64.value = b64;
        performStyleRedrawRequest(b64, effStyle);
      },
      fail: () => {
        revivingPhoto.value = false;
        uni.showToast({ title: "读取照片失败", icon: "none" });
      },
    });
    return;
  }
  // #endif
  uni.showToast({ title: "当前端暂不支持本地读取照片", icon: "none" });
}

async function fetchShareCardData(actId?: string, dateStr?: string, rId?: string) {
  const u = getStoredUser();
  const uid = String(u?.id || "").trim();
  if (!uid) {
    uni.showToast({ title: "请先登录账号", icon: "none" });
    return;
  }
  if (props.targetUid && String(props.targetUid).trim() !== uid) {
    uni.showToast({ title: "仅本人可分享自己的打卡记录", icon: "none" });
    handleClose();
    return;
  }

  loading.value = true;
  try {
    let envVer = "release";
    // #ifdef MP-WEIXIN
    try {
      if (typeof wx !== "undefined" && wx.getAccountInfoSync) {
        const acc = wx.getAccountInfoSync();
        envVer = acc?.miniProgram?.envVersion || "release";
      }
    } catch (_) {}
    // #endif

    const activeClubId = getActiveClubId() || "";
    const qs: string[] = [`env_version=${encodeURIComponent(envVer)}`];
    const viewerUid = getStoredUser()?.id || "";
    if (viewerUid) qs.push(`viewer_uid=${encodeURIComponent(viewerUid)}`);
    if (rId) {
      qs.push(`race_id=${encodeURIComponent(rId)}`);
    } else {
      if (actId) qs.push(`activity_id=${encodeURIComponent(actId)}`);
      if (dateStr) qs.push(`target_date=${encodeURIComponent(dateStr)}`);
    }
    if (activeClubId) qs.push(`club_id=${encodeURIComponent(activeClubId)}`);

    const res: any = await request(`/api/miniapp/personal-share-card/${encodeURIComponent(uid)}?${qs.join("&")}`);
    if (res && res.success) {
      shareData.value = res;
      recentRuns.value = res.recent_runs || [];
      completedRaces.value = res.completed_races || [];
      if (res.card_mode === "race" && res.selected_race?.id) {
        cardMode.value = "race";
        currentRaceId.value = String(res.selected_race.id);
      } else {
        cardMode.value = "workout";
        if (res.actual_data?.id) {
          currentActivityId.value = res.actual_data.id;
        }
      }

      // If in race mode and race has a saved photo (and user hasn't picked a manual override photo), auto-load it with face focus!
      if (res.card_mode === "race" && res.default_photo_base64 && !hasCustomSelectedPhoto.value) {
        const localRacePhoto = await writeBase64ToLocalFile(res.default_photo_base64, "psc_race_photo");
        if (localRacePhoto) {
          userPhotoPath.value = localRacePhoto;
          userPhotoBase64.value = res.default_photo_base64;
          const df = res.default_photo_focus || {};
          userPhotoWidth.value = df.width || 800;
          userPhotoHeight.value = df.height || 1000;
          autoFocusX.value = typeof df.focus_x === "number" ? df.focus_x : 0.5;
          autoFocusY.value = typeof df.focus_y === "number" ? df.focus_y : 0.18;
          photoFocusX.value = autoFocusX.value;
          photoFocusY.value = autoFocusY.value;
          faceDetected.value = !!df.face_detected;
          focusPreset.value = "auto";
        }
      }

      const isIntervalWorkout = Boolean(res.workout_telemetry?.is_interval);
      if (isIntervalWorkout) {
        overlayMode.value = "telemetry";
      } else if (overlayMode.value === "telemetry" && !res.workout_telemetry?.has_splits && !res.workout_telemetry?.has_curve) {
        overlayMode.value = "both";
      }

      const rawOpts = Array.isArray(res.commentary_options) ? res.commentary_options : [];
      const opts = rawOpts.filter(
        (o: any) =>
          !(o?.key === "phys" && String(o?.label || "").includes("生理与负荷深评")) &&
          !(o?.key === "journal" && String(o?.label || "").includes("课目专项点评"))
      );
      commentaryOptions.value = opts;
      if (res.is_critique_hidden || opts.length === 0) {
        activeCommentaryKey.value = opts.length === 0 && !res.is_critique_hidden ? "none" : "punchy";
        customCommentary.value = "";
      } else if (activeCommentaryKey.value !== "none") {
        const preferredKey = isIntervalWorkout ? "interval" : (activeCommentaryKey.value === "interval" && !opts.some((o: any) => o.key === "interval") ? "punchy" : "punchy");
        const matchedOpt =
          opts.find((o: any) => o.key === preferredKey) ||
          opts.find((o: any) => o.key === "punchy") ||
          opts[0];
        activeCommentaryKey.value = matchedOpt?.key || "punchy";
        customCommentary.value = matchedOpt?.text || res.punchy_commentary || res.canova_commentary || "";
      }
      loading.value = false;
      await nextTick();
      setTimeout(() => {
        renderPosterCanvas();
      }, 80);
    } else {
      loading.value = false;
      uni.showToast({ title: "获取分享卡数据失败", icon: "none" });
    }
  } catch (e: any) {
    loading.value = false;
    console.error("fetchShareCardData error:", e);
    const errMsg = e?.detail || e?.message || "加载分享数据失败";
    uni.showToast({ title: String(errMsg).slice(0, 32), icon: "none" });
  }
}

function writeBase64ToLocalFile(b64: string, prefix: string): Promise<string> {
  return new Promise((resolve) => {
    if (!b64) {
      resolve("");
      return;
    }
    const cleanB64 = b64.replace(/^data:image\/\w+;base64,/, "").replace(/\s/g, "");
    // #ifdef MP-WEIXIN
    try {
      if (typeof wx !== "undefined" && wx.getFileSystemManager && wx.base64ToArrayBuffer) {
        const fs = wx.getFileSystemManager();
        const filePath = `${wx.env.USER_DATA_PATH}/${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}.jpg`;
        const buffer = wx.base64ToArrayBuffer(cleanB64);
        fs.writeFile({
          filePath,
          data: buffer,
          encoding: "binary",
          success: () => resolve(filePath),
          fail: () => resolve(""),
        });
        return;
      }
    } catch (_) {}
    // #endif
    resolve(`data:image/jpeg;base64,${cleanB64}`);
  });
}

function drawRoundedRect(
  ctx: any,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fillStyle?: string,
  strokeStyle?: string,
  lineWidth: number = 1
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fillStyle) {
    ctx.setFillStyle(fillStyle);
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.setLineWidth(lineWidth);
    ctx.setStrokeStyle(strokeStyle);
    ctx.stroke();
  }
}

/**
 * Applies the selected poster font personality cleanly after setFontSize (WeChat Canvas v1 safe).
 */
function applyCanvasFont(
  ctx: any,
  size: number,
  weight: "normal" | "bold" | "heavy" = "normal",
  isNumeric: boolean = false
) {
  try {
    ctx.setFontSize(size);
  } catch (_) {}
  const f = fontStyle.value;
  let fontStr = "";
  if (f === "handwriting") {
    const w = weight === "normal" ? "400" : "700";
    fontStr = isNumeric
      ? `${w} ${size}px "RGMHandwritingEn", "RGMHandwriting", "Kaiti SC", "STKaiti", cursive`
      : `${w} ${size}px "RGMHandwriting", "Kaiti SC", "STKaiti", "KaiTi", "Bradley Hand", cursive`;
  } else if (f === "athletic") {
    const w = weight === "normal" ? "600" : "900";
    fontStr = `${isNumeric ? "italic " : ""}${w} ${size}px -apple-system, "PingFang SC", "Helvetica Neue", sans-serif`;
  } else {
    const w = weight === "normal" ? "500" : "800";
    fontStr = `${w} ${size}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
  }
  try {
    ctx.font = fontStr;
  } catch (_) {}
}

/**
 * Computes conservative visual width of text at a given fontSize so CJK/Emoji/ASCII never overflow on any device font.
 */
function getTextVisualWidth(
  ctx: any,
  text: string,
  fontSize: number,
  weight: "normal" | "bold" | "heavy" = "normal",
  isNumeric: boolean = false
): number {
  if (!text) return 0;
  let heuristicW = 0;
  for (const ch of Array.from(text)) {
    const code = ch.codePointAt(0) || 0;
    if (code > 0xffff) {
      heuristicW += fontSize * 1.22;
    } else if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x3000 && code <= 0x303f)
    ) {
      heuristicW += fontSize * 1.03;
    } else {
      heuristicW += fontSize * 0.58;
    }
  }
  try {
    applyCanvasFont(ctx, fontSize, weight, isNumeric);
    const m = ctx.measureText(text);
    if (m && typeof m.width === "number" && m.width > 0) {
      return Math.max(m.width * 1.04, heuristicW);
    }
  } catch (_) {}
  return heuristicW;
}

/**
 * Automatically shrinks fontSize (from maxFontSize down to minFontSize) so `text` fits within `maxWidth`.
 */
function drawFittedText(
  ctx: any,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxFontSize: number,
  minFontSize: number = 12,
  weight: "normal" | "bold" | "heavy" = "normal",
  isNumeric: boolean = false
) {
  const clean = String(text || "").trim();
  if (!clean || maxWidth <= 10) return;

  let chosenSize = maxFontSize;
  while (chosenSize > minFontSize) {
    if (getTextVisualWidth(ctx, clean, chosenSize, weight, isNumeric) <= maxWidth) {
      break;
    }
    chosenSize -= 1;
  }

  applyCanvasFont(ctx, chosenSize, weight, isNumeric);
  if (getTextVisualWidth(ctx, clean, chosenSize, weight, isNumeric) <= maxWidth) {
    ctx.fillText(clean, x, y);
    return;
  }

  const chars = Array.from(clean);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const candidate = out + chars[i];
    if (getTextVisualWidth(ctx, candidate + "…", chosenSize, weight, isNumeric) > maxWidth) {
      break;
    }
    out = candidate;
  }
  ctx.fillText((out || chars[0] || "") + "…", x, y);
}

/**
 * Draws a right-aligned pill badge with horizontally centered text and returns the pill's left X coordinate.
 */
function drawRightAlignedPill(
  ctx: any,
  rightEdgeX: number,
  y: number,
  h: number,
  text: string,
  fontSize: number,
  bgFill: string,
  borderStroke: string,
  textColor: string,
  minW: number = 110
): number {
  const textW = getTextVisualWidth(ctx, text, fontSize, "bold", false);
  const pillW = Math.max(minW, Math.ceil(textW + 26));
  const pillX = rightEdgeX - pillW;
  drawRoundedRect(ctx, pillX, y, pillW, h, h / 2, bgFill, borderStroke, 1);
  applyCanvasFont(ctx, fontSize, "bold", false);
  ctx.setFillStyle(textColor);
  const textX = pillX + Math.max(10, (pillW - textW) / 2);
  ctx.fillText(text, textX, y + h * 0.68);
  return pillX;
}

function drawWrappedText(
  ctx: any,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number = 3,
  fontSize: number = 21,
  weight: "normal" | "bold" | "heavy" = "normal"
): number {
  if (!text) return y;
  applyCanvasFont(ctx, fontSize, weight, false);
  const chars = Array.from(text);
  let line = "";
  let lineCount = 0;
  let curY = y;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "\n") {
      ctx.fillText(line, x, curY);
      line = "";
      curY += lineHeight;
      lineCount++;
      if (lineCount >= maxLines) return curY;
      continue;
    }
    const testLine = line + ch;
    const w = getTextVisualWidth(ctx, testLine, fontSize, weight, false);
    if (w > maxWidth && line.length > 0) {
      if (lineCount === maxLines - 1) {
        ctx.fillText(line.slice(0, Math.max(1, line.length - 1)) + "…", x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      line = ch;
      curY += lineHeight;
      lineCount++;
    } else {
      line = testLine;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

/**
 * Draws the GPS route polyline onto the canvas inside (boxX, boxY, boxW, boxH)
 */
function drawGpsRouteOnPhoto(
  ctx: any,
  rawPoints: Array<{ lat: number; lng: number }>,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  withHudCard: boolean,
  isLightBackdrop: boolean = false
) {
  if (!rawPoints || rawPoints.length < 2) return;

  if (withHudCard) {
    drawRoundedRect(
      ctx,
      boxX,
      boxY,
      boxW,
      boxH,
      18,
      isLightBackdrop ? "rgba(255, 255, 255, 0.90)" : "rgba(10, 14, 23, 0.58)",
      isLightBackdrop ? "rgba(252, 76, 2, 0.32)" : "rgba(252, 76, 2, 0.45)",
      1.5
    );
    ctx.setFontSize(15);
    ctx.setFillStyle(isLightBackdrop ? "#C23800" : "#FF6B2B");
    ctx.fillText("🗺️ GPS 运动轨迹", boxX + 14, boxY + 24);
  }

  const padL = withHudCard ? 18 : 30;
  const padR = withHudCard ? 18 : 30;
  const padT = withHudCard ? 36 : 30;
  const padB = withHudCard ? 18 : 30;

  const plotX = boxX + padL;
  const plotY = boxY + padT;
  const plotW = boxW - padL - padR;
  const plotH = boxH - padT - padB;

  const lats = rawPoints.map((p) => p.lat);
  const lngs = rawPoints.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.4, Math.cos(midLatRad));

  const spanLat = Math.max(0.0005, maxLat - minLat);
  const spanLng = Math.max(0.0005, (maxLng - minLng) * cosLat);

  const scale = Math.min(plotW / spanLng, plotH / spanLat);
  const renderedW = spanLng * scale;
  const renderedH = spanLat * scale;
  const offsetX = plotX + (plotW - renderedW) / 2;
  const offsetY = plotY + (plotH - renderedH) / 2;

  const pts = rawPoints.map((p) => ({
    x: offsetX + (p.lng - minLng) * cosLat * scale,
    y: offsetY + (maxLat - p.lat) * scale,
  }));

  if (pts.length < 2) return;

  ctx.save();
  ctx.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.setLineCap("round");
  ctx.setLineJoin("round");
  ctx.setLineWidth(withHudCard ? 8 : 13);
  ctx.setStrokeStyle("rgba(252, 76, 2, 0.34)");
  ctx.stroke();

  ctx.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.setLineWidth(withHudCard ? 3.8 : 6);
  ctx.setStrokeStyle("#fc4c02");
  ctx.stroke();

  ctx.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.setLineWidth(withHudCard ? 1.4 : 2.2);
  ctx.setStrokeStyle("#FF8533");
  ctx.stroke();

  const startPt = pts[0];
  const endPt = pts[pts.length - 1];

  ctx.beginPath();
  ctx.arc(startPt.x, startPt.y, withHudCard ? 5 : 7.5, 0, Math.PI * 2);
  ctx.setFillStyle("#10b981");
  ctx.fill();
  ctx.setLineWidth(2);
  ctx.setStrokeStyle("#ffffff");
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(endPt.x, endPt.y, withHudCard ? 5.5 : 8, 0, Math.PI * 2);
  ctx.setFillStyle("#fc4c02");
  ctx.fill();
  ctx.setLineWidth(2);
  ctx.setStrokeStyle("#ffffff");
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws the Elevation Profile mountain curve at the bottom of the Hero Photo
 */
function drawElevationOnPhoto(
  ctx: any,
  elevProfile: Array<{ dist_km: number; elevation_m: number }>,
  elevGainM: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  isLightBackdrop: boolean = false
) {
  if (!elevProfile || elevProfile.length < 2) return;

  const elevs = elevProfile.map((e) => e.elevation_m);
  const minE = Math.min(...elevs);
  const maxE = Math.max(...elevs);
  const diffE = Math.max(8, maxE - minE);
  const totalDist = Math.max(0.1, elevProfile[elevProfile.length - 1].dist_km || 1);

  ctx.setFontSize(15);
  ctx.setFillStyle(isLightBackdrop ? "#0369a1" : "#38bdf8");
  ctx.fillText(
    `⛰️ 海拔剖面 · 累计爬升 +${Math.round(elevGainM)}m · 最高 ${Math.round(maxE)}m`,
    boxX + 16,
    boxY + 20
  );

  const chartL = boxX + 16;
  const chartR = boxX + boxW - 16;
  const chartT = boxY + 32;
  const chartB = boxY + boxH - 22;
  const chartW = chartR - chartL;
  const chartH = chartB - chartT;

  let peakPt = { x: chartL, y: chartT, elev: elevProfile[0].elevation_m };
  const pts = elevProfile.map((item, idx) => {
    const ratioX = totalDist > 0 ? item.dist_km / totalDist : idx / (elevProfile.length - 1);
    const x = chartL + Math.max(0, Math.min(1, ratioX)) * chartW;
    const y = chartB - ((item.elevation_m - minE) / diffE) * chartH;
    if (item.elevation_m >= peakPt.elev) {
      peakPt = { x, y, elev: item.elevation_m };
    }
    return { x, y };
  });

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, chartB);
  pts.forEach((p) => ctx.lineTo(p.x, p.y));
  ctx.lineTo(pts[pts.length - 1].x, chartB);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, chartT, 0, chartB);
  grad.addColorStop(0, isLightBackdrop ? "rgba(2, 132, 199, 0.28)" : "rgba(56, 189, 248, 0.42)");
  grad.addColorStop(1, isLightBackdrop ? "rgba(2, 132, 199, 0.03)" : "rgba(56, 189, 248, 0.04)");
  ctx.setFillStyle(grad);
  ctx.fill();

  ctx.beginPath();
  pts.forEach((p, idx) => {
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.setLineWidth(3);
  ctx.setLineCap("round");
  ctx.setLineJoin("round");
  ctx.setStrokeStyle(isLightBackdrop ? "#0284c7" : "#38bdf8");
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(peakPt.x, peakPt.y, 4.5, 0, Math.PI * 2);
  ctx.setFillStyle(isLightBackdrop ? "#FC4C02" : "#FF6B2B");
  ctx.fill();
  ctx.setLineWidth(1.5);
  ctx.setStrokeStyle(isLightBackdrop ? "#ffffff" : "#090b10");
  ctx.stroke();

  const peakLabelX = Math.max(chartL + 36, Math.min(chartR - 36, peakPt.x));
  ctx.setFontSize(14);
  ctx.setFillStyle(isLightBackdrop ? "#C23800" : "#FF6B2B");
  ctx.fillText(`▲${Math.round(peakPt.elev)}m`, peakLabelX - 24, Math.max(chartT + 12, peakPt.y - 8));

  ctx.setFontSize(14);
  ctx.setFillStyle(isLightBackdrop ? "#4b5667" : "rgba(255, 255, 255, 0.72)");
  ctx.fillText("0 km", chartL, boxY + boxH - 4);
  ctx.fillText(`${(totalDist / 2).toFixed(1)} km`, chartL + chartW / 2 - 22, boxY + boxH - 4);
  ctx.fillText(`${totalDist.toFixed(2)} km`, chartR - 56, boxY + boxH - 4);
  ctx.restore();
}

function formatPauseCnMiniapp(secVal: number): string {
  const s = Math.max(0, Math.round(secVal || 0));
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}分${rem < 10 ? "0" : ""}${rem}秒`;
  }
  return `${s}s`;
}

function drawCenteredTextMiniapp(ctx: any, text: string, cx: number, y: number, fontSize: number, weight: "normal" | "bold" | "heavy" = "normal", isNumeric = false) {
  const w = getTextVisualWidth(ctx, text, fontSize, weight, isNumeric);
  applyCanvasFont(ctx, fontSize, weight, isNumeric);
  ctx.fillText(text, cx - w / 2, y);
}

function drawTelemetryHudOnPhoto(
  ctx: any,
  wt: any,
  act: any,
  trk: any,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  isLightBackdrop: boolean = false
) {
  const glassBg = isLightBackdrop ? "rgba(255, 255, 255, 0.90)" : "rgba(8, 12, 22, 0.78)";
  const glassBd = isLightBackdrop ? "rgba(252, 76, 2, 0.34)" : "rgba(255, 255, 255, 0.18)";
  const textPri = isLightBackdrop ? "#0F172A" : "#FFFFFF";
  const textMut = isLightBackdrop ? "#64748B" : "#CBD5E1";
  const paceColor = isLightBackdrop ? "#0D9488" : "#2DD4BF";
  const hrColor = isLightBackdrop ? "#E11D48" : "#F43F5E";
  const pauseColor = isLightBackdrop ? "#0369A1" : "#38BDF8";
  const pauseBg = isLightBackdrop ? "rgba(2, 132, 199, 0.13)" : "rgba(56, 189, 248, 0.20)";
  const accentGold = isLightBackdrop ? "#C2410C" : "#FFD166";

  drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 18, glassBg, glassBd, 1.4);

  const inX = boxX + 14;
  const inW = boxW - 28;
  const isIv = Boolean(wt?.is_interval);
  const bars: any[] = Array.isArray(wt?.bars) ? wt.bars : [];
  const curvePts: any[] = Array.isArray(wt?.curve_points) ? wt.curve_points : [];
  const pauseBands: any[] = Array.isArray(wt?.pause_bands) ? wt.pause_bands : [];

  // Top Header + Legend
  const paceValStr = String(wt?.overall_pace_str || act?.avg_pace_str || "—");
  const hudTitle = isIv
    ? `${wt.short_tag || "⚡ 间歇主课"} · 真配速 ${wt.work_pace_str}/km`
    : wt?.short_tag
    ? `${wt.short_tag} · 均速 ${paceValStr}/km`
    : `📊 分段配速 × 心率 (${Number(act?.distance_km || 0).toFixed(2)}km)`;
  ctx.setFillStyle(textPri);
  drawFittedText(ctx, hudTitle, inX, boxY + 23, inW - 140, 14, 11, "bold");

  ctx.setFillStyle(textMut);
  applyCanvasFont(ctx, 11, "bold");
  const hrLbl = "心率";
  const hrW = getTextVisualWidth(ctx, hrLbl, 11, "bold");
  ctx.fillText(hrLbl, inX + inW - hrW, boxY + 22);
  drawRoundedRect(ctx, inX + inW - hrW - 13, boxY + 13, 9, 9, 2, hrColor);

  const pLbl = "配速";
  const pW = getTextVisualWidth(ctx, pLbl, 11, "bold");
  const pX = inX + inW - hrW - 24 - pW;
  ctx.fillText(pLbl, pX, boxY + 22);
  drawRoundedRect(ctx, pX - 13, boxY + 13, 9, 9, 2, paceColor);

  // Split height: Upper Bars (42%), Lower Pace x HR Curve (58%)
  const topChartY = boxY + 32;
  const availH = boxH - 42;
  const barZoneH = Math.round(availH * 0.42);
  const waveZoneY = topChartY + barZoneH + 10;
  const waveZoneH = boxY + boxH - 10 - waveZoneY;

  // Upper Zone: Rep/Split Bars
  if (bars.length >= 2) {
    const validSecs = bars.map((b) => Number(b.pace_sec || 0)).filter((v) => v > 0);
    const minP = Math.min(...validSecs);
    const maxP = Math.max(...validSecs);
    const spanP = Math.max(8, maxP - minP);
    const hasPauseBadges = bars.length <= 6 && bars.some((b) => b.pause_after_label);
    const baseY = topChartY + barZoneH - 16;
    const maxBH = Math.max(30, baseY - (topChartY + 20));
    const nBars = bars.length;
    const gapW = hasPauseBadges ? Math.min(68, Math.max(38, inW * 0.12)) : Math.max(8, Math.min(20, (inW * 0.24) / Math.max(1, nBars - 1)));
    const barW = (inW - gapW * (nBars - 1)) / nBars;

    const trendPts: Array<{ x: number; y: number }> = [];
    bars.forEach((b, idx) => {
      const bx = inX + idx * (barW + gapW);
      const pVal = Number(b.pace_sec || maxP);
      const ratio = Math.max(0.42, Math.min(0.95, 0.48 + ((maxP - pVal) / spanP) * 0.44));
      const bh = maxBH * ratio;
      const by = baseY - bh;
      const bCx = bx + barW / 2;
      trendPts.push({ x: bCx, y: by });

      const gBar = ctx.createLinearGradient(0, by, 0, baseY);
      if (b.is_fastest) {
        gBar.addColorStop(0, isLightBackdrop ? "#FC4C02" : "#FFD166");
        gBar.addColorStop(1, isLightBackdrop ? "#C2410C" : "#FC4C02");
      } else {
        gBar.addColorStop(0, "#FF7838");
        gBar.addColorStop(1, isLightBackdrop ? "#EA580C" : "rgba(154,42,0,0.88)");
      }
      drawRoundedRect(ctx, bx, by, barW, bh, 6, gBar as any, b.is_fastest ? accentGold : undefined, b.is_fastest ? 1.2 : 0);

      ctx.setFillStyle(b.is_fastest ? accentGold : textPri);
      drawCenteredTextMiniapp(ctx, String(b.pace_str || "—"), bCx, by - 5, nBars >= 8 ? 11 : 13, "bold", true);

      ctx.setFillStyle(textMut);
      drawCenteredTextMiniapp(ctx, String(b.label || `${idx + 1}`), bCx, baseY + 13, nBars >= 9 ? 10 : 11, "bold");

      if (hasPauseBadges && idx < nBars - 1 && b.pause_after_label) {
        const pxCenter = bx + barW + gapW / 2;
        const pw = Math.min(gapW - 4, 66);
        const ph = b.hr_after_pause ? 30 : 20;
        const py = baseY - ph - 4;
        drawRoundedRect(ctx, pxCenter - pw / 2, py, pw, ph, 6, pauseBg, pauseColor, 0.9);
        ctx.setFillStyle(pauseColor);
        drawCenteredTextMiniapp(ctx, String(b.pause_after_label), pxCenter, py + 13, 10, "bold");
        if (b.hr_after_pause) {
          drawCenteredTextMiniapp(ctx, `↓${b.hr_after_pause}`, pxCenter, py + 26, 9, "bold");
        }
      }
    });

    if (isIv && trendPts.length >= 4) {
      ctx.save();
      ctx.setStrokeStyle("#34D399");
      ctx.setLineWidth(1.8);
      try {
        ctx.setLineDash([4, 3]);
      } catch (_) {}
      ctx.beginPath();
      trendPts.forEach((pt, i) => {
        const ty = Math.max(topChartY + 6, pt.y - 18);
        if (i === 0) ctx.moveTo(pt.x, ty);
        else ctx.lineTo(pt.x, ty);
      });
      ctx.stroke();
      try {
        ctx.setLineDash([]);
      } catch (_) {}
      ctx.restore();
    }
  } else if (Array.isArray(trk?.points) && trk.points.length >= 2) {
    drawGpsRouteOnPhoto(ctx, trk.points, inX + 30, topChartY, inW - 60, barZoneH - 4, false, isLightBackdrop);
  }

  // Divider
  ctx.setFillStyle(isLightBackdrop ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.10)");
  ctx.fillRect(inX, waveZoneY - 4, inW, 1);

  // Lower Zone: Dual-Color Pace vs HR Curve (+ Sky-Blue Pause Bands)
  if (curvePts.length >= 4) {
    const cy0 = waveZoneY + 18;
    const cy1 = waveZoneY + waveZoneH - 16;
    const chH = Math.max(36, cy1 - cy0);
    const maxKm = Math.max(0.5, Number(curvePts[curvePts.length - 1]?.d || act?.distance_km || 1));

    ctx.setStrokeStyle(isLightBackdrop ? "rgba(15,23,42,0.07)" : "rgba(255,255,255,0.08)");
    ctx.setLineWidth(1);
    [0.3, 0.7].forEach((fr) => {
      const gy = cy0 + chH * fr;
      ctx.beginPath();
      ctx.moveTo(inX, gy);
      ctx.lineTo(inX + inW, gy);
      ctx.stroke();
    });

    pauseBands.forEach((pb) => {
      const bx = inX + Math.min(1, Math.max(0, Number(pb.d || 0) / maxKm)) * inW;
      const bw = 15;
      drawRoundedRect(ctx, bx - bw / 2, cy0, bw, chH, 3, pauseBg, pauseColor, 0.8);
      ctx.setFillStyle(pauseColor);
      drawCenteredTextMiniapp(ctx, String(pb.label || `${pb.sec}s`), bx, cy0 - 3, 9.5, "bold");
    });

    const spds: number[] = [];
    const hrs: number[] = [];
    curvePts.forEach((pt) => {
      if (pt.p && Number(pt.p) > 0) spds.push(3600.0 / Number(pt.p));
      if (pt.h && Number(pt.h) > 0) hrs.push(Number(pt.h));
    });
    const minS = spds.length ? Math.min(...spds) * 0.90 : 8.0;
    const maxS = spds.length ? Math.max(...spds) * 1.06 : 16.0;
    const spanS = Math.max(2.0, maxS - minS);
    const minH = hrs.length ? Math.min(...hrs) - 8 : 110;
    const maxH = hrs.length ? Math.max(...hrs) + 6 : 185;
    const spanH = Math.max(20, maxH - minH);

    const spdXY: Array<{ x: number; y: number }> = [];
    const hrXY: Array<{ x: number; y: number }> = [];
    curvePts.forEach((pt) => {
      const x = inX + Math.min(1, Math.max(0, Number(pt.d || 0) / maxKm)) * inW;
      if (pt.p && Number(pt.p) > 0) {
        const s = 3600.0 / Number(pt.p);
        spdXY.push({ x, y: cy1 - Math.min(1, Math.max(0, (s - minS) / spanS)) * (chH * 0.90) });
      }
      if (pt.h && Number(pt.h) > 0) {
        hrXY.push({ x, y: cy1 - Math.min(1, Math.max(0, (Number(pt.h) - minH) / spanH)) * (chH * 0.92) });
      }
    });

    if (spdXY.length >= 2) {
      const areaGrad = ctx.createLinearGradient(0, cy0, 0, cy1);
      areaGrad.addColorStop(0, isLightBackdrop ? "rgba(20,184,166,0.24)" : "rgba(45,212,191,0.32)");
      areaGrad.addColorStop(1, isLightBackdrop ? "rgba(20,184,166,0.02)" : "rgba(45,212,191,0.02)");
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(spdXY[0].x, cy1);
      spdXY.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.lineTo(spdXY[spdXY.length - 1].x, cy1);
      ctx.closePath();
      ctx.setFillStyle(areaGrad);
      ctx.fill();

      ctx.beginPath();
      spdXY.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.setLineCap("round");
      ctx.setLineJoin("round");
      ctx.setLineWidth(2.6);
      ctx.setStrokeStyle(paceColor);
      ctx.stroke();
      ctx.restore();
    }

    if (hrXY.length >= 2) {
      ctx.save();
      ctx.beginPath();
      hrXY.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.setLineCap("round");
      ctx.setLineJoin("round");
      ctx.setLineWidth(2.4);
      ctx.setStrokeStyle(hrColor);
      ctx.stroke();
      ctx.restore();
    }

    ctx.setFillStyle(textMut);
    applyCanvasFont(ctx, 10, "bold", true);
    ctx.fillText("0k", inX, cy1 + 12);
    drawCenteredTextMiniapp(ctx, `${(maxKm / 2).toFixed(1)}k`, inX + inW / 2, cy1 + 12, 10, "bold", true);
    const eTxt = `${maxKm.toFixed(1)}k`;
    ctx.fillText(eTxt, inX + inW - getTextVisualWidth(ctx, eTxt, 10, "bold", true), cy1 + 12);
  } else if (Array.isArray(trk?.elevation_profile) && trk.elevation_profile.length >= 2) {
    drawElevationOnPhoto(
      ctx,
      trk.elevation_profile,
      Number(act?.elevation_gain_meters || trk?.elevation_gain_m || 0),
      inX,
      waveZoneY + 2,
      inW,
      waveZoneH - 2,
      isLightBackdrop
    );
  }
}

async function getLocalImageAssetInfo(src: string): Promise<{ path: string; width: number; height: number }> {
  if (!src) return { path: "", width: 0, height: 0 };
  return new Promise((resolve) => {
    uni.getImageInfo({
      src,
      success: (info) =>
        resolve({
          path: info.path || src,
          width: info.width || 800,
          height: info.height || 800,
        }),
      fail: () => resolve({ path: src.startsWith("http") ? "" : src, width: 800, height: 800 }),
    });
  });
}

async function drawRevivalPosterMiniapp(
  ctx: any,
  d: any,
  qrLocalPath: string,
  avatarLocalPath: string,
  isZine = false
) {
  const W = 750;
  const H = 1260;
  const padX = isZine ? 56 : 68;
  const contentW = W - padX * 2;
  const usr = d.user || {};
  const plan = d.day_plan || {};
  const act = d.actual_data || {};
  const isRace = !!(plan.is_race || d.card_mode === "race");

  const paperBg = isZine ? "#F0E6D0" : "#F7F6F0";
  const paperZero = isZine ? "rgba(240,230,208,0)" : "rgba(247,246,240,0)";
  const paperOne = isZine ? "rgba(240,230,208,1)" : "rgba(247,246,240,1)";
  const accentHex = isZine ? "#C83E2B" : "#C2410C";
  const subtleHex = isZine ? "#746D60" : "#8C857B";
  const darkHex = isZine ? "#24211D" : "#1C1917";
  const bodyHex = isZine ? "#34302A" : "#292524";

  // 0. Paper backdrop + micro grain
  ctx.setFillStyle(paperBg);
  ctx.fillRect(0, 0, W, H);
  let seed = 13579;
  for (let i = 0; i < (isZine ? 750 : 520); i++) {
    seed = (seed * 9301 + 49297) % 233280;
    const rx = (seed / 233280) * W;
    seed = (seed * 9301 + 49297) % 233280;
    const ry = (seed / 233280) * H;
    ctx.setFillStyle(
      isZine
        ? i % 3 === 0
          ? "rgba(162, 154, 128, 0.34)"
          : "rgba(196, 176, 132, 0.32)"
        : i % 2 === 0
        ? "rgba(216, 211, 200, 0.38)"
        : "rgba(255, 255, 255, 0.50)"
    );
    ctx.fillRect(rx, ry, i % 3 === 0 ? 2 : 1.5, 1.5);
  }

  const runnerName = String(usr.display_name || "跑者").slice(0, 12);
  const dateDotStr = String(act.date || plan.date || "").replace(/-/g, ".");
  const runTitle = String(act.name || (isRace ? "比赛完赛手记" : "晨间慢跑")).trim();
  const distStr = Number(act.distance_km || 0).toFixed(2);
  const paceStr = String(act.avg_pace_str || "—");
  const durStr = String(act.duration_str || "00:00");
  const restSec = Number(
    act.rest_time_seconds ??
      Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
  );
  const hasRestTime = restSec >= 60;
  const movStr = String(act.moving_time_str || durStr);
  const elapStr = String(act.elapsed_time_str || movStr);
  const restStr = String(act.rest_time_str || "00:00");
  const hrStr = act.average_heartrate ? `心率 ${act.average_heartrate} bpm` : "";
  const elevStr = Number(act.elevation_gain_meters || 0) > 0 ? `爬升 +${Math.round(Number(act.elevation_gain_meters))}m` : "";

  // Zone 1: Upper-Left Metrics & Top-Right Runner Signature
  ctx.setFillStyle(subtleHex);
  applyCanvasFont(ctx, isZine ? 15 : 17, "normal", true);
  ctx.fillText(`${isRace ? "RACE ARCHIVE" : "MORNING RUN"} / ${dateDotStr}`, padX, 82);

  const avSz = 40;
  const avX = W - padX - avSz;
  const avY = 62;
  if (avatarLocalPath) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(avX + avSz / 2, avY + avSz / 2, avSz / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatarLocalPath, avX, avY, avSz, avSz);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(avX + avSz / 2, avY + avSz / 2, avSz / 2, 0, Math.PI * 2);
    ctx.setStrokeStyle(isZine ? "#C6BCA6" : "#D6D3C9");
    ctx.setLineWidth(1.2);
    ctx.stroke();
  } else {
    drawRoundedRect(ctx, avX, avY, avSz, avSz, 20, isZine ? "#E2D7C0" : "#E7E2D6", isZine ? "#C6BCA6" : "#D6D3C9", 1);
    ctx.setFillStyle(darkHex);
    applyCanvasFont(ctx, 19, "bold");
    ctx.fillText(runnerName.slice(0, 1), avX + 11, avY + 27);
  }

  const nameSz = 21;
  const fittedNameW = Math.min(165, getTextVisualWidth(ctx, runnerName, nameSz, "normal", false));
  ctx.setFillStyle(isZine ? bodyHex : "#44403C");
  drawFittedText(ctx, runnerName, avX - 12 - fittedNameW, 88, 165, nameSz, 16, "normal", false);

  if (!isZine) {
    ctx.setFillStyle(darkHex);
    drawFittedText(ctx, runTitle, padX, 134, 440, 32, 22, "bold", false);
  }

  applyCanvasFont(ctx, isZine ? 72 : 76, "bold", true);
  ctx.setFillStyle(darkHex);
  ctx.fillText(distStr, padX, isZine ? 188 : 224);
  const distW = getTextVisualWidth(ctx, distStr, isZine ? 72 : 76, "bold", true);
  applyCanvasFont(ctx, 26, "bold", true);
  ctx.setFillStyle(accentHex);
  ctx.fillText(" km", padX + distW + 2, isZine ? 188 : 222);

  const compPct = Number(act.completion_pct || 0);
  const metaParts = [
    `配速 ${paceStr}/km`,
    hasRestTime ? `总耗时 ${elapStr}` : isRace ? `净成绩 ${durStr}` : `用时 ${durStr}`,
    ...(hrStr ? [hrStr] : []),
    ...(elevStr ? [elevStr] : []),
  ];
  ctx.setFillStyle(isZine ? subtleHex : "#57534E");
  drawFittedText(ctx, metaParts.join("  ·  "), padX, isZine ? 236 : 268, contentW, isZine ? 20 : 22, 14, "normal", false);
  if (hasRestTime) {
    ctx.setFillStyle(accentHex);
    drawFittedText(
      ctx,
      `总奔跑时长 ${movStr}  ·  打卡/休息 ${restStr}`,
      padX,
      isZine ? 264 : 296,
      contentW,
      18,
      13,
      "normal",
      false
    );
  }
  if (showDailyPlan.value) {
    ctx.setFillStyle(subtleHex);
    drawFittedText(
      ctx,
      isRace ? `目标 ${plan.target_time || "完赛"}` : `计划达成 ${compPct}%`,
      padX,
      hasRestTime ? (isZine ? 290 : 320) : (isZine ? 268 : 298),
      contentW,
      16,
      13,
      "normal",
      false
    );
  }

  // Zone 2: Asymmetric Margin-Note Commentary
  const commX = isZine ? 210 : 128;
  const commW = W - padX - commX;
  const fallbackQuote = d.punchy_commentary || d.canova_commentary || "";
  const rawCommentary =
    activeCommentaryKey.value === "none" ? "" : (customCommentary.value || fallbackQuote).trim();
  const showCoachCard = Boolean(
    activeCommentaryKey.value !== "none" && (rawCommentary || d.is_critique_hidden)
  );
  const tagText = String(d.highlight_tag || d.verdict_badge || "").trim();
  const eyebrowText = `— ${isRace ? "Canova 完赛手记" : "Canova 随笔"}${tagText ? ` · ${tagText}` : ""}`;
  ctx.setFillStyle(accentHex);
  drawFittedText(ctx, eyebrowText, commX, 348, commW, isZine ? 18 : 20, 14, "normal", false);

  if (showCoachCard && rawCommentary) {
    const isLong = rawCommentary.length > 40;
    ctx.setFillStyle(bodyHex);
    drawWrappedText(
      ctx,
      `“${rawCommentary}”`,
      commX,
      392,
      commW,
      isLong ? 34 : 38,
      3,
      isLong ? (isZine ? 21 : 24) : isZine ? 24 : 28,
      "normal"
    );
  } else if (showCoachCard && d.is_critique_hidden) {
    ctx.setFillStyle(subtleHex);
    drawWrappedText(ctx, "教练随笔已设为隐私可见", commX, 396, commW, 34, 2, 22, "normal");
  } else {
    ctx.setFillStyle(isZine ? subtleHex : "#57534E");
    applyCanvasFont(ctx, isZine ? 22 : 24, "normal", false);
    ctx.fillText("“把每一次奔跑，写进日常纸页。”", commX, 398);
  }

  // Zone 3: Illustration Stage
  const isStyledReady = isZine
    ? Boolean(userPhotoPath.value && useZinePhoto.value && zinePhotoPath.value)
    : Boolean(userPhotoPath.value && useRevivedPhoto.value && revivedPhotoPath.value);
  const isRawUserPhoto = Boolean(userPhotoPath.value) && !isStyledReady;

  let illSrc = "";
  let illW = 800;
  let illH = 800;
  if (isStyledReady) {
    illSrc = isZine ? zinePhotoPath.value : revivedPhotoPath.value;
    illW = (isZine ? zinePhotoWidth.value : revivedPhotoWidth.value) || 1024;
    illH = (isZine ? zinePhotoHeight.value : revivedPhotoHeight.value) || 1024;
  } else if (isRawUserPhoto) {
    illSrc = userPhotoPath.value;
    illW = userPhotoWidth.value || 800;
    illH = userPhotoHeight.value || 1000;
  } else {
    const defInfo = await getLocalImageAssetInfo(
      `${API_BASE_URL}/api/poster-assets/${isZine ? "zine-runner.jpg" : "revival-runner.jpg"}`
    );
    illSrc = defInfo.path;
    illW = defInfo.width || 800;
    illH = defInfo.height || 800;
  }

  if (isZine) {
    const boxX = 52;
    const boxY = 568;
    const boxW = 410;
    const boxH = 546;
    if (illSrc) {
      if (!isRawUserPhoto) {
        const scale = Math.min(boxW / Math.max(1, illW), boxH / Math.max(1, illH));
        const drawW = Math.round(illW * scale);
        const drawH = Math.round(illH * scale);
        const drawX = boxX;
        const drawY = boxY + (boxH - drawH);
        ctx.drawImage(illSrc, drawX, drawY, drawW, drawH);
        const fSz = 12;
        const topF = ctx.createLinearGradient(0, drawY, 0, drawY + fSz);
        topF.addColorStop(0, paperOne);
        topF.addColorStop(1, paperZero);
        ctx.setFillStyle(topF);
        ctx.fillRect(drawX - 1, drawY - 1, drawW + 2, fSz + 1);
      } else {
        const scale = Math.max(boxW / Math.max(1, illW), boxH / Math.max(1, illH));
        const drawW = illW * scale;
        const drawH = illH * scale;
        const idealDrawX = boxX + boxW * 0.5 - drawW * photoFocusX.value;
        const idealDrawY = boxY + boxH * 0.28 - drawH * photoFocusY.value;
        const drawX = Math.min(boxX, Math.max(boxX + boxW - drawW, idealDrawX));
        const drawY = Math.min(boxY, Math.max(boxY + boxH - drawH, idealDrawY));
        ctx.save();
        ctx.beginPath();
        ctx.rect(boxX, boxY, boxW, boxH);
        ctx.clip();
        ctx.drawImage(illSrc, drawX, drawY, drawW, drawH);
        ctx.restore();
      }
    }

    ctx.setFillStyle(darkHex);
    drawFittedText(ctx, runTitle, boxX, 1152, 340, 23, 17, "normal", false);
    ctx.setFillStyle(subtleHex);
    drawFittedText(ctx, `ARCHIVE · ${dateDotStr} · ${distStr} KM · RISO PRINT · FRAG.`, boxX, 1184, 340, 11, 9, "normal", true);

    // Zone 4 (lower-right open space): Compact QR + right-aligned colophon
    const qrSize = 84;
    const qrX = W - padX - qrSize;
    const qrY = 1018;
    drawRoundedRect(ctx, qrX, qrY, qrSize, qrSize, 6, "#FBF8F0", "#C8BFA8", 1);
    if (qrLocalPath) {
      ctx.drawImage(qrLocalPath, qrX + 4, qrY + 4, qrSize - 8, qrSize - 8);
    }

    const rTag = `RUNNING ZINE · ${isRace ? "RACE ARCHIVE" : "DAILY LOG"}`;
    const rTagW = getTextVisualWidth(ctx, rTag, 11, "normal", true);
    ctx.setFillStyle(subtleHex);
    drawFittedText(ctx, rTag, W - padX - Math.min(280, rTagW), 1132, 280, 11, 9, "normal", true);

    const colLine = `万跑团 · ${runnerName} 的跑步手记`;
    const colW = getTextVisualWidth(ctx, colLine, 18, "normal", false);
    ctx.setFillStyle(darkHex);
    drawFittedText(ctx, colLine, W - padX - Math.min(280, colW), 1164, 280, 18, 14, "normal", false);
    return;
  }

  if (illSrc) {
    if (!isRawUserPhoto) {
      const boxX = 66;
      const boxY = 488;
      const boxW = 618;
      const boxH = 546;
      const scale = Math.min(boxW / Math.max(1, illW), boxH / Math.max(1, illH));
      const drawW = Math.round(illW * scale);
      const drawH = Math.round(illH * scale);
      const drawX = boxX + Math.round((boxW - drawW) / 2);
      const drawY = boxY + Math.round((boxH - drawH) / 2);
      ctx.drawImage(illSrc, drawX, drawY, drawW, drawH);

      const fSz = 26;
      const topF = ctx.createLinearGradient(0, drawY, 0, drawY + fSz);
      topF.addColorStop(0, paperOne);
      topF.addColorStop(1, paperZero);
      ctx.setFillStyle(topF);
      ctx.fillRect(drawX - 2, drawY - 2, drawW + 4, fSz + 2);

      const botF = ctx.createLinearGradient(0, drawY + drawH - fSz, 0, drawY + drawH);
      botF.addColorStop(0, paperZero);
      botF.addColorStop(1, paperOne);
      ctx.setFillStyle(botF);
      ctx.fillRect(drawX - 2, drawY + drawH - fSz, drawW + 4, fSz + 2);

      const leftF = ctx.createLinearGradient(drawX, 0, drawX + fSz, 0);
      leftF.addColorStop(0, paperOne);
      leftF.addColorStop(1, paperZero);
      ctx.setFillStyle(leftF);
      ctx.fillRect(drawX - 2, drawY - 2, fSz + 2, drawH + 4);

      const rightF = ctx.createLinearGradient(drawX + drawW - fSz, 0, drawX + drawW, 0);
      rightF.addColorStop(0, paperZero);
      rightF.addColorStop(1, paperOne);
      ctx.setFillStyle(rightF);
      ctx.fillRect(drawX + drawW - fSz, drawY - 2, fSz + 2, drawH + 4);
    } else {
      const cx = 375;
      const cy = 761;
      const rx = 250;
      const ry = 224;
      ctx.save();
      ctx.beginPath();
      for (let s = 0; s <= 64; s++) {
        const th = (s / 64) * Math.PI * 2;
        const wobble =
          1 + 0.055 * Math.sin(5 * th + 0.5) + 0.038 * Math.cos(9 * th - 1.1) + 0.02 * Math.sin(13 * th);
        const px = cx + Math.cos(th) * rx * wobble;
        const py = cy + Math.sin(th) * ry * wobble;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.clip();

      const pBoxX = 88;
      const pBoxY = 508;
      const pBoxW = 574;
      const pBoxH = 506;
      const scale = Math.max(pBoxW / Math.max(1, illW), pBoxH / Math.max(1, illH));
      const drawW = illW * scale;
      const drawH = illH * scale;
      const idealDrawX = pBoxX + pBoxW * 0.5 - drawW * photoFocusX.value;
      const idealDrawY = pBoxY + pBoxH * 0.28 - drawH * photoFocusY.value;
      const drawX = Math.min(pBoxX, Math.max(pBoxX + pBoxW - drawW, idealDrawX));
      const drawY = Math.min(pBoxY, Math.max(pBoxY + pBoxH - drawH, idealDrawY));
      ctx.drawImage(illSrc, drawX, drawY, drawW, drawH);

      const vigGrad = ctx.createCircularGradient
        ? ctx.createCircularGradient(cx, cy, Math.max(rx, ry) * 1.04)
        : null;
      if (vigGrad) {
        vigGrad.addColorStop(0, paperZero);
        vigGrad.addColorStop(0.65, "rgba(247,246,240,0.08)");
        vigGrad.addColorStop(1, "rgba(247,246,240,0.88)");
        ctx.setFillStyle(vigGrad);
        ctx.fillRect(66, 488, 618, 546);
      }
      ctx.restore();
    }
  }

  const capLine = `FIELD NOTE  /  ${dateDotStr}  ·  ${distStr} KM`;
  const capW = getTextVisualWidth(ctx, capLine, 16, "normal", true);
  ctx.setFillStyle(subtleHex);
  applyCanvasFont(ctx, 16, "normal", true);
  ctx.fillText(capLine, Math.round((W - capW) / 2), 1060);

  // Zone 4 (y = 1094 .. 1218): Bottom 万跑团 Archive Footer & Minimal QR
  ctx.setFillStyle("rgba(28, 25, 23, 0.10)");
  ctx.fillRect(padX, 1094, contentW, 1);

  const qrSize = 82;
  const qrX = W - padX - qrSize;
  const qrY = 1114;
  const leftMaxW = qrX - padX - 18;

  ctx.setFillStyle(subtleHex);
  drawFittedText(
    ctx,
    `RUNNING JOURNAL · ${isRace ? "RACE ARCHIVE" : "DAILY LOG"}`,
    padX,
    1138,
    leftMaxW,
    16,
    13,
    "normal",
    true
  );
  ctx.setFillStyle("#44403C");
  drawFittedText(
    ctx,
    `万跑团 · ${runnerName} 的跑步手记`,
    padX,
    1176,
    leftMaxW,
    23,
    17,
    "normal",
    false
  );

  drawRoundedRect(ctx, qrX, qrY, qrSize, qrSize, 10, "#FFFFFF", "#DED9CE", 1);
  if (qrLocalPath) {
    ctx.drawImage(qrLocalPath, qrX + 4, qrY + 4, qrSize - 8, qrSize - 8);
  }
}

let renderSeq = 0;

async function renderPosterCanvas() {
  if (!shareData.value) return;
  const mySeq = ++renderSeq;
  rendering.value = true;

  try {
    const d = shareData.value;
    const usr = d.user || {};
    const plan = d.day_plan || {};
    const act = d.actual_data || {};
    const trk = d.track_overlay || {};
    const isRace = !!(plan.is_race || d.card_mode === "race");

    const [qrLocalPath, avatarLocalPath] = await Promise.all([
      writeBase64ToLocalFile(d.qrcode_base64 || "", "psc_qr"),
      writeBase64ToLocalFile(usr.avatar_base64 || "", "psc_av"),
    ]);
    if (mySeq !== renderSeq) return;

    const W = 750;
    const H = 1260;
    const style = cardStyle.value;
    if (style === "revival" || style === "zine") {
      const isZine = style === "zine";
      const isStyledReady = isZine
        ? Boolean(userPhotoPath.value && useZinePhoto.value && zinePhotoBase64.value)
        : Boolean(userPhotoPath.value && useRevivedPhoto.value && revivedPhotoBase64.value);
      const activeIllB64 = isStyledReady
        ? isZine
          ? zinePhotoBase64.value
          : revivedPhotoBase64.value
        : userPhotoPath.value
        ? userPhotoBase64.value
        : "";
      const isRaw = isZine ? Boolean(userPhotoPath.value && !zinePhotoBase64.value) : false;
      try {
        const planPillText = isRace
          ? `目标 ${plan.target_time || "完赛"}${plan.badge_text ? ` · ${plan.badge_text}` : ""}`
          : `计划 ${plan.distance_km || 0}km · 达成 ${Number(act.completion_pct || 0)}%`;
        const fallbackQuote = d.punchy_commentary || d.canova_commentary || "";
        const rawComm = activeCommentaryKey.value === "none" ? "" : (customCommentary.value || fallbackQuote).trim();
        const renderRes: any = await request("/api/miniapp/render-revival-poster", "POST", {
          poster_style: style,
          font_style: fontStyle.value,
          illustration_base64: activeIllB64,
          is_raw_photo: isRaw,
          photo_focus_x: photoFocusX.value,
          photo_focus_y: photoFocusY.value,
          runner_name: String(usr.display_name || "跑者"),
          avatar_base64: usr.avatar_base64 || "",
          qrcode_base64: d.qrcode_base64 || "",
          date_str: String(act.date || plan.date || ""),
          title: String(act.name || (isRace ? "比赛完赛手记" : "晨间慢跑")),
          distance_km: Number(act.distance_km || 0),
          avg_pace_str: String(act.avg_pace_str || "—"),
          duration_str: String(act.duration_str || "00:00"),
          moving_time_str: String(act.moving_time_str || act.duration_str || "00:00"),
          elapsed_time_str: String(act.elapsed_time_str || act.duration_str || "00:00"),
          rest_time_str: String(act.rest_time_str || "00:00"),
          rest_time_seconds: Math.max(
            0,
            Math.round(
              Number(
                act.rest_time_seconds ??
                  Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
              )
            )
          ),
          avg_hr: act.average_heartrate ? Number(act.average_heartrate) : null,
          elevation_gain_m: Number(act.elevation_gain_meters || 0),
          is_race: isRace,
          show_daily_plan: showDailyPlan.value,
          plan_text: planPillText,
          highlight_tag: String(d.highlight_tag || d.verdict_badge || ""),
          commentary: rawComm,
          is_critique_hidden: Boolean(d.is_critique_hidden),
          hide_commentary: activeCommentaryKey.value === "none",
        });
        if (mySeq !== renderSeq) return;
        if (renderRes?.success && renderRes?.image_base64) {
          const localPoster = await writeBase64ToLocalFile(renderRes.image_base64, isZine ? "psc_zine_poster" : "psc_revival");
          if (mySeq !== renderSeq) return;
          if (localPoster) {
            posterImageUrl.value = localPoster;
            rendering.value = false;
            return;
          }
        }
      } catch (apiErr) {
        if (mySeq !== renderSeq) return;
        console.warn("render-revival-poster API fallback to local canvas:", apiErr);
      }
      if (mySeq !== renderSeq) return;
      const ctxRev = uni.createCanvasContext("personalSharePosterCanvas", instance?.proxy);
      await drawRevivalPosterMiniapp(ctxRev, d, qrLocalPath, avatarLocalPath, isZine);
      if (mySeq !== renderSeq) return;
      ctxRev.draw(false, () => {
        if (mySeq !== renderSeq) return;
        setTimeout(() => {
          if (mySeq !== renderSeq) return;
          uni.canvasToTempFilePath(
            {
              canvasId: "personalSharePosterCanvas",
              destWidth: W * 2,
              destHeight: H * 2,
              fileType: "jpg",
              quality: 0.92,
              success: (res) => {
                if (mySeq !== renderSeq) return;
                posterImageUrl.value = res.tempFilePath;
                rendering.value = false;
              },
              fail: () => {
                if (mySeq !== renderSeq) return;
                rendering.value = false;
              },
            },
            instance?.proxy
          );
        }, 220);
      });
      return;
    }
    const isNeon = true;
    const isLightPoster = false;
    const isLightHero = false;
    const ctx = uni.createCanvasContext("personalSharePosterCanvas", instance?.proxy);

    const accentColor = isRace ? "#FBBF24" : "#22D3EE";
    const secondaryAccent = isRace ? "#F59E0B" : "#FF5E1A";

    // ── 0. Poster Background & Outer Frame (Cyber Black-Gold Neon) ──
    const outerBg = "#05070D";
    const cardBg = "#080B14";
    const cardBorder = "rgba(34, 211, 238, 0.36)";

    ctx.setFillStyle(outerBg);
    ctx.fillRect(0, 0, W, H);
    drawRoundedRect(ctx, 20, 20, W - 40, H - 40, 28, cardBg, cardBorder, 1.5);

    const cX = 44;
    const cW = W - 88; // 662
    const runnerName = String(usr.display_name || "跑者").slice(0, 10);
    const dateLabel = String(act.date || plan.date || "").replace(/-/g, ".");
    const runTitleStr = `${isRace ? "🏅" : "🏃"} ${String(act.name || "户外跑步").slice(0, 14)}`;

    const fallbackQuote = d.punchy_commentary || d.canova_commentary || "";
    const rawCommentary =
      activeCommentaryKey.value === "none" ? "" : (customCommentary.value || fallbackQuote).trim();
    const showCoachCard = Boolean(
      activeCommentaryKey.value !== "none" && (rawCommentary || d.is_critique_hidden)
    );

    const fH = 114;
    const fY = H - 20 - 18 - fH; // 1108
    const cH = showCoachCard ? 164 : 0;
    const cY = showCoachCard ? fY - 14 - cH : fY; // 930 when shown
    const heroBottomY = (showCoachCard ? cY : fY) - 14; // 916 with quote, 1094 without quote

    // ── 2. Hero Photo Window ──
    let pX = cX;
    let pY = isLightPoster ? 104 : 44;
    let pW = cW;
    let pH = isLightPoster ? heroBottomY - pY - 188 : heroBottomY - pY;

    // In Polaroid/Minimal, draw top gallery header ABOVE the photo
    if (isLightPoster) {
      const avX = cX;
      const avY = 44;
      const avSize = 44;
      if (avatarLocalPath) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatarLocalPath, avX, avY, avSize, avSize);
        ctx.restore();
      } else {
        drawRoundedRect(ctx, avX, avY, avSize, avSize, 22, accentColor);
        applyCanvasFont(ctx, 20, "bold");
        ctx.setFillStyle("#FFFFFF");
        ctx.fillText(runnerName.slice(0, 1), avX + 12, avY + 30);
      }

      ctx.setFillStyle("#0F172A");
      drawFittedText(ctx, runnerName, cX + 56, 65, 290, 22, 16, "bold");
      ctx.setFillStyle("#64748B");
      drawFittedText(ctx, runTitleStr, cX + 56, 88, 320, 14, 11, "normal");

      ctx.setFillStyle(accentColor);
      const dw = getTextVisualWidth(ctx, dateLabel, 20, "bold", true);
      applyCanvasFont(ctx, 20, "bold", true);
      ctx.fillText(dateLabel, cX + cW - dw, 66);
      ctx.setFillStyle("#94A3B8");
      const subTag = isRace ? "完赛战报" : "每日打卡";
      const sw = getTextVisualWidth(ctx, subTag, 13, "normal");
      applyCanvasFont(ctx, 13, "normal");
      ctx.fillText(subTag, cX + cW - sw, 88);
    }

    // Clip & Paint Hero Surface
    ctx.save();
    drawRoundedRect(
      ctx,
      pX,
      pY,
      pW,
      pH,
      22,
      isLightHero ? "#F1F5F9" : "#111622"
    );
    ctx.clip();

    if (userPhotoPath.value) {
      let drawX = pX;
      let drawY = pY;
      let drawW = pW;
      let drawH = pH;
      if (userPhotoWidth.value > 0 && userPhotoHeight.value > 0) {
        const scale = Math.max(pW / userPhotoWidth.value, pH / userPhotoHeight.value);
        drawW = userPhotoWidth.value * scale;
        drawH = userPhotoHeight.value * scale;
        const targetBoxX = 0.48;
        const targetBoxY = isLightPoster ? 0.34 : 0.28;
        const idealDrawX = pX + pW * targetBoxX - drawW * photoFocusX.value;
        const idealDrawY = pY + pH * targetBoxY - drawH * photoFocusY.value;
        drawX = Math.min(pX, Math.max(pX + pW - drawW, idealDrawX));
        drawY = Math.min(pY, Math.max(pY + pH - drawH, idealDrawY));
      }
      ctx.drawImage(userPhotoPath.value, drawX, drawY, drawW, drawH);
    } else {
      const heroGrad = ctx.createLinearGradient(pX, pY, pX + pW, pY + pH);
      if (isLightHero) {
        heroGrad.addColorStop(0, "#FFF7ED");
        heroGrad.addColorStop(0.55, "#F8FAFC");
        heroGrad.addColorStop(1, "#EEF2FF");
      } else {
        heroGrad.addColorStop(0, "#0A1324");
        heroGrad.addColorStop(0.5, "#0B1120");
        heroGrad.addColorStop(1, "#180E29");
      }
      ctx.setFillStyle(heroGrad);
      ctx.fillRect(pX, pY, pW, pH);

      // Subtle architectural grid when using default backdrop
      ctx.setStrokeStyle(isLightHero ? "rgba(15,23,42,0.05)" : isNeon ? "rgba(34,211,238,0.08)" : "rgba(255,255,255,0.04)");
      ctx.setLineWidth(1);
      for (let gx = pX + 64; gx < pX + pW; gx += 76) {
        ctx.beginPath();
        ctx.moveTo(gx, pY);
        ctx.lineTo(gx, pY + pH);
        ctx.stroke();
      }
      for (let gy = pY + 64; gy < pY + pH; gy += 76) {
        ctx.beginPath();
        ctx.moveTo(pX, gy);
        ctx.lineTo(pX + pW, gy);
        ctx.stroke();
      }
    }

    // Magazine & Neon Gradient Vignettes + Overlaid Floating Header + Giant Data Spotlight
    if (!isLightPoster) {
      const topVig = ctx.createLinearGradient(0, pY, 0, pY + 120);
      topVig.addColorStop(0, "rgba(7, 9, 15, 0.72)");
      topVig.addColorStop(1, "rgba(7, 9, 15, 0.0)");
      ctx.setFillStyle(topVig);
      ctx.fillRect(pX, pY, pW, 120);

      const botVigH = 340;
      const botVig = ctx.createLinearGradient(0, pY + pH - botVigH, 0, pY + pH);
      botVig.addColorStop(0, "rgba(7, 9, 15, 0.0)");
      botVig.addColorStop(0.42, "rgba(7, 9, 15, 0.68)");
      botVig.addColorStop(1, "rgba(7, 9, 15, 0.94)");
      ctx.setFillStyle(botVig);
      ctx.fillRect(pX, pY + pH - botVigH, pW, botVigH);

      // Floating Top Identity Bar inside Hero
      const avX = pX + 20;
      const avY = pY + 18;
      const avSize = 44;
      if (avatarLocalPath) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatarLocalPath, avX, avY, avSize, avSize);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(avX + avSize / 2, avY + avSize / 2, avSize / 2, 0, Math.PI * 2);
        ctx.setLineWidth(1.5);
        ctx.setStrokeStyle(accentColor);
        ctx.stroke();
      } else {
        drawRoundedRect(ctx, avX, avY, avSize, avSize, 22, accentColor);
        applyCanvasFont(ctx, 20, "bold");
        ctx.setFillStyle("#FFFFFF");
        ctx.fillText(runnerName.slice(0, 1), avX + 12, avY + 30);
      }

      ctx.setFillStyle("#FFFFFF");
      drawFittedText(ctx, runnerName, avX + 54, avY + 21, 250, 21, 15, "bold");
      ctx.setFillStyle("rgba(255,255,255,0.78)");
      drawFittedText(ctx, runTitleStr, avX + 54, avY + 42, 260, 14, 11, "normal");

      const dateW = getTextVisualWidth(ctx, dateLabel, 20, "bold", true);
      applyCanvasFont(ctx, 20, "bold", true);
      ctx.setFillStyle(isNeon ? "#22D3EE" : isRace ? "#FBBF24" : "#FF8533");
      ctx.fillText(dateLabel, pX + pW - 20 - dateW, avY + 26);

      // Neon HUD corner brackets
      if (isNeon) {
        ctx.setStrokeStyle("rgba(34, 211, 238, 0.72)");
        ctx.setLineWidth(2.5);
        const bLen = 18;
        [
          [pX + 10, pY + 10, 1, 1],
          [pX + pW - 10, pY + 10, -1, 1],
          [pX + 10, pY + pH - 10, 1, -1],
          [pX + pW - 10, pY + pH - 10, -1, -1],
        ].forEach(([bx, by, dx, dy]) => {
          ctx.beginPath();
          ctx.moveTo(bx + dx * bLen, by);
          ctx.lineTo(bx, by);
          ctx.lineTo(bx, by + dy * bLen);
          ctx.stroke();
        });
      }
    }

    // ── 2B. GPS Track Overlay on Photo ──
    if (overlayMode.value === "both" || overlayMode.value === "map") {
      if (trackPosition.value === "corner") {
        const hudY = isLightPoster ? pY + 16 : pY + 64;
        const hudH = isLightPoster ? 156 : 168;
        drawGpsRouteOnPhoto(ctx, trk.points || [], pX + pW - 202 - 16, hudY, 202, hudH, true, isLightHero);
      } else {
        const centerTop = isLightPoster ? pY + 34 : pY + 120;
        const centerMaxH = Math.max(180, pH - (isLightPoster ? 140 : 380));
        drawGpsRouteOnPhoto(
          ctx,
          trk.points || [],
          pX + 95,
          centerTop,
          pW - 190,
          centerMaxH,
          false,
          isLightHero
        );
      }
    }

    // ── 2C. Elevation Curve Overlay (kept cleanly clear of text!) ──
    const wt = d.workout_telemetry || {};
    const ivFocusText = wt.is_interval
      ? `${wt.short_tag || "⚡ 间歇主课"} · 真配速 ${wt.work_pace_str}/km${
          Number(wt.total_pause_sec || 0) >= 40
            ? ` · 停表 ${formatPauseCnMiniapp(wt.total_pause_sec)}`
            : Number(wt.fade_sec || 0) < 0
            ? ` · 负劈 ${wt.fade_sec}s`
            : Number(wt.pace_delta_sec || 0) >= 8
            ? ` · 比均速快 ${wt.pace_delta_sec}"`
            : ""
        }`
      : "";
    const showIvPill = !showDailyPlan.value && overlayMode.value === "telemetry" && Boolean(ivFocusText);

    const hasElevPts = Array.isArray(trk.elevation_profile) && trk.elevation_profile.length >= 2;
    const showElev = (overlayMode.value === "both" || overlayMode.value === "elevation") && hasElevPts;
    if (showElev) {
      const elevBoxH = isLightPoster ? 104 : 96;
      const elevY = isLightPoster
        ? pY + pH - elevBoxH - 6
        : pY + pH - (showDailyPlan.value ? 298 : 254);
      drawElevationOnPhoto(
        ctx,
        trk.elevation_profile || [],
        Number(act.elevation_gain_meters || trk.elevation_gain_m || 0),
        pX + 10,
        elevY,
        pW - 20,
        elevBoxH,
        isLightHero
      );
    }

    // ── 2C-bis. Interval / Telemetry Pace & HR HUD Overlay (keeps upper photo clear for faces!) ──
    if (overlayMode.value === "telemetry") {
      const hudBoxH = isLightPoster ? 236 : 244;
      const hudBoxY = isLightPoster
        ? pY + pH - hudBoxH - 10
        : pY + pH - ((showDailyPlan.value || showIvPill) ? 246 : 212) - hudBoxH;
      drawTelemetryHudOnPhoto(
        ctx,
        wt,
        act,
        trk,
        pX + 14,
        hudBoxY,
        pW - 28,
        hudBoxH,
        isLightHero
      );
    }

    // ── 2D. Magazine & Neon Overlaid Hero Data (Giant Distance + Prominent Pace/Time/HR) ──
    const distValStr = Number(act.distance_km || 0).toFixed(2);
    const paceValStr = `${act.avg_pace_str || "—"}`;
    const durValStr = `${act.duration_str || "00:00"}`;
    const posterRestSec = Number(
      act.rest_time_seconds ??
        Math.max(0, Number(act.elapsed_time_seconds || 0) - Number(act.moving_time_seconds || 0))
    );
    const posterHasRest = posterRestSec >= 60;
    const posterMovStr = String(act.moving_time_str || durValStr);
    const posterElapStr = String(act.elapsed_time_str || posterMovStr);
    const posterRestStr = String(act.rest_time_str || "00:00");
    const posterDurNote = posterHasRest ? `总耗时 ${posterElapStr}  ·  打卡/休息 ${posterRestStr}` : "";
    const thirdLabel = act.average_heartrate ? "平均心率" : "累计爬升";
    const thirdVal = act.average_heartrate
      ? `${act.average_heartrate} bpm`
      : `+${Math.round(Number(act.elevation_gain_meters || 0))} m`;
    const compPct = Number(act.completion_pct || 0);
    const planPillText = isRace
      ? `🏁 目标 ${plan.target_time || "完赛"}${plan.badge_text ? ` · ${plan.badge_text}` : ""}`
      : `📋 计划 ${plan.distance_km || 0}km · 达成 ${compPct}%`;

    if (!isLightPoster) {
      const stripBaseY = posterHasRest ? pY + pH - 42 : pY + pH - 28;
      const distY = posterHasRest ? pY + pH - 124 : pY + pH - 110;

      if (showDailyPlan.value || showIvPill) {
        const pillText = showDailyPlan.value ? planPillText : ivFocusText;
        const pw = Math.min(pW - 44, Math.ceil(getTextVisualWidth(ctx, pillText, 14, "bold") + 28));
        drawRoundedRect(
          ctx,
          pX + 22,
          distY - 122,
          pw,
          30,
          15,
          showIvPill ? "rgba(252,76,2,0.24)" : isNeon ? "rgba(34,211,238,0.16)" : "rgba(255,255,255,0.14)",
          showIvPill ? "rgba(255,148,87,0.65)" : isNeon ? "rgba(34,211,238,0.45)" : "rgba(255,255,255,0.22)",
          1
        );
        ctx.setFillStyle(showIvPill ? "#FFD166" : isNeon ? "#67E8F9" : "#E2E8F0");
        drawFittedText(ctx, pillText, pX + 36, distY - 101, pw - 24, 14, 11, "bold");
      }

      // Giant Distance Headline
      applyCanvasFont(ctx, 98, "heavy", true);
      ctx.setFillStyle(isNeon ? "#22D3EE" : isRace ? "#FBBF24" : "#FF6B2B");
      ctx.fillText(distValStr, pX + 22, distY);
      const dw = getTextVisualWidth(ctx, distValStr, 98, "heavy", true);
      applyCanvasFont(ctx, 26, "bold", true);
      ctx.setFillStyle("#FFFFFF");
      ctx.fillText("KM", pX + 30 + dw, distY - 4);

      // 3 Prominent Sub-metrics (Pace emphasized!)
      const cols = [
        { lbl: "平均配速", val: `${paceValStr} /km`, sz: 34, clr: isNeon ? "#FFFFFF" : "#FFFFFF" },
        { lbl: posterHasRest ? "总奔跑时长" : (isRace ? "净成绩" : "运动用时"), val: posterHasRest ? posterMovStr : durValStr, sz: 30, clr: "#E2E8F0" },
        { lbl: thirdLabel, val: thirdVal, sz: 28, clr: act.average_heartrate ? "#FDA4AF" : "#7DD3FC" },
      ];
      const segW = (pW - 44) / 3;
      cols.forEach((col, i) => {
        const mx = pX + 22 + i * segW;
        applyCanvasFont(ctx, 13, "normal");
        ctx.setFillStyle("rgba(255,255,255,0.68)");
        ctx.fillText(col.lbl, mx, stripBaseY - 38);
        ctx.setFillStyle(col.clr);
        drawFittedText(ctx, col.val, mx, stripBaseY, segW - 14, col.sz, 20, "bold", true);
      });
      if (posterHasRest) {
        ctx.setFillStyle("rgba(251,191,36,0.94)");
        drawFittedText(
          ctx,
          `总消耗时长 ${posterElapStr}  ·  打卡/休息 ${posterRestStr}`,
          pX + 22,
          pY + pH - 16,
          pW - 44,
          13,
          10,
          "normal",
          true
        );
      }
    }

    ctx.restore();
    // Photo Window Border
    drawRoundedRect(
      ctx,
      pX,
      pY,
      pW,
      pH,
      22,
      undefined,
      "rgba(34,211,238,0.45)",
      1.5
    );

    // ── 3. Polaroid Dedicated Typography Data Band Below Photo ──
    if (isLightPoster) {
      const bandY = pY + pH + 14;
      const bandH = heroBottomY - bandY;
      drawRoundedRect(
        ctx,
        cX,
        bandY,
        cW,
        bandH,
        16,
        "#F8FAFC",
        "#E2E8F0",
        1
      );

      const distY = bandY + 90;
      applyCanvasFont(ctx, 84, "heavy", true);
      ctx.setFillStyle("#FC4C02");
      ctx.fillText(distValStr, cX + 22, distY);
      const dw = getTextVisualWidth(ctx, distValStr, 84, "heavy", true);
      applyCanvasFont(ctx, 22, "bold", true);
      ctx.setFillStyle("#475569");
      ctx.fillText("KM", cX + 28 + dw, distY - 3);

      if (showDailyPlan.value) {
        drawRightAlignedPill(
          ctx,
          cX + cW - 18,
          bandY + 20,
          30,
          planPillText,
          13,
          "#FFF5EE",
          "rgba(252,76,2,0.3)",
          "#C23800",
          140
        );
      } else if (overlayMode.value === "telemetry" && wt.is_interval && wt.work_pace_str) {
        drawRightAlignedPill(
          ctx,
          cX + cW - 18,
          bandY + 22,
          32,
          `⚡ 主课 ${wt.work_pace_str} /km`,
          14,
          "#FFF5EE",
          "rgba(252,76,2,0.42)",
          "#C23800",
          150
        );
      } else {
        const paceBadge = `${paceValStr} /km`;
        drawRightAlignedPill(
          ctx,
          cX + cW - 18,
          bandY + 22,
          32,
          `平均配速 ${paceBadge}`,
          14,
          "#0F172A",
          "#0F172A",
          "#FFFFFF",
          150
        );
      }

      // Hairline Divider
      ctx.setStrokeStyle("#E2E8F0");
      ctx.setLineWidth(1);
      ctx.beginPath();
      ctx.moveTo(cX + 22, bandY + 106);
      ctx.lineTo(cX + cW - 22, bandY + 106);
      ctx.stroke();

      const segW = (cW - 44) / 3;
      const bCols = [
        { lbl: "平均配速", val: `${paceValStr} /km`, clr: "#FC4C02", sz: 30 },
        { lbl: posterHasRest ? "总奔跑时长" : (isRace ? "完赛净时" : "运动用时"), val: posterHasRest ? posterMovStr : durValStr, clr: "#0F172A", sz: 28 },
        { lbl: thirdLabel, val: thirdVal, clr: "#334155", sz: 26 },
      ];
      bCols.forEach((col, i) => {
        const mx = cX + 22 + i * segW;
        applyCanvasFont(ctx, 13, "normal");
        ctx.setFillStyle("#64748B");
        ctx.fillText(col.lbl, mx, bandY + 128);
        ctx.setFillStyle(col.clr);
        drawFittedText(ctx, col.val, mx, bandY + 162, segW - 14, col.sz, 18, "bold", true);
      });
      if (posterDurNote) {
        const noteW = getTextVisualWidth(ctx, posterDurNote, 12, "normal", true);
        ctx.setFillStyle("#B45309");
        drawFittedText(
          ctx,
          posterDurNote,
          Math.max(cX + 22, cX + cW - 22 - Math.min(260, noteW)),
          bandY + 88,
          260,
          12,
          10,
          "normal",
          true
        );
      }
    }

    // ── 4. Concise Witty Coach Punchline Card (Optional) ──
    if (showCoachCard) {
      const cBg = "#0E1526";
      const cBorder = "rgba(34,211,238,0.36)";
      const barClr = "#22D3EE";

      ctx.save();
      drawRoundedRect(ctx, cX, cY, cW, cH, 18, cBg, cBorder, 1.5);
      ctx.clip();
      drawRoundedRect(ctx, cX, cY + 18, 6, cH - 36, 3, barClr);

      const tagText = String(
        d.highlight_tag || d.verdict_badge || (isRace ? "🏅 荣耀完赛" : "🎯 节奏在线")
      ).slice(0, 10);
      const tagLeftX = drawRightAlignedPill(
        ctx,
        cX + cW - 16,
        cY + 16,
        30,
        tagText,
        13,
        isLightPoster ? "#FFF5EE" : "rgba(34,211,238,0.14)",
        isLightPoster ? "rgba(252,76,2,0.3)" : "rgba(34,211,238,0.4)",
        isLightPoster ? "#C23800" : "#67E8F9",
        104
      );

      ctx.setFillStyle(isLightPoster ? "#0F172A" : isNeon ? "#67E8F9" : "#D8B4FE");
      drawFittedText(
        ctx,
        isRace ? "👨‍🏫 Canova 教练" : "👨‍🏫 Canova 教练点评",
        cX + 22,
        cY + 38,
        tagLeftX - (cX + 22) - 12,
        19,
        15,
        "bold"
      );

      if (rawCommentary) {
        const isLong = rawCommentary.length > 68;
        ctx.setFillStyle(isLightPoster ? "#1E293B" : "#F4F4F5");
        drawWrappedText(
          ctx,
          `“${rawCommentary}”`,
          cX + 22,
          cY + 76,
          cW - 48,
          isLong ? 27 : 34,
          3,
          isLong ? 17 : 21,
          "normal"
        );
      } else if (d.is_critique_hidden) {
        ctx.setFillStyle(isLightPoster ? "#64748B" : "#94A3B8");
        drawWrappedText(
          ctx,
          "🔒 教练点评已设为隐私可见",
          cX + 22,
          cY + 84,
          cW - 48,
          32,
          2,
          18,
          "normal"
        );
      }
      ctx.restore();
    }

    // ── 5. Minimal Brand & QR Footer ──
    ctx.save();
    drawRoundedRect(
      ctx,
      cX,
      fY,
      cW,
      fH,
      18,
      "#0B101D",
      cardBorder,
      1.2
    );
    ctx.clip();

    const qrBoxSize = 92;
    const qrBoxX = cX + cW - qrBoxSize - 16;
    const qrBoxY = fY + 11;
    const footerLeftMaxW = qrBoxX - (cX + 22) - 14;

    ctx.setFillStyle(accentColor);
    drawFittedText(
      ctx,
      isRace ? "🏅 万跑团 · 官方完赛战报" : "🏃 万跑团 · 每日打卡",
      cX + 22,
      fY + 42,
      footerLeftMaxW,
      16,
      13,
      "bold"
    );

    ctx.setFillStyle(isLightPoster ? "#0F172A" : "#FFFFFF");
    drawFittedText(ctx, `${runnerName} 邀你一起奔跑`, cX + 22, fY + 80, footerLeftMaxW, 24, 17, "bold");

    drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 12, "#FFFFFF", isLightPoster ? "#CBD5E1" : undefined, 1);
    if (qrLocalPath) {
      ctx.drawImage(qrLocalPath, qrBoxX + 5, qrBoxY + 5, qrBoxSize - 10, qrBoxSize - 10);
    } else {
      applyCanvasFont(ctx, 13, "bold");
      ctx.setFillStyle("#18181B");
      ctx.fillText("万跑团", qrBoxX + 18, qrBoxY + 52);
    }
    ctx.restore();

    if (mySeq !== renderSeq) return;
    ctx.draw(false, () => {
      if (mySeq !== renderSeq) return;
      setTimeout(() => {
        if (mySeq !== renderSeq) return;
        uni.canvasToTempFilePath(
          {
            canvasId: "personalSharePosterCanvas",
            destWidth: W * 2,
            destHeight: H * 2,
            fileType: "jpg",
            quality: 0.92,
            success: (res) => {
              if (mySeq !== renderSeq) return;
              posterImageUrl.value = res.tempFilePath;
              rendering.value = false;
            },
            fail: (err) => {
              if (mySeq !== renderSeq) return;
              console.error("canvasToTempFilePath error:", err);
              rendering.value = false;
              uni.showToast({ title: "生成卡片失败，请重试", icon: "none" });
            },
          },
          instance?.proxy
        );
      }, 220);
    });
  } catch (e) {
    console.error("renderPosterCanvas error:", e);
    if (mySeq === renderSeq) {
      rendering.value = false;
    }
  }
}

function handlePreviewFullImage() {
  if (!posterImageUrl.value) return;
  uni.previewImage({
    current: posterImageUrl.value,
    urls: [posterImageUrl.value],
  });
}

function handleSaveToAlbum() {
  if (!posterImageUrl.value) return;
  trackModal("share_card", "保存朋友圈战报海报到相册", "submit", { mode: cardMode.value });
  uni.showLoading({ title: "正在保存到相册..." });
  uni.saveImageToPhotosAlbum({
    filePath: posterImageUrl.value,
    success: () => {
      uni.hideLoading();
      uni.showToast({
        title: "已保存到相册，快去发朋友圈吧！",
        icon: "success",
        duration: 2800,
      });
    },
    fail: () => {
      uni.hideLoading();
      uni.previewImage({
        current: posterImageUrl.value,
        urls: [posterImageUrl.value],
      });
      uni.showToast({
        title: "请长按图片保存到手机相册",
        icon: "none",
        duration: 3000,
      });
    },
  });
}

function handleShareImage() {
  if (!posterImageUrl.value) return;
  // #ifdef MP-WEIXIN
  if (typeof wx !== "undefined" && (wx as any).showShareImageMenu) {
    (wx as any).showShareImageMenu({
      path: posterImageUrl.value,
      fail: () => {
        handlePreviewFullImage();
      },
    });
    return;
  }
  // #endif
  handlePreviewFullImage();
}
</script>

<style scoped>
.psc-mask {
  position: fixed;
  left: 0;
  top: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.82);
  z-index: 10050;
  display: flex;
  align-items: center;
  align-items: center;
  justify-content: center;
  padding: 24rpx;
}

.psc-dialog {
  width: 100%;
  max-width: 700rpx;
  max-height: 85vh;
  background: #12151e;
  border: 1rpx solid rgba(255, 255, 255, 0.14);
  border-radius: 32rpx;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 24rpx 64rpx rgba(0, 0, 0, 0.65);
}

.psc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 28rpx 18rpx;
  border-bottom: 1rpx solid rgba(255, 255, 255, 0.08);
}

.psc-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.psc-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #ffffff;
}

.psc-close {
  width: 56rpx;
  height: 56rpx;
  border-radius: 28rpx;
  background: rgba(255, 255, 255, 0.08);
  color: #d4d4d8;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
}

.psc-scroll {
  flex: 1;
  min-height: 0;
  max-height: 62vh;
  padding: 20rpx 24rpx;
  box-sizing: border-box;
}

.psc-controls-card {
  background: #181c28;
  border: 1rpx solid rgba(255, 255, 255, 0.08);
  border-radius: 22rpx;
  padding: 20rpx;
  margin-bottom: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.psc-photo-bar {
  display: flex;
  gap: 16rpx;
}

.psc-photo-btn {
  flex: 1;
  height: 72rpx;
  border-radius: 16rpx;
  font-size: 25rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  margin: 0;
}

.psc-photo-btn.primary {
  background: linear-gradient(135deg, #fc4c02, #ff7a00);
  color: #ffffff;
  border: none;
}

.psc-photo-btn.ghost {
  flex: 0.42;
  background: rgba(255, 255, 255, 0.08);
  color: #d4d4d8;
  border: 1rpx solid rgba(255, 255, 255, 0.15);
  font-size: 23rpx;
}

.psc-revive-bar {
  margin-top: -6rpx;
}

.psc-photo-btn.revive {
  background: rgba(245, 158, 11, 0.16);
  color: #fde68a;
  border: 1rpx solid rgba(251, 191, 36, 0.45);
  font-size: 23rpx;
}

.psc-revival-hint {
  background: #0e1118;
  border: 1rpx solid rgba(251, 191, 36, 0.28);
  border-radius: 14rpx;
  padding: 14rpx 16rpx;
  font-size: 21rpx;
  line-height: 1.5;
  color: #fde68a;
}

.psc-control-group {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.psc-face-box {
  background: var(--rgm-brand-tint);
  border: 1rpx solid var(--rgm-brand-line);
  border-radius: 16rpx;
  padding: 14rpx 16rpx;
}

.psc-face-status {
  color: var(--rgm-brand-text);
  font-weight: 700;
  font-size: 21rpx;
}

.psc-slider-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 4rpx;
}

.psc-slider-lbl {
  font-size: 20rpx;
  color: #a1a1aa;
  white-space: nowrap;
}

.psc-slider {
  flex: 1;
  margin: 0 8rpx;
}

.psc-slider-val {
  font-size: 20rpx;
  color: var(--rgm-brand-text);
  font-weight: 700;
  width: 58rpx;
  text-align: right;
}

.psc-label-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.psc-ctrl-label {
  font-size: 22rpx;
  font-weight: 600;
  color: #a1a1aa;
}

.psc-edit-toggle {
  font-size: 22rpx;
  color: #38bdf8;
  font-weight: 600;
}

.psc-pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}

.psc-pill {
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.06);
  border: 1rpx solid rgba(255, 255, 255, 0.1);
  color: #d4d4d8;
  font-size: 22rpx;
  font-weight: 600;
}

.psc-pill.active {
  background: var(--rgm-brand-tint);
  border-color: var(--rgm-brand);
  color: var(--rgm-brand-text);
}

.psc-pill.race-pill.active {
  background: rgba(251, 191, 36, 0.18);
  border-color: #fbbf24;
  color: #fbbf24;
}

.psc-runs-scroll {
  width: 100%;
  white-space: nowrap;
}

.psc-runs-row {
  display: inline-flex;
  gap: 12rpx;
  padding-bottom: 4rpx;
}

.psc-run-chip {
  padding: 10rpx 20rpx;
  border-radius: 14rpx;
  background: rgba(255, 255, 255, 0.05);
  border: 1rpx solid rgba(255, 255, 255, 0.1);
  color: #a1a1aa;
  font-size: 22rpx;
}

.psc-run-chip.active {
  background: rgba(56, 189, 248, 0.16);
  border-color: #38bdf8;
  color: #38bdf8;
  font-weight: 700;
}

.psc-run-chip.race-chip.active {
  background: rgba(251, 191, 36, 0.18);
  border-color: #fbbf24;
  color: #fbbf24;
  font-weight: 700;
}

.psc-commentary-input {
  width: 100%;
  min-height: 120rpx;
  background: #0e1118;
  border: 1rpx solid rgba(192, 132, 252, 0.4);
  border-radius: 14rpx;
  padding: 16rpx;
  font-size: 23rpx;
  color: #ffffff;
  box-sizing: border-box;
  margin-top: 6rpx;
}

.psc-preview-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 520rpx;
  padding-bottom: 16rpx;
}

.psc-loading-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 80rpx 0;
  gap: 20rpx;
}

.psc-spinner {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  border: 5rpx solid var(--rgm-brand-tint);
  border-top-color: var(--rgm-brand);
  animation: pscSpin 0.9s linear infinite;
}

@keyframes pscSpin {
  to {
    transform: rotate(360deg);
  }
}

.psc-loading-text {
  font-size: 24rpx;
  color: #a1a1aa;
}

.psc-poster-img {
  width: 100%;
  border-radius: 24rpx;
  box-shadow: 0 16rpx 48rpx rgba(0, 0, 0, 0.6);
}

.psc-preview-hint {
  margin-top: 14rpx;
  font-size: 21rpx;
  color: #71717a;
}

.psc-footer {
  display: flex;
  gap: 18rpx;
  padding: 20rpx 28rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #161924;
  border-top: 1rpx solid rgba(255, 255, 255, 0.08);
}

.psc-action-btn {
  flex: 1;
  height: 82rpx;
  border-radius: 20rpx;
  font-size: 26rpx;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
}

.psc-action-btn.share-btn {
  background: rgba(56, 189, 248, 0.16);
  color: #38bdf8;
  border: 1rpx solid rgba(56, 189, 248, 0.45);
}

.psc-action-btn.save-btn {
  flex: 1.25;
  background: linear-gradient(135deg, #FC4C02, #EA580C);
  color: #FFFFFF;
  border: none;
}

.psc-hidden-canvas {
  width: 750px;
  height: 1260px;
  position: fixed;
  left: -9999px;
  top: -9999px;
  pointer-events: none;
}

/* Light (Volt v3.0) Theme Overrides — 60-30-10 统一色彩规范 */
.psc-light.psc-mask {
  background: rgba(15, 23, 42, 0.55);
}

.psc-light .psc-dialog {
  background: #ffffff;
  border-color: #e2e8f0;
  box-shadow: 0 24rpx 64rpx rgba(15, 23, 42, 0.18);
}

.psc-light .psc-header {
  border-bottom-color: #e2e8f0;
}

.psc-light .psc-title {
  color: #0F172A;
}

.psc-light .psc-close {
  background: #f1f5f9;
  color: #475569;
}

.psc-light .psc-controls-card {
  background: #f8fafc;
  border-color: #e2e8f0;
}

.psc-light .psc-photo-btn.ghost {
  background: #ffffff;
  color: #475569;
  border-color: #cbd5e1;
}

.psc-light .psc-photo-btn.revive {
  background: #FFFBEB;
  color: #B45309;
  border-color: rgba(217, 119, 6, 0.42);
}

.psc-light .psc-revival-hint {
  background: #FFFBEB;
  border-color: rgba(217, 119, 6, 0.30);
  color: #92400E;
}

.psc-light .psc-face-box {
  background: #FFF5EE;
  border-color: rgba(252, 76, 2, 0.32);
}

.psc-light .psc-face-status,
.psc-light .psc-slider-val {
  color: #C23800;
}

.psc-light .psc-slider-lbl,
.psc-light .psc-ctrl-label {
  color: #475569;
}

.psc-light .psc-edit-toggle {
  color: #C23800;
}

.psc-light .psc-pill {
  background: #ffffff;
  border-color: #e2e8f0;
  color: #475569;
}

.psc-light .psc-pill.active,
.psc-light .psc-pill.race-pill.active {
  background: #FFF5EE;
  border-color: rgba(252, 76, 2, 0.36);
  color: #C23800;
}

.psc-light .psc-run-chip {
  background: #ffffff;
  border-color: #e2e8f0;
  color: #475569;
}

.psc-light .psc-run-chip.active,
.psc-light .psc-run-chip.race-chip.active {
  background: #FFF5EE;
  border-color: rgba(252, 76, 2, 0.36);
  color: #C23800;
}

.psc-light .psc-commentary-input {
  background: #ffffff;
  border-color: rgba(252, 76, 2, 0.36);
  color: #0F172A;
}

.psc-light .psc-loading-text,
.psc-light .psc-preview-hint {
  color: #475569;
}

.psc-light .psc-spinner {
  border-color: #e2e8f0;
  border-top-color: #FC4C02;
}

.psc-light .psc-poster-img {
  box-shadow: 0 12rpx 36rpx rgba(15, 23, 42, 0.12);
}

.psc-light .psc-footer {
  background: #f8fafc;
  border-top-color: #e2e8f0;
}

.psc-light .psc-action-btn.share-btn {
  background: #FFF5EE;
  color: #C23800;
  border-color: rgba(252, 76, 2, 0.36);
}

.psc-light .psc-action-btn.save-btn {
  background: linear-gradient(135deg, #FC4C02, #EA580C);
  color: #FFFFFF;
}
</style>
