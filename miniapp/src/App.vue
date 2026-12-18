<script setup lang="ts">
import { onLaunch, onShow, onHide } from "@dcloudio/uni-app";
import {
  checkAndAutoLogin,
  setPendingInviteContext,
  silentCheckExistingWechatUser,
} from "./utils/api";
import { installPrivacyListener } from "./utils/privacy";
import { initTheme, currentTheme, applySystemTheme } from "./utils/theme";
import { onTelemetryAppLaunch, onTelemetryAppShow, onTelemetryAppHide } from "./utils/telemetry";

function checkMiniProgramUpdate() {
  // #ifdef MP-WEIXIN
  try {
    if (typeof uni !== "undefined" && typeof uni.getUpdateManager === "function") {
      const updateManager = uni.getUpdateManager();
      updateManager.onUpdateReady(() => {
        uni.showModal({
          title: "发现新版本",
          content: "新版本已准备就绪，请点击确定重启小程序以应用最新界面与功能。",
          showCancel: false,
          confirmText: "立即重启",
          success: (res) => {
            if (res.confirm) {
              updateManager.applyUpdate();
            }
          },
        });
      });
    }
  } catch (e) {
    console.warn("UpdateManager check failed:", e);
  }
  // #endif
}

declare function getCurrentPages(): any[];

function routeWebQrSceneIfNeeded(options?: any) {
  try {
    const rawScene = decodeURIComponent(String(options?.query?.scene || "")).trim();
    if (!rawScene.startsWith("wlogin_")) return;
    const lastRouted = (uni as any).__lastWebQrScene || "";
    if (lastRouted === rawScene) return;
    (uni as any).__lastWebQrScene = rawScene;

    const curPath = String(options?.path || "").replace(/^\/+/, "");
    if (curPath !== "pages/share/share") {
      setTimeout(() => {
        uni.navigateTo({
          url: `/pages/share/share?scene=${encodeURIComponent(rawScene)}`,
        });
      }, 150);
    } else {
      const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
      const top: any = pages && pages.length > 0 ? pages[pages.length - 1] : null;
      const topRoute = String(top?.route || top?.$page?.route || "").replace(/^\/+/, "");
      const topScene = decodeURIComponent(String(top?.options?.scene || "")).trim();
      if (topRoute === "pages/share/share" && topScene && topScene !== rawScene) {
        uni.redirectTo({
          url: `/pages/share/share?scene=${encodeURIComponent(rawScene)}`,
        });
      }
    }
  } catch (_) {}
}

function captureLaunchInviteContext(options?: any) {
  const q = options?.query || {};
  const partial: any = {};
  if (q.inviter_uid) partial.inviter_uid = q.inviter_uid;
  if (q.club_id) partial.invite_club_id = q.club_id;
  if (q.invite_code) partial.invite_code = q.invite_code;
  if (q.org_id) partial.invite_org_id = q.org_id;
  if (q.event_id) partial.invite_event_id = q.event_id;
  if (q.token) partial.targeted_invite_token = q.token;
  if (q.require_code === "1" || q.require_code === "true") partial.require_code = true;
  if (q.scene) {
    try {
      const rawScene = decodeURIComponent(String(q.scene));
      rawScene.split("&").forEach((pair) => {
        const idx = pair.indexOf("=");
        if (idx <= 0) return;
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        if (!v) return;
        if (k === "c" || k === "code" || k === "invite_code") partial.invite_code = v;
        else if (k === "inv" || k === "u" || k === "inviter_uid") partial.inviter_uid = v;
        else if (k === "rc") {
          partial.invite_club_id = v;
          partial.require_code = true;
        } else if (k === "e" || k === "event_id") partial.invite_event_id = v;
        else if (k === "club_id") partial.invite_club_id = v;
      });
    } catch (_) {}
  }
  if (Object.keys(partial).length > 0) {
    setPendingInviteContext(partial);
  }
}

onLaunch((options?: any) => {
  console.log("RGM MiniApp Launched", options);
  onTelemetryAppLaunch(options);
  initTheme();
  checkMiniProgramUpdate();
  // 微信隐私保护指引：全局只注册一次，按当前页面分发到 <PrivacyPopup>
  installPrivacyListener();
  routeWebQrSceneIfNeeded(options);
  captureLaunchInviteContext(options);
  if (!checkAndAutoLogin()) {
    silentCheckExistingWechatUser();
  }
});

onShow((options?: any) => {
  console.log("App Show");
  onTelemetryAppShow(options);
  applySystemTheme(currentTheme.value);
  checkMiniProgramUpdate();
  routeWebQrSceneIfNeeded(options);
  captureLaunchInviteContext(options);
  if (!checkAndAutoLogin()) {
    silentCheckExistingWechatUser();
  }
});

onHide(() => {
  console.log("App Hide");
  onTelemetryAppHide();
});
</script>

<style>
@import "./styles/theme.css";

/* Global Design System Aesthetic */
page {
  background-color: var(--rgm-bg, #0B0B0E);
  color: var(--rgm-text, #F4F4F6);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}

view, text, button, input, image {
  box-sizing: border-box;
}

/* 跨平台（iOS / Android）原生 button 统一居中与防截断重置 */
button {
  margin-left: 0;
  margin-right: 0;
  padding-left: 16rpx;
  padding-right: 16rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  box-sizing: border-box;
}

button::after {
  border: none;
}

/* Scrollbar hidden */
::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
  color: transparent;
}

/* 空状态统一行动按钮：每个空状态都应给出一个"下一步"入口 */
.rgm-empty-cta {
  display: flex;
  width: fit-content;
  align-items: center;
  justify-content: center;
  margin: 24rpx auto 0;
  padding: 0 40rpx;
  height: 72rpx;
  line-height: 1.25;
  white-space: nowrap;
  border-radius: 36rpx;
  background-color: var(--rgm-brand, #fc4c02);
  color: var(--rgm-text, #ffffff);
  font-size: 26rpx;
  font-weight: 600;
  border: none;
  --rgm-text: var(--rgm-on-brand); --rgm-text-2: var(--rgm-on-brand-2); --rgm-text-3: var(--rgm-on-brand-2);
}
.rgm-empty-cta::after {
  border: none;
}
.rgm-empty-cta.ghost {
  background-color: var(--rgm-brand-tint, rgba(252, 76, 2, 0.12));
  color: var(--rgm-brand-text, #fc4c02);
  border: 1px solid var(--rgm-brand-line, rgba(252, 76, 2, 0.35));
}

/* 术语解释 ⓘ：点击弹出白话说明（utils/glossary.ts） */
.term-info {
  display: inline-block;
  margin-left: 8rpx;
  padding: 0 6rpx;
  font-size: 24rpx;
  color: var(--rgm-text-3, #71717a);
  font-weight: 400;
}

/* ───────── 全站统一极简图形原语基础类 (Obsidian Dark × Volt Light v3.0) ───────── */
.rgm-card {
  background-color: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-line-solid, #27272F);
  border-radius: 32rpx;
}

.rgm-icon-btn {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background-color: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-line-solid, #27272F);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  padding: 0;
}

.rgm-seg-bar {
  display: flex;
  align-items: center;
  padding: 6rpx;
  border-radius: 999rpx;
  background-color: var(--rgm-card-2, #1B1B22);
  border: 1px solid var(--rgm-line-solid, #27272F);
  gap: 6rpx;
}

.rgm-seg-item {
  flex: 1;
  height: 60rpx;
  border-radius: 999rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
  font-weight: 600;
  color: var(--rgm-text-2, #A1A1AA);
  transition: all 0.15s ease;
}

.rgm-seg-item.active {
  background-color: var(--rgm-brand, #FC4C02);
  color: #FFFFFF;
  font-weight: 700;
}

.rgm-ticket {
  position: relative;
  overflow: hidden;
  background-color: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-brand-line, rgba(252, 76, 2, 0.35));
  border-radius: 32rpx;
}

.rgm-ticket-perf {
  position: relative;
  height: 24rpx;
  margin: 0 -24rpx;
  display: flex;
  align-items: center;
}

.rgm-ticket-perf::before,
.rgm-ticket-perf::after {
  content: "";
  width: 24rpx;
  height: 24rpx;
  border-radius: 50%;
  background-color: var(--rgm-bg, #0B0B0E);
  border: 1px solid var(--rgm-brand-line, rgba(252, 76, 2, 0.35));
  flex-shrink: 0;
}

.rgm-ticket-perf-line {
  flex: 1;
  height: 0;
  border-top: 2rpx dashed var(--rgm-line-2, rgba(255, 255, 255, 0.16));
  margin: 0 8rpx;
}

.rgm-coach-box {
  background-color: var(--rgm-blue-tint, rgba(56, 189, 248, 0.12));
  border: 1px solid var(--rgm-blue-line, rgba(56, 189, 248, 0.30));
  border-radius: 20rpx;
  padding: 16rpx 20rpx;
}
</style>
