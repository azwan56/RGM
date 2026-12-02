<template>
  <view v-if="visible" class="cad-mask" :class="[themeClass, fontScaleClass]" @click="$emit('close')">
    <view class="cad-dialog" @click.stop>
      <view class="cad-handle"></view>
      <view class="cad-header">
        <view class="cad-head-left">
          <text class="cad-title">{{ isOrgScope ? `🏛️ ${entityName} · 统一档案与会费` : `📋 ${clubName} · 档案与会费` }}</text>
          <text class="cad-sub">{{ isOrgScope ? '大群统一治理 · 下属分跑团可另收专项费用' : '零中间抽成 · 跑团直收直管 · AES-256 加密档案' }}</text>
        </view>
        <view class="cad-close-btn" @click="$emit('close')">✕</view>
      </view>

      <!-- Segmented Tabs -->
      <view class="cad-tabs">
        <view
          v-if="isOwnerOrAdmin || isCoach"
          class="cad-tab"
          :class="{ active: tab === 'roster' }"
          @click="tab = 'roster'"
        >
          {{ isOrgScope ? `大群花名册 (${roster.length})` : `花名册 (${roster.length})` }}
        </view>
        <view
          class="cad-tab"
          :class="{ active: tab === 'my_archive' }"
          @click="tab = 'my_archive'"
        >
          {{ isOrgScope ? '大群档案' : '档案与缴费' }}
        </view>
        <view
          v-if="isOwnerOrAdmin"
          class="cad-tab"
          :class="{ active: tab === 'config' }"
          @click="tab = 'config'"
        >
          {{ isOrgScope ? '统一配置' : '收款与字段' }}
        </view>
      </view>

      <scroll-view scroll-y class="cad-scroll">
        <view class="cad-scroll-inner">
        <view v-if="loading" class="cad-empty">
          <text>正在加载档案与会费数据...</text>
        </view>

        <!-- TAB 1: MY ARCHIVE & DUES -->
        <template v-else-if="tab === 'my_archive'">
          <!-- Card A: Parent Org Unified Dues (when viewing a sub-club whose Org enabled unified dues) -->
          <view v-if="orgUnifiedDues" class="cad-card cad-dues-card">
            <view class="cad-card-head">
              <text class="cad-card-title">🏛️ 【{{ orgUnifiedDues.org_name }}】大群统一会费 · ¥{{ orgDuesCfg.amount_yuan || 0 }}</text>
              <text class="cad-status-pill" :class="myRow?.org_dues_status || 'unpaid'">
                {{ statusLabel(myRow?.org_dues_status) }}
              </text>
            </view>
            <text class="cad-muted">
              周期：{{ orgDuesCfg.period_label || '2026年度' }} · {{ orgDuesCfg.validity_mode === 'fixed_end_ym' && orgDuesCfg.valid_until_ym ? `期终年月：${orgDuesCfg.valid_until_ym} 月底 (${orgDuesCfg.valid_until_preview || ''})` : `有效期 ${orgDuesCfg.valid_days || 365} 天` }}
            </text>
            <text v-if="orgDuesCfg.description" class="cad-notice">{{ orgDuesCfg.description }}</text>

            <view v-if="orgDuesCfg.pay_qr_url || orgDuesCfg.alipay_qr_url" class="cad-qr-row">
              <view v-if="orgDuesCfg.pay_qr_url" class="cad-qr-box" @click="previewImg(resolveAssetUrl(orgDuesCfg.pay_qr_url))">
                <image :src="resolveAssetUrl(orgDuesCfg.pay_qr_url)" mode="aspectFit" class="cad-qr-img" />
                <text class="cad-qr-lbl">大群微信收款码</text>
              </view>
              <view v-if="orgDuesCfg.alipay_qr_url" class="cad-qr-box" @click="previewImg(resolveAssetUrl(orgDuesCfg.alipay_qr_url))">
                <image :src="resolveAssetUrl(orgDuesCfg.alipay_qr_url)" mode="aspectFit" class="cad-qr-img" />
                <text class="cad-qr-lbl">大群支付宝码</text>
              </view>
            </view>

            <view v-if="orgDuesCfg.bank_account_info" class="cad-bank-box" @click="copyBankInfo(orgDuesCfg.bank_account_info)">
              <text class="cad-bank-txt">🏦 {{ orgDuesCfg.bank_account_info }}</text>
              <text class="cad-copy-hint">点击复制大群账号</text>
            </view>

            <view v-if="myRow?.org_dues_status !== 'paid'" class="cad-proof-form">
              <text class="cad-section-lbl">上传大群会费付款截图凭证</text>
              <view class="cad-proof-actions">
                <button class="cad-btn-sec" @click="chooseAndUploadProof(true)">
                  {{ uploadingOrgProof ? '上传中...' : orgProofUrl ? '✅ 凭证已上传 (重传)' : '📤 选择付款截图' }}
                </button>
                <image v-if="orgProofUrl" :src="resolveAssetUrl(orgProofUrl)" mode="aspectFill" class="cad-proof-thumb" @click="previewImg(resolveAssetUrl(orgProofUrl))" />
              </view>
              <input v-model="orgPayerNote" class="cad-input" placeholder="备注姓名/手机号后4位，方便大群管理员核验" />
              <button class="cad-btn-primary" :disabled="submittingOrgProof" @click="submitProof(true)">
                {{ submittingOrgProof ? '提交中...' : '提交大群会费凭证' }}
              </button>
            </view>
            <text v-if="myRow?.org_dues_status === 'rejected' && myRow?.org_dues_record?.verify_note" class="cad-reject-tip">
              ⚠️ 驳回原因：{{ myRow.org_dues_record.verify_note }}
            </text>
          </view>

          <!-- Card B: Current Scope Dues (Org unified dues when scope==='org', OR Sub-club additional fee when scope==='club') -->
          <view v-if="duesCfg.enabled" class="cad-card cad-dues-card">
            <view class="cad-card-head">
              <text class="cad-card-title">{{ orgUnifiedDues ? `🏃 【${clubName}】本团另收费 · ` : '💳 ' }}{{ duesCfg.title || '跑团会费' }} · ¥{{ duesCfg.amount_yuan || 0 }}</text>
              <text class="cad-status-pill" :class="myRow?.dues_status || 'unpaid'">
                {{ statusLabel(myRow?.dues_status) }}
              </text>
            </view>
            <text class="cad-muted">
              周期：{{ duesCfg.period_label || '2026年度' }} · {{ duesCfg.validity_mode === 'fixed_end_ym' && duesCfg.valid_until_ym ? `期终年月：${duesCfg.valid_until_ym} 月底 (${duesCfg.valid_until_preview || ''})` : `有效期 ${duesCfg.valid_days || 365} 天` }}
            </text>
            <text v-if="duesCfg.description" class="cad-notice">{{ duesCfg.description }}</text>

            <view v-if="duesCfg.pay_qr_url || duesCfg.alipay_qr_url" class="cad-qr-row">
              <view v-if="duesCfg.pay_qr_url" class="cad-qr-box" @click="previewImg(resolveAssetUrl(duesCfg.pay_qr_url))">
                <image :src="resolveAssetUrl(duesCfg.pay_qr_url)" mode="aspectFit" class="cad-qr-img" />
                <text class="cad-qr-lbl">微信收款码 (点击放大)</text>
              </view>
              <view v-if="duesCfg.alipay_qr_url" class="cad-qr-box" @click="previewImg(resolveAssetUrl(duesCfg.alipay_qr_url))">
                <image :src="resolveAssetUrl(duesCfg.alipay_qr_url)" mode="aspectFit" class="cad-qr-img" />
                <text class="cad-qr-lbl">支付宝收款码 (点击放大)</text>
              </view>
            </view>

            <view v-if="duesCfg.bank_account_info" class="cad-bank-box" @click="copyBankInfo(duesCfg.bank_account_info)">
              <text class="cad-bank-txt">🏦 {{ duesCfg.bank_account_info }}</text>
              <text class="cad-copy-hint">点击复制账号</text>
            </view>

            <view v-if="myRow?.dues_status !== 'paid'" class="cad-proof-form">
              <text class="cad-section-lbl">上传转账/付款截图凭证</text>
              <view class="cad-proof-actions">
                <button class="cad-btn-sec" @click="chooseAndUploadProof(false)">
                  {{ uploadingProof ? '上传中...' : proofUrl ? '✅ 凭证已上传 (重传)' : '📤 选择付款截图' }}
                </button>
                <image v-if="proofUrl" :src="resolveAssetUrl(proofUrl)" mode="aspectFill" class="cad-proof-thumb" @click="previewImg(resolveAssetUrl(proofUrl))" />
              </view>
              <input v-model="payerNote" class="cad-input" :placeholder="`备注姓名/手机号后4位，方便${isOrgScope ? '大群管理员' : '团长'}核验`" />
              <button class="cad-btn-primary" :disabled="submittingProof" @click="submitProof(false)">
                {{ submittingProof ? '提交中...' : `提交缴费凭证（等待${isOrgScope ? '大群管理员' : '团长'}核验）` }}
              </button>
            </view>
            <text v-if="myRow?.dues_status === 'rejected' && myDues?.verify_note" class="cad-reject-tip">
              ⚠️ 驳回原因：{{ myDues.verify_note }}
            </text>
          </view>
          <view v-else-if="orgUnifiedDues" class="cad-card">
            <text class="cad-muted">🏃 【{{ clubName }}】暂未另收本团专项费用（按上方大群统一会费缴纳即可）。</text>
          </view>

          <view class="cad-card">
            <text class="cad-card-title">{{ isOrgScope ? '🪪 我的大群统一资料档案' : '🪪 我的入团资料档案' }}</text>
            <text v-if="orgUnifiedArchive" class="cad-notice" style="margin-bottom: 10rpx;">
              🏛️ 已启用【{{ orgUnifiedArchive.org_name }}】大群统一档案，一次填报全大群分团同步。
            </text>
            <text v-else-if="!isOrgScope && myRow?.inherited_from_org" class="cad-notice" style="margin-bottom: 10rpx;">
              🏛️ 已自动继承您在【{{ myRow.inherited_org_name }}】维护的个人资料，无需重复填写。
            </text>
            <text class="cad-muted">仅管理员按字段权限可见，敏感字段自动加密存储</text>
            <view v-for="fr in visibleFieldRules" :key="fr.field" class="cad-field">
              <text class="cad-field-lbl">{{ fr.label }} <text v-if="fr.required || fr.mode === 'required'" style="color: #ef4444;">*</text></text>

              <view v-if="fr.field === 'gender'" class="cad-pill-row">
                <view class="cad-pill" :class="{ active: myForm.gender === 'male' }" @click="myForm.gender = 'male'">男</view>
                <view class="cad-pill" :class="{ active: myForm.gender === 'female' }" @click="myForm.gender = 'female'">女</view>
              </view>

              <view v-else-if="fr.field === 'clothing_size'" class="cad-pill-row">
                <view
                  v-for="sz in (fr.options && fr.options.length ? fr.options : CLOTHING_SIZE_OPTIONS)"
                  :key="sz"
                  class="cad-pill"
                  :class="{ active: myForm.clothing_size === sz }"
                  @click="myForm.clothing_size = sz"
                >
                  {{ sz }}
                </view>
              </view>

              <picker
                v-else-if="fr.field === 'shoe_size' || (fr.type === 'select' && fr.field !== 'gender')"
                mode="selector"
                :range="fr.options && fr.options.length ? fr.options : SHOE_SIZE_OPTIONS"
                :value="Math.max(0, (fr.options && fr.options.length ? fr.options : SHOE_SIZE_OPTIONS).indexOf(String(myForm[fr.field] || '')))"
                @change="(e: any) => { const list = fr.options && fr.options.length ? fr.options : SHOE_SIZE_OPTIONS; myForm[fr.field] = list[Number(e.detail.value)] || ''; }"
              >
                <view class="cad-input cad-picker-row">
                  <text>{{ myForm[fr.field] ? (fr.field === 'shoe_size' ? myForm[fr.field] + ' 码' : myForm[fr.field]) : `点击选择${fr.label}` }}</text>
                  <text class="cad-picker-caret">▾</text>
                </view>
              </picker>

              <view v-else-if="fr.field === 'health_declaration' || fr.type === 'boolean'" class="cad-doc-box">
                <view class="cad-doc-head">
                  <text class="cad-doc-title">📄 《{{ editHealthDoc.title || '健康安全与自愿参跑免责承诺书' }}》</text>
                  <text class="cad-link" @click="showDeclarationDoc = !showDeclarationDoc">
                    {{ showDeclarationDoc ? '收起全文 ▴' : '阅读全文 ▾' }}
                  </text>
                </view>
                <scroll-view v-if="showDeclarationDoc" scroll-y class="cad-doc-scroll">
                  <text class="cad-doc-body">{{ editHealthDoc.content || defaultHealthDoc?.content || '暂未配置声明正文' }}</text>
                </scroll-view>
                <view class="cad-pill-row" style="margin-bottom: 0; margin-top: 12rpx;">
                  <view
                    class="cad-pill"
                    :class="{ active: Boolean(myForm.health_declaration) }"
                    @click="myForm.health_declaration = !myForm.health_declaration"
                  >
                    {{ myForm.health_declaration ? '✅ 已完整阅读并同意签署' : '☐ 点击确认阅读并签署承诺书' }}
                  </view>
                </view>
                <text v-if="myRow?.archive?.health_declaration_signed_at" class="cad-muted" style="margin-top: 8rpx;">
                  签署时间：{{ String(myRow.archive.health_declaration_signed_at).slice(0, 16).replace('T', ' ') }}
                </text>
              </view>

              <input
                v-else
                v-model="myForm[fr.field]"
                :type="fr.type === 'phone' ? 'number' : 'text'"
                class="cad-input"
                :placeholder="`填写${fr.label}`"
              />
            </view>
            <button class="cad-btn-primary" :disabled="savingProfile" @click="saveMyProfile">
              {{ savingProfile ? '保存中...' : '保存个人档案' }}
            </button>
          </view>
        </template>

        <!-- TAB 2: ROSTER & VERIFY (OWNER / COACH) -->
        <template v-else-if="tab === 'roster'">
          <view class="cad-kpi-row">
            <view class="cad-kpi">
              <text class="cad-kpi-num">{{ summary.total_members || 0 }}</text>
              <text class="cad-kpi-lbl">在册人数</text>
            </view>
            <view class="cad-kpi">
              <text class="cad-kpi-num" style="color: #34d399;">{{ summary.paid_count || 0 }}</text>
              <text class="cad-kpi-lbl">已缴人数</text>
            </view>
            <view class="cad-kpi">
              <text class="cad-kpi-num" style="color: #fbbf24;">{{ summary.pending_review_count || 0 }}</text>
              <text class="cad-kpi-lbl">待核验</text>
            </view>
            <view class="cad-kpi">
              <text class="cad-kpi-num" style="color: #fc4c02;">¥{{ summary.total_collected_yuan || 0 }}</text>
              <text class="cad-kpi-lbl">实收会费</text>
            </view>
          </view>

          <view class="cad-filter-row">
            <view
              v-for="opt in statusOptions"
              :key="opt.value"
              class="cad-pill"
              :class="{ active: statusFilter === opt.value }"
              @click="changeFilter(opt.value)"
            >
              {{ opt.label }}
            </view>
          </view>

          <view v-if="isOwnerOrAdmin" class="cad-owner-actions">
            <button class="cad-btn-sec" @click="remindUnpaid">🔔 一键提醒未缴费</button>
            <button class="cad-btn-sec" @click="exportCsv">📥 导出花名册 CSV</button>
          </view>

          <view v-for="m in roster" :key="m.user_id" class="cad-card cad-member-card">
            <view class="cad-mem-top">
              <view style="flex: 1; min-width: 0;">
                <text class="cad-mem-name">
                  {{ m.display_name }} <text v-if="m.archive?.real_name">({{ m.archive.real_name }})</text>
                  <text v-if="m.sub_clubs && m.sub_clubs.length" style="font-size: 22rpx; color: #fc4c02;"> · {{ m.sub_clubs.join('/') }}</text>
                </text>
                <text class="cad-muted">
                  {{ m.archive_completed ? '档案已完善' : '档案未填' }} · {{ m.archive?.phone || '未填手机' }}<text v-if="m.archive?.id_card || m.archive?.passport_number"> · {{ m.archive?.id_card ? '身份证:' + m.archive.id_card : '' }}{{ m.archive?.passport_number ? ' 护照:' + m.archive.passport_number : '' }}</text> · 紧急:{{ m.archive?.emergency_contact_name || '未填' }} {{ m.archive?.emergency_contact_phone || '' }} · {{ m.archive?.clothing_size || '-' }}/{{ m.archive?.shoe_size ? m.archive.shoe_size + '码' : '-' }}
                </text>
              </view>
              <view style="display: flex; flex-direction: column; align-items: flex-end; gap: 6rpx;">
                <text v-if="m.org_dues_status" class="cad-status-pill" :class="m.org_dues_status || 'unpaid'">
                  大群:{{ statusLabel(m.org_dues_status) }}
                </text>
                <text v-if="!orgUnifiedDues || duesCfg.enabled || m.dues_status !== 'unpaid'" class="cad-status-pill" :class="m.dues_status || 'unpaid'">
                  {{ orgUnifiedDues ? `另收:${statusLabel(m.dues_status)}` : statusLabel(m.dues_status) }}
                </text>
              </view>
            </view>

            <view v-if="m.dues_record?.proof_image_url" class="cad-proof-inline" @click="previewImg(resolveAssetUrl(m.dues_record.proof_image_url))">
              <text class="cad-link">🖼️ 查看缴费截图凭证</text>
              <text v-if="m.dues_record?.payer_note" class="cad-muted">备注: {{ m.dues_record.payer_note }}</text>
            </view>

            <view v-if="isOwnerOrAdmin" class="cad-mem-actions">
              <button v-if="m.dues_status === 'pending_review' && m.dues_record?.id" class="cad-btn-ok" @click="verifyDues(m.dues_record.id, 'approve')">
                ✓ 通过确认
              </button>
              <button v-if="m.dues_status === 'pending_review' && m.dues_record?.id" class="cad-btn-bad" @click="verifyDues(m.dues_record.id, 'reject')">
                ✕ 驳回
              </button>
              <button v-if="m.dues_status !== 'paid'" class="cad-btn-sec" @click="manualMarkPaid(m)">
                💵 线下已收标已缴
              </button>
            </view>
          </view>
        </template>

        <!-- TAB 3: CONFIG (OWNER / ORG ADMIN ONLY) -->
        <template v-else-if="tab === 'config'">
          <view v-if="isOrgScope" class="cad-card">
            <text class="cad-card-title">🏛️ 大群统一治理模式开关</text>
            <view class="cad-switch-row">
              <view style="flex: 1; padding-right: 16rpx;">
                <text class="cad-field-lbl" style="margin-bottom: 4rpx;">启用大群统一档案管理</text>
                <text class="cad-muted">下属分团共用大群字段与承诺书，一次填报全群同步</text>
              </view>
              <switch :checked="unifiedArchiveEnabled" color="#FC4C02" style="transform: scale(0.82); transform-origin: right center;" @change="(e: any) => (unifiedArchiveEnabled = Boolean(e.detail.value))" />
            </view>
            <view class="cad-switch-row" style="margin-bottom: 0; padding-bottom: 0; border-bottom: none;">
              <view style="flex: 1; padding-right: 16rpx;">
                <text class="cad-field-lbl" style="margin-bottom: 4rpx;">启用大群统一会费管理</text>
                <text class="cad-muted">全大群统一收缴会费；下属分跑团仍可另收本团专项费用</text>
              </view>
              <switch :checked="unifiedDuesEnabled" color="#FC4C02" style="transform: scale(0.82); transform-origin: right center;" @change="(e: any) => { unifiedDuesEnabled = Boolean(e.detail.value); editDues.enabled = unifiedDuesEnabled; }" />
            </view>
          </view>

          <view class="cad-card">
            <view v-if="!isOrgScope" class="cad-switch-row">
              <text class="cad-card-title" style="margin-bottom: 0;">{{ orgUnifiedDues ? '启用本团另收费用（专项收款）' : '启用跑团会费收款' }}</text>
              <switch :checked="Boolean(editDues.enabled)" color="#FC4C02" style="transform: scale(0.82); transform-origin: right center;" @change="(e: any) => (editDues.enabled = Boolean(e.detail.value))" />
            </view>
            <text v-else class="cad-card-title" style="margin-bottom: 18rpx;">💳 大群统一会费收款设置</text>

            <view class="cad-field">
              <text class="cad-field-lbl">会费标题</text>
              <input v-model="editDues.title" class="cad-input" placeholder-style="color: #71717A;" placeholder="如：2026年度跑团会费" />
            </view>

            <view class="cad-two-col">
              <view class="cad-col">
                <text class="cad-field-lbl">会费金额 (元)</text>
                <input v-model="editDues.amount_yuan" type="digit" class="cad-input" placeholder-style="color: #71717A;" placeholder="0" />
              </view>
              <view class="cad-col">
                <text class="cad-field-lbl">缴费周期名称</text>
                <input v-model="editDues.period_label" class="cad-input" placeholder-style="color: #71717A;" placeholder="2026年度" />
              </view>
            </view>

            <view class="cad-field">
              <text class="cad-field-lbl">有效期模式</text>
              <view class="cad-pill-row" style="margin-bottom: 0;">
                <view
                  class="cad-pill"
                  :class="{ active: editDues.validity_mode === 'fixed_end_ym' }"
                  @click="editDues.validity_mode = 'fixed_end_ym'; if (!editDues.valid_until_ym) editDues.valid_until_ym = `${new Date().getFullYear()}-12`;"
                >
                  指定期终年月
                </view>
                <view
                  class="cad-pill"
                  :class="{ active: editDues.validity_mode !== 'fixed_end_ym' }"
                  @click="editDues.validity_mode = 'rolling_days'"
                >
                  按缴费日起算天数
                </view>
              </view>
            </view>

            <view v-if="editDues.validity_mode === 'fixed_end_ym'" class="cad-field">
              <text class="cad-field-lbl">会费期终年月（统一截止至该月最后一天）</text>
              <picker
                mode="date"
                fields="month"
                :value="editDues.valid_until_ym || `${new Date().getFullYear()}-12`"
                @change="(e: any) => (editDues.valid_until_ym = String(e.detail.value || '').slice(0, 7))"
              >
                <view class="cad-input cad-picker-row">
                  <text>{{ editDues.valid_until_ym || `${new Date().getFullYear()}-12` }} 月底</text>
                  <text class="cad-picker-caret">▾</text>
                </view>
              </picker>
            </view>
            <view v-else class="cad-field">
              <text class="cad-field-lbl">自确认缴费起有效天数</text>
              <input v-model.number="editDues.valid_days" type="number" class="cad-input" placeholder-style="color: #71717A;" placeholder="365" />
            </view>

            <view class="cad-qr-upload-row">
              <button class="cad-btn-sec" @click="uploadQr('wechat')">{{ editDues.pay_qr_url ? '✅ 已传微信收款码' : '📤 上传微信收款码' }}</button>
              <button class="cad-btn-sec" @click="uploadQr('alipay')">{{ editDues.alipay_qr_url ? '✅ 已传支付宝码' : '📤 上传支付宝码' }}</button>
            </view>

            <view class="cad-field">
              <text class="cad-field-lbl">对公账号 / 银行卡收款信息（选填）</text>
              <input v-model="editDues.bank_account_info" class="cad-input" placeholder-style="color: #71717A;" placeholder="开户行 / 户名 / 账号" />
            </view>
            <view class="cad-field" style="margin-bottom: 0;">
              <text class="cad-field-lbl">缴费说明 / 权益备注</text>
              <textarea v-model="editDues.description" class="cad-textarea" placeholder-style="color: #71717A;" placeholder="提醒队员转账备注真实姓名与手机号" />
            </view>
          </view>

          <view v-if="orgUnifiedArchive" class="cad-card">
            <text class="cad-notice">🏛️ 【{{ orgUnifiedArchive.org_name }}】已启用大群统一档案管理：字段规则与健康安全承诺书由大群管理员统一配置，本分团自动继承使用。</text>
            <button class="cad-btn-primary" :disabled="savingConfig" @click="saveConfig">
              {{ savingConfig ? '保存中...' : '保存本团另收费设置' }}
            </button>
          </view>

          <template v-else>
            <view class="cad-card">
              <view class="cad-card-head">
                <text class="cad-card-title">📄 健康安全承诺书（可基于标准模版编辑）</text>
                <text v-if="defaultHealthDoc" class="cad-link" @click="restoreDefaultHealthDoc">↺ 恢复标准模版</text>
              </view>
              <view class="cad-field">
                <text class="cad-field-lbl">承诺书标题</text>
                <input v-model="editHealthDoc.title" class="cad-input" placeholder-style="color: #71717A;" placeholder="跑团训练健康安全与自愿参跑免责承诺书" />
              </view>
              <view class="cad-field" style="margin-bottom: 0;">
                <text class="cad-field-lbl">承诺书正文条款</text>
                <textarea v-model="editHealthDoc.content" class="cad-textarea" style="height: 280rpx; min-height: 280rpx;" maxlength="-1" placeholder-style="color: #71717A;" placeholder="输入本团健康安全与参跑免责条款..." />
              </view>
            </view>

            <view class="cad-card">
              <text class="cad-card-title">{{ isOrgScope ? '📋 大群统一采集字段规则' : '📋 自定义入团采集字段规则' }}</text>
              <view v-for="fr in editRules" :key="fr.field" class="cad-rule-row">
                <text class="cad-rule-name">{{ fr.label }}</text>
                <view class="cad-rule-toggles">
                  <text class="cad-pill" :class="{ active: fr.mode !== 'hidden' && !fr.hidden }" @click="toggleRuleHidden(fr)">显示</text>
                  <text class="cad-pill" :class="{ active: fr.mode === 'required' || fr.required }" @click="toggleRuleRequired(fr)">必填</text>
                </view>
              </view>
              <button class="cad-btn-primary" :disabled="savingConfig" @click="saveConfig">
                {{ savingConfig ? '保存中...' : '保存档案与会费设置' }}
              </button>
            </view>
          </template>
        </template>
        </view>
      </scroll-view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { API_BASE_URL, getToken, request, resolveAssetUrl } from "../utils/api";
import { themeClass, fontScaleClass } from "../utils/theme";

const props = defineProps<{
  visible: boolean;
  clubId: string;
  clubName: string;
  userId: string;
  isOwnerOrAdmin: boolean;
  isCoach?: boolean;
  scope?: "club" | "org";
  orgId?: string;
  orgName?: string;
}>();

defineEmits<{ (e: "close"): void }>();

const isOrgScope = computed(() => props.scope === "org");
const entityId = computed(() => (isOrgScope.value ? props.orgId || props.clubId : props.clubId));
const entityName = computed(() => (isOrgScope.value ? props.orgName || props.clubName : props.clubName));
const archiveBasePath = computed(() =>
  isOrgScope.value
    ? `/api/org/${encodeURIComponent(entityId.value)}/archive-dues`
    : `/api/team/${encodeURIComponent(entityId.value)}/member-archive`
);
const duesBasePath = computed(() =>
  isOrgScope.value
    ? `/api/org/${encodeURIComponent(entityId.value)}/dues`
    : `/api/team/${encodeURIComponent(entityId.value)}/dues`
);

const tab = ref<"my_archive" | "roster" | "config">(props.isOwnerOrAdmin ? "roster" : "my_archive");
const loading = ref(false);
const data = ref<any>(null);
const statusFilter = ref("");
const unifiedArchiveEnabled = ref(false);
const unifiedDuesEnabled = ref(false);

const CLOTHING_SIZE_OPTIONS = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"];
const SHOE_SIZE_OPTIONS = [
  "35", "35.5", "36", "36.5", "37", "37.5", "38", "38.5",
  "39", "39.5", "40", "40.5", "41", "41.5", "42", "42.5",
  "43", "43.5", "44", "44.5", "45", "45.5", "46", "47", "48",
];

const myForm = ref<Record<string, any>>({
  real_name: "",
  gender: "male",
  date_of_birth: "",
  phone: "",
  id_card: "",
  passport_number: "",
  emergency_contact_name: "",
  emergency_contact_phone: "",
  clothing_size: "",
  shoe_size: "",
  marathon_pb: "",
  health_declaration: false,
});
const savingProfile = ref(false);
const proofUrl = ref("");
const payerNote = ref("");
const uploadingProof = ref(false);
const submittingProof = ref(false);
const orgProofUrl = ref("");
const orgPayerNote = ref("");
const uploadingOrgProof = ref(false);
const submittingOrgProof = ref(false);

const editRules = ref<any[]>([]);
const editDues = ref<any>({
  enabled: false,
  title: "跑团年度会费",
  amount_yuan: 0,
  period_label: "2026年度",
  validity_mode: "rolling_days",
  valid_days: 365,
  valid_until_ym: "",
});
const editHealthDoc = ref<any>({
  title: "跑团训练健康安全与自愿参跑免责承诺书",
  content: "",
});
const defaultHealthDoc = ref<any>(null);
const showDeclarationDoc = ref(false);
const savingConfig = ref(false);

const orgUnifiedArchive = computed(() =>
  !isOrgScope.value && data.value?.org_unified_archive?.enabled ? data.value.org_unified_archive : null
);
const orgUnifiedDues = computed(() =>
  !isOrgScope.value && data.value?.org_unified_dues?.enabled ? data.value.org_unified_dues : null
);
const orgDuesCfg = computed(() => orgUnifiedDues.value?.dues_config || {});
const duesCfg = computed(() => data.value?.dues_config || {});
const roster = computed(() => data.value?.roster || []);
const summary = computed(() => data.value?.summary || {});
const myRow = computed(() => roster.value.find((r: any) => r.user_id === props.userId) || null);
const myDues = computed(() => myRow.value?.dues_record || null);
const visibleFieldRules = computed(() =>
  (data.value?.field_rules || []).filter((r: any) => r.mode !== "hidden" && !r.hidden)
);

function toggleRuleHidden(fr: any) {
  const nextHidden = !(fr.mode === "hidden" || fr.hidden);
  fr.hidden = nextHidden;
  if (nextHidden) {
    fr.required = false;
    fr.mode = "hidden";
  } else {
    fr.mode = fr.required ? "required" : "optional";
  }
}

function toggleRuleRequired(fr: any) {
  const nextReq = !(fr.mode === "required" || fr.required);
  fr.required = nextReq;
  fr.hidden = false;
  fr.mode = nextReq ? "required" : "optional";
}

const statusOptions = [
  { label: "全部", value: "" },
  { label: "待审核", value: "pending_review" },
  { label: "已缴费", value: "paid" },
  { label: "未缴费", value: "unpaid" },
];

function statusLabel(st?: string): string {
  if (st === "paid") return "✅ 已缴费";
  if (st === "pending_review") return "⏳ 待审核";
  if (st === "rejected") return "❌ 已驳回";
  if (st === "expired") return "⌛ 已过期";
  return "未缴费";
}

async function fetchData() {
  if (!props.visible || !entityId.value || !props.userId) return;
  loading.value = true;
  try {
    const sfParam = statusFilter.value ? `&status_filter=${encodeURIComponent(statusFilter.value)}` : "";
    const url = `${archiveBasePath.value}/roster?operator_uid=${encodeURIComponent(props.userId)}${sfParam}`;
    const res: any = await request(url);
    data.value = res || {};
    editRules.value = JSON.parse(JSON.stringify(res?.field_rules || []));
    editDues.value = { ...(res?.dues_config || {}) };
    if (isOrgScope.value) {
      unifiedArchiveEnabled.value = Boolean(res?.unified_archive_enabled);
      unifiedDuesEnabled.value = Boolean(res?.unified_dues_enabled);
    }
    if (res?.health_declaration_doc) {
      editHealthDoc.value = { ...res.health_declaration_doc };
    }
    if (res?.default_health_declaration_doc) {
      defaultHealthDoc.value = { ...res.default_health_declaration_doc };
    }
    const selfRow = (res?.roster || []).find((r: any) => r.user_id === props.userId);
    if (selfRow?.archive) {
      myForm.value = {
        ...myForm.value,
        ...selfRow.archive,
        health_declaration: Boolean(selfRow.archive.health_declaration),
      };
    }
    if (selfRow?.dues_record?.proof_image_url) {
      proofUrl.value = selfRow.dues_record.proof_image_url;
    }
    if (selfRow?.org_dues_record?.proof_image_url) {
      orgProofUrl.value = selfRow.org_dues_record.proof_image_url;
    }
  } catch (err: any) {
    uni.showToast({ title: err?.message || "加载失败", icon: "none" });
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.visible, props.clubId, props.orgId, props.scope],
  () => {
    if (props.visible) {
      tab.value = props.isOwnerOrAdmin ? "roster" : "my_archive";
      fetchData();
    }
  },
  { immediate: true }
);

function changeFilter(val: string) {
  statusFilter.value = val;
  fetchData();
}

function previewImg(url: string) {
  if (!url) return;
  uni.previewImage({ urls: [url], current: url });
}

function copyBankInfo(bankText?: string) {
  const txt = bankText || duesCfg.value?.bank_account_info;
  if (!txt) return;
  uni.setClipboardData({
    data: String(txt),
    success: () => uni.showToast({ title: "收款账号已复制", icon: "success" }),
  });
}

function uploadFileToBackend(uploadUrl: string, onSuccess: (url: string) => void, onFinally: () => void) {
  uni.chooseImage({
    count: 1,
    sizeType: ["compressed"],
    sourceType: ["album", "camera"],
    success: (chooseRes) => {
      const filePath = chooseRes.tempFilePaths?.[0];
      if (!filePath) {
        onFinally();
        return;
      }
      const token = getToken();
      uni.uploadFile({
        url: uploadUrl,
        filePath,
        name: "file",
        header: token ? { Authorization: `Bearer ${token}` } : {},
        success: (upRes) => {
          try {
            const body = JSON.parse(upRes.data || "{}");
            if (body.url || body.proof_image_url || body.qr_url) {
              onSuccess(body.url || body.proof_image_url || body.qr_url);
            } else {
              uni.showToast({ title: body.detail || "上传失败", icon: "none" });
            }
          } catch {
            uni.showToast({ title: "上传响应解析失败", icon: "none" });
          }
        },
        fail: () => uni.showToast({ title: "上传失败", icon: "none" }),
        complete: onFinally,
      });
    },
    fail: onFinally,
  });
}

function chooseAndUploadProof(isOrgCard = false) {
  if (isOrgCard ? uploadingOrgProof.value : uploadingProof.value) return;
  const targetDuesBase = isOrgCard && orgUnifiedDues.value?.org_id
    ? `/api/org/${encodeURIComponent(orgUnifiedDues.value.org_id)}/dues`
    : duesBasePath.value;
  if (isOrgCard) uploadingOrgProof.value = true;
  else uploadingProof.value = true;
  uploadFileToBackend(
    `${API_BASE_URL}${targetDuesBase}/upload-proof?user_id=${encodeURIComponent(props.userId)}`,
    (url) => {
      if (isOrgCard) orgProofUrl.value = url;
      else proofUrl.value = url;
      uni.showToast({ title: "凭证已上传 ✓", icon: "success" });
    },
    () => {
      if (isOrgCard) uploadingOrgProof.value = false;
      else uploadingProof.value = false;
    }
  );
}

function uploadQr(channel: "wechat" | "alipay") {
  uploadFileToBackend(
    `${API_BASE_URL}${archiveBasePath.value}/upload-qr?operator_uid=${encodeURIComponent(props.userId)}`,
    (url) => {
      if (channel === "wechat") editDues.value.pay_qr_url = url;
      else editDues.value.alipay_qr_url = url;
      uni.showToast({ title: "收款码已上传", icon: "success" });
    },
    () => {}
  );
}

async function submitProof(isOrgCard = false) {
  const curUrl = isOrgCard ? orgProofUrl.value : proofUrl.value;
  const curNote = isOrgCard ? orgPayerNote.value : payerNote.value;
  if ((isOrgCard ? submittingOrgProof.value : submittingProof.value) || !curUrl) {
    if (!curUrl) uni.showToast({ title: "请先上传付款截图", icon: "none" });
    return;
  }
  const targetDuesBase = isOrgCard && orgUnifiedDues.value?.org_id
    ? `/api/org/${encodeURIComponent(orgUnifiedDues.value.org_id)}/dues`
    : duesBasePath.value;
  if (isOrgCard) submittingOrgProof.value = true;
  else submittingProof.value = true;
  try {
    await request(`${targetDuesBase}/submit`, "POST", {
      user_id: props.userId,
      proof_image_url: curUrl,
      payer_note: curNote,
    });
    uni.showToast({ title: "凭证已提交 ✓", icon: "success" });
    await fetchData();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "提交失败", icon: "none" });
  } finally {
    if (isOrgCard) submittingOrgProof.value = false;
    else submittingProof.value = false;
  }
}

async function saveMyProfile() {
  if (savingProfile.value) return;
  savingProfile.value = true;
  try {
    await request(`${archiveBasePath.value}/my-profile`, "POST", {
      user_id: props.userId,
      ...myForm.value,
    });
    uni.showToast({ title: "个人档案已保存 ✓", icon: "success" });
    await fetchData();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "保存失败", icon: "none" });
  } finally {
    savingProfile.value = false;
  }
}

async function verifyDues(recordId: string, action: "approve" | "reject") {
  try {
    await request(`${duesBasePath.value}/${encodeURIComponent(recordId)}/verify`, "POST", {
      operator_uid: props.userId,
      action,
      verify_note: action === "reject" ? "凭证信息有误，请重新核对后提交" : "",
    });
    uni.showToast({ title: action === "approve" ? "已确认缴费 ✓" : "已驳回", icon: "success" });
    await fetchData();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "操作失败", icon: "none" });
  }
}

async function manualMarkPaid(m: any) {
  try {
    await request(`${duesBasePath.value}/manual-mark`, "POST", {
      operator_uid: props.userId,
      target_user_id: m.user_id,
      amount_yuan: duesCfg.value?.amount_yuan || 0,
      note: isOrgScope.value ? "大群管理员线下确认已缴费" : "团长线下确认已缴费",
    });
    uni.showToast({ title: `已标记 ${m.display_name} 为已缴费 ✓`, icon: "success" });
    await fetchData();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "标记失败", icon: "none" });
  }
}

async function remindUnpaid() {
  try {
    const res: any = await request(`${duesBasePath.value}/remind-unpaid`, "POST", {
      operator_uid: props.userId,
    });
    uni.showToast({ title: res?.message || "已发送缴费提醒", icon: "none" });
  } catch (err: any) {
    uni.showToast({ title: err?.message || "发送失败", icon: "none" });
  }
}

function exportCsv() {
  const url = `${API_BASE_URL}${archiveBasePath.value}/export?operator_uid=${encodeURIComponent(props.userId)}`;
  uni.showLoading({ title: "正在生成花名册..." });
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

function restoreDefaultHealthDoc() {
  if (!defaultHealthDoc.value) return;
  editHealthDoc.value = { ...defaultHealthDoc.value };
  uni.showToast({ title: "已恢复标准承诺书模版", icon: "none" });
}

async function saveConfig() {
  if (savingConfig.value) return;
  const activeDuesEnabled = isOrgScope.value ? unifiedDuesEnabled.value : Boolean(editDues.value?.enabled);
  if (activeDuesEnabled && editDues.value?.validity_mode === "fixed_end_ym" && !editDues.value?.valid_until_ym) {
    uni.showToast({ title: "请选择会费期终年月", icon: "none" });
    return;
  }
  savingConfig.value = true;
  try {
    const normalizedDues = {
      ...editDues.value,
      amount_yuan: Math.max(0, Number(editDues.value?.amount_yuan || 0)),
      enabled: isOrgScope.value ? unifiedDuesEnabled.value : Boolean(editDues.value?.enabled),
    };
    const payload: Record<string, any> = {
      operator_uid: props.userId,
      dues_config: normalizedDues,
    };
    if (isOrgScope.value) {
      payload.unified_archive_enabled = unifiedArchiveEnabled.value;
      payload.unified_dues_enabled = unifiedDuesEnabled.value;
      payload.field_rules = editRules.value;
      payload.health_declaration_doc = editHealthDoc.value;
    } else if (!orgUnifiedArchive.value) {
      payload.field_rules = editRules.value;
      payload.health_declaration_doc = editHealthDoc.value;
    }
    await request(`${archiveBasePath.value}/config`, "PUT", payload);
    uni.showToast({ title: "配置已保存 ✓", icon: "success" });
    await fetchData();
  } catch (err: any) {
    uni.showToast({ title: err?.message || "保存失败", icon: "none" });
  } finally {
    savingConfig.value = false;
  }
}
</script>

<style scoped>
.cad-mask {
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
.cad-dialog {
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
.cad-handle {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: var(--rgm-line-2, rgba(255, 255, 255, 0.22));
  margin: 14rpx auto 4rpx;
  flex-shrink: 0;
}
.cad-header {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  padding: 18rpx 28rpx 18rpx;
  border-bottom: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
}
.cad-head-left { display: flex; flex-direction: column; gap: 6rpx; min-width: 0; flex: 1; }
.cad-title { font-size: 33rpx; font-weight: 800; color: var(--rgm-ink, #F4F4F6); line-height: 1.3; }
.cad-sub { font-size: 22rpx; color: var(--rgm-ink-2, #A1A1AA); line-height: 1.35; }
.cad-close-btn {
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
.cad-tabs {
  display: flex;
  gap: 8rpx;
  margin: 16rpx 28rpx 12rpx;
  padding: 6rpx;
  border-radius: 18rpx;
  background: var(--rgm-bg, #0B0B0E);
  border: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
  flex-shrink: 0;
}
.cad-tab {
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
.cad-tab.active { background: var(--rgm-brand, #FC4C02); color: #FFFFFF; }
.cad-scroll { flex: 1; height: 0; min-height: 0; width: 100%; }
.cad-scroll-inner { padding: 10rpx 28rpx 48rpx; box-sizing: border-box; }
.cad-card { background: var(--rgm-card-2, #18181f); border: 1rpx solid var(--rgm-line, rgba(255,255,255,0.08)); border-radius: 22rpx; padding: 26rpx 28rpx; margin-bottom: 20rpx; }
.cad-dues-card { border-color: var(--rgm-green-line, rgba(16, 185, 129, 0.35)); }
.cad-card-head { display: flex; justify-content: space-between; align-items: center; gap: 12rpx; margin-bottom: 10rpx; }
.cad-card-title { font-size: 30rpx; font-weight: 800; color: var(--rgm-ink, #fff); display: block; margin-bottom: 8rpx; }
.cad-muted { font-size: 24rpx; color: var(--rgm-ink-2, #a1a1aa); display: block; line-height: 1.45; }
.cad-notice { font-size: 25rpx; color: var(--rgm-green, #34d399); display: block; margin-top: 10rpx; line-height: 1.45; }
.cad-status-pill { font-size: 23rpx; font-weight: 800; padding: 6rpx 16rpx; border-radius: 999rpx; background: var(--rgm-tint-2, rgba(255,255,255,0.08)); color: var(--rgm-ink, #e4e4e7); flex-shrink: 0; }
.cad-status-pill.paid { background: var(--rgm-green-tint, rgba(16,185,129,0.2)); color: var(--rgm-green, #34d399); }
.cad-status-pill.pending_review { background: var(--rgm-amber-tint, rgba(245,158,11,0.2)); color: var(--rgm-amber, #fbbf24); }
.cad-status-pill.rejected { background: var(--rgm-red-tint, rgba(239,68,68,0.2)); color: var(--rgm-red, #f87171); }
.cad-qr-row { display: flex; gap: 16rpx; margin: 16rpx 0; }
.cad-qr-box { flex: 1; background: #ffffff; border-radius: 16rpx; padding: 14rpx; display: flex; flex-direction: column; align-items: center; }
.cad-qr-img { width: 200rpx; height: 200rpx; }
.cad-qr-lbl { font-size: 22rpx; color: #333333; margin-top: 8rpx; font-weight: 700; }
.cad-bank-box { background: var(--rgm-card, rgba(255,255,255,0.04)); border: 1rpx solid var(--rgm-line); border-radius: 14rpx; padding: 16rpx; margin: 12rpx 0; }
.cad-bank-txt { font-size: 25rpx; color: var(--rgm-ink, #fff); display: block; }
.cad-copy-hint { font-size: 22rpx; color: var(--rgm-brand-text, #fc4c02); display: block; margin-top: 6rpx; font-weight: 700; }
.cad-proof-form { margin-top: 16rpx; display: flex; flex-direction: column; gap: 14rpx; }
.cad-proof-actions { display: flex; align-items: center; gap: 14rpx; }
.cad-proof-thumb { width: 96rpx; height: 96rpx; border-radius: 14rpx; }
.cad-section-lbl { font-size: 25rpx; font-weight: 700; color: var(--rgm-ink, #fff); }
.cad-field { margin: 0 0 22rpx; }
.cad-field-lbl { font-size: 24rpx; color: var(--rgm-ink-2, #D4D4D8); font-weight: 700; display: block; margin-bottom: 10rpx; line-height: 1.35; }
.cad-input {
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
.cad-textarea {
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
.cad-btn-primary {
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
.cad-btn-primary::after { border: none; }
.cad-btn-sec {
  height: 76rpx;
  line-height: 76rpx;
  padding: 0 22rpx;
  margin: 0;
  background: var(--rgm-card, rgba(255, 255, 255, 0.08));
  color: var(--rgm-ink, #F4F4F6);
  border-radius: 16rpx;
  font-size: 25rpx;
  font-weight: 700;
  border: 1rpx solid var(--rgm-line-2, rgba(255, 255, 255, 0.14));
  box-sizing: border-box;
}
.cad-btn-sec::after { border: none; }
.cad-btn-ok { background: var(--rgm-green, #10b981); color: #ffffff; border-radius: 14rpx; font-size: 24rpx; font-weight: 800; padding: 14rpx 20rpx; line-height: 1.2; border: none; }
.cad-btn-bad { background: var(--rgm-red-tint, rgba(239,68,68,0.2)); color: var(--rgm-red, #f87171); border-radius: 14rpx; font-size: 24rpx; font-weight: 800; padding: 14rpx 20rpx; line-height: 1.2; border: 1rpx solid var(--rgm-red-line); }
.cad-kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12rpx; margin-bottom: 18rpx; }
.cad-kpi { background: var(--rgm-card-2, #18181f); border: 1rpx solid var(--rgm-line); border-radius: 16rpx; padding: 18rpx 8rpx; text-align: center; }
.cad-kpi-num { font-size: 32rpx; font-weight: 900; color: var(--rgm-ink, #fff); display: block; }
.cad-kpi-lbl { font-size: 22rpx; color: var(--rgm-ink-2, #a1a1aa); display: block; margin-top: 4rpx; }
.cad-filter-row, .cad-pill-row { display: flex; flex-wrap: wrap; gap: 10rpx; margin-bottom: 14rpx; }
.cad-pill { padding: 12rpx 22rpx; border-radius: 999rpx; font-size: 24rpx; font-weight: 700; background: var(--rgm-card-2, #18181f); color: var(--rgm-ink-2, #a1a1aa); border: 1rpx solid var(--rgm-line, rgba(255,255,255,0.1)); }
.cad-pill.active { background: var(--rgm-brand-tint, rgba(252,76,2,0.18)); color: var(--rgm-brand-text, #fc4c02); border-color: var(--rgm-brand-line, rgba(252,76,2,0.45)); }
.cad-owner-actions { display: flex; gap: 12rpx; margin-bottom: 18rpx; }
.cad-mem-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12rpx; }
.cad-mem-name { font-size: 28rpx; font-weight: 800; color: var(--rgm-ink, #fff); display: block; margin-bottom: 4rpx; }
.cad-proof-inline { margin-top: 12rpx; display: flex; flex-direction: column; gap: 6rpx; }
.cad-link { font-size: 24rpx; color: var(--rgm-blue, #38bdf8); font-weight: 700; }
.cad-mem-actions { display: flex; gap: 12rpx; margin-top: 14rpx; flex-wrap: wrap; }
.cad-switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 16rpx;
  margin-bottom: 18rpx;
  border-bottom: 1rpx solid var(--rgm-line, rgba(255, 255, 255, 0.08));
}
.cad-two-col { display: flex; gap: 16rpx; margin-bottom: 22rpx; }
.cad-col { flex: 1; min-width: 0; }
.cad-qr-upload-row { display: flex; gap: 16rpx; margin: 20rpx 0 22rpx; }
.cad-qr-upload-row .cad-btn-sec {
  flex: 1;
  height: 78rpx;
  line-height: 78rpx;
  padding: 0 16rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cad-rule-row { display: flex; justify-content: space-between; align-items: center; padding: 14rpx 0; border-bottom: 1rpx solid var(--rgm-line, rgba(255,255,255,0.06)); }
.cad-rule-name { font-size: 26rpx; font-weight: 700; color: var(--rgm-ink, #fff); }
.cad-rule-toggles { display: flex; gap: 10rpx; }
.cad-empty { padding: 80rpx 0; text-align: center; color: var(--rgm-ink-2, #a1a1aa); font-size: 28rpx; }
.cad-reject-tip { font-size: 24rpx; color: var(--rgm-red, #f87171); display: block; margin-top: 12rpx; }
.cad-picker-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; }
.cad-picker-caret { font-size: 22rpx; color: var(--rgm-ink-3, #71717a); margin-left: 12rpx; }
.cad-doc-box { background: var(--rgm-bg, #0e0e13); border: 1rpx solid var(--rgm-line, rgba(255,255,255,0.1)); border-radius: 16rpx; padding: 20rpx; }
.cad-doc-head { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 12rpx; }
.cad-doc-title { font-size: 25rpx; font-weight: 700; color: var(--rgm-ink, #fff); flex: 1; min-width: 0; }
.cad-doc-scroll { max-height: 360rpx; margin-top: 14rpx; padding: 16rpx; border-radius: 12rpx; background: var(--rgm-card-2, #18181f); border: 1rpx solid var(--rgm-line); box-sizing: border-box; }
.cad-doc-body { font-size: 23rpx; line-height: 1.65; color: var(--rgm-ink-2, #d4d4d8); white-space: pre-wrap; }
</style>
