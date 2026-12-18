<template>
  <view :class="['page-container', themeClass]">
    <!-- Loading State -->
    <view v-if="loading && !event" class="loading-box">
      <text class="loading-text">加载中...</text>
    </view>

    <block v-else-if="event">
      <!-- ════════════ 活动首页（精简高可读大字版） ════════════ -->
      <block v-if="!activeSubpage">
        <!-- 1. 精简核心 Hero 卡 -->
        <view class="hero-card gr-home-hero">
          <image class="hero-bg" :src="resolveAssetUrl(event.cover_image || event.club_logo)" mode="aspectFill" />
          <view class="hero-mask"></view>
          <view class="hero-content gr-home-hero-content">
            <view class="hero-top-row">
              <view
                v-if="isOpenPublicRun"
                class="club-pill gr-home-club-pill"
                @tap="event.club_id && event.club_id !== '__open_standalone__' ? goToClubHome() : goToRaceCalendarPage()"
              >
                <text class="club-pill-icon">🌐</text>
                <text class="club-pill-text">{{ event.club_id === '__open_standalone__' ? '公开约跑广场 ›' : `${event.club_name || '开放约跑'} ›` }}</text>
              </view>
              <view v-else class="club-pill gr-home-club-pill" @tap="goToClubHome">
                <text class="club-pill-icon">🏅</text>
                <text class="club-pill-text">{{ event.club_name || '跑团约跑' }} ›</text>
              </view>
              <view class="status-pill gr-home-status-pill" :class="isOngoingOrPast ? 'done' : 'upcoming'">
                <text>{{ isEventClosed ? '已关闭' : countdownLabel }}</text>
              </view>
            </view>

            <view class="hero-title-row gr-home-title-row">
              <image
                v-if="isRaceSquadEvent && (event.club_logo || event.cover_image)"
                class="hero-race-logo gr-home-race-logo"
                :src="resolveAssetUrl(event.club_logo || event.cover_image)"
                mode="aspectFit"
              />
              <text class="hero-title gr-home-title">{{ event.title }}</text>
            </view>

            <!-- 单列核心信息：时间 + 地点，字号舒展易读 -->
            <view class="gr-home-meta-list">
              <view class="gr-home-meta-row">
                <text class="gr-home-meta-ico">⏰</text>
                <view class="gr-home-meta-body">
                  <view class="gr-home-meta-main-line">
                    <text class="gr-home-meta-main">{{ formatMeetTime(event.meet_time || event.start_date) }}</text>
                    <text v-if="event.is_personalized_schedule" class="gr-home-sync-tag">按所选同步</text>
                  </view>
                  <text
                    v-if="event.is_personalized_schedule && event.selected_division_meta?.label"
                    class="gr-home-meta-sub"
                  >{{ event.selected_division_meta.stage ? event.selected_division_meta.stage + ' · ' : '' }}{{ event.selected_division_meta.label }}</text>
                </view>
              </view>

              <view class="gr-home-meta-row" @tap="openRunLocation(event)">
                <text class="gr-home-meta-ico">📍</text>
                <view class="gr-home-meta-body">
                  <text class="gr-home-meta-loc">{{ event.location || '跑团指定集合点' }}</text>
                </view>
                <text class="gr-home-nav-pill">导航 ›</text>
              </view>
            </view>

            <view class="gr-home-kpi-row">
              <view class="gr-home-kpi-pill accent">🎯 目标 {{ event.target_km || 10 }} km</view>
              <view class="gr-home-kpi-pill">
                👥 已报 {{ event.participant_count || 0 }}<text v-if="event.max_participants > 0">/{{ event.max_participants }}</text> 人
              </view>
            </view>
          </view>
        </view>

        <!-- 2. 赛事官方报名单行提示条（完整声明移入「活动详情」子页与官方报名弹窗） -->
        <view
          v-if="isRaceSquadEvent"
          class="gr-reg-strip"
          @tap="hasRaceRegEntry ? (showRaceRegModal = true) : openSubpage('info')"
        >
          <text class="gr-reg-strip-txt">⚠️ 加入约跑团 ≠ 官方报名</text>
          <text class="gr-reg-strip-btn">{{ hasRaceRegEntry ? '官方报名 ›' : '查看说明 ›' }}</text>
        </view>

        <!-- 3. 精简报名 / 当前状态卡 -->
        <view v-if="isEventClosed" class="closed-banner-card">
          <text class="cbc-title">🔒 活动已完成并自动关闭</text>
          <text class="cbc-desc">
            本活动已在赛后满1周自动关闭，您的个人运动与完赛记录已完整保留。
          </text>
          <view class="cbc-actions">
            <button class="cbc-btn primary" @tap="goToHomePage">🏠 返回首页</button>
            <button class="cbc-btn ghost" @tap="goToRaceCalendarPage">🏁 赛事日历</button>
          </view>
        </view>

        <view v-else-if="isEventArchived" class="archived-banner-card" @tap="openSubpage('report')">
          <text class="abc-icon">📁</text>
          <view class="abc-body">
            <text class="abc-title">本场约跑已完成并归档</text>
            <text class="abc-sub">点击查看本场完赛战报与成员成绩 ›</text>
          </view>
        </view>

        <view v-else-if="!event.is_joined" class="gr-home-join-card">
          <view class="gr-home-join-head">
            <text class="gr-home-join-badge">
              {{
                isOpenPublicRun
                  ? '🌐 开放约跑 · 无需入团直接报名'
                  : (!event.is_club_member ? '📩 邀请约跑 · 一键入团并报名' : '🏃 约跑集结中')
              }}
            </text>
            <text v-if="event.club_city" class="gr-home-join-city">📍 {{ event.club_city }}</text>
          </view>
          <text class="gr-home-join-sub">
            {{
              isOpenPublicRun
                ? '全平台跑友可自由参加，个人运动记录永久保存'
                : '报名后自动同步至个人首页，支持一键同步日历提醒'
            }}
          </text>
          <view class="gr-home-join-actions">
            <button class="gr-home-btn primary" :loading="joiningDirect" @tap="handleOneTapJoin">
              🏃 一键报名
            </button>
            <button class="gr-home-btn ghost" @tap="openPreJoinModal">
              ⚙️ {{ isDivisionRaceEvent ? '选赛事组别' : '选配速分组' }}
            </button>
          </view>
        </view>

        <view v-else class="gr-home-joined-card">
          <view class="gr-home-joined-top">
            <text class="gr-home-joined-title">✅ 您已报名本场约跑</text>
            <text class="gr-home-joined-group">{{ event.my_participation?.pace_group || '有氧组' }}</text>
          </view>
          <view class="gr-home-joined-actions">
            <button class="gr-home-btn-sm ghost" @tap="openPreJoinModal">
              ⚙️ {{ isDivisionRaceEvent ? '切换组别' : '修改分队' }}
            </button>
            <button class="gr-home-btn-sm ghost" @tap="addRunToCalendar(event)">
              🔔 添加日历
            </button>
          </view>
          <view v-if="!isOpenPublicRun && showDeferredProfileTip" class="jhsc-profile-tip" @tap="goToMyProfile">
            <text class="jhsc-tip-txt">💡 已加入【{{ event.club_name || '跑团' }}】，个人资料可随时点此补齐 ›</text>
          </view>
        </view>

        <!-- 4. 赛后7天完赛战报复盘高亮条 -->
        <view v-if="!isEventClosed && isPostRaceWindow" class="post-race-highlight-banner" @tap="openSubpage('report')">
          <text class="prhb-title">🏆 完赛战报复盘中（点击进入成绩榜 ›）</text>
          <text class="prhb-sub">
            {{ typeof event.days_until_close === 'number' ? `剩 ${Math.max(1, event.days_until_close)} 天后自动关闭 · 个人运动记录永久保留` : '赛后7天窗口内可上传/核对完赛成绩与战报' }}
          </text>
        </view>

        <!-- 5. 四大详细信息子页面入口 -->
        <view class="gr-entry-list">
          <view class="gr-entry-card" @tap="openSubpage('info')">
            <view class="gr-entry-icon info">📋</view>
            <view class="gr-entry-body">
              <text class="gr-entry-title">活动详情与路线地图</text>
              <text class="gr-entry-sub">{{ infoEntryPreview }}</text>
            </view>
            <text class="gr-entry-right">详情 ›</text>
          </view>

          <view class="gr-entry-card" @tap="openSubpage('roster')">
            <view class="gr-entry-icon roster">👥</view>
            <view class="gr-entry-body">
              <text class="gr-entry-title">集结分队名单</text>
              <text class="gr-entry-sub">{{ rosterEntryPreview }}</text>
            </view>
            <text class="gr-entry-right">{{ event.participant_count || 0 }} 人 ›</text>
          </view>

          <view :class="['gr-entry-card', (isPostStage || isPostRaceWindow) ? 'highlight' : '']" @tap="openSubpage('report')">
            <view class="gr-entry-icon report">🏆</view>
            <view class="gr-entry-body">
              <text class="gr-entry-title">完赛战报与成绩榜</text>
              <text class="gr-entry-sub">{{ reportEntryPreview }}</text>
            </view>
            <text class="gr-entry-right">{{ isPostStage ? (socialSummary.completed_count || 0) + ' 人完赛 ›' : '开跑后 ›' }}</text>
          </view>

          <view class="gr-entry-card" @tap="openSubpage('comments')">
            <view class="gr-entry-icon comments">💬</view>
            <view class="gr-entry-body">
              <text class="gr-entry-title">{{ isPostStage ? '跑后感言' : '集结留言' }}</text>
              <text class="gr-entry-sub">{{ commentsEntryPreview }}</text>
            </view>
            <text class="gr-entry-right">{{ (event.comments || []).length }} 条 ›</text>
          </view>
        </view>
      </block>

      <!-- ════════════ 子页面视图（按模块承载完整详细信息） ════════════ -->
      <block v-else>
        <view class="gr-subpage-header">
          <view class="gr-subpage-back" @tap="backToEventHome">
            <text class="gr-subpage-back-arrow">‹</text>
            <text class="gr-subpage-back-txt">活动首页</text>
          </view>
          <text class="gr-subpage-title">{{ activeSubpageTitle }}</text>
          <view class="gr-subpage-spacer"></view>
        </view>

        <view class="gr-subpage-context">
          <text class="gr-subpage-event-name">{{ event.title }}</text>
        </view>

        <!-- 子页面 1：活动详情与路线地图 -->
        <block v-if="activeSubpage === 'info'">
          <!-- 时间与赛事组别 / 建议配速 -->
          <view class="gr-info-card">
            <view class="gr-info-sec-head">
              <text class="gr-info-sec-title">⏰ 时间与组别要求</text>
              <text class="gr-info-sec-badge">目标 {{ event.target_km || 10 }} km</text>
            </view>
            <view class="gr-info-time-row">
              <text class="gr-info-time-val">{{ formatMeetTime(event.meet_time || event.start_date) }}</text>
              <text v-if="event.is_personalized_schedule" class="gr-home-sync-tag">按所选项目同步</text>
            </view>
            <text
              v-if="event.is_personalized_schedule && event.selected_division_meta?.label"
              class="gr-info-selected-note"
            >您当前选择的组别：{{ event.selected_division_meta.stage ? event.selected_division_meta.stage + ' · ' : '' }}{{ event.selected_division_meta.label }}</text>

            <view v-if="hasScheduledGroupChoices" class="gr-info-stages">
              <view v-for="blk in stageGroupChoices" :key="blk.stage" class="gr-info-stage-blk">
                <text v-if="blk.stage" class="gr-info-stage-head">{{ blk.stage }}</text>
                <view v-for="opt in blk.items" :key="opt.value" class="gr-info-div-row">
                  <text class="gr-info-div-name">{{ opt.label }}</text>
                  <text class="gr-info-div-meta">
                    {{ formatShortScheduleBadge(opt) || '' }}{{ opt.distance_km ? ` · ${opt.distance_km}km` : '' }}{{ opt.elevation_gain_m ? ` · ↑${opt.elevation_gain_m}m` : '' }}
                  </text>
                </view>
              </view>
            </view>
            <view v-else class="gr-info-pace-box">
              <text class="gr-info-pace-lbl">{{ isDivisionRaceEvent ? '赛事组别：' : '建议配速：' }}</text>
              <text class="gr-info-pace-val">{{ event.pace_requirement || '全配速友好' }}</text>
            </view>
          </view>

          <!-- 集合地点与地图标注 -->
          <view class="gr-info-card">
            <view class="gr-info-sec-head">
              <text class="gr-info-sec-title">📍 集合地点</text>
              <view class="gr-info-nav-btn" @tap="openRunLocation(event)">地图导航 ›</view>
            </view>
            <text class="gr-info-loc-val">{{ event.location || '跑团指定集合点' }}</text>
            <map
              v-if="event.latitude && event.longitude"
              class="gr-info-map"
              :latitude="Number(event.latitude)"
              :longitude="Number(event.longitude)"
              :scale="16"
              :markers="eventDetailMapMarkers"
              @tap="openRunLocation(event)"
            />
          </view>

          <!-- 路线与活动规则说明 -->
          <view v-if="event.location_detail || event.rules" class="gr-info-card">
            <view v-if="event.location_detail" class="gr-info-text-block">
              <text class="gr-info-sec-title">🚩 路线与集合说明</text>
              <text class="gr-info-body">{{ event.location_detail }}</text>
            </view>
            <view v-if="event.rules" class="gr-info-text-block">
              <text class="gr-info-sec-title">💡 活动内容与规则</text>
              <text class="gr-info-body">{{ event.rules }}</text>
            </view>
          </view>

          <!-- 发起人与所属跑团 -->
          <view class="gr-info-card">
            <view class="gr-info-org-row">
              <view class="gr-info-org-left">
                <image v-if="event.creator_avatar" :src="event.creator_avatar" class="gr-info-org-avatar" mode="aspectFill" />
                <view v-else class="gr-info-org-avatar-fb">{{ (event.creator_name || '团')[0] }}</view>
                <view>
                  <text class="gr-info-org-name">发起人：{{ event.creator_name || '跑团管理员' }}</text>
                  <text class="gr-info-org-club">{{ event.club_name || (isOpenPublicRun ? '开放约跑广场' : '跑团约跑') }}</text>
                </view>
              </view>
              <view
                v-if="event.club_id && event.club_id !== '__open_standalone__'"
                class="gr-info-club-btn"
                @tap="goToClubHome"
              >进跑团 ›</view>
            </view>
          </view>

          <!-- 赛事官方报名完整提醒 -->
          <view v-if="isRaceSquadEvent" class="race-reg-banner">
            <view class="rrb-body">
              <text class="rrb-title">⚠️ 重要提示：加入本赛事约跑团 ≠ 官方报名</text>
              <text class="rrb-desc">
                {{ event.registration_notice || '本约跑活动仅用于跑友集结、配速分组与交流，并不等同于完成官方赛事报名！请务必通过官方报名链接或官方小程序完成正式报名与缴费。' }}
              </text>
            </view>
            <view
              v-if="hasRaceRegEntry"
              class="rrb-btn"
              @tap="showRaceRegModal = true"
            >
              <text>📋 查看官方报名入口 / 链接 ›</text>
            </view>
          </view>
        </block>

        <!-- 子页面 2：集结分队名单 -->
        <block v-else-if="activeSubpage === 'roster'">
          <view v-if="!event.can_view_roster" class="locked-roster-card">
            <view class="lock-icon-circle">🔒</view>
            <text class="lock-title">名单与战报仅报名者可见</text>
            <text class="lock-subtitle">已有 {{ event.participant_count || 0 }} 位跑友报名</text>
            <view class="masked-avatars-row" v-if="event.participants && event.participants.length">
              <view v-for="(mp, idx) in event.participants" :key="idx" class="masked-user-chip">
                <view class="masked-avatar">{{ (mp.display_name || '跑')[0] }}</view>
                <text class="masked-name">{{ mp.display_name }}</text>
                <text class="masked-group">{{ mp.pace_group }}</text>
              </view>
            </view>
            <button v-if="!isEventArchived && !isEventClosed" class="unlock-join-btn" :loading="joiningDirect" @tap="handleOneTapJoin">
              🏃 一键报名解锁
            </button>
          </view>

          <block v-else>
            <view class="my-status-card" v-if="event.is_joined">
              <view class="joined-box">
                <view class="jb-top">
                  <view class="jb-left">
                    <view class="jb-badge">已报名</view>
                    <view class="jb-tag">{{ event.my_participation?.pace_group || '有氧组' }}</view>
                    <view class="jb-tag role">{{ event.my_participation?.runner_role || '跟跑团员' }}</view>
                  </view>
                  <view v-if="!isEventArchived && !isEventClosed" class="jb-actions">
                    <text class="jb-edit-btn" @tap="openPreJoinModal">修改分队</text>
                    <text class="jb-leave-btn" @tap="handleLeaveEvent">取消</text>
                  </view>
                </view>
              </view>
            </view>

            <view class="roster-card">
              <view class="sec-header" style="margin-bottom: 14rpx;">
                <text class="sec-title">配速分队名单 ({{ (event.participants || []).length }} 人)</text>
              </view>
              <view v-if="!preTrainGroups.length" class="empty-comment-hint">暂无报名</view>
              <view v-for="grp in preTrainGroups" :key="grp.name" class="train-group">
                <view class="tg-head">
                  <text class="tg-name">{{ grp.name }}</text>
                  <text class="tg-count">{{ grp.members.length }} 人</text>
                </view>
                <view class="tg-members">
                  <view v-for="(m, mi) in grp.members" :key="m.user_id || mi" class="tg-member">
                    <image v-if="m.avatar_url" :src="m.avatar_url" class="tg-avatar" mode="aspectFill" />
                    <view v-else class="tg-avatar tg-avatar-fb">{{ (m.display_name || '跑')[0] }}</view>
                    <view class="tg-meta">
                      <text class="tg-mname">{{ m.display_name }}</text>
                      <text class="tg-msub">{{ m.runner_role || '🏃 跟跑团员' }} · 近30天 {{ m.display_pace_str || '--' }}/km</text>
                    </view>
                  </view>
                </view>
              </view>
            </view>

            <view class="generator-card">
              <view class="copy-preview-box">
                <text selectable class="copy-preview-text">{{ socialSummary.share_solitaire_text }}</text>
              </view>
              <view class="gen-btn-row">
                <button class="gen-action-btn" @tap="copyGeneratedText">📑 复制接龙文案</button>
                <button class="gen-action-btn accent" @tap="openPosterModal">🖼️ 约跑海报</button>
              </view>
            </view>
          </block>
        </block>

        <!-- 子页面 3：完赛战报与成绩榜 -->
        <block v-else-if="activeSubpage === 'report'">
          <view class="visibility-card">
            <view class="vis-header">
              <view class="vis-title-row">
                <text class="vis-icon">{{ visibilityBadge.icon }}</text>
                <view>
                  <text class="vis-title">{{ visibilityBadge.title }}</text>
                </view>
              </view>
            </view>

            <view v-if="event.can_manage" class="vis-switch-bar">
              <view
                v-for="opt in visibilityOptions"
                :key="opt.value"
                :class="['vis-opt-pill', event.visibility_mode === opt.value ? 'active' : '']"
                @tap="changeVisibility(opt.value)"
              >
                <text class="vis-opt-label">{{ opt.label }}</text>
              </view>
            </view>
          </view>

          <view v-if="!event.can_view_roster" class="locked-roster-card">
            <view class="lock-icon-circle">🔒</view>
            <text class="lock-title">名单与战报仅报名者可见</text>
            <text class="lock-subtitle">已有 {{ event.participant_count || 0 }} 位跑友报名</text>
            <view class="masked-avatars-row" v-if="event.participants && event.participants.length">
              <view v-for="(mp, idx) in event.participants" :key="idx" class="masked-user-chip">
                <view class="masked-avatar">{{ (mp.display_name || '跑')[0] }}</view>
                <text class="masked-name">{{ mp.display_name }}</text>
                <text class="masked-group">{{ mp.pace_group }}</text>
              </view>
            </view>
            <button v-if="!isEventArchived && !isEventClosed" class="unlock-join-btn" :loading="joiningDirect" @tap="handleOneTapJoin">
              🏃 一键报名解锁
            </button>
          </view>

          <block v-else>
            <view v-if="!isPostStage" class="post-locked-tip">
              <text class="plt-icon">⏳</text>
              <text class="plt-text">约跑尚未开始，开跑后可登记成绩</text>
            </view>

            <view class="my-status-card">
              <view v-if="!event.is_joined" class="not-joined-box">
                <view class="nj-info">
                  <text class="nj-title">你未报名本场约跑</text>
                </view>
                <button class="join-cta-btn" @tap="openPostCheckinModal">补报名</button>
              </view>
              <view v-else class="joined-box">
                <view class="jb-stats-strip">
                  <view class="jb-stat">
                    <text class="jb-stat-lbl">状态</text>
                    <text class="jb-stat-val highlight">{{ event.my_participation?.has_completed_run ? '已完赛' : '待登记' }}</text>
                  </view>
                  <view class="jb-stat">
                    <text class="jb-stat-lbl">距离</text>
                    <text class="jb-stat-val">{{ event.my_participation?.has_completed_run ? event.my_participation?.display_distance_km : '--' }} km</text>
                  </view>
                  <view class="jb-stat">
                    <text class="jb-stat-lbl">配速</text>
                    <text class="jb-stat-val">{{ event.my_participation?.has_completed_run ? event.my_participation?.display_pace_str : '--' }}/km</text>
                  </view>
                  <view class="jb-stat" @tap="openPostCheckinModal">
                    <text class="jb-stat-lbl">手表记录</text>
                    <text class="jb-stat-val link">{{ event.my_participation?.has_completed_run ? '修改 ❯' : '关联 ❯' }}</text>
                  </view>
                </view>
              </view>
            </view>

            <view class="summary-card">
              <view class="sec-header" style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16rpx;">
                <text class="sec-title">完赛战报总览</text>
                <view class="gr-ring-wrap">
                  <view
                    class="gr-comp-ring"
                    :style="{ background: `conic-gradient(var(--rgm-green) ${(Number(socialSummary.completion_rate || 0) * 3.6).toFixed(1)}deg, var(--rgm-track) 0deg)` }"
                  >
                    <view class="gr-comp-hole">
                      <text class="gr-comp-pct">{{ socialSummary.completion_rate || 0 }}%</text>
                    </view>
                  </view>
                  <text class="gr-comp-lbl">完赛率 {{ socialSummary.completed_count || 0 }}/{{ socialSummary.participant_count || 0 }}</text>
                </view>
              </view>

              <view class="team-kpi-grid">
                <view class="kpi-box">
                  <text class="kpi-num">{{ socialSummary.participant_count || 0 }}<text class="kpi-unit">人</text></text>
                  <text class="kpi-label">集结团员</text>
                </view>
                <view class="kpi-box">
                  <text class="kpi-num">{{ socialSummary.completed_count || 0 }}<text class="kpi-unit">人</text></text>
                  <text class="kpi-label">完赛打卡 ({{ socialSummary.completion_rate || 0 }}%)</text>
                </view>
                <view class="kpi-box">
                  <text class="kpi-num accent">
                    {{ (socialSummary.total_actual_km > 0 ? socialSummary.total_actual_km : socialSummary.total_target_km) || 0 }}
                    <text class="kpi-unit">km</text>
                  </text>
                  <text class="kpi-label">{{ socialSummary.total_actual_km > 0 ? '团队实跑总里程' : '预计团队总里程' }}</text>
                </view>
                <view class="kpi-box">
                  <text class="kpi-num">{{ socialSummary.team_avg_pace_str || '--' }}</text>
                  <text class="kpi-label">团队平均配速</text>
                </view>
              </view>

              <view class="mvp-row" v-if="socialSummary.mvp_longest || socialSummary.mvp_fastest || socialSummary.mvp_earliest">
                <view class="mvp-chip" v-if="socialSummary.mvp_longest">
                  <text class="mvp-icon">🏆</text>
                  <view class="mvp-info">
                    <text class="mvp-tag">里程担当</text>
                    <text class="mvp-name">{{ socialSummary.mvp_longest.display_name }}</text>
                    <text class="mvp-val">{{ socialSummary.mvp_longest.value_label }}</text>
                  </view>
                </view>
                <view class="mvp-chip" v-if="socialSummary.mvp_fastest">
                  <text class="mvp-icon">⚡</text>
                  <view class="mvp-info">
                    <text class="mvp-tag">破风先锋</text>
                    <text class="mvp-name">{{ socialSummary.mvp_fastest.display_name }}</text>
                    <text class="mvp-val">{{ socialSummary.mvp_fastest.value_label }}/km</text>
                  </view>
                </view>
                <view class="mvp-chip" v-if="socialSummary.mvp_earliest">
                  <text class="mvp-icon">🌅</text>
                  <view class="mvp-info">
                    <text class="mvp-tag">早鸟一号</text>
                    <text class="mvp-name">{{ socialSummary.mvp_earliest.display_name }}</text>
                    <text class="mvp-val">{{ socialSummary.mvp_earliest.value_label }}</text>
                  </view>
                </view>
              </view>
            </view>

            <view class="roster-card">
              <view class="sec-header">
                <view>
                  <text class="sec-title">👟 参与人员 ({{ filteredParticipants.length }}人)</text>
                </view>
              </view>

              <scroll-view scroll-x class="pace-train-scroll">
                <view class="pace-train-row">
                  <view
                    :class="['train-chip', activePaceFilter === 'ALL' ? 'active' : '']"
                    @tap="activePaceFilter = 'ALL'"
                  >
                    全部 ({{ (event.participants || []).length }})
                  </view>
                  <view
                    v-for="pg in socialSummary.pace_groups_summary || []"
                    :key="pg.pace_group"
                    :class="['train-chip', activePaceFilter === pg.pace_group ? 'active' : '']"
                    @tap="activePaceFilter = pg.pace_group"
                  >
                    {{ pg.pace_group }} ({{ pg.count }})
                  </view>
                </view>
              </scroll-view>

              <view class="roster-sort-bar">
                <text class="sort-label">排序方式：</text>
                <view class="sort-pills">
                  <text :class="['sort-pill', sortBy === 'distance' ? 'active' : '']" @tap="sortBy = 'distance'">按距离</text>
                  <text :class="['sort-pill', sortBy === 'pace' ? 'active' : '']" @tap="sortBy = 'pace'">按配速</text>
                  <text :class="['sort-pill', sortBy === 'join_order' ? 'active' : '']" @tap="sortBy = 'join_order'">按报名序</text>
                </view>
              </view>

              <view class="roster-list">
                <view v-for="(runner, idx) in filteredParticipants" :key="runner.user_id || idx" class="runner-row">
                  <view class="runner-rank" :class="idx < 3 ? 'top-' + (idx + 1) : ''">
                    {{ idx + 1 }}
                  </view>

                  <view class="runner-avatar-wrap">
                    <image v-if="runner.avatar_url" :src="runner.avatar_url" class="runner-avatar" mode="aspectFill" />
                    <view v-else class="runner-avatar-fallback">{{ (runner.display_name || '跑')[0] }}</view>
                  </view>

                  <view class="runner-main">
                    <view class="runner-name-line">
                      <text class="runner-name">{{ runner.display_name }}</text>
                      <text class="role-badge">{{ runner.runner_role || '🏃 跟跑团员' }}</text>
                      <text class="group-badge">{{ runner.pace_group || '🏃 有氧组' }}</text>
                    </view>

                    <view class="runner-badges-line" v-if="runner.badges && runner.badges.length">
                      <text v-for="b in runner.badges" :key="b" class="honor-tag">{{ b }}</text>
                    </view>

                    <view class="runner-metrics-bar">
                      <view class="metric-cell">
                        <text class="m-lbl">{{ runner.has_completed_run ? '实跑距离' : '目标距离' }}</text>
                        <text class="m-val highlight">{{ runner.display_distance_km }} <text class="m-unit">km</text></text>
                      </view>
                      <view class="metric-cell">
                        <text class="m-lbl">{{ runner.has_completed_run ? '平均配速' : '参考配速' }}</text>
                        <text class="m-val">{{ runner.display_pace_str }}<text class="m-unit">/km</text></text>
                      </view>
                      <view class="metric-cell" v-if="runner.has_completed_run && runner.actual_duration_str !== '--'">
                        <text class="m-lbl">完赛用时</text>
                        <text class="m-val">{{ runner.actual_duration_str }}</text>
                      </view>
                      <view class="metric-cell" v-else>
                        <text class="m-lbl">月跑量</text>
                        <text class="m-val">{{ runner.recent_30d_km || 0 }}<text class="m-unit">km</text></text>
                      </view>
                      <view class="metric-cell" v-if="runner.actual_heartrate">
                        <text class="m-lbl">平均心率</text>
                        <text class="m-val">{{ runner.actual_heartrate }}<text class="m-unit">bpm</text></text>
                      </view>
                    </view>

                    <view class="runner-source-line">
                      <text class="source-tag" :class="runner.data_source">
                        {{
                          runner.data_source === 'watch_sync'
                            ? '⌚ 手表同步'
                            : runner.data_source === 'manual_checkin'
                            ? '✍️ 手动打卡'
                            : '📈 近30天参考配速'
                        }}
                      </text>
                      <text v-if="runner.checkin_note" class="runner-note">“{{ runner.checkin_note }}”</text>
                    </view>
                  </view>

                  <view class="highfive-btn" @tap="handleHighfive(runner)">
                    <text class="hf-emoji">👏</text>
                    <text class="hf-count">{{ runner.likes_count || 0 }}</text>
                  </view>
                </view>
              </view>
            </view>

            <view class="generator-card">
              <view class="copy-preview-box">
                <text selectable class="copy-preview-text">{{ socialSummary.share_battle_report_text }}</text>
              </view>
              <view class="gen-btn-row">
                <button class="gen-action-btn" @tap="copyGeneratedText">📑 复制战报文案</button>
                <button class="gen-action-btn accent" @tap="openPosterModal">🖼️ 战报海报</button>
              </view>
            </view>
          </block>
        </block>

        <!-- 子页面 4：集结留言与跑后感言 -->
        <block v-else-if="activeSubpage === 'comments'">
          <view v-if="!event.can_view_roster" class="locked-roster-card">
            <view class="lock-icon-circle">🔒</view>
            <text class="lock-title">留言墙仅报名者可见</text>
            <text class="lock-subtitle">已有 {{ event.participant_count || 0 }} 位跑友报名</text>
            <button v-if="!isEventArchived && !isEventClosed" class="unlock-join-btn" :loading="joiningDirect" @tap="handleOneTapJoin">
              🏃 一键报名解锁
            </button>
          </view>

          <view v-else class="comments-card">
            <view class="sec-header">
              <text class="sec-title">💬 {{ isPostStage ? '跑后感言' : '集结留言' }} ({{ (event.comments || []).length }})</text>
            </view>

            <scroll-view scroll-x class="quick-phrases-scroll">
              <view class="quick-phrases-row">
                <view
                  v-for="phrase in quickPhrases"
                  :key="phrase"
                  class="phrase-chip"
                  @tap="useQuickPhrase(phrase)"
                >
                  {{ phrase }}
                </view>
              </view>
            </scroll-view>

            <view class="comment-input-row">
              <input
                v-model="newComment"
                class="comment-input"
                placeholder="喊话队友、约配速、或分享跑后感受..."
                confirm-type="send"
                @confirm="submitComment"
              />
              <button class="comment-send-btn" @tap="submitComment">发送</button>
            </view>

            <view v-if="event.comments && event.comments.length" class="comment-list">
              <view v-for="c in event.comments" :key="c.id" class="comment-item">
                <view class="c-avatar">{{ (c.display_name || '跑')[0] }}</view>
                <view class="c-body">
                  <view class="c-top">
                    <text class="c-name">{{ c.display_name }}</text>
                    <text class="c-time">{{ formatShortTime(c.created_at) }}</text>
                  </view>
                  <text class="c-text">{{ c.content }}</text>
                </view>
              </view>
            </view>
            <view v-else class="empty-comment-hint">
              暂无留言
            </view>
          </view>
        </block>
      </block>

      <!-- ── 底部固定操作栏：根据当前页面状态给出清晰主操作 ── -->
      <view v-if="!isEventClosed" class="bottom-bar-spacer"></view>
      <view v-if="!isEventClosed" class="bottom-action-bar">
        <button class="bab-btn ghost" open-type="share">💬 转发</button>
        <button class="bab-btn ghost" @tap="openPosterModal">🖼️ 海报</button>
        <button v-if="activeSubpage === 'report'" class="bab-btn primary" @tap="openPostCheckinModal">{{ event.my_participation?.has_completed_run ? '✏️ 改成绩' : '✍️ 登成绩' }}</button>
        <button v-else-if="isEventArchived" class="bab-btn primary" @tap="openSubpage('report')">🏆 看战报</button>
        <button v-else-if="!event.is_joined" class="bab-btn primary" :loading="joiningDirect" @tap="handleOneTapJoin">🏃 一键报名</button>
        <button v-else class="bab-btn primary" @tap="goToHomePage">🏠 首页查看</button>
      </view>
    </block>

    <view v-else class="loading-box">
      <text class="loading-text">正在跳转...</text>
      <button class="ncc-btn primary" style="margin-top: 28rpx; width: 420rpx;" @tap="goToClubHome">
        🏅 进入跑团
      </button>
    </view>

    <!-- Modal 1: Join / Newcomer Account Activation / Role / Performance Check-in Modal -->
    <view v-if="showCheckinModal" class="modal-mask" @tap="showCheckinModal = false">
      <view class="modal-panel" @tap.stop>
        <view class="modal-header">
          <view class="modal-title-wrap">
            <text class="modal-title">{{ activeStage === 'post' ? '✍️ 登记完赛成绩' : (event?.is_joined ? '⚙️ 修改分队与角色' : (isOpenPublicRun ? '🌐 报名开放约跑' : (!event?.is_club_member ? '🎉 入团并报名约跑' : '🏃 报名本场约跑'))) }}</text>
            <text class="modal-subtitle">{{ event?.title || '跑团约跑集结' }}</text>
          </view>
          <view class="modal-close-btn" @tap="showCheckinModal = false">✕</view>
        </view>

        <!-- 开放约跑：无需入团直通报名提示 -->
        <scroll-view scroll-y class="modal-body-scroll">
          <view class="modal-body-inner">
        <view v-if="isOpenPublicRun && !event?.is_joined" class="newcomer-modal-box">
          <view class="nmb-head">
            <text class="nmb-badge">🌐 不限跑团 · 无需入团直接报名（跑后1周自动解散）</text>
          </view>
          <view class="nmb-input-row">
            <text class="nmb-lbl">跑者昵称（选填）</text>
            <input
              v-model="formNickname"
              type="nickname"
              class="nmb-input"
              placeholder="选填，也可稍后在「我的」补齐"
              @blur="onNicknameBlur"
            />
          </view>
        </view>

        <!-- 新人开通账号与自动加入跑团区块（仅限团内约跑） -->
        <view v-else-if="!isOpenPublicRun && (!event?.is_club_member || (!event?.is_joined && isNewAccount))" class="newcomer-modal-box">
          <view class="nmb-head">
            <text class="nmb-badge">{{ isNewAccount ? '🆕 新跑友直通入团（资料可后续补齐）' : '🏅 自动加入跑团' }}</text>
          </view>
          <view class="nmb-input-row">
            <text class="nmb-lbl">跑者昵称（选填）</text>
            <input
              v-model="formNickname"
              type="nickname"
              class="nmb-input"
              placeholder="选填，也可稍后在「我的」补齐"
              @blur="onNicknameBlur"
            />
          </view>
          <view v-if="!event?.is_club_member" class="nmb-club-toggle" @tap="formAutoJoinClub = !formAutoJoinClub">
            <text class="nmb-check">{{ formAutoJoinClub ? '✅' : '⬜' }}</text>
            <view class="nmb-club-info">
              <text class="nmb-club-title">同步加入【{{ event?.club_name || '本跑团' }}】</text>
            </view>
          </view>
        </view>

        <view class="form-group">
          <text class="form-label">1. {{ groupSelectorLabel }}</text>
          <view v-if="hasScheduledGroupChoices" class="gr-stage-wrap">
            <view v-for="grp in stageGroupChoices" :key="grp.stage" class="gr-stage-block">
              <text class="gr-stage-title">📅 {{ grp.stage }}</text>
              <view class="gr-stage-list">
                <view
                  v-for="item in grp.items"
                  :key="item.value"
                  :class="['gr-stage-item', formPaceGroup === item.value ? 'active' : '']"
                  @tap="formPaceGroup = item.value"
                >
                  <view class="gr-stage-item-top">
                    <text class="gr-stage-item-title">
                      {{ item.is_night ? '🌙' : item.category_tag === '100M' ? '🏔️' : '☀️' }} {{ item.category_tag ? `${item.category_tag} · ` : '' }}{{ item.label }}
                    </text>
                    <text v-if="formPaceGroup === item.value" class="opt-chip-check">✓</text>
                  </view>
                  <text class="gr-stage-item-sub">{{ formatShortScheduleBadge(item) }}</text>
                </view>
              </view>
            </view>
          </view>
          <view v-else class="option-grid">
            <view
              v-for="pg in paceGroupChoices"
              :key="pg"
              :class="['opt-chip', formPaceGroup === pg ? 'active' : '']"
              @tap="formPaceGroup = pg"
            >
              <text class="opt-chip-text">{{ pg }}</text>
              <text v-if="formPaceGroup === pg" class="opt-chip-check">✓</text>
            </view>
          </view>
        </view>

        <view class="form-group">
          <text class="form-label">2. 选择角色</text>
          <view class="option-grid">
            <view
              v-for="rl in roleChoices"
              :key="rl"
              :class="['opt-chip', formRole === rl ? 'active' : '']"
              @tap="formRole = rl"
            >
              <text class="opt-chip-text">{{ rl }}</text>
              <text v-if="formRole === rl" class="opt-chip-check">✓</text>
            </view>
          </view>
        </view>

        <view class="form-group" v-if="activeStage === 'post' && event?.my_recent_activities && event.my_recent_activities.length">
          <text class="form-label">3. 关联手表记录（可选）</text>
          <scroll-view scroll-y class="act-pick-list">
            <view
              v-for="act in event.my_recent_activities"
              :key="act.id"
              :class="['act-pick-item', formActivityId === act.id ? 'active' : '']"
              @tap="selectRecentActivity(act)"
            >
              <view>
                <text class="act-name">{{ act.name || '跑步记录' }} ({{ act.date_label }})</text>
                <text class="act-metrics">{{ act.distance_km }}km · 配速 {{ act.avg_pace_str || '--' }} · 用时 {{ act.duration_str }}</text>
              </view>
              <text class="act-check">{{ formActivityId === act.id ? '✅' : '○' }}</text>
            </view>
          </scroll-view>
        </view>

        <view class="form-group" v-if="activeStage === 'post'">
          <text class="form-label">或手动填写完赛成绩</text>
          <view class="dual-inputs">
            <input
              v-model="formManualKm"
              type="digit"
              class="modal-input"
              placeholder="完赛距离 (如 10.5)"
            />
            <input
              v-model="formManualPace"
              class="modal-input"
              placeholder="平均配速 (如 5:15/km)"
            />
          </view>
        </view>

        <view class="form-group">
          <text class="form-label">{{ activeStage === 'post' ? '跑后感言' : '参团宣言（选填）' }}</text>
          <input
            v-model="formNote"
            class="modal-input"
            placeholder="例如：准时到！跑完一起去喝咖啡～"
          />
        </view>
          </view>
        </scroll-view>

        <button class="modal-submit-btn" @tap="submitJoinOrCheckin">
          {{ activeStage === 'post' ? '💾 保存完赛成绩' : (event?.is_joined ? '💾 保存分队与角色' : (isOpenPublicRun ? '🚀 确认报名开放约跑' : (!event?.is_club_member ? '🚀 入团并报名' : '🚀 确认报名'))) }}
        </button>
      </view>
    </view>

    <!-- Modal 2: Group Run Poster Modal (支持 约跑前集结招募海报 & 约跑后完赛战报海报，含跑团大图与小程序码) -->
    <view v-if="showPosterModal && event" class="modal-mask" @tap="showPosterModal = false">
      <view class="poster-modal-wrap" @tap.stop>
        <!-- 海报主题切换栏 -->
        <view class="poster-mode-tabs">
          <view
            :class="['pm-tab', posterMode === 'pre' ? 'active' : '']"
            @tap="switchPosterMode('pre')"
          >
            📣 集结海报
          </view>
          <view
            :class="['pm-tab', posterMode === 'post' ? 'active' : '']"
            @tap="switchPosterMode('post')"
          >
            🏆 战报海报
          </view>
        </view>

        <!-- 高清 Canvas 生成图片预览（支持微信内直接长按识别小程序码或转发） -->
        <view v-if="posterImageUrl" class="poster-img-box">
          <image
            :src="posterImageUrl"
            class="poster-rendered-img"
            mode="widthFix"
            show-menu-by-longpress
          />
        </view>

        <!-- 生成中或兜底预览卡片（不含人员名单，突出跑团图片与小程序码） -->
        <view v-else class="poster-card">
          <view class="poster-top-badge">
            {{ posterMode === 'pre' ? '📣 万跑团 · 约跑召集令' : '🏆 万跑团 · 官方认证战报' }}
          </view>
          <view class="poster-club-row">
            <image
              v-if="event.club_logo"
              :src="resolveAssetUrl(event.club_logo)"
              class="poster-club-logo"
              mode="aspectFit"
            />
            <text class="poster-club">🏅 {{ event.club_name || '跑团约跑' }} · {{ event.club_city || '上海' }}</text>
          </view>

          <!-- 跑团/约跑主题大图 -->
          <view class="poster-hero-img-wrap">
            <view class="poster-hero-media">
              <image
                :src="posterHeroImage"
                :class="['poster-hero-img', posterHeroIsLogo ? 'is-logo' : '']"
                :mode="posterHeroIsLogo ? 'aspectFit' : 'aspectFill'"
              />
            </view>
            <view class="poster-hero-caption">
              <text class="phc-text">{{ formatPosterClubSlogan(event) }}</text>
            </view>
          </view>

          <text class="poster-title">{{ event.title }}</text>
          <text class="poster-meta">⏰ {{ formatMeetTime(event.meet_time || event.start_date) }}</text>
          <text class="poster-meta">📍 {{ event.location || '跑团指定集合点' }}</text>

          <view v-if="posterMode === 'pre'" class="poster-stats-box">
            <view class="p-stat">
              <text class="p-val accent">{{ event.target_km || 10 }} km</text>
              <text class="p-lbl">目标距离</text>
            </view>
            <view class="p-stat">
              <text class="p-val">{{ formatPosterPace(event.pace_requirement, isDivisionRaceEvent) }}</text>
              <text class="p-lbl">{{ isDivisionRaceEvent ? '赛事组别' : '建议配速' }}</text>
            </view>
            <view class="p-stat">
              <text class="p-val">{{ event.participant_count || 0 }} 人</text>
              <text class="p-lbl">已集结跑友</text>
            </view>
          </view>
          <view v-else class="poster-stats-box">
            <view class="p-stat">
              <text class="p-val">{{ socialSummary.participant_count || 0 }} 人</text>
              <text class="p-lbl">集结跑者</text>
            </view>
            <view class="p-stat">
              <text class="p-val accent">
                {{ (socialSummary.total_actual_km > 0 ? socialSummary.total_actual_km : socialSummary.total_target_km) || 0 }} km
              </text>
              <text class="p-lbl">团队总里程</text>
            </view>
            <view class="p-stat">
              <text class="p-val">{{ socialSummary.team_avg_pace_str || '--' }}</text>
              <text class="p-lbl">平均配速</text>
            </view>
          </view>

          <view class="poster-qr-bar">
            <view class="pqr-left">
              <text class="pqr-title">👉 长按图片 · 识别右侧小程序码</text>
              <text class="pqr-sub">🏃 一键报名本场约跑 · 导航集合点</text>
              <text class="pqr-sub">🎉 新人扫码直接开通万跑账号</text>
              <text class="pqr-sub">{{ isOpenPublicRun ? '🌐 不限跑团 · 无需入团直接报名（跑后1周自动解散）' : `🏅 免邀请码加入【${event.club_name || '本跑团'}】` }}</text>
            </view>
            <view class="pqr-right-box" v-if="qrcodeDataUri || qrcodeUrl">
              <image :src="qrcodeDataUri || qrcodeUrl" class="pqr-img" mode="aspectFit" />
              <text class="pqr-cap">长按识别进入</text>
            </view>
          </view>
        </view>

        <!-- 海报操作区：保存相册发朋友圈 / 转发图片(长按识别) / 转发可点击小程序卡片 -->
        <view class="poster-footer">
          <text class="pf-hint">
            {{ posterGenerating ? '⏳ 海报生成中...' : '💡 长按识别小程序码即可报名' }}
          </text>
          <view class="pf-btns">
            <button class="pf-btn primary" :disabled="posterGenerating" @tap="savePosterToAlbum">
              💾 保存
            </button>
            <button class="pf-btn share" :disabled="posterGenerating" @tap="sharePosterImage">
              📲 转发
            </button>
          </view>
          <view class="pf-btns second-row">
            <button class="pf-btn card-share" open-type="share">
              📤 转发卡片
            </button>
            <button class="pf-btn ghost" @tap="copyBattleReportFromPoster">📋 复制配文</button>
            <button class="pf-btn close" @tap="showPosterModal = false">关闭</button>
          </view>
        </view>
      </view>
    </view>

    <!-- 赛事官方报名链接与流程指引弹窗 -->
    <view v-if="showRaceRegModal && event" class="gr-reg-mask" @tap="showRaceRegModal = false">
      <view class="gr-reg-card" @tap.stop>
        <view class="gr-reg-head">
          <view>
            <text class="gr-reg-title">官方报名入口与指引</text>
            <text class="gr-reg-sub">{{ event.club_name || event.title }}</text>
          </view>
          <text class="gr-reg-close" @tap="showRaceRegModal = false">✕</text>
        </view>

        <scroll-view scroll-y class="gr-reg-scroll">
          <view class="gr-reg-warn-box">
            <text class="gr-reg-warn-title">⚠️ 重要提醒：加入约跑团并不等同于官方报名！</text>
            <text class="gr-reg-warn-desc">
              {{ event.registration_notice || '加入本赛事约跑活动仅用于跑友集结与配速交流，请务必通过以下官方渠道完成正式报名与缴费。' }}
            </text>
          </view>

          <view v-if="event.registration_guide" class="gr-reg-guide-box">
            <text class="gr-reg-guide-label">官方报名指引</text>
            <text class="gr-reg-guide-txt" selectable>{{ event.registration_guide }}</text>
          </view>

          <view v-if="event.registration_qr_url" class="gr-reg-qr-card">
            <image
              class="gr-reg-qr-img"
              :src="resolveGroupMediaUrl(event.registration_qr_url)"
              mode="widthFix"
              :show-menu-by-longpress="true"
              @tap="previewGroupRegImage(event.registration_qr_url)"
            />
            <text class="gr-reg-qr-title">📱 微信长按识别进入官方报名小程序</text>
            <text class="gr-reg-qr-sub">若长按无响应可点击放大图片后再长按识别</text>
          </view>

          <view v-if="event.registration_pay_qr_url" class="gr-reg-qr-card">
            <image
              class="gr-reg-qr-img"
              :src="resolveGroupMediaUrl(event.registration_pay_qr_url)"
              mode="widthFix"
              :show-menu-by-longpress="true"
              @tap="previewGroupRegImage(event.registration_pay_qr_url)"
            />
            <text class="gr-reg-qr-title">💳 官方报名费收款码</text>
            <text class="gr-reg-qr-sub">支付时请备注：队伍名称 + 姓名 + 手机号</text>
          </view>
        </scroll-view>

        <view class="gr-reg-footer">
          <button
            v-if="event.official_url"
            class="gr-reg-btn-primary"
            @tap="copyGroupRegUrl(event.official_url)"
          >
            🔗 复制官方报名链接
          </button>
          <button class="gr-reg-btn-secondary" @tap="showRaceRegModal = false">我已知晓</button>
        </view>
      </view>
    </view>

    <!-- Hidden Canvas for 2x High-Res Group Run Poster Generation -->
    <canvas
      canvas-id="groupRunPosterCanvas"
      id="groupRunPosterCanvas"
      style="width: 750px; height: 1320px; position: fixed; left: -9999px; top: -9999px; pointer-events: none;"
    ></canvas>
    <PrivacyPopup />
  </view>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { onLoad, onShow, onPullDownRefresh, onShareAppMessage, onShareTimeline } from "@dcloudio/uni-app";
import PrivacyPopup from "../../components/PrivacyPopup.vue";
import {
  request,
  resolveAssetUrl,
  getStoredUser,
  authenticateWechatUser,
  silentCheckExistingWechatUser,
  setPendingInviterUid,
  setPendingInviteContext,
  setActiveClubId,
  formatBeijingTime,
} from "../../utils/api";
import { themeClass, applySystemTheme } from "../../utils/theme";
import {
  hasScheduledGroupOptions,
  groupOptionItemsByStage,
  formatShortScheduleBadge,
  type SquadGroupOptionItem,
} from "../../utils/raceGroupOptions";
import { trackClick, trackModal, trackSubView, trackFunnelStep } from "../../utils/telemetry";
import {
  formatMeetTime,
  getCountdownText,
  addRunToCalendar,
  openRunLocation,
  isGroupRunPostStage,
  isGroupRunArchived,
  isOpenPublicGroupRun,
  buildGroupRunSharePayload,
} from "../../utils/groupRun";

declare const wx: any;

/** 读取当前已登录用户 ID（游客态返回空串，绝不误用演示账号 runner_001） */
function getViewerUid(): string {
  const u = getStoredUser();
  if (u?.id && u.id !== "runner_001") {
    return u.id;
  }
  return "";
}

/** 报名/互动操作时确保获取真实微信用户身份：老用户自动关联，新用户需具备团长/教练邀请或有效跑团邀请码 */
async function resolveCurrentUid(): Promise<string> {
  const existingUid = getViewerUid();
  if (existingUid) return existingUid;
  const effClubId =
    clubId.value && clubId.value !== "auto"
      ? clubId.value
      : event.value?.club_id || undefined;
  try {
    const authUser = await authenticateWechatUser({
      inviteClubId: effClubId,
      inviteEventId: eventId.value || event.value?.id || undefined,
      inviterUid: inviterUid.value || undefined,
    });
    return authUser.id;
  } catch (err: any) {
    if (err?.statusCode === 403 || err?.code === "INVITE_ONLY_REGISTRATION") {
      uni.showModal({
        title: "需团长/教练邀请",
        content: err?.detail || err?.message || "当前已暂停自由跑者自主注册，请通过跑团团长/教练邀请入团。",
        confirmText: "知道了",
        showCancel: false,
      });
    }
    throw err;
  }
}

const clubId = ref("");
const eventId = ref("");
const inviterUid = ref("");
const openFromQuery = ref(false);
const loading = ref(true);
const joiningDirect = ref(false);
const profileIncompleteFlag = ref(false);
const event = ref<any>(null);
const showRaceRegModal = ref(false);

function resolveGroupMediaUrl(url?: string): string {
  const clean = String(url || "").trim();
  if (!clean) return "";
  return clean.startsWith("http") ? clean : resolveAssetUrl(clean);
}

function previewGroupRegImage(url?: string) {
  const full = resolveGroupMediaUrl(url);
  if (!full) return;
  uni.previewImage({ urls: [full], current: full });
}

function copyGroupRegUrl(url?: string) {
  const clean = String(url || "").trim();
  if (!clean) return;
  uni.setClipboardData({
    data: clean,
    success: () => uni.showToast({ title: "已复制官方报名链接，可到浏览器打开", icon: "none" }),
  });
}

function showPostJoinRegWarningModal() {
  const ev = event.value;
  if (!ev) return;
  const hasReg = Boolean(
    ev.official_url || ev.registration_guide || ev.registration_qr_url || ev.registration_pay_qr_url
  );
  uni.showModal({
    title: "已加入约跑 ⚠️ 官方报名提醒",
    content:
      "请注意：加入本赛事约跑/集结活动并不等同于完成官方赛事报名！请务必通过官方报名链接或官方小程序完成正式报名与缴费。",
    confirmText: hasReg ? "查看报名" : "我知道了",
    cancelText: "稍后查看",
    showCancel: hasReg,
    success: (mRes) => {
      if (mRes.confirm && hasReg) {
        showRaceRegModal.value = true;
      }
    },
  });
}

const isEventClosed = computed(() =>
  Boolean(event.value?.is_closed || event.value?.status === "closed" || event.value?.lifecycle_status === "closed")
);
const isOpenPublicRun = computed(() =>
  Boolean(
    isOpenPublicGroupRun(event.value) ||
      clubId.value === "__open_standalone__" ||
      openFromQuery.value
  )
);
const isPostRaceWindow = computed(() =>
  Boolean(event.value?.lifecycle_status === "post_race" || event.value?.phase === "post_race")
);
const isEventArchived = computed(() => !isEventClosed.value && isGroupRunArchived(event.value));
const showDeferredProfileTip = computed(() => {
  if (profileIncompleteFlag.value) return true;
  const vp = event.value?.viewer_profile;
  if (vp && vp.is_new_account) return true;
  const u = getStoredUser();
  const nm = (u?.display_name || "").trim();
  return !nm || nm === "微信跑者" || nm === "微信用户" || nm.startsWith("跑者_") || nm.startsWith("微信跑者_");
});

const activePaceFilter = ref("ALL");
const sortBy = ref<"distance" | "pace" | "join_order">("distance");
const copyTab = ref<"solitaire" | "battle">("solitaire");

// 阶段与子页面导航：首页精简展示核心信息，详细信息拆入子页面
type GroupRunSubpage = "" | "info" | "roster" | "report" | "comments";
const activeSubpage = ref<GroupRunSubpage>("");
const activeStage = ref<"pre" | "post">("pre");
const stageFromQuery = ref<"" | "pre" | "post">("");
const isPostStage = computed(() => isGroupRunPostStage(event.value));
const isRaceSquadEvent = computed(
  () => event.value?.club_type === "race_squad" || Number(event.value?.is_race_primary) === 1
);
const hasRaceRegEntry = computed(() =>
  Boolean(
    event.value?.official_url ||
      event.value?.registration_guide ||
      event.value?.registration_qr_url ||
      event.value?.registration_pay_qr_url
  )
);
const activeSubpageTitle = computed(() => {
  if (activeSubpage.value === "info") return "活动详情与路线";
  if (activeSubpage.value === "roster") return "集结分队名单";
  if (activeSubpage.value === "report") return "完赛战报与成绩榜";
  if (activeSubpage.value === "comments") return isPostStage.value ? "跑后感言" : "集结留言";
  return "";
});

const infoEntryPreview = computed(() => {
  const org = event.value?.creator_name || "跑团管理员";
  if (event.value?.latitude && event.value?.longitude) {
    return `发起人 ${org} · 含路线说明与地图导航`;
  }
  if (hasScheduledGroupChoices.value) {
    return `发起人 ${org} · 共 ${scheduledGroupItems.value.length} 个参赛组别`;
  }
  return `发起人 ${org} · ${event.value?.pace_requirement || "全配速友好"}`;
});

const rosterEntryPreview = computed(() => {
  if (!event.value?.can_view_roster) return "报名后即可解锁查看分队名单";
  const list = event.value?.participants || [];
  if (!list.length) return "抢先报名，开启本场约跑分队";
  const names = list
    .slice(0, 3)
    .map((p: any) => p.display_name || "跑友")
    .join("、");
  return list.length > 3 ? `${names} 等 ${list.length} 位跑友` : names;
});

const reportEntryPreview = computed(() => {
  if (!isPostStage.value) return "开跑后登记成绩、生成战报与排行榜";
  const done = socialSummary.value?.completed_count || 0;
  const total = socialSummary.value?.participant_count || 0;
  const rate = socialSummary.value?.completion_rate || 0;
  return `已完赛 ${done}/${total} 人 · 团队完赛率 ${rate}%`;
});

const commentsEntryPreview = computed(() => {
  const list = event.value?.comments || [];
  if (!list.length) return "喊话队友、约配速或分享跑后感受";
  const latest = list[0];
  return `${latest.display_name || "跑友"}：${latest.content || ""}`;
});

function openSubpage(sub: GroupRunSubpage) {
  activeSubpage.value = sub;
  if (sub === "report") {
    activeStage.value = "post";
    copyTab.value = "battle";
  } else if (sub === "roster") {
    activeStage.value = "pre";
    copyTab.value = "solitaire";
  }
  if (sub) {
    const labelMap: Record<Exclude<GroupRunSubpage, "">, string> = {
      info: "打开活动详情与路线子页",
      roster: "打开集结分队名单子页",
      report: "打开完赛战报与成绩榜子页",
      comments: "打开集结留言子页",
    };
    trackSubView(`group_run_subpage_${sub}`, labelMap[sub], { event_id: eventId.value });
  }
  uni.pageScrollTo({ scrollTop: 0, duration: 150 });
}

function backToEventHome() {
  openSubpage("");
}

function switchStage(stage: "pre" | "post") {
  openSubpage(stage === "post" ? "report" : "roster");
}

/** 约跑前：按配速列车分组展示报名名单 */
const preTrainGroups = computed(() => {
  const order = ["🚀 破风组", "⚡ 进阶组", "🏃 有氧组", "🌱 养生组"];
  const map: Record<string, any[]> = {};
  (event.value?.participants || []).forEach((p: any) => {
    const raw = String(p.pace_group || "🏃 有氧组");
    const key = order.find((o) => raw.startsWith(o)) || raw;
    (map[key] = map[key] || []).push(p);
  });
  return Object.keys(map)
    .sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    })
    .map((name) => ({ name, members: map[name] }));
});

// Modals & Form state
const showCheckinModal = ref(false);
const showPosterModal = ref(false);
const posterMode = ref<"pre" | "post">("pre");
const posterImageUrl = ref("");
const posterGenerating = ref(false);
const qrcodeUrl = ref("");
const qrcodeDataUri = ref("");
const posterAssetsCache = ref<any>(null);

const DEFAULT_PACE_GROUP_CHOICES = [
  "🚀 破风组 (430内)",
  "⚡ 进阶组 (430-515)",
  "🏃 有氧组 (515-600)",
  "🌱 养生组 (600+)",
];
const paceGroupChoices = computed<string[]>(() => {
  const custom = event.value?.group_options;
  if (Array.isArray(custom) && custom.length > 0) {
    return custom.map((x: any) => String(x));
  }
  return DEFAULT_PACE_GROUP_CHOICES;
});
const groupSelectorLabel = computed<string>(
  () => String(event.value?.group_selector_label || "选择配速分组")
);
const isDivisionRaceEvent = computed<boolean>(() =>
  ["trail", "relay"].includes(String(event.value?.race_category || "").toLowerCase())
);
const scheduledGroupItems = computed<SquadGroupOptionItem[]>(() => {
  const raw = event.value?.group_option_items;
  if (!Array.isArray(raw)) return [];
  return raw.map((x: any) => ({
    value: String(x?.value || x?.label || ""),
    label: String(x?.label || x?.value || ""),
    stage: x?.stage ? String(x.stage) : undefined,
    category_tag: x?.category_tag ? String(x.category_tag) : undefined,
    distance_km: Number(x?.distance_km || 0) || 0,
    elevation_gain_m: Number(x?.elevation_gain_m || 0) || 0,
    start_date: x?.start_date ? String(x.start_date) : undefined,
    start_time: x?.start_time ? String(x.start_time) : undefined,
    is_night: Boolean(x?.is_night),
  }));
});
const hasScheduledGroupChoices = computed<boolean>(() => hasScheduledGroupOptions(scheduledGroupItems.value));
const stageGroupChoices = computed(() => groupOptionItemsByStage(scheduledGroupItems.value));
const roleChoices = [
  "🐰 领跑兔",
  "📸 摄影担当",
  "🍉 补给担当",
  "🏃 跟跑团员",
];

const formNickname = ref("");
const formAutoJoinClub = ref(true);
const formPaceGroup = ref("🏃 有氧组 (515-600)");
const formRole = ref("🏃 跟跑团员");
const formActivityId = ref("");
const formManualKm = ref("");
const formManualPace = ref("");
const formNote = ref("");

const eventDetailMapMarkers = computed(() => {
  if (!event.value?.latitude || !event.value?.longitude) return [];
  return [
    {
      id: 1,
      latitude: Number(event.value.latitude),
      longitude: Number(event.value.longitude),
      title: event.value.location || "约跑集合点",
      width: 28,
      height: 36,
      callout: {
        content: `📍 ${event.value.location || "约跑集合点"}`,
        color: "#ffffff",
        fontSize: 12,
        borderRadius: 8,
        bgColor: "#2563eb",
        padding: 6,
        display: "ALWAYS",
      },
    },
  ];
});

const isNewAccount = computed(() => {
  if (event.value?.is_club_member || event.value?.is_joined) {
    return false;
  }
  if (event.value?.viewer_profile && typeof event.value.viewer_profile.is_new_account === "boolean") {
    return event.value.viewer_profile.is_new_account;
  }
  const u = getStoredUser();
  const name = (u?.display_name || "").trim();
  if (!name || name === "微信跑者" || name === "微信用户" || name === "跑者" || name.startsWith("跑者_") || name.startsWith("微信跑者_")) {
    return true;
  }
  return false;
});

function onNicknameBlur(e: any) {
  const val = e?.detail?.value;
  if (val && typeof val === "string" && val.trim()) {
    formNickname.value = val.trim();
  }
}

const newComment = ref("");
const quickPhrases = [
  "🔥 准时赴约，不见不散！",
  "🐰 今晚我来领跑破风！",
  "📸 我带运动相机给大家拍大片",
  "🍉 跑完一起拉伸喝冰美式！",
  "💪 状态拉满，冲个PB！",
];

const visibilityOptions = [
  { value: "registered_only", label: "🔒 仅报名团员可见" },
  { value: "club_members", label: "👥 跑团全员可见" },
  { value: "public", label: "🌐 公开战报页" },
];

const socialSummary = computed(() => event.value?.social_summary || {});

const countdownLabel = computed(() => {
  if (!event.value) return "";
  return getCountdownText(event.value.meet_time || event.value.start_date) || "火热集结中";
});

const isOngoingOrPast = computed(() => {
  return (
    countdownLabel.value.includes("已结束") ||
    countdownLabel.value.includes("进行中") ||
    countdownLabel.value.includes("互动中")
  );
});

const visibilityBadge = computed(() => {
  const mode = event.value?.visibility_mode || "registered_only";
  if (mode === "registered_only") {
    return {
      icon: "🔒",
      title: "页面名单与战报：仅对报名本场约跑的团员开放",
      desc: "保护参团跑友隐私，报名后即可查看全员配速、距离与完赛战报",
    };
  }
  if (mode === "club_members") {
    return {
      icon: "👥",
      title: "页面名单与战报：对本跑团全体成员开放",
      desc: "本跑团成员均可浏览参团人员列表与跑后完赛数据",
    };
  }
  return {
    icon: "🌐",
    title: "页面名单与战报：公开战报模式",
    desc: "所有人通过分享链接均可查看本场约跑荣耀战报",
  };
});

const filteredParticipants = computed(() => {
  const list = [...(event.value?.participants || [])];
  const filtered =
    activePaceFilter.value === "ALL"
      ? list
      : list.filter((p) => p.pace_group === activePaceFilter.value);

  return filtered.sort((a, b) => {
    if (sortBy.value === "distance") {
      const diff = (Number(b.display_distance_km) || 0) - (Number(a.display_distance_km) || 0);
      if (diff !== 0) return diff;
    } else if (sortBy.value === "pace") {
      const pa = a.pace_seconds || 9999;
      const pb = b.pace_seconds || 9999;
      if (pa !== pb) return pa - pb;
    }
    return (a.join_order || 0) - (b.join_order || 0);
  });
});

async function loadEventDetail() {
  if (!eventId.value) return;
  const reqClub = clubId.value || "auto";
  loading.value = true;
  try {
    const uid = getViewerUid();
    const uidQuery = uid ? `?user_id=${encodeURIComponent(uid)}` : "";
    let detail: any = null;
    try {
      const res: any = await request(
        `/api/team/${reqClub}/events/${eventId.value}${uidQuery}`
      );
      detail = res?.event || null;
    } catch (err) {
      detail = null;
    }
    if (!detail && (reqClub === "__open_standalone__" || openFromQuery.value || !clubId.value)) {
      try {
        const openRes: any = await request(
          `/api/races/open-runs/${encodeURIComponent(eventId.value)}${uidQuery}`
        );
        if (openRes?.open_run) {
          detail = {
            ...openRes.open_run,
            open_scope: openRes.open_run.open_scope || "open_public",
            can_view_roster: true,
          };
        }
      } catch {}
    }
    if (!detail) {
      detail = await buildFallbackDetail(uid);
    }
    if (detail) {
      const firstLoad = !event.value;
      if (detail.club_id) {
        clubId.value = detail.club_id;
      }
      event.value = detail;
      const vpName = detail.viewer_profile?.display_name || getStoredUser()?.display_name || "";
      if (vpName && vpName !== "微信跑者" && !vpName.startsWith("跑者_")) {
        formNickname.value = vpName;
      }
      if (firstLoad) {
        const stage = detail.is_archived
          ? "post"
          : stageFromQuery.value || (isGroupRunPostStage(detail) ? "post" : "pre");
        activeStage.value = stage;
        copyTab.value = stage === "pre" ? "solitaire" : "battle";
        activeSubpage.value = stageFromQuery.value === "post" ? "report" : "";
      }
    } else if (!event.value) {
      uni.showToast({ title: "约跑不存在或已删除", icon: "none" });
    }
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载约跑详情失败", icon: "none" });
  } finally {
    loading.value = false;
    uni.stopPullDownRefresh();
  }
}

/** 兜底：基于 GET /events 列表 + 月度榜单合成详情（名单/分组/文案） */
async function buildFallbackDetail(uid: string): Promise<any | null> {
  const uidPart = uid ? `&user_id=${encodeURIComponent(uid)}` : "";
  const [evRes, lbRes]: any[] = await Promise.all([
    request(`/api/team/${clubId.value}/events?include_archived=true${uidPart}`).catch(() => null),
    request(`/api/team/${clubId.value}/leaderboard?time_range=month${uidPart}`).catch(() => null),
  ]);
  const evt = (evRes?.events || []).find((e: any) => String(e.id) === String(eventId.value));
  if (!evt) return null;
  const lbMap: Record<string, any> = {};
  (lbRes?.leaderboard || lbRes?.items || []).forEach((r: any) => { lbMap[r.user_id] = r; });
  const local = uni.getStorageSync(`gr_local_${eventId.value}`) || {};
  const participants = (evt.participants || []).map((p: any, i: number) => {
    const lb = lbMap[p.user_id] || {};
    const mine = p.user_id === uid ? local.my || {} : {};
    const done = Boolean(mine.manual_distance_km);
    return {
      ...p,
      join_order: i + 1,
      pace_group: mine.pace_group || p.pace_group || "🏃 有氧组 (515-600)",
      runner_role: mine.runner_role || p.runner_role || (p.user_id === evt.creator_id ? "🐰 领跑兔" : "🏃 跟跑团员"),
      has_completed_run: done,
      display_distance_km: done ? mine.manual_distance_km : evt.target_km || 10,
      display_pace_str: done ? mine.manual_pace_str : lb.avg_pace_str || "--",
      recent_30d_km: lb.distance_km || 0,
      data_source: done ? "manual_checkin" : "reference",
      likes_count: 0,
    };
  });
  const mine = participants.find((p: any) => p.user_id === uid) || null;
  const completed = participants.filter((p: any) => p.has_completed_run);
  const totalKm = completed.reduce((s: number, p: any) => s + Number(p.display_distance_km || 0), 0);
  const timeStr = formatMeetTime(evt.meet_time || evt.start_date);
  const names = participants.map((p: any, i: number) => `${i + 1}. ${p.display_name}  ${p.pace_group.split(" ")[0]}${p.pace_group.split(" ")[1] || ""}`).join("\n");
  return {
    ...evt,
    club_id: clubId.value,
    participants,
    is_joined: Boolean(evt.is_joined || mine),
    my_participation: mine,
    visibility_mode: local.visibility_mode || evt.visibility_mode || "registered_only",
    can_view_roster: true,
    can_manage: evt.creator_id === uid,
    comments: local.comments || [],
    completed_count: completed.length,
    social_summary: {
      participant_count: participants.length,
      completed_count: completed.length,
      completion_rate: participants.length ? Math.round((completed.length / participants.length) * 100) : 0,
      total_actual_km: Math.round(totalKm * 10) / 10,
      total_target_km: (evt.target_km || 10) * participants.length,
      team_avg_pace_str: "--",
      pace_groups_summary: [],
      share_solitaire_text: `🏃【${evt.title}】\n⏰ ${timeStr}\n📍 ${evt.location || "跑团集合点"}\n🎯 ${evt.target_km || 10}km · ${evt.pace_requirement || "配速不限"}\n\n报名接龙：\n${names || "1. "}`,
      share_battle_report_text: `🏆【${evt.title}】完赛战报\n${timeStr}\n集结 ${participants.length} 人 · 完赛 ${completed.length} 人 · 总里程 ${Math.round(totalKm * 10) / 10}km\n\n${completed.map((p: any, i: number) => `${i + 1}. ${p.display_name} ${p.display_distance_km}km ${p.display_pace_str}/km`).join("\n") || "等待队友登记成绩…"}`,
    },
  };
}

function openPreJoinModal() {
  activeStage.value = "pre";
  openJoinOrCheckinModal();
}

function openPostCheckinModal() {
  activeStage.value = "post";
  openJoinOrCheckinModal();
}

function openJoinOrCheckinModal() {
  const myPart = event.value?.my_participation;
  const choices = paceGroupChoices.value;
  if (myPart) {
    formPaceGroup.value = myPart.pace_group || choices[0] || DEFAULT_PACE_GROUP_CHOICES[2];
    formRole.value = myPart.runner_role || "🏃 跟跑团员";
    formActivityId.value = myPart.activity_id || "";
    formManualKm.value = myPart.manual_distance_km ? String(myPart.manual_distance_km) : "";
    formManualPace.value = myPart.manual_pace_str || "";
    formNote.value = myPart.checkin_note || "";
  } else if (!choices.includes(formPaceGroup.value)) {
    formPaceGroup.value = choices[0] || DEFAULT_PACE_GROUP_CHOICES[2];
  }
  const u = getStoredUser();
  const vpName = event.value?.viewer_profile?.display_name || u?.display_name || "";
  if (!formNickname.value && vpName && vpName !== "微信跑者" && !vpName.startsWith("跑者_")) {
    formNickname.value = vpName;
  }
  formAutoJoinClub.value = true;
  showCheckinModal.value = true;
  trackModal("group_run_checkin", "打开约跑报名/完赛打卡弹窗", "open", {
    event_id: eventId.value,
  });
}

function selectRecentActivity(act: any) {
  if (formActivityId.value === act.id) {
    formActivityId.value = "";
    return;
  }
  formActivityId.value = act.id;
  formManualKm.value = String(act.distance_km || "");
  formManualPace.value = act.avg_pace_str || "";
}

function syncLocalUserAndClub(res: any) {
  const effClub = res?.club_id || event.value?.club_id || clubId.value;
  if (effClub && effClub !== "auto") {
    clubId.value = effClub;
    setActiveClubId(effClub);
  }
  if (typeof res?.is_profile_incomplete === "boolean") {
    profileIncompleteFlag.value = res.is_profile_incomplete;
  }
  const newName = (res?.display_name || formNickname.value || "").trim();
  if (newName) {
    const stored = getStoredUser();
    if (stored) {
      stored.display_name = newName;
      uni.setStorageSync("rgm_user", stored);
    }
  }
  try {
    uni.setStorageSync("rgm_dashboard_dirty", 1);
  } catch (_) {}
}

function goToHomePage() {
  try {
    uni.setStorageSync("rgm_dashboard_dirty", 1);
  } catch (_) {}
  uni.switchTab({ url: "/pages/index/index" });
}

function goToMyProfile() {
  uni.switchTab({ url: "/pages/profile/profile" });
}

/**
 * 微信群邀请一键直接报名：
 * - 已有账号：自动关联既有用户资料并报名，约跑直接同步显示在用户首页
 * - 新用户：无需前置填写繁琐资料，一键直接加入跑团并报名，个人资料可后续补齐
 */
async function handleOneTapJoin() {
  if (joiningDirect.value) return;
  if (isEventClosed.value) {
    uni.showToast({ title: "该活动已赛后自动关闭", icon: "none" });
    return;
  }
  if (isEventArchived.value) {
    uni.showToast({ title: "该约跑活动已完成归档", icon: "none" });
    return;
  }
  joiningDirect.value = true;
  try {
    if (inviterUid.value) {
      setPendingInviterUid(inviterUid.value);
    }
    const uid = await resolveCurrentUid();
    const reqClub = clubId.value || event.value?.club_id || "auto";
    const joinRes: any = await request(`/api/team/${reqClub}/events/${eventId.value}/join`, "POST", {
      user_id: uid,
      pace_group: formPaceGroup.value,
      runner_role: formRole.value,
      display_name: formNickname.value.trim() || undefined,
      auto_join_club: isOpenPublicRun.value ? false : true,
      join_event: true,
      inviter_uid: inviterUid.value || undefined,
    });
    trackFunnelStep("group_run_join_success", "微信群邀请一键报名约跑成功", {
      club_id: clubId.value || reqClub,
      event_id: eventId.value,
      auto_joined_club: Boolean(joinRes?.auto_joined_club),
    });
    syncLocalUserAndClub(joinRes);

    try {
      // #ifdef MP-WEIXIN
      if (typeof wx !== "undefined" && wx.requestSubscribeMessage) {
        wx.requestSubscribeMessage({
          tmplIds: ["I8K67iHNWQB0on15Z01rxKinP18DAuIPgaz7LSXIqT0"],
          complete: () => {},
        });
      }
      // #endif
    } catch (_) {}

    await loadEventDetail();
    if (event.value?.club_type === "race_squad" || Number(event.value?.is_race_primary) === 1) {
      showPostJoinRegWarningModal();
    } else {
      const storedU = getStoredUser() || {};
      const hasWatch = Boolean(
        storedU.garmin_connected ||
          storedU.coros_connected ||
          storedU.apple_watch_connected ||
          storedU.huawei_connected ||
          storedU.suunto_connected
      );
      if (joinRes?.auto_joined_club && !hasWatch) {
        const clubTitle = event.value?.club_name || "跑团";
        uni.showModal({
          title: "🎉 已入团并报名约跑！",
          content: "绑定运动手表后，跑步数据将自动同步到跑团榜单与约跑打卡，是否现在去绑定？",
          confirmText: "绑定手表",
          cancelText: "稍后再绑",
          success: (mRes) => {
            if (mRes.confirm) {
              uni.navigateTo({
                url: `/pages/onboarding/onboarding?step=3&from=club_join&club_name=${encodeURIComponent(clubTitle)}`,
              });
            }
          },
        });
      } else {
        uni.showToast({
          title: joinRes?.auto_joined_club
            ? `🎉 已入团并报名！约跑已同步至首页`
            : "🎉 报名成功！约跑已同步至首页",
          icon: "none",
          duration: 2400,
        });
      }
    }
  } catch (e: any) {
    uni.showToast({ title: e?.message || "报名失败，请稍后重试", icon: "none" });
  } finally {
    joiningDirect.value = false;
  }
}

async function handleQuickJoinClubOnly() {
  const uid = await resolveCurrentUid();
  const reqClub = clubId.value || event.value?.club_id || "auto";
  try {
    const res: any = await request(`/api/team/${reqClub}/events/${eventId.value}/join`, "POST", {
      user_id: uid,
      display_name: formNickname.value.trim() || undefined,
      auto_join_club: true,
      join_event: false,
      inviter_uid: inviterUid.value || undefined,
    });
    trackFunnelStep("club_join_success", "通过约跑页一键加入跑团", {
      club_id: clubId.value || reqClub,
      event_id: eventId.value,
    });
    syncLocalUserAndClub(res);
    await loadEventDetail();
    if (event.value?.club_type === "race_squad" || Number(event.value?.is_race_primary) === 1) {
      showPostJoinRegWarningModal();
    } else {
      uni.showToast({
        title: `🎉 已加入【${res?.club_name || event.value?.club_name || "跑团"}】！`,
        icon: "success",
      });
    }
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加入跑团失败", icon: "none" });
  }
}

async function submitJoinOrCheckin() {
  if (isEventClosed.value) {
    uni.showToast({ title: "该活动已赛后自动关闭", icon: "none" });
    return;
  }
  const uid = await resolveCurrentUid();
  const reqClub = clubId.value || event.value?.club_id || "auto";
  try {
    let joinRes: any = null;
    if (!event.value?.is_joined || (!isOpenPublicRun.value && !event.value?.is_club_member) || formNickname.value.trim()) {
      joinRes = await request(`/api/team/${reqClub}/events/${eventId.value}/join`, "POST", {
        user_id: uid,
        pace_group: formPaceGroup.value,
        runner_role: formRole.value,
        checkin_note: formNote.value,
        display_name: formNickname.value.trim() || undefined,
        auto_join_club: isOpenPublicRun.value ? false : formAutoJoinClub.value,
        join_event: true,
        inviter_uid: inviterUid.value || undefined,
      });
      syncLocalUserAndClub(joinRes);
    }
    await request(`/api/team/${clubId.value || reqClub}/events/${eventId.value}/checkin`, "POST", {
      user_id: uid,
      pace_group: formPaceGroup.value,
      runner_role: formRole.value,
      checkin_note: formNote.value,
      activity_id: formActivityId.value || null,
      manual_distance_km: formManualKm.value ? Number(formManualKm.value) : null,
      manual_pace_str: formManualPace.value || null,
      post_to_wall: Boolean(formNote.value),
    }).catch(() => {
      const key = `gr_local_${eventId.value}`;
      const local = uni.getStorageSync(key) || {};
      local.my = {
        pace_group: formPaceGroup.value,
        runner_role: formRole.value,
        manual_distance_km: formManualKm.value ? Number(formManualKm.value) : null,
        manual_pace_str: formManualPace.value || null,
        checkin_note: formNote.value,
      };
      uni.setStorageSync(key, local);
    });
    showCheckinModal.value = false;
    trackFunnelStep("group_run_checkin_submit", "提交约跑分队/完赛成绩登记", {
      club_id: clubId.value || reqClub,
      event_id: eventId.value,
      pace_group: formPaceGroup.value,
    });
    await loadEventDetail();
    if (joinRes && (event.value?.club_type === "race_squad" || Number(event.value?.is_race_primary) === 1)) {
      showPostJoinRegWarningModal();
    } else {
      uni.showToast({
        title: joinRes?.auto_joined_club
          ? `🎉 已加入【${joinRes.club_name || "跑团"}】并报名成功！`
          : "已更新参团名片与战报数据！",
        icon: "success",
      });
    }
  } catch (e: any) {
    uni.showToast({ title: e?.message || "操作失败", icon: "none" });
  }
}

async function handleLeaveEvent() {
  uni.showModal({
    title: "取消报名",
    content: "确定要取消本场约跑报名吗？",
    success: async (res) => {
      if (!res.confirm) return;
      try {
        const uid = await resolveCurrentUid();
        await request(`/api/team/${clubId.value}/events/${eventId.value}/leave`, "POST", {
          user_id: uid,
        });
        uni.showToast({ title: "已取消报名", icon: "none" });
        await loadEventDetail();
      } catch (e: any) {
        uni.showToast({ title: e?.message || "取消失败", icon: "none" });
      }
    },
  });
}

async function changeVisibility(mode: string) {
  if (!event.value || event.value.visibility_mode === mode) return;
  try {
    const uid = await resolveCurrentUid();
    const res: any = await request(
      `/api/team/${clubId.value}/events/${eventId.value}/visibility`,
      "POST",
      {
        operator_uid: uid,
        visibility_mode: mode,
      }
    );
    event.value.visibility_mode = mode;
    uni.showToast({ title: res?.message || "权限已更新", icon: "none" });
    await loadEventDetail();
  } catch (e: any) {
    uni.showToast({ title: e?.message || "修改失败", icon: "none" });
  }
}

async function handleHighfive(runner: any) {
  try {
    const uid = await resolveCurrentUid();
    const res: any = await request(
      `/api/team/${clubId.value}/events/${eventId.value}/highfive`,
      "POST",
      {
        from_user_id: uid,
        target_user_id: runner.user_id,
      }
    );
    runner.likes_count = res?.likes_count ?? (runner.likes_count || 0) + 1;
    trackClick("group_run_highfive", `向队友击掌：${runner.display_name || "跑友"}`, {
      event_id: eventId.value,
      target_uid: runner.user_id,
    });
    uni.showToast({ title: `👏 已向 ${runner.display_name} 击掌！`, icon: "none" });
  } catch (e) {
    uni.showToast({ title: "击掌失败", icon: "none" });
  }
}

function copyGeneratedText() {
  const isPre = activeStage.value === "pre";
  const text = isPre
    ? socialSummary.value.share_solitaire_text
    : socialSummary.value.share_battle_report_text;
  if (!text) return;
  trackClick("group_run_copy_text", isPre ? "复制约跑群接龙文案" : "复制约跑完赛战报文案", {
    event_id: eventId.value,
    stage: activeStage.value,
  });
  uni.setClipboardData({
    data: text,
    success: () => {
      uni.showToast({
        title: isPre ? "群接龙文案已复制！" : "完赛战报已复制！",
        icon: "success",
      });
    },
  });
}

function goToClubHome() {
  const cId = event.value?.club_id || clubId.value;
  if (cId === "__open_standalone__") {
    goToRaceCalendarPage();
    return;
  }
  if (cId && cId !== "auto") {
    setActiveClubId(cId);
  }
  uni.switchTab({
    url: "/pages/team/team",
  });
}

function goToRaceCalendarPage() {
  uni.navigateTo({ url: "/pages/race-calendar/race-calendar" });
}

function writeBase64ToLocalFile(b64: string, prefix: string): string {
  if (!b64) return "";
  try {
    if (typeof wx !== "undefined" && typeof wx.getFileSystemManager === "function" && wx.env?.USER_DATA_PATH) {
      const fs = wx.getFileSystemManager();
      const safeId = String(eventId.value || "evt").replace(/[^a-zA-Z0-9_-]/g, "");
      const filePath = `${wx.env.USER_DATA_PATH}/${prefix}_v2_${safeId}.jpg`;
      fs.writeFileSync(filePath, b64, "base64");
      return filePath;
    }
  } catch (e) {
    // ignore fs error
  }
  return "";
}

async function fetchEventPosterAssets(): Promise<{ localQr: string; localCover: string; localLogo: string }> {
  if (posterAssetsCache.value) return posterAssetsCache.value;
  let localQr = "";
  let localCover = "";
  let localLogo = "";
  try {
    const reqClub = clubId.value || event.value?.club_id || "auto";
    const res: any = await request(`/api/team/${reqClub}/events/${eventId.value}/qrcode`);
    if (res?.qrcode_url) {
      qrcodeUrl.value = res.qrcode_url;
    }
    if (res?.qrcode_base64) {
      qrcodeDataUri.value = `data:image/jpeg;base64,${res.qrcode_base64}`;
      localQr = writeBase64ToLocalFile(res.qrcode_base64, "qr");
    }
    if (!localQr && res?.qrcode_url) {
      localQr = await downloadImageLocal(res.qrcode_url);
    }
    if (res?.cover_base64) {
      localCover = writeBase64ToLocalFile(res.cover_base64, "cover");
    }
    if (!localCover && (event.value?.cover_image || event.value?.club_logo)) {
      localCover = await downloadImageLocal(event.value.cover_image || event.value.club_logo);
    }
    if (res?.logo_base64) {
      localLogo = writeBase64ToLocalFile(res.logo_base64, "logo");
    }
    if (!localLogo && event.value?.club_logo) {
      localLogo = await downloadImageLocal(event.value.club_logo);
    }
  } catch (e) {
    // ignore asset error
  }
  const result = { localQr, localCover, localLogo };
  if (localQr) {
    posterAssetsCache.value = result;
  }
  return result;
}

function downloadImageLocal(url: string): Promise<string> {
  const fullUrl = resolveAssetUrl(url);
  if (!fullUrl) return Promise.resolve("");
  return new Promise((resolve) => {
    uni.downloadFile({
      url: fullUrl,
      success: (res) => {
        if (res.statusCode === 200 && res.tempFilePath) resolve(res.tempFilePath);
        else resolve("");
      },
      fail: () => resolve(""),
    });
  });
}

const posterHeroImage = computed(() => {
  const ev = event.value;
  if (!ev) return "";
  const cov = String(ev.cover_image || "");
  if (ev.club_logo && (!cov || cov.includes("/default-"))) {
    return resolveAssetUrl(ev.club_logo);
  }
  return resolveAssetUrl(cov || ev.club_logo || "");
});

const posterHeroIsLogo = computed<boolean>(() => {
  const ev = event.value;
  if (!ev) return false;
  const cov = String(ev.cover_image || "").trim();
  const logo = String(ev.club_logo || "").trim();
  if (logo && (!cov || cov.includes("/default-"))) return true;
  if (isRaceSquadEvent.value) return true;
  if (!cov || cov === logo) return true;
  return /logo|badge|emblem|brand|race|utmb|marathon/i.test(cov);
});

function formatPosterClubSlogan(ev: any): string {
  if (isOpenPublicGroupRun(ev) || openFromQuery.value) {
    return "🌐 不限跑团 · 无需入团直接报名（跑后1周自动解散）";
  }
  const fallback = `欢迎加入【${ev?.club_name || "万跑团"}】，科学训练 · 无伤畅跑！`;
  const raw = String(ev?.club_description || "").trim();
  if (!raw) return fallback;
  if (raw.length <= 44) return raw;
  const parts = raw
    .split(/[，,。；;！!\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 0 && parts[0].length <= 44) {
    let acc = parts[0];
    for (let i = 1; i < parts.length; i++) {
      if (acc.length + 3 + parts[i].length <= 44) {
        acc += " · " + parts[i];
      } else {
        break;
      }
    }
    return acc;
  }
  return raw;
}

function formatPosterPace(rawPace: any, isDivision = false): string {
  const s = String(rawPace || "全配速")
    .trim()
    .replace(/\s*([-~～/、,，])\s*/g, "$1");
  if (!s) return "全配速";
  if (s.length > 14 && isDivision) {
    const matches = s.match(
      /\b\d+(?:\.\d+)?\s*(?:KM|K|M|MI)\b|(?:全马|半马|迷你马|健康跑|欢乐跑|接力组|精英组|大众组)/gi
    );
    if (matches && matches.length > 0) {
      const unique: string[] = [];
      for (const m of matches) {
        const norm = m.replace(/\s+/g, "").toUpperCase();
        if (!unique.includes(norm)) unique.push(norm);
      }
      if (unique.length >= 2) {
        const shown = unique.slice(0, 4).join("/");
        return unique.length > 4 ? `${shown}等` : shown;
      }
    }
    if (scheduledGroupItems.value.length > 0) {
      return `共${scheduledGroupItems.value.length}个组别`;
    }
  }
  return s;
}

function getPosterTextWidth(ctx: any, text: string, fontSize: number): number {
  if (!text) return 0;
  let heuristicW = 0;
  for (const ch of Array.from(text)) {
    const code = ch.codePointAt(0) || 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef) ||
      code >= 0x1f000
    ) {
      heuristicW += fontSize * 1.03;
    } else {
      heuristicW += fontSize * 0.58;
    }
  }
  try {
    ctx.setFontSize(fontSize);
    const m = ctx.measureText(text);
    if (m && typeof m.width === "number" && m.width > 0) {
      return Math.max(m.width * 1.04, heuristicW);
    }
  } catch (_) {
    // fallback to heuristic width
  }
  return heuristicW;
}

function truncatePosterText(ctx: any, text: string, maxWidth: number, fontSize: number): string {
  const clean = String(text || "").trim();
  if (!clean || maxWidth <= 10) return "";
  if (getPosterTextWidth(ctx, clean, fontSize) <= maxWidth) return clean;
  const chars = Array.from(clean);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const candidate = out + chars[i];
    if (getPosterTextWidth(ctx, candidate + "…", fontSize) > maxWidth) {
      return out ? out + "…" : chars[0] + "…";
    }
    out = candidate;
  }
  return out;
}

function drawPosterFittedText(
  ctx: any,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxFontSize: number,
  minFontSize = 14
): number {
  const clean = String(text || "").trim();
  if (!clean || maxWidth <= 10) return maxFontSize;
  let chosenSize = maxFontSize;
  while (chosenSize > minFontSize) {
    if (getPosterTextWidth(ctx, clean, chosenSize) <= maxWidth) {
      break;
    }
    chosenSize -= 1;
  }
  ctx.setFontSize(chosenSize);
  const fitted = truncatePosterText(ctx, clean, maxWidth, chosenSize);
  ctx.fillText(fitted, x, y);
  return chosenSize;
}

function wrapPosterTextLines(
  ctx: any,
  text: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number
): string[] {
  const clean = String(text || "").trim();
  if (!clean || maxWidth <= 10 || maxLines <= 0) return [];
  const chars = Array.from(clean);
  const lines: string[] = [];
  let line = "";
  let idx = 0;
  while (idx < chars.length) {
    const ch = chars[idx];
    const test = line + ch;
    if (getPosterTextWidth(ctx, test, fontSize) > maxWidth && line.length > 0) {
      if (lines.length === maxLines - 1) {
        const rest = line + chars.slice(idx).join("");
        lines.push(truncatePosterText(ctx, rest, maxWidth, fontSize));
        return lines;
      }
      // Prefer breaking on whitespace or separator for Latin words if reasonable
      let breakPos = -1;
      for (let k = line.length - 1; k >= Math.max(1, Math.floor(line.length * 0.5)); k--) {
        if (/[\s·•/|、，,]/.test(line[k])) {
          breakPos = k;
          break;
        }
      }
      if (breakPos > 0 && /[A-Za-z0-9]/.test(ch) && /[A-Za-z0-9]/.test(line[line.length - 1])) {
        const keep = line.slice(0, breakPos + 1).trimEnd();
        const carry = line.slice(breakPos + 1);
        lines.push(keep);
        line = (carry + ch).trimStart();
      } else {
        lines.push(line.trimEnd());
        line = ch.trimStart();
      }
      idx++;
      continue;
    }
    line = test;
    idx++;
  }
  if (line) {
    lines.push(truncatePosterText(ctx, line, maxWidth, fontSize));
  }
  return lines.slice(0, maxLines);
}

function fitBracketedClubLine(
  ctx: any,
  prefix: string,
  clubName: string,
  suffix: string,
  maxWidth: number,
  maxFontSize: number,
  minFontSize = 16
): { text: string; fontSize: number } {
  const cleanClub = String(clubName || "本跑团").trim() || "本跑团";
  const full = `${prefix}${cleanClub}${suffix}`;
  for (let sz = maxFontSize; sz >= minFontSize; sz--) {
    if (getPosterTextWidth(ctx, full, sz) <= maxWidth) {
      return { text: full, fontSize: sz };
    }
  }
  const fixedW = getPosterTextWidth(ctx, `${prefix}${suffix}`, minFontSize);
  const availClubW = Math.max(24, maxWidth - fixedW);
  const fittedClub = truncatePosterText(ctx, cleanClub, availClubW, minFontSize);
  return { text: `${prefix}${fittedClub}${suffix}`, fontSize: minFontSize };
}

function getImageDimensions(src: string): Promise<{ width: number; height: number }> {
  if (!src) return Promise.resolve({ width: 0, height: 0 });
  return new Promise((resolve) => {
    uni.getImageInfo({
      src,
      success: (info) => resolve({ width: info.width || 0, height: info.height || 0 }),
      fail: () => resolve({ width: 0, height: 0 }),
    });
  });
}

function traceRoundedRect(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRoundedBox(ctx: any, x: number, y: number, w: number, h: number, r: number, fill: string, stroke = "") {
  traceRoundedRect(ctx, x, y, w, h, r);
  if (fill) {
    ctx.setFillStyle(fill);
    ctx.fill();
  }
  if (stroke) {
    ctx.setStrokeStyle(stroke);
    ctx.setLineWidth(2);
    ctx.stroke();
  }
}

async function generateGroupRunPosterCanvas() {
  if (!event.value) return;
  posterGenerating.value = true;
  posterImageUrl.value = "";
  try {
    const { localQr, localCover, localLogo } = await fetchEventPosterAssets();
    const ev = event.value;
    const isPre = posterMode.value === "pre";
    const W = 750;
    const H = 1320;
    const padX = 56;
    const contentW = W - padX * 2; // 638
    const ctx = uni.createCanvasContext("groupRunPosterCanvas");

    // 1. Background & Outer Frame
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, "#0F172A");
    bgGrad.addColorStop(0.5, "#0B0D13");
    bgGrad.addColorStop(1, "#111827");
    ctx.setFillStyle(bgGrad);
    ctx.fillRect(0, 0, W, H);
    drawRoundedBox(ctx, 24, 24, W - 48, H - 48, 32, "rgba(17,24,39,0.92)", "#FC4C02");

    // 2. Top Badge & Club Header (y = 52..158)
    drawRoundedBox(ctx, padX, 52, isPre ? 336 : 352, 44, 22, "#FC4C02");
    ctx.setFillStyle("#FFFFFF");
    ctx.setFontSize(22);
    ctx.fillText(isPre ? "📣 万跑团 · 约跑召集令" : "🏆 万跑团 · 官方认证战报", padX + 20, 82);

    let clubTextX = padX;
    if (localLogo) {
      const logoDim = await getImageDimensions(localLogo);
      drawRoundedBox(ctx, padX, 110, 48, 48, 12, "#0F172A", "rgba(252,76,2,0.55)");
      ctx.save();
      traceRoundedRect(ctx, padX + 4, 114, 40, 40, 8);
      ctx.clip();
      if (logoDim.width > 0 && logoDim.height > 0) {
        const lScale = Math.min(40 / logoDim.width, 40 / logoDim.height);
        const lW = Math.round(logoDim.width * lScale);
        const lH = Math.round(logoDim.height * lScale);
        ctx.drawImage(localLogo, padX + 4 + Math.round((40 - lW) / 2), 114 + Math.round((40 - lH) / 2), lW, lH);
      } else {
        ctx.drawImage(localLogo, padX + 4, 114, 40, 40);
      }
      ctx.restore();
      clubTextX = padX + 60;
    }
    ctx.setFillStyle("#E2E8F0");
    drawPosterFittedText(
      ctx,
      `🏅 ${ev.club_name || "万跑团"} · ${ev.club_city || "上海"}`,
      clubTextX,
      143,
      padX + contentW - clubTextX,
      25,
      18
    );

    // 3. Hero Showcase Card (y = 174..534, split into non-overlapping Image Zone + Slogan Bar)
    const imgX = padX;
    const imgY = 174;
    const imgW = contentW; // 638
    const imgH = 360;
    const heroMediaH = 306;
    const captionH = imgH - heroMediaH; // 54
    drawRoundedBox(ctx, imgX, imgY, imgW, imgH, 24, "#0E1629", "rgba(252,76,2,0.45)");

    const rawCov = String(ev.cover_image || "");
    const preferClubImg = localLogo && (!rawCov || rawCov.includes("/default-"));
    const heroSrc = preferClubImg ? localLogo : localCover || localLogo;
    if (heroSrc) {
      const heroDim = await getImageDimensions(heroSrc);
      const ratio = heroDim.width > 0 && heroDim.height > 0 ? heroDim.width / heroDim.height : 1.77;
      const useContain =
        posterHeroIsLogo.value ||
        Boolean(preferClubImg) ||
        !localCover ||
        heroSrc === localLogo ||
        ratio < 1.15 ||
        ratio > 2.9;

      ctx.save();
      traceRoundedRect(ctx, imgX, imgY, imgW, heroMediaH, 22);
      ctx.clip();
      if (heroDim.width > 0 && heroDim.height > 0) {
        if (useContain) {
          const innerPadX = 24;
          const innerPadY = 18;
          const boxW = imgW - innerPadX * 2;
          const boxH = heroMediaH - innerPadY * 2;
          const scale = Math.min(boxW / heroDim.width, boxH / heroDim.height);
          const drawW = Math.round(heroDim.width * scale);
          const drawH = Math.round(heroDim.height * scale);
          const drawX = imgX + innerPadX + Math.round((boxW - drawW) / 2);
          const drawY = imgY + innerPadY + Math.round((boxH - drawH) / 2);
          ctx.save();
          traceRoundedRect(ctx, drawX, drawY, drawW, drawH, 12);
          ctx.clip();
          ctx.drawImage(heroSrc, drawX, drawY, drawW, drawH);
          ctx.restore();
        } else {
          const scale = Math.max(imgW / heroDim.width, heroMediaH / heroDim.height);
          const drawW = Math.round(heroDim.width * scale);
          const drawH = Math.round(heroDim.height * scale);
          const drawX = imgX + Math.round((imgW - drawW) / 2);
          const drawY = imgY + Math.round((heroMediaH - drawH) * 0.42);
          ctx.drawImage(heroSrc, drawX, drawY, drawW, drawH);
        }
      } else {
        ctx.drawImage(heroSrc, imgX + 24, imgY + 18, imgW - 48, heroMediaH - 36);
      }
      ctx.restore();
    }

    // Dedicated bottom caption strip inside Hero Card (zero overlap with hero image/logo)
    ctx.save();
    traceRoundedRect(ctx, imgX, imgY, imgW, imgH, 24);
    ctx.clip();
    ctx.setFillStyle("#111827");
    ctx.fillRect(imgX, imgY + heroMediaH, imgW, captionH);
    ctx.setFillStyle("rgba(255,255,255,0.10)");
    ctx.fillRect(imgX, imgY + heroMediaH, imgW, 1);
    ctx.restore();

    ctx.setFillStyle("#FF7A3D");
    const slogan = formatPosterClubSlogan(ev);
    drawPosterFittedText(ctx, slogan, imgX + 22, imgY + heroMediaH + 35, imgW - 44, 21, 16);

    // 4. Event Title, Time & Location (y = 556..740, dynamic multi-line flow)
    ctx.setFillStyle("#FFFFFF");
    const rawTitle = String(ev.title || "跑团例跑集结").trim() || "跑团例跑集结";
    let nextY = 632;
    let titleWasTwoLines = false;
    if (getPosterTextWidth(ctx, rawTitle, 38) <= contentW) {
      ctx.setFontSize(38);
      ctx.fillText(rawTitle, padX, 588);
      nextY = 632;
    } else if (getPosterTextWidth(ctx, rawTitle, 33) <= contentW) {
      ctx.setFontSize(33);
      ctx.fillText(rawTitle, padX, 586);
      nextY = 630;
    } else {
      titleWasTwoLines = true;
      const titleLines = wrapPosterTextLines(ctx, rawTitle, contentW, 32, 2);
      ctx.setFontSize(32);
      titleLines.forEach((line, idx) => {
        ctx.fillText(line, padX, 580 + idx * 40);
      });
      nextY = 580 + (Math.max(1, titleLines.length) - 1) * 40 + 42;
    }

    ctx.setFillStyle("#CBD5E1");
    const timeStr = formatMeetTime(ev.meet_time || ev.start_date);
    drawPosterFittedText(ctx, `⏰ 集合时间：${timeStr}`, padX, nextY, contentW, 23, 18);
    nextY += 36;

    const rawLoc = String(ev.location || "跑团指定集合点").trim() || "跑团指定集合点";
    const locFontSize = titleWasTwoLines ? 22 : 23;
    const locLineH = titleWasTwoLines ? 30 : 32;
    const locLines = wrapPosterTextLines(ctx, `📍 集合地点：${rawLoc}`, contentW, locFontSize, 2);
    ctx.setFontSize(locFontSize);
    locLines.forEach((line, idx) => {
      ctx.fillText(line, padX, nextY + idx * locLineH);
    });
    const locBottomY = nextY + Math.max(0, locLines.length - 1) * locLineH;

    // 5. Core Metrics Box (strict per-column width & clip, never overlaps neighboring columns)
    const metricsY = Math.max(714, Math.min(762, locBottomY + 24));
    const metricsH = 148;
    drawRoundedBox(ctx, padX, metricsY, contentW, metricsH, 24, "rgba(255,255,255,0.06)", "rgba(252,76,2,0.35)");
    const colW = contentW / 3;

    // Subtle vertical dividers between the 3 columns
    ctx.setFillStyle("rgba(255,255,255,0.08)");
    ctx.fillRect(Math.round(padX + colW), metricsY + 28, 1, metricsH - 56);
    ctx.fillRect(Math.round(padX + colW * 2), metricsY + 28, 1, metricsH - 56);

    const stats = isPre
      ? [
          { val: `${ev.target_km || 10} km`, lbl: "目标距离", accent: true },
          {
            val: formatPosterPace(ev.pace_requirement, isDivisionRaceEvent.value),
            lbl: isDivisionRaceEvent.value ? "赛事组别" : "建议配速",
            accent: false,
          },
          { val: `${ev.participant_count || 0} 人`, lbl: "已集结跑友", accent: false },
        ]
      : [
          { val: `${socialSummary.value.participant_count || 0} 人`, lbl: "集结跑者", accent: false },
          {
            val: `${(socialSummary.value.total_actual_km > 0 ? socialSummary.value.total_actual_km : socialSummary.value.total_target_km) || 0} km`,
            lbl: "团队总里程",
            accent: true,
          },
          { val: String(socialSummary.value.team_avg_pace_str || "--"), lbl: "团队均速", accent: false },
        ];
    stats.forEach((st, i) => {
      const colLeft = padX + colW * i;
      const cx = colLeft + colW / 2;
      const colMaxW = colW - 24;
      const valStr = String(st.val || "").trim() || "--";

      ctx.save();
      ctx.beginPath();
      ctx.rect(colLeft + 8, metricsY + 8, colW - 16, metricsH - 16);
      ctx.clip();
      ctx.setTextAlign("center");
      ctx.setFillStyle(st.accent ? "#FF6B2B" : "#FFFFFF");

      if (getPosterTextWidth(ctx, valStr, 21) <= colMaxW) {
        drawPosterFittedText(ctx, valStr, cx, metricsY + 64, colMaxW, 34, 21);
      } else {
        const valLines = wrapPosterTextLines(ctx, valStr, colMaxW, 19, 2);
        ctx.setFontSize(19);
        valLines.forEach((line, li) => {
          ctx.fillText(line, cx, metricsY + 48 + li * 26);
        });
      }

      ctx.setFillStyle("#94A3B8");
      drawPosterFittedText(ctx, st.lbl, cx, metricsY + 118, colMaxW, 21, 16);
      ctx.restore();
    });
    ctx.setTextAlign("left");

    // 6. Bottom QR Code & Newcomer Onboarding Callout (y = 948..1252, width-fitted)
    const qrCardY = 948;
    const qrCardH = 304;
    const leftX = 78;
    const qrBoxX = 482;
    const qrBoxY = qrCardY + 28; // 976
    const qrBoxW = 192;
    const qrBoxH = 248;
    const leftMaxW = qrBoxX - leftX - 20; // 384

    drawRoundedBox(ctx, padX, qrCardY, contentW, qrCardH, 24, "rgba(252,76,2,0.10)", "#FC4C02");
    ctx.setFillStyle("#FF6B2B");
    drawPosterFittedText(ctx, "👉 长按图片 · 识别右侧小程序码", leftX, 1000, leftMaxW, 24, 19);

    ctx.setFillStyle("#FFFFFF");
    drawPosterFittedText(
      ctx,
      isPre ? "🏃 一键报名本场约跑 · 导航集合点" : "🏆 查看本场约跑完整战报与动态",
      leftX,
      1052,
      leftMaxW,
      21,
      17
    );
    drawPosterFittedText(ctx, "🎉 新人扫码直接开通万跑账号", leftX, 1096, leftMaxW, 21, 17);
    if (isOpenPublicRun.value) {
      drawPosterFittedText(ctx, "🌐 不限跑团 · 无需入团直接报名", leftX, 1140, leftMaxW, 21, 17);
    } else {
      const clubLine = fitBracketedClubLine(
        ctx,
        "🏅 免邀请码加入【",
        String(ev.club_name || "本跑团"),
        "】",
        leftMaxW,
        21,
        16
      );
      ctx.setFontSize(clubLine.fontSize);
      ctx.fillText(clubLine.text, leftX, 1140);
    }

    ctx.setFillStyle("#94A3B8");
    drawPosterFittedText(ctx, "万跑团 · Canova 马拉松科学教练", leftX, 1206, leftMaxW, 19, 16);

    // Right side white box with Official WeChat Mini Program Code
    const qrCenterX = qrBoxX + qrBoxW / 2;
    drawRoundedBox(ctx, qrBoxX, qrBoxY, qrBoxW, qrBoxH, 20, "#FFFFFF");
    if (localQr) {
      ctx.drawImage(localQr, qrBoxX + 18, qrBoxY + 14, 156, 156);
    }
    ctx.setTextAlign("center");
    ctx.setFillStyle("#0B0D13");
    ctx.setFontSize(19);
    ctx.fillText("长按图片识别进入", qrCenterX, qrBoxY + 198);
    ctx.setFillStyle("#475569");
    ctx.setFontSize(16);
    ctx.fillText(isOpenPublicRun.value ? "开放约跑 · 一键报名" : "报名约跑 · 自动入团", qrCenterX, qrBoxY + 224);
    ctx.setTextAlign("left");

    ctx.draw(false, () => {
      setTimeout(() => {
        uni.canvasToTempFilePath({
          canvasId: "groupRunPosterCanvas",
          destWidth: W * 2,
          destHeight: H * 2,
          fileType: "jpg",
          quality: 0.92,
          success: (res) => {
            posterImageUrl.value = res.tempFilePath;
            posterGenerating.value = false;
          },
          fail: () => {
            posterGenerating.value = false;
          },
        });
      }, 280);
    });
  } catch (e) {
    posterGenerating.value = false;
  }
}

function openPosterModal() {
  posterMode.value = activeStage.value === "post" ? "post" : "pre";
  showPosterModal.value = true;
  generateGroupRunPosterCanvas();
}

function switchPosterMode(mode: "pre" | "post") {
  if (posterMode.value === mode && posterImageUrl.value) return;
  posterMode.value = mode;
  generateGroupRunPosterCanvas();
}

function copyBattleReportFromPoster() {
  const text =
    posterMode.value === "pre"
      ? socialSummary.value.share_solitaire_text
      : socialSummary.value.share_battle_report_text || socialSummary.value.share_solitaire_text;
  if (!text) return;
  uni.setClipboardData({
    data: text,
    success: () => uni.showToast({ title: "朋友圈配文已复制！", icon: "success" }),
  });
}

function savePosterToAlbum() {
  if (!posterImageUrl.value) {
    uni.showToast({ title: "海报正在生成中，请稍候", icon: "none" });
    return;
  }
  const text =
    posterMode.value === "pre"
      ? socialSummary.value.share_solitaire_text
      : socialSummary.value.share_battle_report_text || socialSummary.value.share_solitaire_text;
  if (text) {
    uni.setClipboardData({ data: text });
  }
  uni.saveImageToPhotosAlbum({
    filePath: posterImageUrl.value,
    success: () => {
      uni.showModal({
        title: "🎉 海报已保存到手机相册",
        content: "朋友圈配文也已自动复制！现在打开微信朋友圈，从相册选择刚保存的海报并粘贴文字即可发布。",
        showCancel: false,
        confirmText: "去朋友圈",
      });
    },
    fail: () => {
      uni.previewImage({ urls: [posterImageUrl.value] });
    },
  });
}

function sharePosterImage() {
  if (!posterImageUrl.value) {
    uni.showToast({ title: "海报正在生成中，请稍候", icon: "none" });
    return;
  }
  if (typeof wx !== "undefined" && typeof wx.showShareImageMenu === "function") {
    wx.showShareImageMenu({
      path: posterImageUrl.value,
      fail: () => {
        uni.previewImage({ urls: [posterImageUrl.value] });
      },
    });
  } else {
    uni.previewImage({ urls: [posterImageUrl.value] });
  }
}

function useQuickPhrase(phrase: string) {
  newComment.value = phrase;
  submitComment();
}

async function submitComment() {
  const text = newComment.value.trim();
  if (!text) return;
  try {
    const uid = await resolveCurrentUid();
    const res: any = await request(
      `/api/team/${clubId.value}/events/${eventId.value}/comments`,
      "POST",
      {
        user_id: uid,
        content: text,
      }
    );
    newComment.value = "";
    if (res?.comment && event.value) {
      event.value.comments = [res.comment, ...(event.value.comments || [])];
    }
    uni.showToast({ title: "留言已发布", icon: "none" });
  } catch (e: any) {
    uni.showToast({ title: e?.message || "发送失败", icon: "none" });
  }
}

function formatShortTime(isoStr: string): string {
  return formatBeijingTime(isoStr, false);
}

onShow(() => {
  applySystemTheme();
});

onLoad((query: any) => {
  applySystemTheme();
  if (typeof wx !== "undefined" && typeof wx.showShareMenu === "function") {
    wx.showShareMenu({
      withShareTicket: true,
      menus: ["shareAppMessage", "shareTimeline"],
    });
  }
  clubId.value = query?.club_id || "";
  eventId.value = query?.event_id || "";
  inviterUid.value = query?.inviter_uid || "";
  if (query?.open === "1") openFromQuery.value = true;
  if (query?.scene) {
    const rawScene = decodeURIComponent(String(query.scene));
    rawScene.split("&").forEach((pair) => {
      const [k, v] = pair.split("=");
      if ((k === "e" || k === "event_id") && v) eventId.value = v;
      if ((k === "c" || k === "club_id") && v) clubId.value = v;
      if ((k === "u" || k === "inviter_uid") && v) inviterUid.value = v;
    });
    if (!clubId.value && eventId.value) {
      clubId.value = "auto";
    }
  }
  if (inviterUid.value || eventId.value || (clubId.value && clubId.value !== "auto")) {
    setPendingInviteContext({
      inviter_uid: inviterUid.value || undefined,
      invite_club_id: clubId.value && clubId.value !== "auto" ? clubId.value : undefined,
      invite_event_id: eventId.value || undefined,
    });
  }
  if (query?.stage === "pre" || query?.stage === "post") stageFromQuery.value = query.stage;

  const hadLocalUser = Boolean(getViewerUid());
  loadEventDetail().then(() => {
    if (query?.poster === "1" && event.value) {
      openPosterModal();
    }
  });

  // 若本地无登录态但微信用户已是老用户，静默识别并自动关联用户资料
  if (!hadLocalUser) {
    silentCheckExistingWechatUser().then((existingUser) => {
      if (existingUser?.id) {
        loadEventDetail();
      }
    });
  }
});

onPullDownRefresh(() => {
  loadEventDetail();
});

onShareAppMessage(() => {
  const effEvt = {
    ...(event.value || {}),
    id: eventId.value || event.value?.id,
    club_id: event.value?.club_id || clubId.value,
    open_scope: event.value?.open_scope || (isOpenPublicRun.value ? "open_public" : undefined),
  };
  return buildGroupRunSharePayload(
    effEvt,
    event.value?.club_name,
    getViewerUid(),
    activeStage.value,
    posterImageUrl.value || undefined
  );
});

onShareTimeline(() => {
  const isPre = activeStage.value === "pre";
  const uid = getViewerUid();
  const inviterParam = uid ? `&inviter_uid=${encodeURIComponent(uid)}` : "";
  const effClub = event.value?.club_id || clubId.value || (isOpenPublicRun.value ? "__open_standalone__" : "");
  const openParam = isOpenPublicRun.value ? "&open=1" : "";
  const title = isOpenPublicRun.value
    ? `${isPre ? "🌐 开放约跑 · 不限跑团一键报名" : "🏆 开放约跑完赛战报"}｜${event.value?.title || "开放约跑"}`
    : `${isPre ? "📣 约跑召集·新人一键入团报名" : "🏆 完赛荣耀战报"}｜【${event.value?.club_name || "万跑团"}】${event.value?.title || "跑团约跑"}`;
  return {
    title,
    query: `club_id=${effClub}&event_id=${eventId.value}&stage=${activeStage.value}${openParam}&invite=1${inviterParam}`,
    imageUrl: posterImageUrl.value || event.value?.cover_image || undefined,
  };
});
</script>

<style scoped>
/* ── 主题色彩与表面变量（默认暗黑 + 竞技亮色模式全覆盖，杜绝背景透明穿透） ── */
.page-container {
  --rgm-bg: #0B0B0E;
  --rgm-card: #141418;
  --rgm-card-sub: #1B1B22;
  --rgm-border: rgba(255, 255, 255, 0.08);
  --rgm-text: #F4F4F6;
  --rgm-text-sub: #A1A1AA;
  --rgm-accent: #FC4C02;
  --rgm-accent-fg: #FFFFFF;

  min-height: 100vh;
  background-color: var(--rgm-bg);
  color: var(--rgm-text);
  padding: 24rpx 28rpx calc(140rpx + constant(safe-area-inset-bottom)) 28rpx;
  padding: 24rpx 28rpx calc(140rpx + env(safe-area-inset-bottom)) 28rpx;
  box-sizing: border-box;
}

.page-container.theme-volt {
  --rgm-bg: #F6F8FA;
  --rgm-card: #FFFFFF;
  --rgm-card-sub: #F8FAFC;
  --rgm-border: #E2E8F0;
  --rgm-text: #0F172A;
  --rgm-text-sub: #475569;
  --rgm-accent: #FC4C02;
  --rgm-accent-fg: #FFFFFF;
}

.page-container.theme-volt .stage-tab.active,
.page-container.theme-volt .bab-btn.primary,
.page-container.theme-volt .join-cta-btn,
.page-container.theme-volt .opt-chip.active,
.page-container.theme-volt .modal-submit-btn,
.page-container.theme-volt .ncc-btn.primary {
  background: linear-gradient(135deg, #FC4C02 0%, #EA580C 100%);
  color: #FFFFFF;
  border-color: #FC4C02;
  box-shadow: 0 6rpx 18rpx rgba(252, 76, 2, 0.22);
}

.page-container.theme-volt .stage-tab.active .stage-step,
.page-container.theme-volt .stage-tab.active .stage-name,
.page-container.theme-volt .stage-tab.active .stage-hint,
.page-container.theme-volt .ssl-num {
  color: #FFFFFF;
}

.page-container.theme-volt .tg-count,
.page-container.theme-volt .jb-tag.role,
.page-container.theme-volt .jb-edit-btn,
.page-container.theme-volt .role-badge,
.page-container.theme-volt .act-pick-item.active {
  background: #FFF5EE;
  border-color: rgba(252, 76, 2, 0.32);
  color: #C23800;
}

/* ── 阶段导航（吸顶） ── */
.stage-nav {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 12rpx;
  margin: 0 0 24rpx;
  border-radius: 24rpx;
  background: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  box-shadow: 0 10rpx 28rpx rgba(0, 0, 0, 0.32);
}
.stage-tab {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 16rpx 20rpx;
  border-radius: 18rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid transparent;
  opacity: 0.78;
}
.stage-tab.active {
  opacity: 1;
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  box-shadow: 0 6rpx 18rpx rgba(252, 76, 2, 0.22);
}
.stage-tab.active .stage-step,
.stage-tab.active .stage-name,
.stage-tab.active .stage-hint {
  color: #FFFFFF;
}
.stage-step { font-size: 18rpx; font-weight: 700; letter-spacing: 1rpx; color: var(--rgm-text-sub, #94a3b8); }
.stage-name { font-size: 28rpx; font-weight: 800; color: var(--rgm-text, #f8fafc); margin: 4rpx 0; white-space: nowrap; }
.stage-hint { font-size: 20rpx; color: var(--rgm-text-sub, #94a3b8); }
.stage-arrow { font-size: 32rpx; color: var(--rgm-text-sub, #94a3b8); padding: 0 2rpx; }

/* ── 编号分节标题 ── */
.stage-sec-label {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 12rpx 4rpx 14rpx;
}
.ssl-num {
  width: 38rpx;
  height: 38rpx;
  line-height: 38rpx;
  text-align: center;
  border-radius: 50%;
  font-size: 21rpx;
  font-weight: 800;
  background: var(--rgm-accent, #FC4C02);
  color: #FFFFFF;
}
.ssl-text { font-size: 27rpx; font-weight: 800; color: var(--rgm-text, #f8fafc); }

/* ── 约跑前快捷操作 ── */
.pre-quick-row { display: flex; gap: 14rpx; margin-top: 18rpx; }
.pre-quick-btn {
  flex: 1;
  text-align: center;
  padding: 16rpx 8rpx;
  border-radius: 16rpx;
  font-size: 23rpx;
  font-weight: 600;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.11));
  color: var(--rgm-text, #f8fafc);
}

/* ── 配速列车分组名单 ── */
.train-group { padding: 20rpx 0; border-bottom: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.1)); }
.train-group:last-child { border-bottom: none; padding-bottom: 4rpx; }
.tg-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16rpx; }
.tg-name { font-size: 28rpx; font-weight: 800; color: var(--rgm-text, #f8fafc); }
.tg-count { font-size: 24rpx; font-weight: 600; color: var(--rgm-accent, #FC4C02); background: rgba(252, 76, 2, 0.14); padding: 4rpx 16rpx; border-radius: 999rpx; }
.tg-members { display: flex; flex-direction: column; gap: 14rpx; }
.tg-member {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-sub, #1B1B22);
}
.tg-avatar { width: 64rpx; height: 64rpx; border-radius: 50%; flex-shrink: 0; }
.tg-avatar-fb {
  display: flex; align-items: center; justify-content: center;
  background: #334155; color: #fff; font-size: 26rpx; font-weight: 700;
}
.tg-meta { display: flex; flex-direction: column; gap: 4rpx; overflow: hidden; }
.tg-mname { font-size: 28rpx; font-weight: 700; color: var(--rgm-text, #f8fafc); }
.tg-msub { font-size: 24rpx; color: var(--rgm-text-sub, #94a3b8); }

/* ── 约跑后未开跑提示 ── */
.post-locked-tip {
  display: flex;
  gap: 12rpx;
  padding: 18rpx 20rpx;
  margin-bottom: 20rpx;
  border-radius: 16rpx;
  background: rgba(250, 204, 21, 0.12);
  border: 1px solid rgba(250, 204, 21, 0.35);
}
.plt-icon { font-size: 28rpx; }
.plt-text { flex: 1; font-size: 22rpx; line-height: 1.5; color: var(--rgm-text, #f8fafc); }

/* ── 底部固定操作栏 ── */
.bottom-bar-spacer { height: 150rpx; }
.bottom-action-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  display: flex;
  gap: 14rpx;
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
  background: var(--rgm-card, #141418);
  border-top: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  box-shadow: 0 -10rpx 32rpx rgba(0, 0, 0, 0.45);
}
.bab-btn {
  flex: 1;
  min-width: 0;
  margin: 0;
  height: 84rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 20rpx;
  font-size: 25rpx;
  font-weight: 700;
  padding: 0 12rpx;
  white-space: nowrap;
}
.bab-btn::after { border: none; }
.bab-btn.ghost {
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
  color: var(--rgm-text, #f8fafc);
}
.bab-btn.primary {
  flex: 1.5;
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  color: #FFFFFF;
  font-weight: 800;
  box-shadow: 0 6rpx 20rpx rgba(252, 76, 2, 0.25);
}

.loading-box {
  padding: 120rpx 32rpx;
  text-align: center;
}
.loading-text {
  color: var(--rgm-text-sub);
  font-size: 28rpx;
}

/* 1. Hero Card */
.hero-card {
  position: relative;
  border-radius: 28rpx;
  overflow: hidden;
  margin-bottom: 24rpx;
  border: 1px solid var(--rgm-border);
  background: var(--rgm-card);
}
.hero-bg {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  opacity: 0.32;
}
.hero-mask {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: linear-gradient(180deg, rgba(11, 13, 19, 0.45) 0%, rgba(11, 13, 19, 0.92) 100%);
}
.hero-content {
  position: relative;
  z-index: 2;
  padding: 30rpx 28rpx;
  color: #ffffff;
}
.hero-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16rpx;
}
.club-pill {
  display: inline-flex;
  align-items: center;
  gap: 8rpx;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(255, 255, 255, 0.14);
  font-size: 22rpx;
}
.status-pill {
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 600;
  background: var(--rgm-brand-tint);
  color: var(--rgm-brand-text);
}
.hero-title-row {
  display: flex;
  align-items: center;
  gap: 18rpx;
  margin-bottom: 20rpx;
}
.hero-race-logo {
  width: 84rpx;
  height: 84rpx;
  border-radius: 18rpx;
  background: #0e1528;
  border: 1rpx solid rgba(255, 255, 255, 0.18);
  padding: 6rpx;
  flex-shrink: 0;
}
.hero-title {
  flex: 1;
  min-width: 0;
  display: block;
  font-size: 38rpx;
  font-weight: 800;
  line-height: 1.3;
}
.hero-meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16rpx;
  background: rgba(255, 255, 255, 0.08);
  padding: 18rpx 20rpx;
  border-radius: 18rpx;
  margin-bottom: 20rpx;
}
.meta-lbl-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8rpx;
  margin-bottom: 6rpx;
}
.meta-lbl-row .meta-label {
  margin-bottom: 0;
}
.meta-sync-tag {
  font-size: 18rpx;
  font-weight: 600;
  color: #fb923c;
  background: rgba(252, 76, 2, 0.16);
  border: 1rpx solid rgba(252, 76, 2, 0.35);
  padding: 2rpx 10rpx;
  border-radius: 999rpx;
}
.meta-label {
  display: block;
  font-size: 20rpx;
  color: rgba(255, 255, 255, 0.65);
  margin-bottom: 6rpx;
}
.meta-val {
  display: block;
  font-size: 24rpx;
  font-weight: 600;
  color: #ffffff;
}
.meta-sub-note {
  display: block;
  font-size: 20rpx;
  color: rgba(255, 255, 255, 0.62);
  margin-top: 4rpx;
}
.meta-val.link {
  color: #FC4C02;
}
.hero-Specs-row {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 22rpx;
}
.spec-badge {
  padding: 6rpx 16rpx;
  border-radius: 10rpx;
  font-size: 22rpx;
  background: rgba(255, 255, 255, 0.12);
  color: #f1f5f9;
}
.spec-badge.accent {
  background: #FC4C02;
  color: #FFFFFF;
  font-weight: 700;
}
.hero-organizer-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 16rpx;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}
.org-left {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.org-avatar,
.org-avatar-fallback {
  width: 44rpx;
  height: 44rpx;
  border-radius: 50%;
  background: #334155;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22rpx;
  font-weight: 700;
}
.org-text {
  font-size: 22rpx;
  color: rgba(255, 255, 255, 0.85);
}
.hero-quick-btns {
  display: flex;
  gap: 12rpx;
}
.mini-Quick-btn {
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  font-size: 22rpx;
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}
.mini-Quick-btn.primary {
  background: #FC4C02;
  color: #FFFFFF;
  font-weight: 700;
}

/* 2. Visibility Card */
.visibility-card {
  background: var(--rgm-card);
  border: 1px solid var(--rgm-border);
  border-radius: 22rpx;
  padding: 22rpx 24rpx;
  margin-bottom: 24rpx;
}
.vis-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12rpx;
}
.vis-title-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  flex: 1;
}
.vis-icon {
  font-size: 34rpx;
}
.vis-title {
  display: block;
  font-size: 26rpx;
  font-weight: 700;
  color: var(--rgm-text);
}
.vis-switch-bar {
  display: flex;
  gap: 12rpx;
  margin-top: 18rpx;
}
.vis-opt-pill {
  flex: 1;
  text-align: center;
  padding: 12rpx 8rpx;
  border-radius: 14rpx;
  font-size: 22rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text-sub);
  border: 1px solid var(--rgm-border);
}
.vis-opt-pill.active {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 700;
  border-color: var(--rgm-accent);
}

/* 3. Locked View */
.locked-roster-card {
  background: var(--rgm-card);
  border: 1px solid var(--rgm-border);
  border-radius: 24rpx;
  padding: 48rpx 32rpx;
  text-align: center;
  margin-bottom: 24rpx;
}
.lock-icon-circle {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: var(--rgm-card-sub);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 46rpx;
  margin: 0 auto 20rpx;
}
.lock-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  margin-bottom: 12rpx;
}
.lock-subtitle {
  display: block;
  font-size: 24rpx;
  color: var(--rgm-text-sub);
  line-height: 1.6;
  margin-bottom: 28rpx;
}
.masked-avatars-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 14rpx;
  margin-bottom: 32rpx;
}
.masked-user-chip {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  font-size: 22rpx;
}
.masked-avatar {
  width: 36rpx;
  height: 36rpx;
  border-radius: 50%;
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20rpx;
}
.masked-group {
  color: var(--rgm-text-sub);
  font-size: 20rpx;
}
.unlock-join-btn {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 800;
  font-size: 28rpx;
  border-radius: 999rpx;
  padding: 10rpx 32rpx;
}

/* 4A. My Participation Card */
.my-status-card {
  background: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.11));
  border-radius: 24rpx;
  padding: 26rpx 24rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 8rpx 24rpx rgba(0, 0, 0, 0.22);
}
.not-joined-box {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 20rpx;
}
.nj-title {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  margin-bottom: 6rpx;
}
.join-cta-btn {
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  color: #FFFFFF;
  font-size: 26rpx;
  font-weight: 800;
  border-radius: 999rpx;
  padding: 6rpx 30rpx;
  white-space: nowrap;
}
.join-cta-btn::after {
  border: none;
}
.jb-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 18rpx;
  flex-wrap: wrap;
  gap: 12rpx;
}
.jb-left {
  display: flex;
  align-items: center;
  gap: 10rpx;
  flex-wrap: wrap;
}
.jb-badge {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(16, 185, 129, 0.18);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #10b981;
  font-size: 22rpx;
  font-weight: 700;
}
.jb-tag {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.1));
  font-size: 22rpx;
  font-weight: 600;
  color: var(--rgm-text, #f8fafc);
}
.jb-tag.role {
  background: var(--rgm-brand-tint);
  border-color: var(--rgm-brand-line);
  color: var(--rgm-brand-text);
  font-weight: 700;
}
.jb-actions {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.jb-edit-btn {
  font-size: 22rpx;
  color: var(--rgm-brand-text);
  font-weight: 700;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: var(--rgm-brand-tint);
  border: 1px solid var(--rgm-brand-line);
}
.jb-leave-btn {
  font-size: 22rpx;
  color: var(--rgm-text-sub, #94a3b8);
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub, #1B1B22);
}
.jb-stats-strip {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12rpx;
  background: var(--rgm-card-sub);
  padding: 16rpx;
  border-radius: 16rpx;
}
.jb-stat-lbl {
  display: block;
  font-size: 20rpx;
  color: var(--rgm-text-sub);
  margin-bottom: 4rpx;
}
.jb-stat-val {
  font-size: 24rpx;
  font-weight: 700;
}
.jb-stat-val.highlight,
.jb-stat-val.link {
  color: var(--rgm-accent);
}

/* 4B. Summary Card */
.summary-card,
.roster-card,
.generator-card,
.comments-card {
  background: var(--rgm-card);
  border: 1px solid var(--rgm-border);
  border-radius: 24rpx;
  padding: 26rpx 24rpx;
  margin-bottom: 24rpx;
}
.sec-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20rpx;
}
.sec-title {
  display: block;
  font-size: 30rpx;
  font-weight: 800;
}
.team-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12rpx;
  margin-bottom: 20rpx;
}
.kpi-box {
  background: var(--rgm-card-sub);
  padding: 18rpx 12rpx;
  border-radius: 16rpx;
  text-align: center;
}
.kpi-num {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
}
.kpi-num.accent {
  color: var(--rgm-accent);
}
.kpi-unit {
  font-size: 20rpx;
  margin-left: 2rpx;
}
.kpi-label {
  display: block;
  font-size: 20rpx;
  color: var(--rgm-text-sub);
  margin-top: 6rpx;
}
.mvp-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12rpx;
}
.mvp-chip {
  display: flex;
  align-items: center;
  gap: 10rpx;
  background: var(--rgm-card-sub);
  border: 1px solid var(--rgm-border);
  border-radius: 16rpx;
  padding: 14rpx 12rpx;
}
.mvp-icon {
  font-size: 34rpx;
}
.mvp-tag {
  display: block;
  font-size: 18rpx;
  color: var(--rgm-text-sub);
}
.mvp-name {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
}
.mvp-val {
  display: block;
  font-size: 20rpx;
  color: var(--rgm-accent);
  font-weight: 600;
}

/* 4C. Roster */
.pace-train-scroll {
  white-space: nowrap;
  margin-bottom: 18rpx;
}
.pace-train-row {
  display: inline-flex;
  gap: 12rpx;
}
.train-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text-sub);
  font-size: 22rpx;
  border: 1px solid var(--rgm-border);
}
.train-chip.active {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 700;
  border-color: var(--rgm-accent);
}
.roster-sort-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 18rpx;
}
.sort-label {
  font-size: 22rpx;
  color: var(--rgm-text-sub);
}
.sort-pills {
  display: flex;
  gap: 12rpx;
}
.sort-pill {
  font-size: 22rpx;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text-sub);
}
.sort-pill.active {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 700;
}
.roster-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.runner-row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  padding: 20rpx;
  border-radius: 20rpx;
  background: var(--rgm-card-sub);
  border: 1px solid var(--rgm-border);
}
.runner-rank {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  background: var(--rgm-card);
  color: var(--rgm-text-sub);
  font-size: 22rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-top: 6rpx;
}
.runner-rank.top-1 {
  background: #f59e0b;
  color: #ffffff;
}
.runner-rank.top-2 {
  background: #94a3b8;
  color: #ffffff;
}
.runner-rank.top-3 {
  background: #d97706;
  color: #ffffff;
}
.runner-avatar,
.runner-avatar-fallback {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  background: var(--rgm-card);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  font-weight: 700;
  flex-shrink: 0;
}
.runner-main {
  flex: 1;
  min-width: 0;
}
.runner-name-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-bottom: 8rpx;
}
.runner-name {
  font-size: 28rpx;
  font-weight: 800;
}
.role-badge {
  font-size: 20rpx;
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  background: var(--rgm-brand-tint);
  color: var(--rgm-brand-text);
  font-weight: 600;
}
.group-badge {
  font-size: 20rpx;
  padding: 2rpx 12rpx;
  border-radius: 8rpx;
  background: var(--rgm-card);
  color: var(--rgm-text-sub);
}
.runner-badges-line {
  display: flex;
  gap: 8rpx;
  margin-bottom: 10rpx;
}
.honor-tag {
  font-size: 20rpx;
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
  background: rgba(245, 158, 11, 0.18);
  color: #f59e0b;
  font-weight: 700;
}
.runner-metrics-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 20rpx;
  padding: 12rpx 16rpx;
  border-radius: 14rpx;
  background: var(--rgm-card);
  margin-bottom: 10rpx;
}
.m-lbl {
  display: block;
  font-size: 18rpx;
  color: var(--rgm-text-sub);
}
.m-val {
  font-size: 26rpx;
  font-weight: 800;
}
.m-val.highlight {
  color: var(--rgm-accent);
}
.m-unit {
  font-size: 18rpx;
  font-weight: 500;
  margin-left: 2rpx;
}
.runner-source-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12rpx;
}
.source-tag {
  font-size: 20rpx;
  color: var(--rgm-text-sub);
}
.source-tag.watch_sync {
  color: #10b981;
  font-weight: 600;
}
.runner-note {
  font-size: 22rpx;
  color: var(--rgm-text);
  font-style: italic;
}
.highfive-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 10rpx 14rpx;
  border-radius: 16rpx;
  background: var(--rgm-card);
  border: 1px solid var(--rgm-border);
  flex-shrink: 0;
}
.hf-emoji {
  font-size: 28rpx;
}
.hf-count {
  font-size: 20rpx;
  font-weight: 700;
  color: var(--rgm-accent);
}

/* 4D. Generator Card */
.gen-tab-row {
  display: flex;
  gap: 12rpx;
  margin-bottom: 16rpx;
}
.gen-tab {
  flex: 1;
  text-align: center;
  padding: 14rpx;
  border-radius: 14rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text-sub);
  font-size: 24rpx;
  font-weight: 600;
}
.gen-tab.active {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-weight: 700;
}
.copy-preview-box {
  background: var(--rgm-card-sub);
  border: 1px dashed var(--rgm-border);
  border-radius: 16rpx;
  padding: 20rpx;
  margin-bottom: 18rpx;
  max-height: 320rpx;
  overflow-y: auto;
}
.copy-preview-text {
  font-size: 23rpx;
  line-height: 1.65;
  white-space: pre-wrap;
  color: var(--rgm-text);
}
.gen-btn-row {
  display: flex;
  gap: 16rpx;
}
.gen-action-btn {
  flex: 1;
  font-size: 25rpx;
  font-weight: 700;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text);
  border: 1px solid var(--rgm-border);
}
.gen-action-btn.accent {
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  border-color: var(--rgm-accent);
}

/* 4E. Comments Wall */
.quick-phrases-scroll {
  white-space: nowrap;
  margin-bottom: 16rpx;
}
.quick-phrases-row {
  display: inline-flex;
  gap: 12rpx;
}
.phrase-chip {
  padding: 8rpx 20rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  font-size: 22rpx;
  color: var(--rgm-text-sub);
  border: 1px solid var(--rgm-border);
}
.comment-input-row {
  display: flex;
  gap: 12rpx;
  margin-bottom: 20rpx;
}
.comment-input {
  flex: 1;
  height: 72rpx;
  padding: 0 22rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub);
  color: var(--rgm-text);
  font-size: 24rpx;
}
.comment-send-btn {
  height: 72rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 32rpx;
  white-space: nowrap;
  border-radius: 999rpx;
  background: var(--rgm-accent);
  color: var(--rgm-accent-fg);
  font-size: 24rpx;
  font-weight: 700;
}
.comment-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.comment-item {
  display: flex;
  gap: 14rpx;
  padding: 16rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-sub);
}
.c-avatar {
  width: 52rpx;
  height: 52rpx;
  border-radius: 50%;
  background: var(--rgm-card);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
  font-weight: 700;
  flex-shrink: 0;
}
.c-body {
  flex: 1;
}
.c-top {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6rpx;
}
.c-name {
  font-size: 26rpx;
  font-weight: 700;
}
.c-time {
  font-size: 22rpx;
  color: var(--rgm-text-sub);
}
.c-text {
  font-size: 27rpx;
  line-height: 1.55;
}
.empty-comment-hint {
  text-align: center;
  padding: 24rpx;
  font-size: 23rpx;
  color: var(--rgm-text-sub);
}

/* Modals */
.modal-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(5, 7, 13, 0.85);
  backdrop-filter: blur(10px);
  z-index: 999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28rpx;
}
.modal-panel {
  width: 100%;
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--rgm-card, #141418);
  border: 1.5px solid var(--rgm-brand-line);
  border-radius: 32rpx;
  padding: 32rpx 30rpx calc(28rpx + env(safe-area-inset-bottom));
  box-shadow: 0 28rpx 80rpx rgba(0, 0, 0, 0.78);
  --rgm-text: var(--rgm-ink); --rgm-text-2: var(--rgm-ink-2); --rgm-text-3: var(--rgm-ink-3);
}
.modal-body-scroll {
  flex: 1;
  min-height: 0;
  max-height: 58vh;
}
.modal-body-inner {
  padding-bottom: 12rpx;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 20rpx;
  padding-bottom: 18rpx;
  border-bottom: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.1));
  flex-shrink: 0;
}
.modal-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  flex: 1;
}
.modal-title {
  font-size: 32rpx;
  font-weight: 800;
  color: var(--rgm-text, #f8fafc);
}
.modal-subtitle {
  font-size: 22rpx;
  color: var(--rgm-text-sub, #94a3b8);
}
.modal-close-btn {
  width: 56rpx;
  height: 56rpx;
  border-radius: 50%;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 28rpx;
  color: var(--rgm-text-sub, #94a3b8);
  flex-shrink: 0;
  margin-left: 16rpx;
}
.form-group {
  margin-bottom: 26rpx;
}
.form-label {
  display: block;
  font-size: 25rpx;
  font-weight: 800;
  color: var(--rgm-text, #f8fafc);
  margin-bottom: 14rpx;
}
.option-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14rpx;
}
.opt-chip {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx 18rpx;
  border-radius: 18rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 2rpx solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  font-size: 23rpx;
  font-weight: 600;
  color: var(--rgm-text, #f8fafc);
}
.opt-chip-text {
  flex: 1;
  line-height: 1.35;
}
.opt-chip-check {
  width: 34rpx;
  height: 34rpx;
  border-radius: 50%;
  background: #0b0d13;
  color: #FC4C02;
  font-size: 20rpx;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  margin-left: 8rpx;
}
.opt-chip.active {
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  color: #FFFFFF;
  font-weight: 800;
  border-color: #FC4C02;
  box-shadow: 0 6rpx 18rpx var(--rgm-brand-glow);
}
.gr-stage-wrap {
  width: 100%;
}
.gr-stage-block {
  margin-bottom: 18rpx;
}
.gr-stage-title {
  display: block;
  font-size: 22rpx;
  font-weight: 800;
  color: #FC4C02;
  margin-bottom: 10rpx;
}
.gr-stage-list {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.gr-stage-item {
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 2rpx solid var(--rgm-border, rgba(255, 255, 255, 0.12));
}
.gr-stage-item.active {
  background: rgba(252, 76, 2, 0.14);
  border-color: #FC4C02;
}
.gr-stage-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
}
.gr-stage-item-title {
  font-size: 23rpx;
  font-weight: 800;
  color: var(--rgm-text, #f8fafc);
}
.gr-stage-item-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 20rpx;
  color: var(--rgm-muted, #94a3b8);
}
.act-pick-list {
  max-height: 240rpx;
}
.act-pick-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16rpx 20rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1.5px solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  margin-bottom: 12rpx;
}
.act-pick-item.active {
  border-color: var(--rgm-brand);
  background: var(--rgm-brand-tint);
}
.act-name {
  display: block;
  font-size: 24rpx;
  font-weight: 700;
  color: var(--rgm-text, #f8fafc);
}
.act-metrics {
  display: block;
  font-size: 21rpx;
  color: var(--rgm-text-sub, #94a3b8);
  margin-top: 4rpx;
}
.dual-inputs {
  display: flex;
  gap: 14rpx;
}
.modal-input {
  width: 100%;
  flex: 1;
  height: 82rpx;
  padding: 0 22rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1.5px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
  color: var(--rgm-text, #f8fafc);
  font-size: 25rpx;
}
.modal-submit-btn {
  width: 100%;
  height: 88rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 24rpx;
  white-space: nowrap;
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  color: #FFFFFF;
  font-size: 28rpx;
  font-weight: 800;
  border-radius: 999rpx;
  margin-top: 16rpx;
  flex-shrink: 0;
  box-shadow: 0 10rpx 28rpx var(--rgm-brand-glow);
}
.modal-submit-btn::after {
  border: none;
}

/* Poster Modal */
.poster-card {
  width: 100%;
  background: linear-gradient(160deg, #111827 0%, #0b0d13 100%);
  color: #ffffff;
  border: 2px solid #FC4C02;
  border-radius: 32rpx;
  padding: 36rpx 30rpx;
}
.poster-top-badge {
  display: inline-block;
  padding: 6rpx 18rpx;
  border-radius: 999rpx;
  background: #FC4C02;
  color: #FFFFFF;
  font-size: 20rpx;
  font-weight: 800;
  margin-bottom: 14rpx;
}
.poster-club {
  flex: 1;
  min-width: 0;
  font-size: 24rpx;
  color: #cbd5e1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.poster-title {
  display: block;
  font-size: 36rpx;
  font-weight: 900;
  line-height: 1.28;
  margin: 8rpx 0;
}
.poster-meta {
  display: block;
  font-size: 22rpx;
  line-height: 1.45;
  color: #cbd5e1;
  margin-bottom: 10rpx;
}
.poster-stats-box {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12rpx;
  background: rgba(255, 255, 255, 0.07);
  padding: 20rpx 16rpx;
  border-radius: 20rpx;
  text-align: center;
  margin: 14rpx 0 24rpx;
}
.p-stat {
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.p-val {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  font-size: 28rpx;
  line-height: 1.25;
  font-weight: 900;
  word-break: break-word;
}
.p-val.accent {
  color: #FC4C02;
}
.p-lbl {
  font-size: 20rpx;
  color: #94a3b8;
}
.poster-roster-preview {
  background: rgba(255, 255, 255, 0.05);
  border-radius: 18rpx;
  padding: 18rpx 20rpx;
  margin-bottom: 24rpx;
}
.pr-header {
  display: block;
  font-size: 22rpx;
  font-weight: 700;
  color: #FC4C02;
  margin-bottom: 12rpx;
}
.pr-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 22rpx;
  padding: 8rpx 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}
.pr-rank {
  color: #FC4C02;
  font-weight: 700;
  width: 48rpx;
}
.pr-name {
  flex: 1;
  font-weight: 600;
}
.pr-role {
  color: #94a3b8;
  margin-right: 16rpx;
}
.pr-data {
  font-weight: 700;
}
.pf-hint {
  display: block;
  text-align: center;
  font-size: 21rpx;
  color: #cbd5e1;
  margin-bottom: 14rpx;
}
.pf-btns {
  display: flex;
  gap: 14rpx;
}
.pf-btns.second-row {
  margin-top: 12rpx;
}
.pf-btn {
  flex: 1;
  min-width: 0;
  height: 76rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 12rpx;
  white-space: nowrap;
  background: #FC4C02;
  color: #FFFFFF;
  font-size: 24rpx;
  font-weight: 800;
  border-radius: 999rpx;
}
.pf-btn.share {
  background: #22c55e;
  color: #ffffff;
}
.pf-btn.ghost {
  background: rgba(255, 255, 255, 0.12);
  color: #e2e8f0;
  border: 1px solid rgba(255, 255, 255, 0.22);
}
.pf-btn.close {
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
}

/* Hero Poster Button */
.hero-poster-btn {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: var(--rgm-brand-tint);
  border: 1px solid var(--rgm-brand);
  color: var(--rgm-brand-text);
  font-size: 22rpx;
  font-weight: 800;
}
.pre-quick-btn.accent {
  border-color: var(--rgm-accent);
  color: var(--rgm-accent);
  font-weight: 700;
}

/* Newcomer Onboarding & Auto-Join Club Card */
.newcomer-club-card {
  margin-bottom: 24rpx;
  padding: 26rpx 28rpx;
  border-radius: 26rpx;
  background: var(--rgm-card);
  border: 1.5px solid var(--rgm-brand);
}
.ncc-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10rpx;
}
.ncc-badge {
  display: inline-block;
  padding: 4rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-accent, #FC4C02);
  color: var(--rgm-accent-fg, #0b0d13);
  font-size: 20rpx;
  font-weight: 800;
}
.ncc-city {
  font-size: 22rpx;
  color: var(--rgm-text-sub, #94a3b8);
}
.ncc-title {
  display: block;
  font-size: 30rpx;
  font-weight: 900;
  color: var(--rgm-text, #f8fafc);
  margin-bottom: 8rpx;
}
.ncc-actions {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.ncc-btn {
  width: 100%;
  height: 78rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 20rpx;
  white-space: nowrap;
  border-radius: 999rpx;
  font-size: 25rpx;
  font-weight: 800;
}
.ncc-btn::after {
  border: none;
}
.ncc-btn.primary {
  background: linear-gradient(135deg, #FC4C02 0%, #FF6B2B 100%);
  color: #FFFFFF;
}
.ncc-btn.ghost {
  background: var(--rgm-card-sub, #1B1B22);
  color: var(--rgm-text, #f8fafc);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
  font-size: 23rpx;
}

/* Newcomer Section inside Modal 1 */
.newcomer-modal-box {
  margin-bottom: 24rpx;
  padding: 20rpx 22rpx;
  border-radius: 20rpx;
  background: var(--rgm-card-sub, #1B1B22);
  border: 1px solid var(--rgm-brand-line);
}
.nmb-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14rpx;
}
.nmb-badge {
  font-size: 23rpx;
  font-weight: 800;
  color: var(--rgm-accent, #FC4C02);
}
.nmb-input-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-bottom: 14rpx;
}
.nmb-lbl {
  font-size: 24rpx;
  font-weight: 700;
  white-space: nowrap;
  color: var(--rgm-text, #f8fafc);
}
.nmb-input {
  flex: 1;
  height: 68rpx;
  padding: 0 18rpx;
  border-radius: 12rpx;
  background: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
  color: var(--rgm-text, #f8fafc);
  font-size: 24rpx;
}
.nmb-club-toggle {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  padding-top: 12rpx;
  border-top: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.1));
}
.nmb-check {
  font-size: 28rpx;
  line-height: 1.2;
}
.nmb-club-info {
  flex: 1;
}
.nmb-club-title {
  display: block;
  font-size: 23rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

/* Poster Modal Wrap & Tabs */
.poster-modal-wrap {
  width: 100%;
  max-height: 92vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.poster-mode-tabs {
  display: flex;
  gap: 12rpx;
  background: rgba(15, 23, 42, 0.9);
  padding: 8rpx;
  border-radius: 999rpx;
  border: 1px solid rgba(255, 255, 255, 0.16);
}
.pm-tab {
  flex: 1;
  text-align: center;
  padding: 14rpx 12rpx;
  border-radius: 999rpx;
  font-size: 23rpx;
  font-weight: 700;
  color: #cbd5e1;
}
.pm-tab.active {
  background: #FC4C02;
  color: #FFFFFF;
  font-weight: 900;
}
.poster-img-box {
  width: 100%;
  border-radius: 28rpx;
  overflow: hidden;
  border: 2px solid #FC4C02;
  background: #0b0d13;
}
.poster-rendered-img {
  width: 100%;
  display: block;
}
.poster-qr-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 20rpx;
  border-radius: 20rpx;
  background: var(--rgm-brand-tint);
  border: 1px solid var(--rgm-brand-line);
}
.pqr-left {
  flex: 1;
}
.pqr-title {
  display: block;
  font-size: 24rpx;
  font-weight: 800;
  color: #FC4C02;
  margin-bottom: 6rpx;
}
.pqr-sub {
  display: block;
  font-size: 20rpx;
  color: #e2e8f0;
  line-height: 1.4;
}
.pqr-right-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6rpx;
  flex-shrink: 0;
}
.pqr-img {
  width: 124rpx;
  height: 124rpx;
  border-radius: 16rpx;
  background: #ffffff;
  padding: 6rpx;
  flex-shrink: 0;
}
.pqr-cap {
  font-size: 18rpx;
  font-weight: 800;
  color: #FC4C02;
}
.poster-club-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 14rpx;
}
.poster-club-logo {
  width: 48rpx;
  height: 48rpx;
  border-radius: 12rpx;
  padding: 4rpx;
  box-sizing: border-box;
  border: 1.5px solid #FC4C02;
  background: #0f172a;
  flex-shrink: 0;
}
.poster-hero-img-wrap {
  display: flex;
  flex-direction: column;
  width: 100%;
  border-radius: 22rpx;
  overflow: hidden;
  margin-bottom: 20rpx;
  background: #0e1629;
  border: 1px solid var(--rgm-brand-line);
}
.poster-hero-media {
  width: 100%;
  height: 240rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.poster-hero-img {
  width: 100%;
  height: 100%;
  display: block;
}
.poster-hero-img.is-logo {
  width: 90%;
  height: 86%;
}
.poster-hero-caption {
  padding: 12rpx 20rpx;
  background: #111827;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 21rpx;
  font-weight: 700;
  color: #ff7a3d;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.phc-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pf-btn.card-share {
  background: #3b82f6;
  color: #ffffff;
}
.poster-footer {
  background: rgba(15, 23, 42, 0.94);
  padding: 20rpx 24rpx;
  border-radius: 24rpx;
  border: 1px solid rgba(255, 255, 255, 0.14);
}

/* ── 活动详情说明条 + 转发微信群 + 已报名同步首页提示卡 ── */
.hero-desc-box {
  background: rgba(255, 255, 255, 0.08);
  border-radius: 16rpx;
  padding: 16rpx 20rpx;
  margin-bottom: 20rpx;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.hero-desc-line {
  display: flex;
  align-items: flex-start;
  font-size: 23rpx;
  line-height: 1.5;
}
.hero-desc-tag {
  color: rgba(255, 255, 255, 0.72);
  font-weight: 600;
  flex-shrink: 0;
}
.hero-desc-txt {
  color: #f8fafc;
  flex: 1;
}
.hero-share-wx-btn {
  margin: 0;
  padding: 0 20rpx;
  height: 52rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  border-radius: 999rpx;
  font-size: 22rpx;
  font-weight: 700;
  background: #07c160;
  color: #ffffff;
  border: none;
}
.hero-share-wx-btn::after {
  border: none;
}
.ncc-desc {
  display: block;
  font-size: 22rpx;
  line-height: 1.5;
  color: var(--rgm-text-sub, #94a3b8);
  margin: 8rpx 0 18rpx;
}
.archived-banner-card {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 22rpx 24rpx;
  margin-bottom: 24rpx;
  border-radius: 22rpx;
  background: var(--rgm-card, #141418);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
}
.abc-icon {
  font-size: 36rpx;
}
.abc-body {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.abc-title {
  font-size: 26rpx;
  font-weight: 800;
  color: var(--rgm-text, #f8fafc);
}
.abc-sub {
  font-size: 22rpx;
  color: var(--rgm-text-sub, #94a3b8);
}
.joined-home-sync-card {
  padding: 24rpx;
  margin-bottom: 24rpx;
  border-radius: 24rpx;
  background: var(--rgm-card, #141418);
  border: 1px solid rgba(16, 185, 129, 0.4);
}
.jhsc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 18rpx;
}
.jhsc-badge {
  font-size: 26rpx;
  font-weight: 800;
  color: #10b981;
}
.jhsc-sync-tag {
  font-size: 21rpx;
  font-weight: 700;
  padding: 4rpx 14rpx;
  border-radius: 999rpx;
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}
.jhsc-actions {
  display: flex;
  gap: 12rpx;
}
.jhsc-btn {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 0 10rpx;
  height: 72rpx;
  line-height: 1.25;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  border-radius: 16rpx;
  font-size: 23rpx;
  font-weight: 700;
}
.jhsc-btn::after {
  border: none;
}
.jhsc-btn.primary {
  flex: 1.35;
  background: linear-gradient(135deg, #10b981 0%, #059669 100%);
  color: #ffffff;
}
.jhsc-btn.ghost {
  background: var(--rgm-card-sub, #1B1B22);
  color: var(--rgm-text, #f8fafc);
  border: 1px solid var(--rgm-border, rgba(255, 255, 255, 0.14));
}
.jhsc-btn.share {
  background: rgba(7, 193, 96, 0.16);
  color: #07c160;
  border: 1px solid rgba(7, 193, 96, 0.38);
}
.jhsc-profile-tip {
  margin-top: 16rpx;
  padding: 14rpx 18rpx;
  border-radius: 14rpx;
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.28);
}
.jhsc-tip-txt {
  font-size: 22rpx;
  line-height: 1.45;
  color: #d97706;
}
.gr-ring-wrap {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12rpx;
}
.gr-comp-ring {
  width: 68rpx;
  height: 68rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.gr-comp-hole {
  width: 48rpx;
  height: 48rpx;
  border-radius: 50%;
  background: var(--rgm-card);
  display: flex;
  align-items: center;
  justify-content: center;
}
.gr-comp-pct {
  font-size: 17rpx;
  font-weight: 800;
  color: var(--rgm-green);
  font-variant-numeric: tabular-nums;
}
.gr-comp-lbl {
  font-size: 21rpx;
  font-weight: 700;
  color: var(--rgm-ink-2);
}
.closed-banner-card {
  margin-bottom: 24rpx;
  padding: 28rpx 26rpx;
  border-radius: 24rpx;
  background: var(--rgm-card);
  border: 1.5rpx solid var(--rgm-line);
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.cbc-title {
  font-size: 30rpx;
  font-weight: 800;
  color: var(--rgm-ink);
}
.cbc-desc {
  font-size: 24rpx;
  line-height: 1.5;
  color: var(--rgm-ink-2);
}
.cbc-actions {
  display: flex;
  gap: 14rpx;
  margin-top: 6rpx;
}
.cbc-btn {
  flex: 1;
  height: 72rpx;
  line-height: 72rpx;
  border-radius: 16rpx;
  font-size: 25rpx;
  font-weight: 700;
  margin: 0;
}
.cbc-btn.primary {
  background: var(--rgm-brand);
  color: #ffffff;
  border: none;
}
.cbc-btn.ghost {
  background: var(--rgm-card-2);
  color: var(--rgm-ink);
  border: 1rpx solid var(--rgm-line);
}
.post-race-highlight-banner {
  margin-bottom: 20rpx;
  padding: 20rpx 24rpx;
  border-radius: 20rpx;
  background: var(--rgm-tint);
  border: 1.5rpx solid var(--rgm-amber, var(--rgm-brand));
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.prhb-title {
  font-size: 27rpx;
  font-weight: 800;
  color: var(--rgm-amber, var(--rgm-brand));
}
.prhb-sub {
  font-size: 22rpx;
  color: var(--rgm-ink-2);
}

.race-reg-banner {
  margin-bottom: 22rpx;
  padding: 20rpx 22rpx;
  border-radius: 20rpx;
  background: rgba(245, 158, 11, 0.14);
  border: 1.5rpx solid rgba(245, 158, 11, 0.45);
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
.rrb-body {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.rrb-title {
  font-size: 28rpx;
  font-weight: 800;
  color: #d97706;
}
.rrb-desc {
  font-size: 26rpx;
  line-height: 1.6;
  color: var(--rgm-ink-2);
}
.rrb-btn {
  align-self: flex-start;
  padding: 12rpx 24rpx;
  border-radius: 999rpx;
  background: #f59e0b;
  color: #18181b;
  font-size: 25rpx;
  font-weight: 800;
}
.gr-reg-mask {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: rgba(0, 0, 0, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28rpx;
}
.gr-reg-card {
  width: 100%;
  max-height: 84vh;
  background: var(--rgm-card, #18181c);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.12));
  border-radius: 24rpx;
  padding: 26rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.gr-reg-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14rpx;
}
.gr-reg-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  color: var(--rgm-ink, #ffffff);
}
.gr-reg-sub {
  display: block;
  font-size: 23rpx;
  color: var(--rgm-ink-3, #a1a1aa);
  margin-top: 4rpx;
}
.gr-reg-close {
  font-size: 34rpx;
  color: var(--rgm-ink-3, #a1a1aa);
  padding: 4rpx 8rpx;
}
.gr-reg-scroll {
  max-height: 58vh;
}
.gr-reg-warn-box {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 18rpx;
  border-radius: 14rpx;
  background: rgba(245, 158, 11, 0.15);
  border: 1rpx solid rgba(245, 158, 11, 0.4);
  margin-bottom: 14rpx;
}
.gr-reg-warn-title {
  font-size: 25rpx;
  font-weight: 800;
  color: #f59e0b;
}
.gr-reg-warn-desc {
  font-size: 23rpx;
  line-height: 1.5;
  color: var(--rgm-ink-2, #d4d4d8);
}
.gr-reg-guide-box {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 18rpx;
  border-radius: 14rpx;
  background: var(--rgm-card-2, #202026);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.1));
  margin-bottom: 14rpx;
}
.gr-reg-guide-label {
  font-size: 24rpx;
  font-weight: 800;
  color: var(--rgm-ink, #ffffff);
}
.gr-reg-guide-txt {
  font-size: 23rpx;
  line-height: 1.6;
  color: var(--rgm-ink-2, #d4d4d8);
  white-space: pre-wrap;
}
.gr-reg-qr-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 20rpx;
  border-radius: 16rpx;
  background: #ffffff;
  margin-bottom: 14rpx;
}
.gr-reg-qr-img {
  width: 320rpx;
  height: 320rpx;
  border-radius: 12rpx;
}
.gr-reg-qr-title {
  font-size: 24rpx;
  font-weight: 800;
  color: #18181b;
  text-align: center;
}
.gr-reg-qr-sub {
  font-size: 21rpx;
  color: #52525b;
  text-align: center;
}
.gr-reg-footer {
  display: flex;
  gap: 12rpx;
}
.gr-reg-btn-primary {
  flex: 1;
  background: #fc4c02;
  color: #ffffff;
  font-size: 26rpx;
  font-weight: 800;
  border-radius: 14rpx;
  height: 76rpx;
  line-height: 76rpx;
  border: none;
}
.gr-reg-btn-secondary {
  background: var(--rgm-card-2, #202026);
  color: var(--rgm-ink, #ffffff);
  font-size: 26rpx;
  font-weight: 700;
  border-radius: 14rpx;
  padding: 0 28rpx;
  height: 76rpx;
  line-height: 76rpx;
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.1));
}

/* ── 活动首页（精简高可读大字版） & 子页面排版 ── */
.gr-home-hero {
  margin-bottom: 22rpx;
}
.gr-home-hero-content {
  padding: 32rpx 28rpx;
}
.gr-home-club-pill {
  max-width: 66%;
  padding: 8rpx 20rpx;
  font-size: 25rpx;
}
.gr-home-club-pill .club-pill-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-home-status-pill {
  padding: 8rpx 20rpx;
  font-size: 25rpx;
  white-space: nowrap;
  flex-shrink: 0;
}
.gr-home-title-row {
  gap: 20rpx;
  margin-bottom: 24rpx;
}
.gr-home-race-logo {
  width: 90rpx;
  height: 90rpx;
  border-radius: 20rpx;
}
.gr-home-title {
  font-size: 42rpx;
  line-height: 1.28;
}
.gr-home-meta-list {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  background: rgba(255, 255, 255, 0.08);
  padding: 22rpx 24rpx;
  border-radius: 20rpx;
  margin-bottom: 22rpx;
}
.gr-home-meta-row {
  display: flex;
  align-items: center;
  gap: 14rpx;
}
.gr-home-meta-ico {
  font-size: 30rpx;
  line-height: 1;
  flex-shrink: 0;
}
.gr-home-meta-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.gr-home-meta-main-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}
.gr-home-meta-main {
  font-size: 32rpx;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.3;
}
.gr-home-sync-tag {
  font-size: 21rpx;
  font-weight: 600;
  color: #fb923c;
  background: rgba(252, 76, 2, 0.16);
  border: 1rpx solid rgba(252, 76, 2, 0.38);
  padding: 2rpx 12rpx;
  border-radius: 999rpx;
}
.gr-home-meta-sub {
  font-size: 25rpx;
  color: #fdba74;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-home-meta-loc {
  font-size: 30rpx;
  font-weight: 600;
  color: #f8fafc;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-home-nav-pill {
  flex-shrink: 0;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: rgba(252, 76, 2, 0.18);
  border: 1rpx solid rgba(252, 76, 2, 0.4);
  color: #fdba74;
  font-size: 25rpx;
  font-weight: 700;
}
.gr-home-kpi-row {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}
.gr-home-kpi-pill {
  padding: 10rpx 22rpx;
  border-radius: 14rpx;
  font-size: 27rpx;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.12);
  color: #f8fafc;
}
.gr-home-kpi-pill.accent {
  background: #fc4c02;
  color: #ffffff;
}

.gr-reg-strip {
  margin-bottom: 20rpx;
  padding: 18rpx 22rpx;
  border-radius: 18rpx;
  background: rgba(245, 158, 11, 0.14);
  border: 1.5rpx solid rgba(245, 158, 11, 0.42);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}
.gr-reg-strip-txt {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  font-weight: 700;
  color: #f59e0b;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-reg-strip-btn {
  flex-shrink: 0;
  padding: 8rpx 18rpx;
  border-radius: 999rpx;
  background: #f59e0b;
  color: #18181b;
  font-size: 24rpx;
  font-weight: 800;
}

.gr-home-join-card,
.gr-home-joined-card {
  margin-bottom: 22rpx;
  padding: 26rpx 26rpx;
  border-radius: 22rpx;
  background: var(--rgm-card, #141418);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.1));
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}
.gr-home-joined-card {
  border-color: rgba(16, 185, 129, 0.35);
}
.gr-home-join-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.gr-home-join-badge {
  font-size: 28rpx;
  font-weight: 800;
  color: var(--rgm-text, #ffffff);
}
.gr-home-join-city {
  font-size: 24rpx;
  color: var(--rgm-text-sub, #94a3b8);
}
.gr-home-join-sub {
  font-size: 25rpx;
  line-height: 1.5;
  color: var(--rgm-text-sub, #94a3b8);
}
.gr-home-join-actions {
  display: flex;
  gap: 14rpx;
  margin-top: 4rpx;
}
.gr-home-btn {
  flex: 1;
  height: 84rpx;
  line-height: 84rpx;
  border-radius: 16rpx;
  font-size: 29rpx;
  font-weight: 800;
  margin: 0;
}
.gr-home-btn.primary {
  background: #fc4c02;
  color: #ffffff;
  border: none;
}
.gr-home-btn.ghost {
  background: var(--rgm-card-sub, #1f1f26);
  color: var(--rgm-text, #ffffff);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.12));
}
.gr-home-joined-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}
.gr-home-joined-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #10b981;
  flex-shrink: 0;
}
.gr-home-joined-group {
  max-width: 52%;
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(16, 185, 129, 0.14);
  color: #10b981;
  font-size: 25rpx;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-home-joined-actions {
  display: flex;
  gap: 14rpx;
}
.gr-home-btn-sm {
  flex: 1;
  height: 76rpx;
  line-height: 76rpx;
  border-radius: 14rpx;
  font-size: 27rpx;
  font-weight: 700;
  margin: 0;
  background: var(--rgm-card-sub, #1f1f26);
  color: var(--rgm-text, #ffffff);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.12));
}

/* 四大子页入口卡 */
.gr-entry-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-bottom: 24rpx;
}
.gr-entry-card {
  display: flex;
  align-items: center;
  gap: 18rpx;
  padding: 24rpx 22rpx;
  border-radius: 22rpx;
  background: var(--rgm-card, #141418);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.1));
}
.gr-entry-card.highlight {
  border-color: rgba(252, 76, 2, 0.45);
  background: rgba(252, 76, 2, 0.08);
}
.gr-entry-icon {
  width: 76rpx;
  height: 76rpx;
  border-radius: 18rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 36rpx;
  flex-shrink: 0;
  background: var(--rgm-card-sub, #1f1f26);
}
.gr-entry-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.gr-entry-title {
  font-size: 31rpx;
  font-weight: 800;
  color: var(--rgm-text, #ffffff);
}
.gr-entry-sub {
  font-size: 25rpx;
  color: var(--rgm-text-sub, #94a3b8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-entry-right {
  flex-shrink: 0;
  font-size: 26rpx;
  font-weight: 700;
  color: var(--rgm-accent, #fc4c02);
}

/* 子页面顶部返回栏与内容卡片 */
.gr-subpage-header {
  position: sticky;
  top: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 20rpx;
  margin-bottom: 14rpx;
  border-radius: 18rpx;
  background: var(--rgm-card, #141418);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.1));
}
.gr-subpage-back {
  display: flex;
  align-items: center;
  gap: 6rpx;
  padding: 8rpx 16rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub, #1f1f26);
  color: var(--rgm-accent, #fc4c02);
  font-size: 26rpx;
  font-weight: 700;
}
.gr-subpage-back-arrow {
  font-size: 32rpx;
  line-height: 1;
}
.gr-subpage-title {
  font-size: 31rpx;
  font-weight: 800;
  color: var(--rgm-text, #ffffff);
}
.gr-subpage-spacer {
  width: 140rpx;
}
.gr-subpage-context {
  padding: 0 8rpx 18rpx;
}
.gr-subpage-event-name {
  display: block;
  font-size: 26rpx;
  font-weight: 600;
  color: var(--rgm-text-sub, #94a3b8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gr-info-card {
  margin-bottom: 22rpx;
  padding: 26rpx 24rpx;
  border-radius: 22rpx;
  background: var(--rgm-card, #141418);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.1));
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.gr-info-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}
.gr-info-sec-title {
  font-size: 30rpx;
  font-weight: 800;
  color: var(--rgm-text, #ffffff);
}
.gr-info-sec-badge {
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
  background: rgba(252, 76, 2, 0.16);
  color: #fc4c02;
  font-size: 24rpx;
  font-weight: 700;
}
.gr-info-time-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10rpx;
}
.gr-info-time-val {
  font-size: 31rpx;
  font-weight: 700;
  color: var(--rgm-text, #ffffff);
}
.gr-info-selected-note {
  font-size: 26rpx;
  color: #fc4c02;
  font-weight: 600;
}
.gr-info-stages {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.gr-info-stage-blk {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.gr-info-stage-head {
  font-size: 26rpx;
  font-weight: 800;
  color: #fc4c02;
}
.gr-info-div-row {
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background: var(--rgm-card-sub, #1f1f26);
  display: flex;
  flex-direction: column;
  gap: 6rpx;
}
.gr-info-div-name {
  font-size: 28rpx;
  font-weight: 700;
  color: var(--rgm-text, #ffffff);
}
.gr-info-div-meta {
  font-size: 24rpx;
  color: var(--rgm-text-sub, #94a3b8);
}
.gr-info-pace-box {
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: var(--rgm-card-sub, #1f1f26);
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
  align-items: baseline;
}
.gr-info-pace-lbl {
  font-size: 27rpx;
  font-weight: 700;
  color: var(--rgm-text-sub, #94a3b8);
}
.gr-info-pace-val {
  font-size: 28rpx;
  font-weight: 700;
  color: var(--rgm-text, #ffffff);
  line-height: 1.5;
}
.gr-info-nav-btn {
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: #2563eb;
  color: #ffffff;
  font-size: 25rpx;
  font-weight: 700;
}
.gr-info-loc-val {
  font-size: 29rpx;
  font-weight: 700;
  line-height: 1.45;
  color: var(--rgm-text, #ffffff);
}
.gr-info-map {
  width: 100%;
  height: 300rpx;
  border-radius: 16rpx;
  overflow: hidden;
}
.gr-info-text-block {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}
.gr-info-body {
  font-size: 28rpx;
  line-height: 1.65;
  color: var(--rgm-text-sub, #d4d4d8);
}
.gr-info-org-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14rpx;
}
.gr-info-org-left {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex: 1;
  min-width: 0;
}
.gr-info-org-avatar,
.gr-info-org-avatar-fb {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: #334155;
  color: #ffffff;
  font-size: 28rpx;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.gr-info-org-name {
  display: block;
  font-size: 28rpx;
  font-weight: 700;
  color: var(--rgm-text, #ffffff);
}
.gr-info-org-club {
  display: block;
  font-size: 24rpx;
  color: var(--rgm-text-sub, #94a3b8);
  margin-top: 4rpx;
}
.gr-info-club-btn {
  flex-shrink: 0;
  padding: 10rpx 20rpx;
  border-radius: 999rpx;
  background: var(--rgm-card-sub, #1f1f26);
  border: 1.5rpx solid var(--rgm-border, rgba(255, 255, 255, 0.12));
  color: var(--rgm-accent, #fc4c02);
  font-size: 25rpx;
  font-weight: 700;
}
</style>
