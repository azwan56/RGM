<template>
  <view class="rc-page" :class="themeClass">
    <!-- Top Segmented Tabs -->
    <view class="rc-top-sticky">
      <view class="rgm-seg-bar">
        <view
          class="rgm-seg-item"
          :class="{ active: activeTab === 'squads' }"
          @tap="switchTab('squads')"
        >
          <text>🏁 热门赛事团</text>
        </view>
        <view
          class="rgm-seg-item"
          :class="{ active: activeTab === 'calendar' }"
          @tap="switchTab('calendar')"
        >
          <text>🗓️ 全球赛事日历</text>
        </view>
        <view
          class="rgm-seg-item"
          :class="{ active: activeTab === 'open' }"
          @tap="switchTab('open')"
        >
          <text>🌐 开放约跑</text>
        </view>
      </view>
    </view>

    <!-- TAB 1: 热门赛事团 -->
    <view v-if="activeTab === 'squads'" class="rc-body">
      <view class="rc-hero-banner">
        <view class="rc-hero-badge-row">
          <text class="rc-pill-accent">🏁 限时赛事参加者团</text>
          <text class="rc-pill-subtle">不限所在地 · 无大群 · 赛后1周关闭</text>
        </view>
        <text class="rc-hero-desc">
          同场参赛跑友跨城集结，按目标配速分组拉练与领物同行；赛后保留7天战报复盘窗口，到期自动解散且个人成绩记录永久留存。
        </text>
      </view>

      <!-- Search + Category Chips -->
      <view class="rc-filter-box">
        <view class="rc-search-wrap">
          <RgmIcon name="search" :size="16" color="var(--rgm-text-3)" />
          <input
            v-model="squadSearch"
            class="rc-search-input"
            placeholder="搜索赛事名、城市..."
            confirm-type="search"
            @confirm="loadSquads"
          />
          <text v-if="squadSearch" class="rc-clear-btn" @tap="squadSearch = ''; loadSquads()">✕</text>
        </view>
        <scroll-view scroll-x class="rc-chips-scroll" :show-scrollbar="false">
          <view class="rc-chips-row">
            <view
              v-for="cat in categoryOptions"
              :key="cat.value || 'all'"
              class="rc-chip"
              :class="{ active: squadCategory === cat.value }"
              @tap="squadCategory = cat.value; loadSquads()"
            >
              <text>{{ cat.label }}</text>
            </view>
          </view>
        </scroll-view>
      </view>

      <view v-if="loadingSquads" class="rc-loading">
        <text>正在加载赛事参加者团...</text>
      </view>
      <view v-else-if="filteredSquads.length === 0" class="rc-empty rgm-card">
        <text class="rc-empty-icon">🏁</text>
        <text class="rc-empty-title">暂无符合条件的赛事参加者团</text>
        <text class="rc-empty-desc">可在「全球赛事日历」提前关注赛事或提报新赛事</text>
        <button class="rc-btn-outline" @tap="switchTab('calendar')">浏览全球赛事日历</button>
      </view>
      <view v-else class="rc-list">
        <view v-for="sq in filteredSquads" :key="sq.id" class="rc-card rgm-card">
          <view class="rc-card-head">
            <view class="rc-tags-left">
              <text class="rc-tag-race">🏁 赛事团</text>
              <text class="rc-tag-rule">不限所在地 · 无大群 · 赛后1周关闭</text>
            </view>
            <text
              class="rc-countdown-badge"
              :class="sq.phase === 'post_race' ? 'is-post' : 'is-upcoming'"
            >
              {{ formatSquadCountdown(sq) }}
            </text>
          </view>

          <view class="rc-squad-title-row">
            <image
              v-if="sq.logo_url"
              class="rc-squad-logo"
              :src="resolveAssetUrl(sq.logo_url)"
              mode="aspectFit"
            />
            <text class="rc-card-title">{{ sq.race_name || sq.name }}</text>
          </view>

          <view class="rc-meta-row">
            <text class="rc-meta-item">📅 {{ sq.race_date || '待定' }}{{ sq.race_start_time ? ' ' + sq.race_start_time : '' }}</text>
            <text class="rc-meta-item" v-if="sq.city || sq.race_location">
              📍 {{ sq.city || sq.race_location }}
            </text>
          </view>

          <view class="rc-submeta-row">
            <text class="rc-cat-pill">{{ formatCategoryLabel(sq.race_category) }}</text>
            <text class="rc-meta-sub" v-if="sq.race_distance_km">📏 {{ sq.race_distance_km }}km</text>
            <text class="rc-meta-sub" v-if="sq.elevation_gain_m">⛰️ +{{ sq.elevation_gain_m }}m</text>
            <text class="rc-meta-sub">👥 {{ sq.participant_count ?? sq.member_count ?? 0 }}人已集结</text>
          </view>

          <view v-if="Array.isArray(sq.distances) && sq.distances.length" class="rc-dist-row">
            <text v-for="(d, idx) in sq.distances.slice(0, 4)" :key="idx" class="rc-dist-chip">
              {{ d.label || `${d.distance_km}km` }}
            </text>
          </view>

          <view class="rc-reg-notice-strip">
            <text class="rc-reg-notice-txt">⚠️ 加入约跑团 ≠ 官方报名，请前往官方报名通道正式报名</text>
            <text
              v-if="hasOfficialRegInfo(sq)"
              class="rc-reg-notice-link"
              @tap.stop="openRegModal(sq)"
            >
              官方入口 ›
            </text>
          </view>

          <view class="rc-card-actions">
            <template v-if="sq.is_member">
              <button class="rc-btn-primary" @tap="enterJoinedSquad(sq)">
                进入赛事团 ›
              </button>
              <button
                v-if="sq.primary_event_id"
                class="rc-btn-secondary"
                @tap="openSquadPrimaryEvent(sq)"
              >
                {{ sq.phase === 'post_race' ? '🏆 完赛战报' : '📋 赛事集结卡' }}
              </button>
            </template>
            <template v-else>
              <button class="rc-btn-primary" @tap="openJoinSquadDrawer(sq)">
                ⚡ 一键加入赛事团
              </button>
              <button
                v-if="sq.primary_event_id"
                class="rc-btn-secondary"
                @tap="openSquadPrimaryEvent(sq)"
              >
                查看赛前集结
              </button>
            </template>
          </view>
        </view>
      </view>
    </view>

    <!-- TAB 2: 全球赛事日历 -->
    <view v-else-if="activeTab === 'calendar'" class="rc-body">
      <view class="rc-filter-box">
        <view class="rc-search-top-row">
          <view class="rc-search-wrap rc-flex1">
            <RgmIcon name="search" :size="16" color="var(--rgm-text-3)" />
            <input
              v-model="calSearch"
              class="rc-search-input"
              placeholder="搜索赛事名 / 城市 / 国家..."
              confirm-type="search"
              @confirm="loadCalendar"
            />
            <text v-if="calSearch" class="rc-clear-btn" @tap="calSearch = ''; loadCalendar()">✕</text>
          </view>
          <button class="rc-btn-compact-accent" @tap="openRequestRaceModal">+ 提报新赛事</button>
        </view>

        <scroll-view scroll-x class="rc-chips-scroll" :show-scrollbar="false">
          <view class="rc-chips-row">
            <view
              v-for="cat in categoryOptions"
              :key="'cal-' + (cat.value || 'all')"
              class="rc-chip"
              :class="{ active: calCategory === cat.value }"
              @tap="calCategory = cat.value; loadCalendar()"
            >
              <text>{{ cat.label }}</text>
            </view>
          </view>
        </scroll-view>

        <view class="rc-region-row">
          <view
            v-for="reg in regionOptions"
            :key="reg.value || 'all'"
            class="rc-region-pill"
            :class="{ active: calRegion === reg.value }"
            @tap="calRegion = reg.value; loadCalendar()"
          >
            <text>{{ reg.label }}</text>
          </view>
        </view>
      </view>

      <view v-if="loadingCalendar" class="rc-loading">
        <text>正在加载全球赛事日历...</text>
      </view>
      <view v-else-if="groupedCalendarMonths.length === 0" class="rc-empty rgm-card">
        <text class="rc-empty-icon">🗓️</text>
        <text class="rc-empty-title">暂无匹配的赛事记录</text>
        <text class="rc-empty-desc">没找到你要参加的比赛？提交赛事信息给管理员收录</text>
        <button class="rc-btn-primary" @tap="openRequestRaceModal">+ 提报新赛事</button>
      </view>
      <view v-else class="rc-month-groups">
        <view v-for="grp in groupedCalendarMonths" :key="grp.monthKey" class="rc-month-section">
          <view class="rc-month-header">
            <text class="rc-month-title">{{ grp.monthLabel }}</text>
            <text class="rc-month-count">{{ grp.items.length }} 场赛事</text>
          </view>

          <view v-for="race in grp.items" :key="race.id" class="rc-card rgm-card">
            <view class="rc-card-head">
              <view class="rc-tags-left">
                <text class="rc-cat-pill">{{ formatCategoryLabel(race.race_category) }}</text>
                <text v-if="race.race_level" class="rc-level-pill">{{ race.race_level }}</text>
                <text class="rc-region-tag">{{ race.region === 'overseas' ? '🌏 海外' : '🇨🇳 中国大陆' }}</text>
              </view>
              <text class="rc-date-chip">{{ race.race_date }}</text>
            </view>

            <text class="rc-card-title">{{ race.race_name }}</text>
            <text v-if="race.race_name_en" class="rc-card-subtitle">{{ race.race_name_en }}</text>

            <view class="rc-meta-row">
              <text class="rc-meta-item">
                📍 {{ [race.country, race.city, race.location].filter(Boolean).join(' · ') || '待定' }}
              </text>
              <text v-if="race.distance_km" class="rc-meta-item">📏 {{ race.distance_km }}km</text>
              <text v-if="race.elevation_gain_m" class="rc-meta-item">⛰️ +{{ race.elevation_gain_m }}m</text>
            </view>

            <view class="rc-squad-state-row">
              <view v-if="race.has_active_squad && race.linked_club_id" class="rc-squad-open-badge">
                <text>🏁 官方赛事团已开团 · 可直接加团组队</text>
              </view>
              <view v-else class="rc-squad-wait-badge">
                <text>⏳ 开赛前3个月开放建团</text>
              </view>
            </view>

            <view class="rc-card-actions">
              <button
                class="rc-btn-secondary"
                :class="{ 'is-done': isRaceInMyPlans(race) }"
                :disabled="addingPlanId === race.id"
                @tap="handleAddRacePlan(race)"
              >
                {{
                  addingPlanId === race.id
                    ? '同步中...'
                    : isRaceInMyPlans(race)
                      ? '✓ 已在我的参赛日历'
                      : '＋ 加入我的参赛日历'
                }}
              </button>
              <button
                v-if="race.has_active_squad && race.linked_club_id"
                class="rc-btn-primary"
                @tap="handleCalendarSquadAction(race)"
              >
                🏁 进赛事团 ›
              </button>
              <button
                v-if="hasOfficialRegInfo(race)"
                class="rc-btn-secondary"
                @tap="openRegModal(race)"
              >
                📋 官方报名
              </button>
            </view>
          </view>
        </view>
      </view>
    </view>

    <!-- TAB 3: 开放约跑 -->
    <view v-else class="rc-body">
      <view class="rc-hero-banner">
        <view class="rc-hero-badge-row">
          <text class="rc-pill-open">🌐 全平台开放约跑广场</text>
          <text class="rc-pill-subtle">无需入团 · 一键报名 · 跑后1周自动解散</text>
        </view>
        <text class="rc-hero-desc">
          不限制所属跑团，任何跑者均可自由发起与报名；无需加入任何跑团也能发起自由开放约跑。
        </text>
      </view>

      <view class="rc-filter-box">
        <view class="rc-search-top-row">
          <view class="rc-search-wrap rc-flex1">
            <RgmIcon name="search" :size="16" color="var(--rgm-text-3)" />
            <input
              v-model="openSearch"
              class="rc-search-input"
              placeholder="搜索约跑标题、集合点..."
              confirm-type="search"
              @confirm="loadOpenRuns"
            />
            <text v-if="openSearch" class="rc-clear-btn" @tap="openSearch = ''; loadOpenRuns()">✕</text>
          </view>
          <button class="rc-btn-compact-accent" @tap="openCreateOpenRunModal">+ 发起自由开放约跑</button>
        </view>
        <view class="rc-city-filter-row">
          <text class="rc-city-label">城市筛选：</text>
          <input
            v-model="openCity"
            class="rc-city-input"
            placeholder="输入城市（如 上海 / 北京），留空查全部"
            confirm-type="search"
            @confirm="loadOpenRuns"
          />
          <button class="rc-btn-tiny" @tap="loadOpenRuns">筛选</button>
        </view>
      </view>

      <view v-if="loadingOpenRuns" class="rc-loading">
        <text>正在加载开放约跑...</text>
      </view>
      <view v-else-if="filteredOpenRuns.length === 0" class="rc-empty rgm-card">
        <text class="rc-empty-icon">🌐</text>
        <text class="rc-empty-title">暂无开放约跑</text>
        <text class="rc-empty-desc">成为第一位发起人，邀请周边跑友不限跑团一起跑！</text>
        <button class="rc-btn-primary" @tap="openCreateOpenRunModal">+ 发起自由开放约跑</button>
      </view>
      <view v-else class="rc-list">
        <view
          v-for="run in filteredOpenRuns"
          :key="run.id"
          class="rc-card rgm-card"
          @tap="openPublicRunDetail(run)"
        >
          <view class="rc-card-head">
            <view class="rc-tags-left">
              <text class="rc-tag-open">🌐 开放约跑</text>
              <text class="rc-tag-host">{{ run.is_standalone ? '自由发起' : run.club_name }}</text>
            </view>
            <text v-if="run.is_joined" class="rc-joined-pill">✓ 已报名</text>
            <text v-else class="rc-open-pill">不限跑团</text>
          </view>

          <text class="rc-card-title">{{ run.title }}</text>

          <view class="rc-meta-row">
            <text class="rc-meta-item">🕒 {{ formatMeetTime(run.meet_time || run.start_date) || run.start_date }}</text>
            <text class="rc-meta-item" v-if="run.location">📍 {{ run.location }}</text>
          </view>

          <view class="rc-submeta-row">
            <text class="rc-meta-sub" v-if="run.target_km">📏 {{ run.target_km }}km</text>
            <text class="rc-meta-sub" v-if="run.pace_requirement">⚡ {{ run.pace_requirement }}</text>
            <text class="rc-meta-sub">👥 {{ run.participant_count ?? 0 }}人报名</text>
          </view>
        </view>
      </view>
    </view>

    <!-- Bottom Drawer: Join Race Squad -->
    <view v-if="showJoinDrawer" class="rc-modal-mask" @tap="showJoinDrawer = false">
      <view class="rc-drawer" @tap.stop>
        <view class="rc-drawer-handle"></view>
        <view class="rc-drawer-header">
          <view>
            <text class="rc-drawer-title">加入赛事参加者团</text>
            <text class="rc-drawer-sub">{{ selectedSquad?.race_name || selectedSquad?.name }}</text>
          </view>
          <text class="rc-modal-close" @tap="showJoinDrawer = false">✕</text>
        </view>

        <scroll-view scroll-y class="rc-drawer-scroll">
          <view class="rc-drawer-scroll-inner">
            <view class="rc-drawer-rule-box">
              <text>🏁 不限所在地 · 无大群 · 赛后1周关闭（个人运动与完赛记录永久保留）</text>
            </view>

            <view class="rc-reg-warn-box">
              <text class="rc-reg-warn-title">⚠️ 重要报名提醒：加入约跑团 ≠ 官方报名</text>
              <text class="rc-reg-warn-desc">加入本赛事参加者团仅用于跑友集结与训练交流，请务必通过官方报名链接或小程序完成正式报名与缴费。</text>
              <text
                v-if="hasOfficialRegInfo(selectedSquad)"
                class="rc-reg-notice-link"
                @tap="openRegModal(selectedSquad)"
              >
                📋 先查看官方报名入口 / 流程 ›
              </text>
            </view>

            <view class="rc-form-group">
              <text class="rc-form-label">{{ activeJoinGroupLabel }}</text>
              <view v-if="activeJoinHasSchedule" class="rc-stage-wrap">
                <view v-for="grp in activeJoinStageGroups" :key="grp.stage" class="rc-stage-block">
                  <text class="rc-stage-title">📅 {{ grp.stage }}</text>
                  <view class="rc-stage-list">
                    <view
                      v-for="item in grp.items"
                      :key="item.value"
                      class="rc-stage-item"
                      :class="{ active: joinPaceGroup === item.value }"
                      @tap="joinPaceGroup = item.value"
                    >
                      <view class="rc-stage-item-top">
                        <text class="rc-stage-item-title">
                          {{ item.is_night ? '🌙' : item.category_tag === '100M' ? '🏔️' : '☀️' }} {{ item.category_tag ? `${item.category_tag} · ` : '' }}{{ item.label }}
                        </text>
                        <text v-if="joinPaceGroup === item.value" class="rc-stage-item-check">✓</text>
                      </view>
                      <text class="rc-stage-item-sub">{{ formatShortScheduleBadge(item) }}</text>
                    </view>
                  </view>
                </view>
              </view>
              <view v-else class="rc-pace-grid">
                <view
                  v-for="p in activeJoinGroupOptions"
                  :key="p"
                  class="rc-pace-chip"
                  :class="{ active: joinPaceGroup === p }"
                  @tap="joinPaceGroup = p"
                >
                  <text>{{ p }}</text>
                </view>
              </view>
              <input
                v-model="joinPaceGroup"
                class="rc-form-input"
                style="margin-top: 12rpx;"
                :placeholder="activeJoinGroupPlaceholder"
              />
            </view>

            <view class="rc-form-group">
              <text class="rc-form-label">目标完赛成绩（可选）</text>
              <input
                v-model="joinTargetTime"
                class="rc-form-input"
                placeholder="例如 3:29:00 或 安全完赛"
              />
            </view>

            <view class="rc-checkbox-row" @tap="joinSyncRacePlan = !joinSyncRacePlan">
              <view class="rc-checkbox" :class="{ checked: joinSyncRacePlan }">
                <text v-if="joinSyncRacePlan">✓</text>
              </view>
              <view class="rc-checkbox-text">
                <text class="rc-checkbox-title">☑️ 同步到「我的参赛日历」</text>
                <text class="rc-checkbox-desc">自动关联赛前倒计时与周期训练计划备战安排</text>
              </view>
            </view>
          </view>
        </scroll-view>

        <view class="rc-drawer-footer">
          <button class="rc-btn-secondary" @tap="showJoinDrawer = false">取消</button>
          <button
            class="rc-btn-primary rc-flex1"
            :disabled="submittingJoin"
            @tap="confirmJoinSquad"
          >
            {{ submittingJoin ? '加入中...' : '确认加入赛事团' }}
          </button>
        </view>
      </view>
    </view>

    <!-- Modal: + 提报新赛事 -->
    <view v-if="showRequestModal" class="rc-modal-mask" @tap="showRequestModal = false">
      <view class="rc-modal-card" @tap.stop>
        <view class="rc-drawer-header">
          <text class="rc-drawer-title">提报未收录赛事</text>
          <text class="rc-modal-close" @tap="showRequestModal = false">✕</text>
        </view>

        <scroll-view scroll-y class="rc-modal-scroll">
          <view class="rc-form-group">
            <text class="rc-form-label">赛事名称 *</text>
            <input v-model="reqForm.race_name" class="rc-form-input" placeholder="如：2026 上海半程马拉松" />
          </view>

          <view class="rc-form-row-2">
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">比赛日期 *</text>
              <picker mode="date" :value="reqForm.race_date" @change="(e: any) => reqForm.race_date = e.detail.value">
                <view class="rc-form-input">{{ reqForm.race_date || '选择日期' }}</view>
              </picker>
            </view>
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">发枪时间</text>
              <picker mode="time" :value="reqForm.race_start_time" @change="(e: any) => reqForm.race_start_time = e.detail.value">
                <view class="rc-form-input">{{ reqForm.race_start_time || '07:00' }}</view>
              </picker>
            </view>
          </view>

          <view class="rc-form-group">
            <text class="rc-form-label">赛事类别</text>
            <view class="rc-pace-grid">
              <view
                v-for="cat in categoryOptions.filter(c => c.value)"
                :key="'req-' + cat.value"
                class="rc-pace-chip"
                :class="{ active: reqForm.race_category === cat.value }"
                @tap="reqForm.race_category = cat.value"
              >
                <text>{{ cat.label }}</text>
              </view>
            </view>
          </view>

          <view class="rc-form-row-2">
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">举办城市</text>
              <input v-model="reqForm.race_city" class="rc-form-input" placeholder="如：上海" />
            </view>
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">主距离 (km)</text>
              <input v-model="reqForm.race_distance_km" type="digit" class="rc-form-input" placeholder="42.195" />
            </view>
          </view>

          <view class="rc-form-group">
            <text class="rc-form-label">赛事简介 / 补充链接</text>
            <textarea
              v-model="reqForm.description"
              class="rc-form-textarea"
              placeholder="可填写赛事官网、起点位置或越野爬升等信息"
            />
          </view>
        </scroll-view>

        <view class="rc-drawer-footer">
          <button class="rc-btn-secondary" @tap="showRequestModal = false">取消</button>
          <button
            class="rc-btn-primary rc-flex1"
            :disabled="submittingRequest"
            @tap="submitRaceRequest"
          >
            {{ submittingRequest ? '提交中...' : '提交审核收录' }}
          </button>
        </view>
      </view>
    </view>

    <!-- Modal: + 发起自由开放约跑 -->
    <view v-if="showOpenRunModal" class="rc-modal-mask" @tap="showOpenRunModal = false">
      <view class="rc-modal-card" @tap.stop>
        <view class="rc-drawer-header">
          <view>
            <text class="rc-drawer-title">发起自由开放约跑</text>
            <text class="rc-drawer-sub">无需所属跑团 · 不限跑团均可扫码报名</text>
          </view>
          <text class="rc-modal-close" @tap="showOpenRunModal = false">✕</text>
        </view>

        <scroll-view scroll-y class="rc-modal-scroll">
          <view class="rc-form-group">
            <text class="rc-form-label">约跑标题 *</text>
            <input
              v-model="openForm.title"
              class="rc-form-input"
              placeholder="如：周六晨跑 世纪公园 15km 5:30配速"
            />
          </view>

          <view class="rc-form-row-2">
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">约跑日期 *</text>
              <picker mode="date" :value="openForm.date" @change="(e: any) => openForm.date = e.detail.value">
                <view class="rc-form-input">{{ openForm.date || '选择日期' }}</view>
              </picker>
            </view>
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">集合时间 *</text>
              <picker mode="time" :value="openForm.time" @change="(e: any) => openForm.time = e.detail.value">
                <view class="rc-form-input">{{ openForm.time || '07:00' }}</view>
              </picker>
            </view>
          </view>

          <view class="rc-form-group">
            <view class="rc-label-action-row">
              <text class="rc-form-label">集合地点 *</text>
              <view class="rc-inline-actions">
                <text class="rc-link-action" @tap="searchGeocodeForOpenRun">🔍 匹配坐标</text>
                <text class="rc-link-action" @tap="openMapPicker">📍 地图选点</text>
              </view>
            </view>
            <input
              v-model="openForm.location"
              class="rc-form-input"
              placeholder="如：上海世纪公园7号门"
            />
            <text v-if="openForm.latitude && openForm.longitude" class="rc-coord-hint">
              ✓ 已绑定坐标 ({{ Number(openForm.latitude).toFixed(4) }}, {{ Number(openForm.longitude).toFixed(4) }})
            </text>
          </view>

          <view class="rc-form-group">
            <text class="rc-form-label">集合详细指引（可选）</text>
            <input
              v-model="openForm.location_detail"
              class="rc-form-input"
              placeholder="如：检票口左侧雕塑前集合存包"
            />
          </view>

          <view class="rc-form-row-2">
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">目标距离 (km)</text>
              <input v-model="openForm.target_km" type="digit" class="rc-form-input" placeholder="15" />
            </view>
            <view class="rc-form-group rc-flex1">
              <text class="rc-form-label">配速说明</text>
              <input v-model="openForm.pace_requirement" class="rc-form-input" placeholder="5:00-6:00" />
            </view>
          </view>

          <view class="rc-form-group">
            <text class="rc-form-label">活动说明 / 注意事项</text>
            <textarea
              v-model="openForm.rules"
              class="rc-form-textarea"
              placeholder="补给提醒、分组带跑或跑后拉伸说明"
            />
          </view>

          <view class="rc-checkbox-row" @tap="openForm.publish_to_plaza = !openForm.publish_to_plaza">
            <view class="rc-checkbox" :class="{ checked: openForm.publish_to_plaza }">
              <text v-if="openForm.publish_to_plaza">✓</text>
            </view>
            <view class="rc-checkbox-text">
              <text class="rc-checkbox-title">同时公开到同城约跑广场</text>
              <text class="rc-checkbox-desc">开启后同城跑友可在开放广场发现并报名；不勾选则仅通过分享链接报名</text>
            </view>
          </view>
        </scroll-view>

        <view class="rc-drawer-footer">
          <button class="rc-btn-secondary" @tap="showOpenRunModal = false">取消</button>
          <button
            class="rc-btn-primary rc-flex1"
            :disabled="submittingOpenRun"
            @tap="submitCreateOpenRun"
          >
            {{ submittingOpenRun ? '发布中...' : '发布开放约跑' }}
          </button>
        </view>
      </view>
    </view>

    <!-- Modal: Official Race Registration Guide & QR -->
    <view v-if="showRegModal && regTarget" class="rc-modal-mask" @tap="showRegModal = false">
      <view class="rc-modal-card" @tap.stop>
        <view class="rc-drawer-header">
          <view>
            <text class="rc-drawer-title">官方报名入口与指引</text>
            <text class="rc-drawer-sub">{{ regTarget.race_name || regTarget.name }}</text>
          </view>
          <text class="rc-modal-close" @tap="showRegModal = false">✕</text>
        </view>

        <scroll-view scroll-y class="rc-modal-scroll">
          <view class="rc-reg-warn-box">
            <text class="rc-reg-warn-title">⚠️ 重要提醒：加入约跑团并不等同于官方报名！</text>
            <text class="rc-reg-warn-desc">
              {{ regTarget.registration_notice || '加入赛事参加者团或约跑仅用于跑友集结与组队交流，请务必前往官方报名通道完成正式报名与缴费。' }}
            </text>
          </view>

          <view v-if="regTarget.registration_guide" class="rc-reg-guide-box">
            <text class="rc-form-label">官方报名流程</text>
            <text class="rc-reg-guide-txt" selectable>{{ regTarget.registration_guide }}</text>
          </view>

          <view v-if="regTarget.registration_qr_url" class="rc-reg-qr-card">
            <image
              class="rc-reg-qr-img"
              :src="resolveMediaUrl(regTarget.registration_qr_url)"
              mode="widthFix"
              :show-menu-by-longpress="true"
              @tap="previewRegImage(regTarget.registration_qr_url)"
            />
            <text class="rc-reg-qr-title">📱 微信长按识别进入官方报名小程序</text>
            <text class="rc-reg-qr-sub">若长按无响应可点击放大图片后再长按识别</text>
          </view>

          <view v-if="regTarget.registration_pay_qr_url" class="rc-reg-qr-card">
            <image
              class="rc-reg-qr-img"
              :src="resolveMediaUrl(regTarget.registration_pay_qr_url)"
              mode="widthFix"
              :show-menu-by-longpress="true"
              @tap="previewRegImage(regTarget.registration_pay_qr_url)"
            />
            <text class="rc-reg-qr-title">💳 官方报名费收款码</text>
            <text class="rc-reg-qr-sub">支付时请备注：队伍名称 + 姓名 + 手机号</text>
          </view>
        </scroll-view>

        <view class="rc-drawer-footer">
          <button
            v-if="regTarget.official_url"
            class="rc-btn-primary rc-flex1"
            @tap="copyRegUrl(regTarget.official_url)"
          >
            🔗 复制官方报名/PDF链接
          </button>
          <button class="rc-btn-secondary" @tap="showRegModal = false">我已知晓</button>
        </view>
      </view>
    </view>

    <!-- Reusable Map Pin Picker Modal -->
    <MapPinPickerModal
      :visible="showMapPicker"
      :initial-keyword="openForm.location"
      :initial-address="openForm.location_detail"
      :initial-lat="openForm.latitude"
      :initial-lng="openForm.longitude"
      @close="showMapPicker = false"
      @confirm="onMapPinConfirm"
    />
  </view>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import { onLoad, onShow, onPullDownRefresh, onShareAppMessage } from "@dcloudio/uni-app";
import {
  API_BASE_URL,
  request,
  getStoredUser,
  silentCheckExistingWechatUser,
  setActiveClubId,
  resolveAssetUrl,
} from "../../utils/api";
import { themeClass, currentTheme, applySystemTheme } from "../../utils/theme";
import { formatMeetTime, searchGroupRunGeocode, type GroupRunVenuePreset } from "../../utils/groupRun";
import {
  getSquadGroupOptions,
  getSquadGroupOptionItems,
  hasScheduledGroupOptions,
  groupOptionItemsByStage,
  formatShortScheduleBadge,
  getSquadGroupLabel,
  getSquadGroupPlaceholder,
} from "../../utils/raceGroupOptions";
import RgmIcon from "../../components/RgmIcon.vue";
import MapPinPickerModal from "../../components/MapPinPickerModal.vue";

type TabKey = "squads" | "calendar" | "open";

const activeTab = ref<TabKey>("squads");
const user = ref<any>(getStoredUser());

const categoryOptions = [
  { label: "全部", value: "" },
  { label: "全马", value: "marathon" },
  { label: "半马", value: "half_marathon" },
  { label: "10K", value: "10k" },
  { label: "越野赛", value: "trail" },
  { label: "接力赛", value: "relay" },
];

const regionOptions = [
  { label: "全部地区", value: "" },
  { label: "🇨🇳 中国大陆", value: "china" },
  { label: "🌏 海外", value: "overseas" },
];

const activeJoinGroupOptions = computed(() => getSquadGroupOptions(selectedSquad.value));
const activeJoinGroupItems = computed(() => getSquadGroupOptionItems(selectedSquad.value));
const activeJoinHasSchedule = computed(() => hasScheduledGroupOptions(activeJoinGroupItems.value));
const activeJoinStageGroups = computed(() => groupOptionItemsByStage(activeJoinGroupItems.value));
const activeJoinGroupLabel = computed(() => getSquadGroupLabel(selectedSquad.value));
const activeJoinGroupPlaceholder = computed(() => getSquadGroupPlaceholder(selectedSquad.value));

// Squads state
const squads = ref<any[]>([]);
const loadingSquads = ref(false);
const squadSearch = ref("");
const squadCategory = ref("");

// Calendar state
const calendarRaces = ref<any[]>([]);
const loadingCalendar = ref(false);
const calSearch = ref("");
const calCategory = ref("");
const calRegion = ref("");
const myRacePlans = ref<any[]>([]);
const addingPlanId = ref("");

// Open runs state
const openRuns = ref<any[]>([]);
const loadingOpenRuns = ref(false);
const openSearch = ref("");
const openCity = ref("");

// Join Squad Drawer state
const showJoinDrawer = ref(false);
const selectedSquad = ref<any>(null);
const joinPaceGroup = ref("4:00-4:30");
const joinTargetTime = ref("");
const joinSyncRacePlan = ref(true);
const submittingJoin = ref(false);

// Official Registration Info Modal state
const showRegModal = ref(false);
const regTarget = ref<any>(null);

function resolveMediaUrl(url?: string): string {
  const clean = String(url || "").trim();
  if (!clean) return "";
  return clean.startsWith("http") ? clean : `${API_BASE_URL}${clean.startsWith("/") ? "" : "/"}${clean}`;
}

function hasOfficialRegInfo(item: any): boolean {
  if (!item) return false;
  return Boolean(
    item.official_url ||
      item.registration_guide ||
      item.registration_qr_url ||
      item.registration_pay_qr_url
  );
}

function openRegModal(item: any) {
  if (!item) return;
  regTarget.value = item;
  showRegModal.value = true;
}

function previewRegImage(url?: string) {
  const full = resolveMediaUrl(url);
  if (!full) return;
  uni.previewImage({ urls: [full], current: full });
}

function copyRegUrl(url?: string) {
  const clean = String(url || "").trim();
  if (!clean) return;
  uni.setClipboardData({
    data: clean,
    success: () => uni.showToast({ title: "已复制官方链接，可到浏览器打开", icon: "none" }),
  });
}

// Request Race Modal state
const showRequestModal = ref(false);
const submittingRequest = ref(false);
const reqForm = ref({
  race_name: "",
  race_date: "",
  race_start_time: "07:30",
  race_city: "",
  race_category: "marathon",
  race_distance_km: "42.195",
  description: "",
});

// Create Open Run Modal state
const showOpenRunModal = ref(false);
const submittingOpenRun = ref(false);
const showMapPicker = ref(false);
const openForm = ref({
  title: "",
  date: defaultNextWeekendDate(),
  time: "07:00",
  location: "",
  location_detail: "",
  latitude: null as number | null,
  longitude: null as number | null,
  target_km: "12",
  pace_requirement: "5:00-6:00",
  rules: "",
  publish_to_plaza: false,
});

function defaultNextWeekendDate(): string {
  const now = new Date();
  const delta = (6 - now.getDay() + 7) % 7 || 7;
  const target = new Date(now.getTime() + delta * 86400 * 1000);
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, "0");
  const d = String(target.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getUid(): string {
  const u = getStoredUser();
  if (u?.id) user.value = u;
  return u?.id || "";
}

async function ensureUser(): Promise<string> {
  const existing = getUid();
  if (existing && existing !== "runner_001") return existing;
  try {
    const u = await silentCheckExistingWechatUser();
    if (u?.id) {
      user.value = u;
      return u.id;
    }
  } catch {}
  uni.showToast({ title: "请先凭团长/教练邀请登录", icon: "none" });
  return "";
}

function formatCategoryLabel(cat?: string): string {
  if (cat === "marathon") return "全马";
  if (cat === "half_marathon") return "半马";
  if (cat === "10k") return "10K";
  if (cat === "trail") return "越野赛";
  if (cat === "relay") return "接力赛";
  return cat || "路跑";
}

function mapCategoryToPlanType(cat?: string): string {
  if (cat === "half_marathon") return "半马";
  if (cat === "10k") return "10公里";
  if (cat === "trail") return "越野跑";
  if (cat === "relay") return "人车接力赛";
  return "全马";
}

function formatSquadCountdown(sq: any): string {
  if (!sq) return "";
  if (sq.phase === "post_race") {
    const left = typeof sq.days_until_close === "number" ? sq.days_until_close : 7;
    return `🏆 战报期 · 剩${Math.max(1, left)}天关闭`;
  }
  if (typeof sq.days_until_start === "number") {
    if (sq.days_until_start === 0) return "🔥 今日开赛";
    if (sq.days_until_start > 0) return `⏳ 距开赛 ${sq.days_until_start}天`;
  }
  return "🏁 备战集结中";
}

const filteredSquads = computed(() => {
  const q = squadSearch.value.trim().toLowerCase();
  return squads.value.filter((sq) => {
    if (squadCategory.value && sq.race_category !== squadCategory.value) return false;
    if (!q) return true;
    return (
      String(sq.race_name || sq.name || "").toLowerCase().includes(q) ||
      String(sq.city || "").toLowerCase().includes(q) ||
      String(sq.race_location || "").toLowerCase().includes(q)
    );
  });
});

const groupedCalendarMonths = computed(() => {
  const q = calSearch.value.trim().toLowerCase();
  const filtered = calendarRaces.value.filter((r) => {
    if (!q) return true;
    return (
      String(r.race_name || "").toLowerCase().includes(q) ||
      String(r.race_name_en || "").toLowerCase().includes(q) ||
      String(r.city || "").toLowerCase().includes(q) ||
      String(r.country || "").toLowerCase().includes(q)
    );
  });
  const map = new Map<string, { monthKey: string; monthLabel: string; items: any[] }>();
  for (const r of filtered) {
    const ym = String(r.race_date || "").slice(0, 7) || "待定";
    if (!map.has(ym)) {
      const parts = ym.split("-");
      const label = parts.length === 2 ? `${parts[0]}年${Number(parts[1])}月` : "待定月份";
      map.set(ym, { monthKey: ym, monthLabel: label, items: [] });
    }
    map.get(ym)!.items.push(r);
  }
  return Array.from(map.values());
});

const filteredOpenRuns = computed(() => {
  const q = openSearch.value.trim().toLowerCase();
  const c = openCity.value.trim().toLowerCase();
  return openRuns.value.filter((r) => {
    if (c && !String(r.location || "").toLowerCase().includes(c) && !String(r.title || "").toLowerCase().includes(c)) {
      return false;
    }
    if (!q) return true;
    return (
      String(r.title || "").toLowerCase().includes(q) ||
      String(r.location || "").toLowerCase().includes(q) ||
      String(r.club_name || "").toLowerCase().includes(q)
    );
  });
});

async function loadSquads() {
  loadingSquads.value = true;
  try {
    const uid = getUid();
    const qs: string[] = ["status=active"];
    if (uid) qs.push(`user_id=${encodeURIComponent(uid)}`);
    if (squadCategory.value) qs.push(`category=${encodeURIComponent(squadCategory.value)}`);
    if (squadSearch.value.trim()) qs.push(`search=${encodeURIComponent(squadSearch.value.trim())}`);
    const res: any = await request(`/api/races/squads?${qs.join("&")}`);
    squads.value = Array.isArray(res?.squads) ? res.squads : [];
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载赛事团失败", icon: "none" });
  } finally {
    loadingSquads.value = false;
  }
}

async function loadMyRacePlans() {
  const uid = getUid();
  if (!uid || uid === "runner_001") return;
  try {
    const res: any = await request(`/api/profile/${encodeURIComponent(uid)}/races`);
    myRacePlans.value = Array.isArray(res?.races) ? res.races : [];
  } catch {}
}

async function loadCalendar() {
  loadingCalendar.value = true;
  try {
    const qs: string[] = ["status=active", "limit=100"];
    if (calRegion.value) qs.push(`region=${encodeURIComponent(calRegion.value)}`);
    if (calCategory.value) qs.push(`category=${encodeURIComponent(calCategory.value)}`);
    if (calSearch.value.trim()) qs.push(`search=${encodeURIComponent(calSearch.value.trim())}`);
    const res: any = await request(`/api/races/calendar?${qs.join("&")}`);
    calendarRaces.value = Array.isArray(res?.races) ? res.races : [];
    loadMyRacePlans();
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载赛事日历失败", icon: "none" });
  } finally {
    loadingCalendar.value = false;
  }
}

async function loadOpenRuns() {
  loadingOpenRuns.value = true;
  try {
    const uid = getUid();
    const qs: string[] = [];
    if (uid) qs.push(`user_id=${encodeURIComponent(uid)}`);
    if (openCity.value.trim()) qs.push(`city=${encodeURIComponent(openCity.value.trim())}`);
    if (openSearch.value.trim()) qs.push(`search=${encodeURIComponent(openSearch.value.trim())}`);
    const suffix = qs.length ? `?${qs.join("&")}` : "";
    const res: any = await request(`/api/races/open-runs${suffix}`);
    openRuns.value = Array.isArray(res?.open_runs) ? res.open_runs : [];
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加载开放约跑失败", icon: "none" });
  } finally {
    loadingOpenRuns.value = false;
  }
}

function switchTab(tab: TabKey) {
  activeTab.value = tab;
  if (tab === "squads") loadSquads();
  else if (tab === "calendar") loadCalendar();
  else if (tab === "open") loadOpenRuns();
}

function enterJoinedSquad(sq: any) {
  if (!sq?.id) return;
  setActiveClubId(sq.id);
  uni.switchTab({ url: "/pages/team/team" });
}

function openSquadPrimaryEvent(sq: any) {
  if (!sq?.id || !sq?.primary_event_id) return;
  const stage = sq.phase === "post_race" ? "post" : "pre";
  uni.navigateTo({
    url: `/pages/group-run/group-run?club_id=${encodeURIComponent(sq.id)}&event_id=${encodeURIComponent(sq.primary_event_id)}&stage=${stage}`,
  });
}

async function openJoinSquadDrawer(sq: any) {
  if (sq?.is_member) {
    enterJoinedSquad(sq);
    return;
  }
  const uid = await ensureUser();
  if (!uid) return;
  const opts = getSquadGroupOptions(sq);
  selectedSquad.value = sq;
  joinPaceGroup.value = opts[0] || "🏃 完赛集结组";
  joinTargetTime.value = "";
  joinSyncRacePlan.value = true;
  showJoinDrawer.value = true;
}

async function confirmJoinSquad() {
  if (!selectedSquad.value?.id || submittingJoin.value) return;
  const uid = await ensureUser();
  if (!uid) return;
  submittingJoin.value = true;
  try {
    const res: any = await request(
      `/api/races/squads/${encodeURIComponent(selectedSquad.value.id)}/join`,
      "POST",
      {
        user_id: uid,
        pace_group: joinPaceGroup.value,
        target_time: joinTargetTime.value.trim(),
        sync_race_plan: joinSyncRacePlan.value,
      }
    );
    const joinedSquad = { ...selectedSquad.value, ...(res || {}) };
    showJoinDrawer.value = false;
    const joinedId = joinedSquad.id;
    await Promise.all([loadSquads(), loadMyRacePlans()]);
    setActiveClubId(joinedId);
    const hasReg = hasOfficialRegInfo(joinedSquad);
    uni.showModal({
      title: "已加入赛事团 ⚠️ 报名提醒",
      content:
        "加入本赛事约跑团仅用于跑友集结、配速分组与交流，并不等同于完成官方赛事报名！请务必前往官方报名链接或官方小程序完成正式报名与缴费。",
      confirmText: hasReg ? "查看报名" : "我知道了",
      cancelText: "稍后查看",
      showCancel: hasReg,
      success: (mRes) => {
        if (mRes.confirm && hasReg) {
          openRegModal(joinedSquad);
        }
      },
    });
  } catch (e: any) {
    uni.showToast({ title: e?.message || "加入失败，请稍后重试", icon: "none" });
  } finally {
    submittingJoin.value = false;
  }
}

function isRaceInMyPlans(race: any): boolean {
  const name = String(race?.race_name || "").trim();
  const date = String(race?.race_date || "").trim();
  return myRacePlans.value.some((p) => {
    if (p?.race_info?.calendar_race_id && p.race_info.calendar_race_id === race?.id) return true;
    return String(p?.name || "").trim() === name && String(p?.race_date || "").trim() === date;
  });
}

async function handleAddRacePlan(race: any) {
  if (isRaceInMyPlans(race)) {
    uni.showToast({ title: "已在你的参赛日历中", icon: "none" });
    return;
  }
  const uid = await ensureUser();
  if (!uid) return;
  addingPlanId.value = race.id;
  try {
    const res: any = await request(
      `/api/profile/${encodeURIComponent(uid)}/races`,
      "POST",
      {
        name: race.race_name,
        race_type: mapCategoryToPlanType(race.race_category),
        race_date: race.race_date,
        target_time: "",
        priority: 1,
        race_info: {
          calendar_race_id: race.id,
          race_distance_km: race.distance_km || 0,
          elevation_gain_m: race.elevation_gain_m || 0,
          location: [race.country, race.city, race.location].filter(Boolean).join(" · "),
          race_level: race.race_level || "",
        },
        status: "upcoming",
      }
    );
    if (Array.isArray(res?.races)) myRacePlans.value = res.races;
    else await loadMyRacePlans();
    uni.showToast({ title: "已同步到我的参赛日历", icon: "success" });
  } catch (e: any) {
    uni.showToast({ title: e?.message || "添加参赛日历失败", icon: "none" });
  } finally {
    addingPlanId.value = "";
  }
}

async function handleCalendarSquadAction(race: any) {
  if (!race?.linked_club_id) return;
  const uid = getUid();
  // Check if squad already loaded & joined
  let targetSq = squads.value.find((s) => s.id === race.linked_club_id);
  if (!targetSq) {
    try {
      const res: any = await request(
        `/api/races/squads/${encodeURIComponent(race.linked_club_id)}${uid ? `?user_id=${encodeURIComponent(uid)}` : ""}`
      );
      targetSq = res?.squad;
    } catch {}
  }
  if (targetSq?.is_member) {
    enterJoinedSquad(targetSq);
  } else if (targetSq) {
    openJoinSquadDrawer(targetSq);
  } else {
    setActiveClubId(race.linked_club_id);
    uni.switchTab({ url: "/pages/team/team" });
  }
}

function openRequestRaceModal() {
  reqForm.value = {
    race_name: "",
    race_date: defaultNextWeekendDate(),
    race_start_time: "07:30",
    race_city: "",
    race_category: "marathon",
    race_distance_km: "42.195",
    description: "",
  };
  showRequestModal.value = true;
}

async function submitRaceRequest() {
  if (!reqForm.value.race_name.trim() || !reqForm.value.race_date.trim()) {
    uni.showToast({ title: "请填写赛事名称与比赛日期", icon: "none" });
    return;
  }
  const uid = await ensureUser();
  if (!uid) return;
  submittingRequest.value = true;
  try {
    await request("/api/races/requests", "POST", {
      requester_uid: uid,
      user_id: uid,
      race_name: reqForm.value.race_name.trim(),
      race_date: reqForm.value.race_date.trim(),
      race_start_time: reqForm.value.race_start_time.trim(),
      race_city: reqForm.value.race_city.trim(),
      race_category: reqForm.value.race_category,
      race_distance_km: Number(reqForm.value.race_distance_km || 0) || undefined,
      description: reqForm.value.description.trim(),
    });
    showRequestModal.value = false;
    uni.showToast({ title: "已提交赛事提报审核", icon: "success" });
  } catch (e: any) {
    uni.showToast({ title: e?.message || "提报失败", icon: "none" });
  } finally {
    submittingRequest.value = false;
  }
}

function openPublicRunDetail(run: any) {
  if (!run?.id) return;
  const cid = run.club_id || "__open_standalone__";
  uni.navigateTo({
    url: `/pages/group-run/group-run?club_id=${encodeURIComponent(cid)}&event_id=${encodeURIComponent(run.id)}&open=1`,
  });
}

async function openCreateOpenRunModal() {
  const uid = await ensureUser();
  if (!uid) return;
  openForm.value = {
    title: "",
    date: defaultNextWeekendDate(),
    time: "07:00",
    location: "",
    location_detail: "",
    latitude: null,
    longitude: null,
    target_km: "12",
    pace_requirement: "5:00-6:00",
    rules: "",
    publish_to_plaza: false,
  };
  showOpenRunModal.value = true;
}

async function searchGeocodeForOpenRun() {
  const kw = openForm.value.location.trim();
  if (!kw) {
    uni.showToast({ title: "请先输入地标关键词", icon: "none" });
    return;
  }
  const results = await searchGroupRunGeocode(kw);
  if (!results.length) {
    uni.showToast({ title: "未匹配到精确坐标，可点击地图选点", icon: "none" });
    return;
  }
  const top = results[0];
  openForm.value.location = top.name || kw;
  if (!openForm.value.location_detail && top.address) {
    openForm.value.location_detail = top.address;
  }
  openForm.value.latitude = top.latitude;
  openForm.value.longitude = top.longitude;
  uni.showToast({ title: `已匹配：${top.name}`, icon: "none" });
}

function openMapPicker() {
  showMapPicker.value = true;
}

function onMapPinConfirm(preset: GroupRunVenuePreset) {
  if (preset.name) openForm.value.location = preset.name;
  if (preset.address) openForm.value.location_detail = preset.address;
  openForm.value.latitude = preset.latitude;
  openForm.value.longitude = preset.longitude;
  showMapPicker.value = false;
}

async function submitCreateOpenRun() {
  if (!openForm.value.title.trim()) {
    uni.showToast({ title: "请填写约跑标题", icon: "none" });
    return;
  }
  if (!openForm.value.date || !openForm.value.time) {
    uni.showToast({ title: "请选择日期与集合时间", icon: "none" });
    return;
  }
  const uid = await ensureUser();
  if (!uid) return;
  submittingOpenRun.value = true;
  try {
    const meetTime = `${openForm.value.date} ${openForm.value.time}:00`;
    const res: any = await request("/api/races/open-runs", "POST", {
      creator_uid: uid,
      user_id: uid,
      title: openForm.value.title.trim(),
      start_date: openForm.value.date,
      start_time: openForm.value.time,
      meet_time: meetTime,
      location: openForm.value.location.trim(),
      location_detail: openForm.value.location_detail.trim(),
      latitude: openForm.value.latitude,
      longitude: openForm.value.longitude,
      target_km: Number(openForm.value.target_km || 0) || undefined,
      pace_requirement: openForm.value.pace_requirement.trim(),
      rules: openForm.value.rules.trim(),
      publish_to_plaza: openForm.value.publish_to_plaza,
      visibility_mode: "public",
    });
    showOpenRunModal.value = false;
    uni.showToast({ title: "开放约跑发布成功", icon: "success" });
    await loadOpenRuns();
    if (res?.open_run?.id) {
      openPublicRunDetail(res.open_run);
    }
  } catch (e: any) {
    uni.showToast({ title: e?.message || "发布失败", icon: "none" });
  } finally {
    submittingOpenRun.value = false;
  }
}

onLoad((opts: any) => {
  const t = String(opts?.tab || "").trim();
  if (t === "calendar" || t === "races") activeTab.value = "calendar";
  else if (t === "open") activeTab.value = "open";
  else activeTab.value = "squads";

  switchTab(activeTab.value);
  if (opts?.compose === "1" && activeTab.value === "open") {
    setTimeout(() => {
      openCreateOpenRunModal();
    }, 250);
  }
});

onShow(() => {
  applySystemTheme(currentTheme.value);
  getUid();
});

onPullDownRefresh(async () => {
  if (activeTab.value === "squads") await loadSquads();
  else if (activeTab.value === "calendar") await loadCalendar();
  else await loadOpenRuns();
  uni.stopPullDownRefresh();
});

onShareAppMessage(() => {
  const tabTitle =
    activeTab.value === "open"
      ? "🌐 全平台开放约跑广场 · 不限跑团一键报名"
      : activeTab.value === "calendar"
        ? "🗓️ 全球马拉松与越野赛日历 · 一键同步参赛计划"
        : "🏁 热门赛事参加者团 · 不限所在地 · 赛后1周关闭";
  return {
    title: tabTitle,
    path: `/pages/race-calendar/race-calendar?tab=${activeTab.value}`,
  };
});
</script>

<style scoped>
.rc-page {
  min-height: 100vh;
  background: var(--rgm-bg);
  color: var(--rgm-text);
  padding-bottom: 64rpx;
}

.rc-top-sticky {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--rgm-bg);
  padding: 20rpx 24rpx 14rpx;
  border-bottom: 1rpx solid var(--rgm-line);
}

.rc-body {
  padding: 20rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.rc-hero-banner {
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  border-radius: 22rpx;
  padding: 22rpx 24rpx;
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.rc-hero-badge-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12rpx;
}

.rc-pill-accent {
  font-size: 24rpx;
  font-weight: 700;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
}

.rc-pill-open {
  font-size: 24rpx;
  font-weight: 700;
  color: var(--rgm-blue);
  background: var(--rgm-tint);
  padding: 6rpx 16rpx;
  border-radius: 999rpx;
}

.rc-pill-subtle {
  font-size: 22rpx;
  color: var(--rgm-text-2);
}

.rc-hero-desc {
  font-size: 24rpx;
  line-height: 1.5;
  color: var(--rgm-text-2);
}

.rc-filter-box {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.rc-search-top-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.rc-flex1 {
  flex: 1;
}

.rc-search-wrap {
  display: flex;
  align-items: center;
  gap: 12rpx;
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  border-radius: 16rpx;
  padding: 14rpx 18rpx;
}

.rc-search-input {
  flex: 1;
  font-size: 26rpx;
  color: var(--rgm-text);
  height: 40rpx;
}

.rc-clear-btn {
  font-size: 24rpx;
  color: var(--rgm-text-3);
  padding: 4rpx 8rpx;
}

.rc-btn-compact-accent {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  font-size: 24rpx;
  font-weight: 700;
  padding: 0 22rpx;
  height: 68rpx;
  line-height: 68rpx;
  border-radius: 16rpx;
  border: none;
  white-space: nowrap;
}

.rc-chips-scroll {
  width: 100%;
  white-space: nowrap;
}

.rc-chips-row {
  display: inline-flex;
  gap: 12rpx;
}

.rc-chip {
  padding: 10rpx 22rpx;
  border-radius: 999rpx;
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.rc-chip.active {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  border-color: var(--rgm-brand);
  font-weight: 700;
}

.rc-region-row {
  display: flex;
  gap: 12rpx;
}

.rc-region-pill {
  padding: 8rpx 20rpx;
  border-radius: 12rpx;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.rc-region-pill.active {
  border-color: var(--rgm-brand);
  color: var(--rgm-brand);
  font-weight: 600;
}

.rc-city-filter-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  background: var(--rgm-card);
  border: 1rpx solid var(--rgm-line);
  border-radius: 14rpx;
  padding: 10rpx 16rpx;
}

.rc-city-label {
  font-size: 24rpx;
  color: var(--rgm-text-2);
  white-space: nowrap;
}

.rc-city-input {
  flex: 1;
  font-size: 24rpx;
  color: var(--rgm-text);
}

.rc-btn-tiny {
  font-size: 22rpx;
  padding: 0 18rpx;
  height: 48rpx;
  line-height: 48rpx;
  border-radius: 10rpx;
  background: var(--rgm-tint);
  color: var(--rgm-brand);
  border: 1rpx solid var(--rgm-line);
}

.rc-loading {
  text-align: center;
  padding: 80rpx 0;
  color: var(--rgm-text-3);
  font-size: 26rpx;
}

.rc-empty {
  padding: 64rpx 32rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  text-align: center;
}

.rc-empty-icon {
  font-size: 56rpx;
}

.rc-empty-title {
  font-size: 30rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.rc-empty-desc {
  font-size: 24rpx;
  color: var(--rgm-text-3);
  margin-bottom: 10rpx;
}

.rc-list,
.rc-month-groups {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.rc-month-section {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}

.rc-month-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8rpx 6rpx 0;
}

.rc-month-title {
  font-size: 28rpx;
  font-weight: 800;
  color: var(--rgm-text);
}

.rc-month-count {
  font-size: 22rpx;
  color: var(--rgm-text-3);
}

.rc-card {
  padding: 24rpx;
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.rc-card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10rpx;
}

.rc-squad-title-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
}

.rc-squad-logo {
  width: 72rpx;
  height: 72rpx;
  border-radius: 14rpx;
  background: #0e1528;
  border: 1rpx solid var(--rgm-border);
  padding: 4rpx;
  flex-shrink: 0;
}

.rc-tags-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8rpx;
  flex: 1;
}

.rc-tag-race {
  font-size: 20rpx;
  font-weight: 700;
  color: var(--rgm-on-brand);
  background: var(--rgm-brand);
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
}

.rc-tag-rule {
  font-size: 20rpx;
  color: var(--rgm-text-2);
  background: var(--rgm-card-2);
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
}

.rc-tag-open {
  font-size: 20rpx;
  font-weight: 700;
  color: var(--rgm-blue);
  background: var(--rgm-tint);
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
}

.rc-tag-host {
  font-size: 20rpx;
  color: var(--rgm-text-2);
  background: var(--rgm-card-2);
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
}

.rc-countdown-badge {
  font-size: 22rpx;
  font-weight: 700;
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
  white-space: nowrap;
}

.rc-countdown-badge.is-upcoming {
  background: var(--rgm-green-dim);
  color: var(--rgm-green);
}

.rc-countdown-badge.is-post {
  background: var(--rgm-tint);
  color: var(--rgm-amber);
}

.rc-cat-pill {
  font-size: 20rpx;
  font-weight: 700;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
}

.rc-level-pill {
  font-size: 20rpx;
  color: var(--rgm-amber);
  background: var(--rgm-card-2);
  padding: 4rpx 10rpx;
  border-radius: 8rpx;
}

.rc-region-tag {
  font-size: 20rpx;
  color: var(--rgm-text-3);
}

.rc-date-chip {
  font-size: 22rpx;
  font-weight: 600;
  color: var(--rgm-text-2);
  white-space: nowrap;
}

.rc-joined-pill {
  font-size: 22rpx;
  font-weight: 700;
  color: var(--rgm-green);
  background: var(--rgm-green-dim);
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
}

.rc-open-pill {
  font-size: 22rpx;
  color: var(--rgm-text-2);
  background: var(--rgm-card-2);
  padding: 4rpx 12rpx;
  border-radius: 999rpx;
}

.rc-card-title {
  font-size: 32rpx;
  font-weight: 800;
  color: var(--rgm-text);
  line-height: 1.35;
}

.rc-card-subtitle {
  font-size: 22rpx;
  color: var(--rgm-text-3);
}

.rc-meta-row,
.rc-submeta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16rpx;
}

.rc-meta-item {
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.rc-meta-sub {
  font-size: 22rpx;
  color: var(--rgm-text-3);
}

.rc-dist-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
}

.rc-dist-chip {
  font-size: 20rpx;
  color: var(--rgm-text-2);
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  padding: 4rpx 12rpx;
  border-radius: 8rpx;
}

.rc-squad-state-row {
  padding-top: 4rpx;
}

.rc-squad-open-badge {
  display: inline-block;
  font-size: 22rpx;
  color: var(--rgm-green);
  background: var(--rgm-green-dim);
  padding: 6rpx 14rpx;
  border-radius: 10rpx;
}

.rc-squad-wait-badge {
  display: inline-block;
  font-size: 22rpx;
  color: var(--rgm-text-3);
  background: var(--rgm-card-2);
  padding: 6rpx 14rpx;
  border-radius: 10rpx;
}

.rc-card-actions {
  display: flex;
  gap: 12rpx;
  padding-top: 6rpx;
}

.rc-btn-primary {
  flex: 1;
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  font-size: 26rpx;
  font-weight: 700;
  height: 74rpx;
  line-height: 74rpx;
  border-radius: 14rpx;
  border: none;
}

.rc-btn-secondary {
  flex: 1;
  background: var(--rgm-card-2);
  color: var(--rgm-text);
  font-size: 25rpx;
  font-weight: 600;
  height: 74rpx;
  line-height: 74rpx;
  border-radius: 14rpx;
  border: 1rpx solid var(--rgm-line);
}

.rc-btn-secondary.is-done {
  color: var(--rgm-green);
  border-color: var(--rgm-green);
}

.rc-btn-outline {
  background: transparent;
  color: var(--rgm-brand);
  border: 1rpx solid var(--rgm-brand);
  font-size: 26rpx;
  font-weight: 600;
  height: 72rpx;
  line-height: 72rpx;
  padding: 0 32rpx;
  border-radius: 14rpx;
}

/* Modals & Drawers */
.rc-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(0, 0, 0, 0.65);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.rc-drawer,
.rc-modal-card {
  width: 100%;
  background: var(--rgm-card);
  border-top: 1rpx solid var(--rgm-line);
  border-radius: 28rpx 28rpx 0 0;
  padding: 20rpx 28rpx calc(28rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  max-height: 88vh;
  overflow: hidden;
}

.rc-drawer-handle {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: var(--rgm-line);
  margin: 0 auto 4rpx;
  flex-shrink: 0;
}

.rc-drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12rpx;
  flex-shrink: 0;
}

.rc-drawer-scroll {
  flex: 1;
  min-height: 0;
  max-height: 58vh;
}

.rc-drawer-scroll-inner {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
  padding-bottom: 12rpx;
}

.rc-drawer-title {
  display: block;
  font-size: 32rpx;
  font-weight: 800;
  color: var(--rgm-text);
}

.rc-drawer-sub {
  display: block;
  font-size: 23rpx;
  color: var(--rgm-text-3);
  margin-top: 4rpx;
}

.rc-modal-close {
  font-size: 32rpx;
  color: var(--rgm-text-3);
  padding: 4rpx 10rpx;
}

.rc-drawer-rule-box {
  font-size: 22rpx;
  color: var(--rgm-brand);
  background: var(--rgm-tint);
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
}

.rc-modal-scroll {
  max-height: 60vh;
}

.rc-form-group {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  margin-bottom: 16rpx;
}

.rc-form-row-2 {
  display: flex;
  gap: 14rpx;
}

.rc-form-label {
  font-size: 24rpx;
  font-weight: 600;
  color: var(--rgm-text-2);
}

.rc-label-action-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.rc-inline-actions {
  display: flex;
  gap: 18rpx;
}

.rc-link-action {
  font-size: 23rpx;
  font-weight: 600;
  color: var(--rgm-brand);
}

.rc-form-input {
  width: 100%;
  height: 76rpx;
  line-height: 76rpx;
  box-sizing: border-box;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  border-radius: 12rpx;
  padding: 0 20rpx;
  font-size: 26rpx;
  color: var(--rgm-text);
  flex-shrink: 0;
}

.rc-form-textarea {
  width: 100%;
  min-height: 120rpx;
  box-sizing: border-box;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  border-radius: 12rpx;
  padding: 14rpx 18rpx;
  font-size: 25rpx;
  color: var(--rgm-text);
}

.rc-coord-hint {
  font-size: 22rpx;
  color: var(--rgm-green);
}

.rc-pace-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
}

.rc-pace-chip {
  padding: 10rpx 20rpx;
  border-radius: 12rpx;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  font-size: 24rpx;
  color: var(--rgm-text-2);
}

.rc-pace-chip.active {
  background: var(--rgm-brand);
  color: var(--rgm-on-brand);
  border-color: var(--rgm-brand);
  font-weight: 700;
}

.rc-stage-wrap {
  width: 100%;
}

.rc-stage-block {
  margin-bottom: 16rpx;
}

.rc-stage-title {
  display: block;
  font-size: 22rpx;
  font-weight: 800;
  color: var(--rgm-brand);
  margin-bottom: 10rpx;
}

.rc-stage-list {
  display: flex;
  flex-direction: column;
  gap: 10rpx;
}

.rc-stage-item {
  padding: 16rpx 18rpx;
  border-radius: 16rpx;
  background: var(--rgm-card-2);
  border: 1.5rpx solid var(--rgm-line);
}

.rc-stage-item.active {
  background: var(--rgm-brand-tint, rgba(252, 76, 2, 0.14));
  border-color: var(--rgm-brand);
}

.rc-stage-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.rc-stage-item-title {
  font-size: 24rpx;
  font-weight: 800;
  color: var(--rgm-text);
}

.rc-stage-item-check {
  font-size: 22rpx;
  font-weight: 900;
  color: var(--rgm-brand);
}

.rc-stage-item-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 20rpx;
  color: var(--rgm-text-3);
}

.rc-checkbox-row {
  display: flex;
  align-items: flex-start;
  gap: 14rpx;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  border-radius: 14rpx;
  padding: 16rpx 18rpx;
}

.rc-checkbox {
  width: 36rpx;
  height: 36rpx;
  border-radius: 8rpx;
  border: 2rpx solid var(--rgm-text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 24rpx;
  font-weight: 800;
  color: var(--rgm-on-brand);
  flex-shrink: 0;
  margin-top: 2rpx;
}

.rc-checkbox.checked {
  background: var(--rgm-brand);
  border-color: var(--rgm-brand);
}

.rc-checkbox-text {
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}

.rc-checkbox-title {
  font-size: 26rpx;
  font-weight: 700;
  color: var(--rgm-text);
}

.rc-checkbox-desc {
  font-size: 22rpx;
  color: var(--rgm-text-3);
}

.rc-drawer-footer {
  display: flex;
  gap: 14rpx;
  padding-top: 14rpx;
  border-top: 1rpx solid var(--rgm-line);
  flex-shrink: 0;
}

.rc-reg-notice-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
  padding: 12rpx 16rpx;
  border-radius: 12rpx;
  background: rgba(245, 158, 11, 0.12);
  border: 1rpx solid rgba(245, 158, 11, 0.35);
}

.rc-reg-notice-txt {
  font-size: 21rpx;
  font-weight: 600;
  color: #d97706;
  flex: 1;
}

.rc-reg-notice-link {
  font-size: 22rpx;
  font-weight: 700;
  color: var(--rgm-brand);
  flex-shrink: 0;
}

.rc-reg-warn-box {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: rgba(245, 158, 11, 0.14);
  border: 1rpx solid rgba(245, 158, 11, 0.4);
  margin-bottom: 16rpx;
}

.rc-reg-warn-title {
  font-size: 25rpx;
  font-weight: 800;
  color: #d97706;
}

.rc-reg-warn-desc {
  font-size: 23rpx;
  line-height: 1.5;
  color: var(--rgm-text-2);
}

.rc-reg-guide-box {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  padding: 18rpx 20rpx;
  border-radius: 14rpx;
  background: var(--rgm-card-2);
  border: 1rpx solid var(--rgm-line);
  margin-bottom: 16rpx;
}

.rc-reg-guide-txt {
  font-size: 23rpx;
  line-height: 1.6;
  color: var(--rgm-text-2);
  white-space: pre-wrap;
}

.rc-reg-qr-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  padding: 20rpx;
  border-radius: 16rpx;
  background: #ffffff;
  border: 1rpx solid var(--rgm-line);
  margin-bottom: 16rpx;
}

.rc-reg-qr-img {
  width: 320rpx;
  height: 320rpx;
  border-radius: 12rpx;
}

.rc-reg-qr-title {
  font-size: 24rpx;
  font-weight: 800;
  color: #18181b;
  text-align: center;
}

.rc-reg-qr-sub {
  font-size: 21rpx;
  color: #52525b;
  text-align: center;
}
</style>
