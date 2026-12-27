/**
 * LUMIÈRE 肌镜主控制器（法式珍珠玫瑰高定版 + 小红书 3:4 晒图海报合成）
 * 100% 复用 /core/ 独立核心视觉与成分安全引擎（与微信小程序完全同源）
 */

import { analyzeSkinImage, DIMENSION_META } from './core/skin-cv-engine.js';
import { generateSkinPlan } from './core/baumann-routine-engine.js';
import {
  getHairPreset,
  getMakeupPreset,
  HAIR_PRESETS,
  MAKEUP_PRESETS
} from './core/makeover-presets.js';
import { COLORS, hairLabel, renderStudio } from './studio.js?v=397';
import { analyzeFaceGeometry, FACE_SUBSCORE_META } from './core/face-score-engine.js';
import {
  applyProActivation,
  checkFeatureAccess,
  consumeFeatureQuota,
  evaluateMembership,
  normalizeMembershipState,
  normalizeRedeemCode,
  PRICING_PLANS
} from './core/membership-engine.js?v=403';
import { DESIGN_THEMES, getThemeById } from './themes.js?v=397';

const PRIVATE = document.documentElement.hasAttribute('data-private-camera');
const TRYON_ENDPOINT = 'https://qianguang-pocket-59382.melodicswan2.chatgpt.site/api/tryon-makeover';
const STORAGE_KEY = 'skinlab_history_v1';
const SETTINGS_KEY = 'skinlab_settings_v2';
const MEMBERSHIP_KEY = 'qianguang_membership_v1';
const PRIVACY_CONSENT_KEY = 'qianguang_privacy_consent_v1';
const USED_HASHES_KEY = 'qianguang_used_hashes_v1';
const CLIENT_APP_VERSION = 'v4.0.3';
const LAN_CAMERA = !PRIVATE && !window.isSecureContext;
const CAMERA_SITE = 'https://qianguang-mirror-3726.melodicswan2.chatgpt.site/';
const DEFAULT_THEME_ID = 'ivory';

/**
 * 将专业 Baumann 16 型翻译成小红书女生一眼秒懂且爱分享的肤质人设昵称
 */
const XHS_PERSONA_MAP = {
  OSPT: '外油内敏 · 脆皮玻璃肌',
  OSPW: '油敏初老 · 娇气发光肌',
  OSNT: '轻油易红 · 舒缓小甜肌',
  OSNW: '油敏抗老 · 丝绒稳护肌',
  ORPT: '元气油皮 · 易黑抛光肌',
  ORPW: '耐受油肌 · 进阶抗老肌',
  ORNT: '健康油光 · 清爽瓷感肌',
  ORNW: '耐受微油 · 紧致绸缎肌',
  DSPT: '干敏易暗 · 珍珠修护肌',
  DSPW: '干敏熟龄 · 奢养焕亮肌',
  DSNT: '娇嫩干敏 · 云朵屏障肌',
  DSNW: '干敏初老 · 柔润抚纹肌',
  DRPT: '清透耐受 · 易暗沉初光肌',
  DRPW: '干性耐受 · 提亮抗初老肌',
  DRNT: '天生好底 · 水光白瓷肌',
  DRNW: '干润耐受 · 优雅紧致肌'
};

const state = {
  currentImageUrl: null,
  currentImageData: null,
  isSample: false,
  cameraStream: null,
  profile: {
    afterWashFeeling: 'combination',
    sensitivity: 'medium',
    pigmentTendency: 'high',
    primaryGoal: 'balanced',
    barrierDamaged: false,
    redFlags: {
      severePainOrOozing: false,
      nodularAcne: false,
      changingMole: false,
      acuteAllergy: false
    }
  },
  settings: {
    autoAi: false,
    autoSaveHistory: true,
    showFaceGuide: true,
    posterHandle: ''
  },
  membership: normalizeMembershipState(null),
  privacyAccepted: false,
  selectedPlanId: 'quarterly',
  serverConfig: {
    vlm: { provider: 'none', configured: false, model: '' }
  },
  latestReport: null,
  activeRoutineTab: 'am',
  activeLayers: new Set(['zones', 'redness']),
  compareSelection: [],
  currentThemeId: DEFAULT_THEME_ID,
  tryon: {
    mode: 'preset', // 'preset' | 'reference'
    makeupId: 'seoul_dew',
    hairId: 'keep',
    colorId: 'keep',
    sourceImageUrl: null,
    referenceImageUrl: null,
    resultImageUrl: null,
    usedReference: false,
    sliderPct: 50,
    guide: null
  },
  faceScore: {
    sourceImageUrl: null,
    sourceImageData: null,
    geo: null,
    rating: null,
    activeLayers: new Set(['courts', 'axis']),

  }
};

const $ = (id) => document.getElementById(id);

function getCurrentTheme() {
  return getThemeById(state.currentThemeId);
}

function applyDesignTheme(themeId) {
  const theme = getThemeById(themeId);
  state.currentThemeId = theme.id;
  document.documentElement.setAttribute('data-theme', theme.id);
  if ($('wordmarkEn')) $('wordmarkEn').textContent = theme.wordmarkEn;
  if ($('wordmarkCn')) $('wordmarkCn').textContent = theme.wordmarkCn;
  if ($('heroTitle')) $('heroTitle').textContent = theme.heroTitle;
  if ($('heroSub')) $('heroSub').textContent = theme.heroSub;


  if (state.latestReport) {
    renderRadarSvg(state.latestReport.cv.dimensions);
  }
  if ($('tab-history')?.classList.contains('active')) {
    renderHistoryPage();
  }
}

function initDesignTheme() {
  const params = new URLSearchParams(window.location.search);
  const urlTheme = params.get('theme');
  // 素白画报为正式默认主题；显式 theme 参数保留原画廊预览
  applyDesignTheme(urlTheme || DEFAULT_THEME_ID);
}

function getPersonaName(code) {
  return XHS_PERSONA_MAP[code] || '定制光学肤质画像';
}

let toastTimer = null;
function showToast(text, duration = 2200) {
  const el = $('globalToast');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, duration);
}

function applyUserPrefsToUi() {
  if ($('prefAutoAi')) $('prefAutoAi').checked = Boolean(state.settings.autoAi);
  if ($('prefAutoSave')) $('prefAutoSave').checked = Boolean(state.settings.autoSaveHistory);
  if ($('prefFaceGuide')) $('prefFaceGuide').checked = Boolean(state.settings.showFaceGuide);
  if ($('inputPosterHandle')) $('inputPosterHandle').value = state.settings.posterHandle || '';
  const oval = document.querySelector('#faceGuide .mirror-oval');
  if (oval) oval.hidden = !state.settings.showFaceGuide;
}

function loadMembership() {
  try {
    const raw = localStorage.getItem(MEMBERSHIP_KEY);
    state.membership = normalizeMembershipState(raw ? JSON.parse(raw) : null);
    localStorage.setItem(MEMBERSHIP_KEY, JSON.stringify(state.membership));
  } catch {
    state.membership = normalizeMembershipState(null);
  }
  try {
    state.privacyAccepted = localStorage.getItem(PRIVACY_CONSENT_KEY) === '1';
  } catch {
    state.privacyAccepted = false;
  }
  renderMembershipUi();
}

function saveMembership() {
  try {
    localStorage.setItem(MEMBERSHIP_KEY, JSON.stringify(state.membership));
  } catch {
    // 忽略存储限制
  }
  renderMembershipUi();
}

function renderMembershipUi() {
  const status = evaluateMembership(state.membership);
  const ribbon = $('trialRibbonBtn');
  const ribbonText = $('trialRibbonText');
  if (ribbonText) ribbonText.textContent = status.bannerText;
  if (ribbon) ribbon.classList.toggle('expired', status.trialExpired);

  if ($('settingsTierBadge')) {
    $('settingsTierBadge').textContent = status.isPro
      ? `浅光 Pro · 剩 ${status.daysRemaining} 天`
      : status.isTrialActive
        ? `7天试用 · 剩 ${status.daysRemaining} 天`
        : '免费版（试用已到期）';
  }
  if ($('settingsQuotaSummary')) {
    $('settingsQuotaSummary').textContent = status.trialExpired
      ? `今日剩余：本机测肤 ${status.remaining.scan}/${status.limits.scan} 次 · 测脸 ${status.remaining.face}/${status.limits.face} 次。开通 Pro 解锁 15–120 次 AI 试妆与全套权益。`
      : `剩余 AI 试妆 ${status.tryonPool.remaining}/${status.tryonPool.total} 次 · 今日 AI 精评 ${status.remaining.vlm}/${status.limits.vlm} 次 · 本机测肤/测脸不限次。`;
  }
  if ($('proStatusTitle')) {
    $('proStatusTitle').textContent = status.isPro
      ? `浅光 Pro 会员生效中（剩余 ${status.daysRemaining} 天）`
      : status.isTrialActive
        ? `7 天 Pro 免费试用中（剩余 ${status.daysRemaining} 天）`
        : '7 天免费试用已结束';
  }
  if ($('proStatusSub')) {
    $('proStatusSub').textContent = status.isPro
      ? `本周期剩余 AI 试妆 ${status.tryonPool.remaining}/${status.tryonPool.total} 次 · 今日 AI 精评 ${status.remaining.vlm}/${status.limits.vlm} 次。`
      : status.isTrialActive
        ? `试用期内共赠 ${status.tryonPool.total} 次 AI 试妆 + 每日 5 次精评（剩余试妆 ${status.tryonPool.remaining} 次 · 今日精评 ${status.remaining.vlm} 次）。`
        : '基础本机测肤与测脸仍可每日免费 1 次；输入 12 位激活码即可立享全套 Pro 权益。';
  }
  if ($('tryonQuotaText')) {
    $('tryonQuotaText').textContent = status.isPro
      ? `浅光 Pro · 剩余 AI 试妆 ${status.tryonPool.remaining}/${status.tryonPool.total} 次`
      : status.isTrialActive
        ? `7 天免费试用 · 剩余 AI 试妆 ${status.tryonPool.remaining}/${status.tryonPool.total} 次`
        : '7 天试用已结束 · 开通浅光 Pro 解锁 AI 试妆';
  }
  if ($('tryonQuotaBtn')) {
    $('tryonQuotaBtn').classList.toggle('expired', status.trialExpired);
  }
}

function renderProPlansGrid() {
  const grid = $('proPlansGrid');
  if (!grid) return;
  grid.innerHTML = PRICING_PLANS.map(
    (p) => `
      <button type="button" class="pro-plan-card ${p.highlight ? 'highlight' : ''} ${state.selectedPlanId === p.id ? 'selected' : ''}" data-plan-id="${p.id}">
        ${p.badge ? `<span class="pro-plan-badge">${p.badge}</span>` : '<span class="pro-plan-badge">&nbsp;</span>'}
        <div class="pro-plan-name">${p.name}</div>
        <div class="pro-plan-price">¥${p.price}</div>
        <div class="pro-plan-unit">${p.unit}</div>
      </button>
    `
  ).join('');
  grid.querySelectorAll('.pro-plan-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedPlanId = card.dataset.planId;
      renderProPlansGrid();
    });
  });

  const activePlan = PRICING_PLANS.find((p) => p.id === state.selectedPlanId) || PRICING_PLANS[1];
  if (activePlan && $('proPurchaseHint')) {
    $('proPurchaseHint').textContent = `已选「${activePlan.name} ¥${activePlan.price}」（${activePlan.desc}）· 获取 12 位激活码输入即刻生效。`;
  }
}

function openProModal(reasonText = '') {
  renderMembershipUi();
  renderProPlansGrid();
  const notice = $('proGateNotice');
  if (notice) {
    notice.textContent = reasonText || '';
    notice.hidden = !reasonText;
  }
  const fb = $('redeemFeedback');
  if (fb) fb.hidden = true;
  if ($('proModal')) $('proModal').hidden = false;
}

function closeProModal() {
  if ($('proModal')) $('proModal').hidden = true;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function handleRedeemCode() {
  const input = $('inputRedeemCode');
  const fb = $('redeemFeedback');
  const btn = $('btnRedeemCode');
  const code = normalizeRedeemCode(input?.value || '');
  if (!code) {
    if (fb) {
      fb.hidden = false;
      fb.style.color = '#C13D4D';
      fb.textContent = '请输入 6–24 位字母或数字激活码。';
    }
    return;
  }
  if (btn) btn.disabled = true;
  if (fb) {
    fb.hidden = false;
    fb.style.color = 'var(--ink-muted)';
    fb.textContent = '正在核验激活码...';
  }
  try {
    const hash = await sha256Hex('qianguang-v4:' + code);
    let usedList = [];
    try {
      usedList = JSON.parse(localStorage.getItem(USED_HASHES_KEY) || '[]');
      if (!Array.isArray(usedList)) usedList = [];
    } catch {
      usedList = [];
    }
    if (usedList.includes(hash)) {
      if (fb) {
        fb.style.color = '#C13D4D';
        fb.textContent = '该激活码已在当前设备兑换过，请换用新码。';
      }
      return;
    }
    const res = await fetch(`./redeem-hashes.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('无法拉取激活码校验表');
    const table = await res.json();
    const matched = table[hash];
    if (!matched) {
      if (fb) {
        fb.style.color = '#C13D4D';
        fb.textContent = '未找到该激活码，请检查是否输入有误。';
      }
      return;
    }
    usedList.push(hash);
    try {
      localStorage.setItem(USED_HASHES_KEY, JSON.stringify(usedList));
    } catch {
      // 忽略
    }
    state.membership = applyProActivation(state.membership, {
      days: matched.days || 30,
      planId: matched.planId || 'monthly',
      tryonCredits: matched.tryonCredits || null
    });
    const afterStatus = evaluateMembership(state.membership);
    saveMembership();
    if (input) input.value = '';
    if (fb) {
      fb.style.color = '#2D7A67';
      fb.textContent = `已成功开通「${matched.planName || '浅光 Pro'}」（+${matched.days} 天 · 当前剩余 ${afterStatus.tryonPool.remaining} 次试妆），全部权益已解锁！`;
    }
    if ($('proGateNotice')) $('proGateNotice').hidden = true;
    showToast(`已成功开通 ${matched.planName || '浅光 Pro'}！`);
  } catch {
    if (fb) {
      fb.style.color = '#C13D4D';
      fb.textContent = '核验失败，请检查网络连接后重试。';
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

let pendingConsentAction = null;
function requirePrivacyConsent(action) {
  if (state.privacyAccepted) {
    action();
    return;
  }
  const dlg = $('privacyDialog');
  if (!dlg || typeof dlg.showModal !== 'function') {
    state.privacyAccepted = true;
    action();
    return;
  }
  pendingConsentAction = action;
  if ($('chkPrivacyAgree')) $('chkPrivacyAgree').checked = false;
  if ($('btnPrivacyConfirm')) $('btnPrivacyConfirm').disabled = true;
  if (!dlg.open) dlg.showModal();
}

function drawPosterFooter(ctx, W, H, p, theme, disclaimer) {
  const handle = (state.settings.posterHandle || '').trim() || '小红书搜「浅光测肤」测同款';
  const boxX = 76;
  const boxY = H - 134;
  const boxW = W - 152;
  const boxH = 88;

  ctx.save();
  ctx.fillStyle = p.card;
  ctx.strokeStyle = p.divider;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 18);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = p.ink;
  ctx.font = '600 24px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(`${theme.wordmarkEn} · ${handle.slice(0, 26)}`, boxX + 26, boxY + 38);

  ctx.fillStyle = p.muted;
  ctx.font = '400 19px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(disclaimer, boxX + 26, boxY + 68);

  const pillW = 196;
  const pillH = 44;
  const pillX = boxX + boxW - pillW - 22;
  const pillY = boxY + 22;
  ctx.fillStyle = p.accent;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 22);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.font = '600 21px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText('新客免费试 7 天', pillX + pillW / 2, pillY + 29);
  ctx.restore();
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const prefs = JSON.parse(raw);
      for (const key of ['autoSaveHistory', 'showFaceGuide']) {
        if (typeof prefs?.[key] === 'boolean') state.settings[key] = prefs[key];
      }
      if (typeof prefs?.posterHandle === 'string') {
        state.settings.posterHandle = prefs.posterHandle.slice(0, 32);
      }
      // 旧版本默认为 true，无法区分首次默认值和用户主动选择。
      state.settings.autoAi = prefs?.cloudOptIn === true && prefs.autoAi === true;
    }
  } catch {
    // 忽略损坏缓存
  }
  state.settings.autoAi = false;
  applyUserPrefsToUi();
  updateEngineStatusBanner();
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...state.settings, cloudOptIn: state.settings.autoAi }));
  } catch {
    showToast('浏览器未保存偏好，本次设置仅在当前页面生效')
  }
  applyUserPrefsToUi();
  updateEngineStatusBanner();
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const records = raw ? JSON.parse(raw) : [];
    return Array.isArray(records) ? records.filter(item => item?.id && item.dimensions) : [];
  } catch {
    return [];
  }
}

let historyEpoch = 0;

function saveHistory(list) {
  const maxKeep = evaluateMembership(state.membership).maxHistory || 24;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, maxKeep)));
    return true;
  } catch {
    showToast('保存失败，请检查浏览器存储空间或隐私设置');
    return false;
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-item').forEach((b) => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
  $(`tab-${tabName}`)?.classList.add('active');
  // 皮肤报告视图属于「测肤」主栏下属视图
  $('btnSettings').setAttribute('aria-pressed', String(tabName === 'settings'));
  const navTab = tabName === 'report' ? 'scan' : tabName;
  document.querySelector(`.tab-item[data-tab="${navTab}"]`)?.classList.add('active');
  document.querySelector(`.tab-item[data-tab="${navTab}"]`)?.setAttribute('aria-selected', 'true');
  if (tabName !== 'scan' || $('selfie').open) stopCamera();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (tabName === 'history') renderHistoryPage();
  if (tabName === 'tryon') renderTryonMirror();
  if (tabName === 'scan' && state.isSample && $('tab-scan').classList.contains('capture-active') && state.latestReport?.imageUrl === state.currentImageUrl) startNewScan();
  if (tabName === 'face') $('btnUseScan').hidden = !state.currentImageUrl || state.isSample;
}

async function fetchServerConfig() {
  if (PRIVATE) return;
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    const data = await res.json();
    if (data?.ok) {
      state.serverConfig = data;
      const verEl = $('appVersionText');
      if (verEl) {
        const srvVer = data.appVersion || CLIENT_APP_VERSION;
        const theme = getCurrentTheme();
        const brandLabel = [theme.wordmarkEn, theme.wordmarkCn].filter(Boolean).join(' ');
        verEl.textContent =
          srvVer.localeCompare(CLIENT_APP_VERSION, undefined, { numeric: true }) > 0
            ? `当前 ${CLIENT_APP_VERSION} · 发现新版 ${srvVer}`
            : `${brandLabel} · 当前版本 ${CLIENT_APP_VERSION}`;
      }
    }
  } catch {
    state.serverConfig = { vlm: { provider: 'none', configured: false, model: '' } };
  }
  updateEngineStatusBanner();
  if (state.latestReport && !state.latestReport.reviewStarted) renderVlmCard(state.latestReport);
}

function updateEngineStatusBanner() {
  const vlm = state.serverConfig.vlm || {};
  const hint = $('engineStatusText');
  const box = $('serverStatusBox');

  const automatic = state.settings.autoAi;
  hint.textContent = state.isSample && !state.cameraStream ? '样图体验 · 不存入日记'
    : automatic ? '已开启云端复核 · 将上传照片' : '本机分析 · 不上传照片';
  $('facePrivacy').textContent = automatic
    ? '已开启云端复核，分析时会上传所选正脸照。'
    : '用一张正脸照，在本机分析脸型和五官比例。';

  if (box) {
    box.innerHTML = vlm.configured
      ? `<strong>云端 AI 精评与试妆服务正常：</strong>当前模型 <code>${vlm.model}</code>，已就绪。`
      : `<strong>本机离线模式运行中：</strong>暂未配置云端 AI 密钥，6 分区测肤与三庭五眼测量仍可免费使用。`;
  }
}

function updateProfileSummaryLine() {
  const feelMap = { tight: '干性偏紧', combination: 'T区油两颊干', oily: '全脸易油', normal: '水油舒适' };
  const sensMap = { low: '耐受', medium: '偶发泛红', high: '高敏感' };
  const goalMap = { balanced: '稳屏障', oilPore: '控油毛孔', bright: '提亮淡印', antiAging: '淡纹紧致' };
  $('profileSummaryLine').textContent = `${feelMap[state.profile.afterWashFeeling]} · ${sensMap[state.profile.sensitivity]} · 目标${goalMap[state.profile.primaryGoal]}`;
}

/* ==================== 拍照、上传与真实像素测试样例 ==================== */

function startNewScan() {
  stopCamera();
  state.currentImageData = null;
  state.currentImageUrl = null;
  state.isSample = false;
  $('previewImage').removeAttribute('src');
  $('previewImage').hidden = true; $('btnReupload').hidden = true; $('qualityGateCard').hidden = true;
  $('btnPrimaryAction').textContent = '拍照测肤';
  updateCapturePresentation();
  switchTab('scan');
}

function updateCapturePresentation() {
  $('tab-scan').classList.toggle('capture-active', !!state.cameraStream || !!state.currentImageData);
  $('btnReupload').hidden = !state.currentImageData || Boolean(state.cameraStream);
  $('btnOpenCamera').hidden = Boolean(state.currentImageData || state.cameraStream);
  $('flipPhoto').hidden = !state.currentImageData || Boolean(state.cameraStream);
  $('btnRestartCamera').hidden = !state.currentImageData || !!state.cameraStream;
  $('btnSampleReport').hidden = Boolean(state.currentImageData || state.cameraStream);
  $('btnScanSamples').hidden = !state.currentImageData || Boolean(state.cameraStream);
  $('btnViewLastReport').hidden = !state.latestReport || Boolean(state.cameraStream);
  const theme = getCurrentTheme();
  $('heroTitle').textContent = state.cameraStream ? '正脸对准镜头' : state.currentImageData ? (state.isSample ? '样图体验' : '确认测肤照片') : theme.heroTitle;
  $('heroSub').textContent = state.cameraStream ? '保持自然光，关闭美颜和滤镜' : state.currentImageData ? '请检查光线是否均匀，五官是否清晰' : theme.heroSub;
  updateEngineStatusBanner();
}

let cameraRequest = 0;
let scanRequest = 0;
let paintHandle = 0;
let cameraTarget = 'scan';
let reverseLive = false;
let pendingNative = null;
const directionKey = 'qianguang.webViewfinder.v1';
let frozen = false;
try { reverseLive = localStorage.getItem(directionKey) === 'reversed'; } catch {}

function saveViewDirection(reverse) {
  reverseLive = reverse;
  try { localStorage.setItem(directionKey, reverse ? 'reversed' : 'original'); } catch {}
}

function releaseCameraStream() {
  ++cameraRequest;
  ++scanRequest;
  cancelAnimationFrame(paintHandle);
  clearTimeout(cameraTimeout);
  const video = $('cameraVideo');
  video.pause();
  video.srcObject = null;
  state.cameraStream?.getTracks().forEach(track => track.stop());
  state.cameraStream = null;
}

function stopCamera() {
  releaseCameraStream();
  frozen = false;
  $('selfie').close();
  $('cameraFrame').width = 720;
  $('btnPrimaryAction').disabled = false;
  $('btnPrimaryAction').textContent = state.currentImageData ? '开始测肤' : '拍照测肤';
  updateCapturePresentation();
}

let cameraTimeout;
function nativePicker(target) {
  $(target === 'face' ? 'faceCameraInput' : 'cameraFileInput').click();
}

function cameraFailure(request, error) {
  if (request !== cameraRequest) return;
  stopCamera();
  $('liveViewport').hidden = $('btnSnapPhoto').hidden = $('flipLive').hidden = true;
  $('cameraAlternatives').hidden = false;
  $('selfieTitle').textContent = '浅光相机';
  const messages = {
    NotAllowedError:'请在浏览器的网站设置中允许浅光使用相机，再点重新连接。',
    NotReadableError:'相机可能正被其他应用使用。请关闭其他取景页面后重试。',
    NotFoundError:'没有检测到可用的摄像头，可从相册选择照片。',
    unsupported:cameraTarget === 'tryon' ? '请在 Safari 或 Chrome 中打开相机，或直接上传照片。' : '这个浏览器无法直接取景。请用 Safari 或 Chrome 打开，或改用系统拍照。'
  };
  $('cameraStatus').textContent = messages[error?.name] || '没有收到相机画面，请重新连接或选择照片。';
  $('selfie').showModal();
}

function cameraSupported() {
  const policy = document.permissionsPolicy || document.featurePolicy;
  return Boolean(navigator.mediaDevices?.getUserMedia) && policy?.allowsFeature?.('camera') !== false;
}

function initCaptureEntry() {
  $('localScanShot').hidden = $('localFaceShot').hidden = !LAN_CAMERA;
  $('localScanShot').onclick = () => nativePicker('scan');
  $('localFaceShot').onclick = () => nativePicker('face');
  $('cameraAvailability').textContent = LAN_CAMERA
    ? '拍照会进入浅光 HTTPS 版，首次使用可能需要登录。两边的照片和日记分开保存。点「系统拍照」可留在当前页面。'
    : cameraSupported() ? '当前浏览器支持网页取景。首次打开时请允许相机权限。'
      : '当前浏览器不支持网页取景，可选择系统拍照或从相册导入。';
  if (!PRIVATE || !window.isSecureContext || window.top !== window) return;
  const entry = new URL(location.href);
  const target = entry.searchParams.get('page');
  if (entry.searchParams.get('camera') !== '1' || !['face','scan'].includes(target)) return;
  // A deliberate camera deep link is consumed once. Reloads and back navigation do not re-open it.
  entry.searchParams.delete('camera');
  history.replaceState(history.state, '', entry);
  if (performance.getEntriesByType('navigation')[0]?.type === 'back_forward') return;
  const begin = () => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', begin);
    if ($('tab-' + target).classList.contains('active')) openCamera(target);
  };
  if (document.hidden) document.addEventListener('visibilitychange', begin);
  else begin();
}

// The video is only a frame source. The visible bitmap is also the shutter buffer.
function drawCameraFrame() {
  const video = $('cameraVideo');
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const frame = $('cameraFrame');
  const ctx = frame.getContext('2d');
  const width = Math.min(video.videoWidth, video.videoHeight * frame.width / frame.height);
  const height = width * frame.height / frame.width;
  ctx.save();
  if (reverseLive) { ctx.translate(frame.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(video, (video.videoWidth-width)/2, (video.videoHeight-height)/2,
    width, height, 0, 0, frame.width, frame.height);
  ctx.restore();
  if ($('btnSnapPhoto').disabled) {
    clearTimeout(cameraTimeout);
    $('cameraStatus').textContent = '照片将保持当前画面的左右方向';
    $('btnSnapPhoto').disabled = false;
    $('faceGuide').hidden = $('flipLive').hidden = false;
  }
}

async function openCamera(target = 'scan') {
  if (LAN_CAMERA && target !== 'tryon') {
    // Use the trusted top-level HTTPS page. Never forward the old URL or any user content.
    const next = new URL(CAMERA_SITE);
    next.searchParams.set('v', CLIENT_APP_VERSION.slice(1).replaceAll('.', ''));
    next.searchParams.set('page', target === 'face' ? 'face' : 'scan');
    next.searchParams.set('camera', '1');
    const link = document.createElement('a');
    link.href = next.href;
    link.referrerPolicy = 'no-referrer';
    link.rel = 'noreferrer';
    link.click();
    return;
  }
  stopCamera();
  cameraTarget = target;
  // The try-on camera only offers the in-page shutter, which freezes the visible pixels.
  $('nativeFallback').hidden = $('nativeHint').hidden = target === 'tryon';
  $('albumFallback').textContent = target === 'tryon' ? '上传照片' : '从相册选择';
  $('cameraAlternatives').hidden = $('useSelfie').hidden = $('retakeSelfie').hidden = true;
  if (!cameraSupported()) return cameraFailure(cameraRequest, {name:'unsupported'});
  const request = cameraRequest;
  $('selfieTitle').textContent = target === 'tryon' ? '浅光相机 · 试妆' : target === 'face' ? '浅光相机 · 测脸' : '浅光相机 · 测肤';
  $('cameraStatus').textContent = '正在打开前置相机…';
  $('faceGuide').hidden = $('flipLive').hidden = $('btnSnapPhoto').disabled = true;
  $('liveViewport').hidden = $('btnSnapPhoto').hidden = false;
  $('selfie').showModal();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {facingMode:'user', width:{ideal:960}, height:{ideal:1280}}, audio:false
    });
    if (request !== cameraRequest || document.hidden || !$('tab-' + target).classList.contains('active')) {
      stream.getTracks().forEach(track => track.stop());
      if (request === cameraRequest) stopCamera();
      return;
    }
    state.cameraStream = stream;
    const video = $('cameraVideo');
    video.muted = true;
    video.srcObject = stream;
    cameraTimeout = setTimeout(() => cameraFailure(request), 8000);
    await video.play();
    function paint() {
      if (request !== cameraRequest) return;
      if (stream.active === false) return cameraFailure(request);
      try { drawCameraFrame(); } catch { return cameraFailure(request); }
      paintHandle = requestAnimationFrame(paint);
    }
    paint();
  } catch (err) { cameraFailure(request, err); }
}

function snapFromCamera() {
  if (!state.cameraStream || $('btnSnapPhoto').disabled) return;
  // Stop the stream, leaving the on-screen bitmap and its position untouched.
  frozen = true;
  releaseCameraStream();
  $('faceGuide').hidden = $('btnSnapPhoto').hidden = $('flipLive').hidden = true;
  $('useSelfie').hidden = $('retakeSelfie').hidden = false;
  $('cameraStatus').textContent = '已定格，保留取景方向';
  $('useSelfie').focus({preventScroll:true});
}

function useSelfie() {
  if (!frozen) return;
  // All consumers read the same displayed canvas synchronously before it is cleared.
  acceptPhoto(cameraTarget, $('cameraFrame'));
  stopCamera();
}

function acceptPhoto(target, canvas) {
  if (target === 'tryon') {
    // Encode the same frozen frame before stopCamera clears it. Do not flip or redraw.
    setTryonSource(canvas.toDataURL('image/jpeg', 0.94));
  } else if (target === 'face') {
    resetFacePhoto();
    setFaceCanvas(canvas);
  } else {
    ingestCanvasAsCurrentImage(canvas);
  }
}

function discardNative() {
  pendingNative = null;
  $('nativeChoice').close();
  $('nativeOriginal').removeAttribute('src');
  $('nativeReverse').removeAttribute('src');
}

function acceptNative(direction) {
  if (!pendingNative) return;
  const {target, image} = pendingNative;
  discardNative();
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 960 / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * ratio));
  canvas.height = Math.max(1, Math.round(image.height * ratio));
  const ctx = canvas.getContext('2d');
  if (direction === 'reverse') { ctx.translate(canvas.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.resetTransform();
  acceptPhoto(target, canvas);
}

async function readNativePhoto(file, target) {
  if (!file) return;
  stopCamera();
  const request = cameraRequest;
  try {
    const image = await readImage(file);
    if (request !== cameraRequest || !$('tab-' + target).classList.contains('active')) return;
    pendingNative = {target, image};
    const preview = document.createElement('canvas');
    const ratio = Math.min(1, 480 / Math.max(image.width, image.height));
    preview.width = Math.max(1, Math.round(image.width * ratio));
    preview.height = Math.max(1, Math.round(image.height * ratio));
    preview.getContext('2d').drawImage(image, 0, 0, preview.width, preview.height);
    $('nativeOriginal').src = $('nativeReverse').src = preview.toDataURL('image/jpeg', .92);
    $('nativeChoice').showModal();
  } catch (error) {
    if (request === cameraRequest) showToast(error.message);
  }
}

async function readImage(source) {
  const local = source instanceof File;
  if (local && (source.size === 0 || source.size > 30 * 1024 * 1024)) {
    throw new Error('请选择 30 MB 以内的有效照片');
  }
  const url = local ? URL.createObjectURL(source) : source;
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw new Error('无法读取照片，请改用 JPG 或 PNG 图片');
  } finally {
    if (local) URL.revokeObjectURL(url);
  }
}

async function loadUploadedFile(file, sample = false, analyze = false) {
  if (!file) return;
  stopCamera();
  const token = scanRequest;
  const btn = $('btnPrimaryAction');
  btn.disabled = true;
  btn.textContent = '正在读取照片…';
  try {
    const img = await readImage(file);
    if (token !== scanRequest) return;
    const canvas = $('workCanvas');
    const scale = Math.min(1, 760 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const context = canvas.getContext('2d');
    context.save();
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    context.restore();
    ingestCanvasAsCurrentImage(canvas, sample);
    if (analyze) await runAnalysis();
  } catch (error) {
    if (token === scanRequest) showToast(error.message);
  } finally {
    if (token === scanRequest) {
      btn.disabled = false;
      btn.textContent = state.currentImageData ? '开始测肤' : '拍照测肤';
    }
  }
}

function ingestCanvasAsCurrentImage(canvas, sample = false) {
  const ctx = canvas.getContext('2d');
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  state.currentImageData = imageData;
  state.currentImageUrl = dataUrl;
  state.isSample = sample;
  document.querySelector('.scan-extras').open = false;
  window.scrollTo(0, 0);

  const preview = $('previewImage');
  preview.src = dataUrl;
  preview.hidden = false;
  $('qualityGateCard').hidden = true;
  $('btnReupload').hidden = false;
  $('btnPrimaryAction').textContent = '开始测肤';
  updateCapturePresentation();
}

/**
 * 加载真实自然光素颜示范人像（或暗光失焦门禁测试图），送入同一套像素级 CV 算法实测
 */
function generateSyntheticSample(kind) {
  stopCamera();
  if (kind === 'darkBlur') {
    const canvas = $('workCanvas');
    canvas.width = 360;
    canvas.height = 420;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#191618';
    ctx.fillRect(0, 0, 360, 420);
    ctx.fillStyle = '#2d2320';
    ctx.beginPath();
    ctx.ellipse(180, 210, 95, 128, 0, 0, Math.PI * 2);
    ctx.fill();
    ingestCanvasAsCurrentImage(canvas, true);
    return;
  }

  const sampleUrl = portraitPath(kind === 'oilyRed' ? 3 : 0);
  loadUploadedFile(sampleUrl, true);
}

/* ==================== 执行分析 ==================== */

function collectProfile() {
  state.profile.barrierDamaged = $('flagBarrier').checked;
  state.profile.redFlags = {
    severePainOrOozing: $('flagPain').checked,
    nodularAcne: $('flagNodular').checked,
    changingMole: $('flagMole').checked,
    acuteAllergy: $('flagAllergy').checked
  };
  return JSON.parse(JSON.stringify(state.profile));
}

function renderQualityChecks(container, checks) {
  container.innerHTML = checks
    .map(
      (c) => `
      <div class="check-item ${c.status}">
        <div class="check-item-top">
          <span>${c.label}</span>
          <span>${c.status === 'pass' ? '通过' : c.status === 'warn' ? '提示' : '未达标'}</span>
        </div>
        <div class="check-item-val">${c.valueText}</div>
        <div class="check-item-adv">${c.advice}</div>
      </div>`
    )
    .join('');
}

async function runAnalysis({ allowForceAnalyze = false } = {}) {
  if (!state.currentImageData) {
    $('fileInput').click();
    return;
  }
  const profile = collectProfile();
  const btn = $('btnPrimaryAction');
  btn.disabled = true;
  btn.textContent = '正在解析六分区微光...';

  try {
    const cvResult = analyzeSkinImage(state.currentImageData, { allowForceAnalyze });
    if (cvResult.status === 'rejected') {
      $('qualityGateCard').hidden = false;
      renderQualityChecks($('qualityChecksList'), cvResult.quality.checks);
      $('qualityGateCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    $('qualityGateCard').hidden = true;
    const plan = generateSkinPlan(cvResult, profile);

    const report = {
      id: `rep_${Date.now()}`,
      createdAt: new Date().toISOString(),
      imageUrl: state.currentImageUrl,
      isSample: state.isSample,
      profile,
      cv: cvResult,
      plan,
      vlm: null
    };

    state.latestReport = report;
    updateCapturePresentation();
    renderReportPage(report);
    switchTab('report');
    if (state.settings.autoSaveHistory && !report.isSample) saveReportToHistory(report);
    if (!report.isSample && state.settings.autoAi) reviewIfEnabled(report);
  } catch (error) {
    showToast('分析失败，请换一张清晰的正脸照');
    console.error(error);
  } finally {
    btn.disabled = false;
    btn.textContent = state.currentImageData ? '开始测肤' : '拍照测肤';
  }
}

async function reviewIfEnabled(report) {
  await fetchServerConfig();
  if (report === state.latestReport && state.serverConfig.vlm?.configured &&
      state.settings.autoAi && state.currentImageUrl === report.imageUrl && !report.reviewStarted) {
    await fetchVlmReview(report);
  }
}

async function fetchVlmReview(report) {
  if (report !== state.latestReport || report.isSample || report.reviewStarted) return;
  report.reviewStarted = true;
  const badge = $('vlmBadge');
  const body = $('vlmBody');
  badge.textContent = '云端复核中...';
  body.innerHTML = '<p class="muted">正在结合六分区光学锚点与原图生成多模态复核，请稍候...</p>';

  try {
    const res = await fetch('/api/analyze-vlm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: report.imageUrl,
        mimeType: 'image/jpeg',
        cvResult: report.cv,
        profile: report.profile,
        baumann: report.plan.baumann,
        redFlags: report.plan.redFlags
      })
    });
    const data = await res.json();
    if (state.latestReport !== report) return;
    if (data.ok && data.result) {
      report.vlm = { provider: data.provider, model: data.model, ...data.result };
      renderVlmCard(report);
    } else {
      throw new Error('云端未返回结果');
    }
  } catch {
    if (state.latestReport !== report) return;
    report.reviewStarted = false;
    renderVlmCard(report);
    badge.textContent = '复核失败，已保留本机报告';
  }
}

/* ==================== 报告页渲染 ==================== */

function renderReportPage(report) {
  $('reportEmpty').hidden = true;
  $('reportContent').hidden = false;
  $('reportTitle').textContent = report.isSample ? '样图测肤报告' : '我的肌肤报告';
  $('btnReportScan').textContent = report.isSample ? '测测我的' : '重新测肤';
  $('reportContext').textContent = report.isSample ? '仅供体验 · 不上传照片，不计入个人日记'
    : state.settings.autoSaveHistory ? '正在保存到本机日记…' : '本次未开启自动保存';
  $('reportPortrait').hidden = !report.imageUrl;
  if (report.imageUrl) $('reportPortrait').src = report.imageUrl;

  const { cv, plan } = report;

  const rfCard = $('reportRedFlagCard');
  if (plan.redFlags.triggered) {
    rfCard.hidden = false;
    $('reportRedFlagList').innerHTML = plan.redFlags.alerts.map((a) => `<li>${a}</li>`).join('');
    $('reportRedFlagAction').textContent = plan.redFlags.action;
  } else {
    rfCard.hidden = true;
  }
  $('reportLowConfidenceCard').hidden = !cv.lowConfidence;

  $('overallScoreNum').textContent = cv.overallScore;
  $('personaNickname').textContent = getPersonaName(plan.baumann.code);
  $('baumannAcademic').textContent = plan.baumann.title;
  $('itaSummary').textContent = `ITA° ${cv.ita.angle}° · ${cv.ita.label}`;
  $('baumannSummary').textContent = plan.baumann.summary;
  $('topConcernLine').textContent = `优先关注 · ${cv.topConcerns.map(c => c.label).join('、')}`;

  renderOverlayCanvas(report);
  renderRadarSvg(cv.dimensions);

  $('dimensionBars').innerHTML = DIMENSION_META.map((m) => {
    const val = cv.dimensions[m.id];
    const color = val >= 80 ? '#2D7A67' : val >= 65 ? '#B57632' : '#C13D4D';
    return `
      <div class="dim-row">
        <span>${m.label}</span>
        <div class="dim-track"><div class="dim-fill" style="width:${val}%;background:${color}"></div></div>
        <span class="dim-val" style="color:${color}">${val}</span>
      </div>`;
  }).join('');

  $('comboHint').textContent = cv.isCombinationPattern
    ? `检测到混合肌水油差异（双颊控油分高于 T 区 ${cv.tZoneVsCheekOilDiff} 分），建议 T 区清透控油、两颊温柔保湿。`
    : '全脸水油分布相对均衡，可针对薄弱区域重点护理。';

  $('zoneGrid').innerHTML = Object.values(cv.zones)
    .map(
      (z) => `
      <div class="zone-cell">
        <div class="zone-name">${z.name}</div>
        <div class="zone-scores">
          控油 ${z.scores.oilBalance} · 抗红 ${z.scores.rednessCalm}<br>
          淡斑 ${z.scores.pigmentClarity} · 毛孔 ${z.scores.poreSmoothness} · 平滑 ${z.scores.fineLineFirmness}
        </div>
      </div>`
    )
    .join('');

  renderVlmCard(report);

  const banner = $('safetyBanner');
  if (plan.safetyAudit.interceptCount > 0 || plan.safetyAudit.conflictWarnings.length > 0) {
    banner.className = 'safety-line intercepted';
    const items = plan.safetyAudit.intercepted
      .map((x) => `已拦截「${x.blockedItem}」（${x.reason}），替换为 ${x.safeAlternative}`)
      .concat(plan.safetyAudit.conflictWarnings);
    banner.textContent = `安全规则护航：${items.join('；')}`;
  } else {
    banner.className = 'safety-line';
    banner.textContent = '已通过成分配伍冲突审核，早晚活性成分温和协同不打架。';
  }

  renderRoutineTab(report, state.activeRoutineTab);
  renderQualityChecks($('reportQualityChecks'), cv.quality.checks);
  $('complianceNotice').textContent = plan.complianceNotice;
}

function renderOverlayCanvas(report) {
  const canvas = $('overlayCanvas');
  const ctx = canvas.getContext('2d');
  const img = new Image();
  img.onload = () => {
    if (state.latestReport !== report) return;
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);

    const w = canvas.width;
    const h = canvas.height;

    if (state.activeLayers.has('zones')) {
      ctx.save();
      ctx.strokeStyle = 'rgba(253, 251, 252, 0.82)';
      ctx.lineWidth = Math.max(1.2, w / 250);
      ctx.setLineDash([4, 4]);
      ctx.font = `600 ${Math.max(11, Math.round(w / 29))}px -apple-system, sans-serif`;
      for (const box of report.cv.zoneBoxes) {
        const bx = box.x * w;
        const by = box.y * h;
        const bw = box.width * w;
        const bh = box.height * h;
        ctx.strokeRect(bx, by, bw, bh);
        const label = box.name.split('（')[0];
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = 'rgba(36, 23, 29, 0.65)';
        ctx.fillRect(bx, Math.max(0, by - 18), tw, 17);
        ctx.fillStyle = '#FDFBFC';
        ctx.fillText(label, bx + 5, Math.max(13, by - 5));
      }
      ctx.restore();
    }

    const drawHeatPoints = (points, rgb, radiusRatio) => {
      const r = Math.max(4, w * radiusRatio);
      for (const pt of points) {
        const px = pt.x * w;
        const py = pt.y * h;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        g.addColorStop(0, `rgba(${rgb}, ${(0.46 * pt.intensity).toFixed(2)})`);
        g.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    if (state.activeLayers.has('redness')) drawHeatPoints(report.cv.overlays.redness, '209, 68, 89', 0.028);
    if (state.activeLayers.has('oil')) drawHeatPoints(report.cv.overlays.oil, '224, 166, 70', 0.028);
    if (state.activeLayers.has('pigment')) drawHeatPoints(report.cv.overlays.pigment, '138, 86, 62', 0.024);
    if (state.activeLayers.has('pores')) drawHeatPoints(report.cv.overlays.pores, '106, 114, 178', 0.018);
  };
  img.src = report.imageUrl;
}

function renderRadarSvg(dimensions) {
  const theme = getCurrentTheme();
  const size = 236;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 78;
  const count = DIMENSION_META.length;

  const pointAt = (i, ratio) => {
    const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
    return [cx + Math.cos(angle) * maxR * ratio, cy + Math.sin(angle) * maxR * ratio];
  };

  const grids = [0.33, 0.66, 1]
    .map((r) => {
      const pts = DIMENSION_META.map((_, i) => pointAt(i, r).join(',')).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="${theme.radarGrid}" stroke-width="1"/>`;
    })
    .join('');

  const axes = DIMENSION_META.map((m, i) => {
    const [x, y] = pointAt(i, 1);
    const [lx, ly] = pointAt(i, 1.24);
    return `
      <line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${theme.radarGrid}"/>
      <text x="${lx}" y="${ly}" text-anchor="middle" dominant-baseline="middle" font-size="12" fill="${theme.radarText}">${m.short}</text>`;
  }).join('');

  const dataPts = DIMENSION_META.map((m, i) => pointAt(i, dimensions[m.id] / 100).join(',')).join(' ');
  $('radarContainer').innerHTML = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      ${grids}
      ${axes}
      <polygon points="${dataPts}" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="2"/>
    </svg>`;
}

function renderVlmCard(report) {
  const badge = $('vlmBadge');
  const body = $('vlmBody');
  const sub = $('vlmCardSub');

  if (report.vlm) {
    badge.textContent = `${report.vlm.model} 已精评`;
    sub.textContent = '已完成云端多模态 6 维精细语义点评与本机成分安全二次审核。';
    const fd = report.vlm.fineDetails || {};
    const fineCards = [
      { label: '痘痘与闭口', item: fd.acneAndClosedComedones },
      { label: '黑头 vs 脂质微丝', item: fd.blackheadVsFilament },
      { label: '黑眼圈分型', item: fd.darkCircles },
      { label: '毛孔形态', item: fd.poreMorphology },
      { label: '眼纹与法令纹', item: fd.linesAndFolds },
      { label: '红印 PIE vs 黑印 PIH', item: fd.pieVsPih }
    ];

    const safetyNote =
      report.vlm.safetyAudit?.interceptCount > 0
        ? `<p class="safety-line intercepted" style="margin-top:10px">安全护栏生效：本机成分规则已自动拦截云端建议中的 ${report.vlm.safetyAudit.interceptCount} 项高刺激成分并替换为屏障修护方案。</p>`
        : '';

    body.innerHTML = `
      <p class="vlm-insight">${report.vlm.expertInsight || '已完成多模态局部皮肤观察。'}</p>
      <div class="fine-grid">
        ${fineCards
          .map(
            (c) => `
          <div class="fine-cell">
            <div class="fine-label">${c.label}</div>
            <div class="fine-type">${c.item?.type || '状态平稳'}</div>
            <p class="fine-detail">${c.item?.detail || '暂未发现需要特别干预的明显外观特征。'}</p>
          </div>`
          )
          .join('')}
      </div>
      ${
        report.vlm.priorityIngredients?.length || report.vlm.cautionIngredients?.length
          ? `<div class="vlm-ing-summary">
               ${report.vlm.priorityIngredients?.length ? `<div><strong>优先关注成分：</strong>${report.vlm.priorityIngredients.join(' · ')}</div>` : ''}
               ${report.vlm.cautionIngredients?.length ? `<div><strong>现阶段慎用避坑：</strong>${report.vlm.cautionIngredients.join(' · ')}</div>` : ''}
             </div>`
          : ''
      }
      ${safetyNote}`;
    return;
  }

  badge.textContent = report.isSample ? '样图体验' : '本机分析';
  sub.textContent = '本机六分区报告已生成。';
  body.replaceChildren();
  if (report.isSample) {
    sub.textContent = '样图只在本机分析，不会发往云端。';
  } else if (state.serverConfig.vlm?.configured) {
    sub.textContent = '继续复核会把本次报告的照片和肤质问卷发送给云端 AI 服务。';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'link-action';
    trigger.id = 'btnTriggerVlmNow';
    trigger.textContent = '上传本次照片并复核';
    trigger.onclick = () => fetchVlmReview(report);
    body.append(trigger);
  } else {
    sub.textContent = '云端复核暂不可用，你仍可查看本机报告。';
  }
}

function renderRoutineTab(report, tab) {
  state.activeRoutineTab = tab;
  document.querySelectorAll('.routine-seg .seg-opt').forEach((b) => {
    b.classList.toggle('active', b.dataset.rtab === tab);
  });

  const listEl = $('routineList');
  const { routine, avoidList, lifestyle } = report.plan;

  if (tab === 'am' || tab === 'pm') {
    const steps = routine[tab] || [];
    listEl.innerHTML = steps
      .map(
        (s) => `
        <div class="timeline-step">
          <div class="step-top">
            <span class="step-name">${s.step}</span>
            <span class="step-freq">${s.frequency || ''}</span>
          </div>
          <div class="step-ing">${s.ingredient}</div>
          <p class="step-guide">${s.guidance}</p>
        </div>`
      )
      .join('');
    return;
  }

  listEl.innerHTML = `
    ${(routine.weekly || [])
      .map(
        (w) => `
      <div class="timeline-step">
        <div class="step-top">
          <span class="step-name">${w.title}</span>
          <span class="step-freq">${w.frequency}</span>
        </div>
        <p class="step-guide">${w.guidance}</p>
      </div>`
      )
      .join('')}
    <div class="timeline-step">
      <div class="step-top"><span class="step-name">现阶段避坑清单</span></div>
      <ul class="plain-list">${avoidList.map((a) => `<li>${a}</li>`).join('')}</ul>
    </div>
    <div class="timeline-step">
      <div class="step-top"><span class="step-name">作息与饮食节律</span></div>
      <ul class="plain-list">${lifestyle.map((l) => `<li>${l}</li>`).join('')}</ul>
    </div>`;
}

/* ==================== 一键生成小红书 3:4 精致晒图海报 + 预览弹窗 + 笔记文案 ==================== */

let latestPosterDataUrl = '';
let latestPosterFilename = '';

function buildXiaohongshuNoteCopy(report) {
  const persona = getPersonaName(report.plan.baumann.code);
  const top1 = report.cv.topConcerns[0];
  const top2 = report.cv.topConcerns[1];
  const keyStep = report.plan.routine.pm[1] || report.plan.routine.am[1];
  const keyIng = keyStep ? keyStep.ingredient.split('（')[0] : '神经酰胺与泛醇B5';
  return `原来我不是乱长闭口，测出来是「${persona}」(${report.plan.baumann.code}) ✨
综合评分 ${report.cv.overallScore} 分，最需要优先照顾的是 ${top1.label}(${top1.score}分) 和 ${top2.label}(${top2.score}分)！
难怪之前盲目叠加猛药反而越护越红，先老老实实回归精简修护，重点盯紧 ${keyIng} 打卡 14 天再复测对比～

#光学测肤 #我的真实肤质 #护肤功课 #科学护肤 #${report.plan.baumann.code}肤质`;
}

function drawRoundedPortrait(ctx, img, x, y, w, h, radius) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.clip();

  // cover 裁切居中
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = (img.height - sh) * 0.25;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();

  ctx.strokeStyle = 'rgba(166, 61, 87, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.stroke();
}

function openXiaohongshuPosterModal(report) {
  if (!report) return;
  const canvas = $('posterCanvas');
  const W = 1080;
  const H = 1440;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const finishRender = (portraitImg) => {
    const theme = getCurrentTheme();
    const p = theme.poster;
    // 1. 跟随当前选中的 5 套高定主题渲染渐变画报底
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, p.bgStops[0]);
    bgGrad.addColorStop(0.55, p.bgStops[1]);
    bgGrad.addColorStop(1, p.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = p.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    // 2. 刊头
    ctx.fillStyle = p.ink;
    ctx.font = '700 34px "Songti SC", Georgia, serif';
    ctx.fillText(`${theme.wordmarkEn}  ${theme.wordmarkCn}`, 92, 118);
    ctx.fillStyle = p.muted;
    ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
    const dateStr = new Date(report.createdAt).toLocaleDateString('zh-CN');
    ctx.textAlign = 'right';
    ctx.fillText(`光学测肤报告  ${dateStr}`, W - 92, 118);
    ctx.textAlign = 'left';

    ctx.strokeStyle = p.divider;
    ctx.beginPath();
    ctx.moveTo(92, 146);
    ctx.lineTo(W - 92, 146);
    ctx.stroke();

    // 3. 左侧大号评分 + 右侧素颜圆角镜框
    ctx.fillStyle = p.accent;
    ctx.font = '700 148px "Songti SC", Georgia, serif';
    ctx.fillText(String(report.cv.overallScore), 92, 298);

    ctx.fillStyle = p.muted;
    ctx.font = '500 26px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText('综合肤质分 / 100', 292, 290);

    ctx.fillStyle = p.ink;
    ctx.font = '700 46px "Songti SC", "PingFang SC", serif';
    ctx.fillText(getPersonaName(report.plan.baumann.code), 92, 378);

    ctx.fillStyle = p.accentDeep;
    ctx.font = '500 25px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(`${report.plan.baumann.code}  ·  ITA° ${report.cv.ita.angle}°`, 92, 426);

    if (portraitImg) {
      drawRoundedPortrait(ctx, portraitImg, W - 322, 178, 230, 274, 28);
    }

    // 4. 六维极简刻度条
    let y = 516;
    ctx.fillStyle = p.ink;
    ctx.font = '700 30px "Songti SC", "PingFang SC", serif';
    ctx.fillText('六维肤质表现', 92, y);
    y += 44;

    for (const m of DIMENSION_META) {
      const val = report.cv.dimensions[m.id];
      ctx.fillStyle = p.ink;
      ctx.font = '500 27px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(m.label, 92, y);

      const barX = 248;
      const barW = 620;
      ctx.fillStyle = p.track;
      ctx.fillRect(barX, y - 15, barW, 11);

      ctx.fillStyle = val >= 80 ? '#2D7A67' : val >= 65 ? '#B57632' : p.accent;
      ctx.fillRect(barX, y - 15, (barW * val) / 100, 11);

      ctx.textAlign = 'right';
      ctx.fillStyle = p.ink;
      ctx.font = '700 28px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(String(val), W - 92, y);
      ctx.textAlign = 'left';
      y += 58;
    }

    // 5. 核心配方建议摘要
    y += 20;
    ctx.strokeStyle = p.divider;
    ctx.beginPath();
    ctx.moveTo(92, y);
    ctx.lineTo(W - 92, y);
    ctx.stroke();

    y += 50;
    ctx.fillStyle = p.ink;
    ctx.font = '700 30px "Songti SC", "PingFang SC", serif';
    ctx.fillText('专属不踩雷护肤关键词', 92, y);

    y += 46;
    const picks = [...report.plan.routine.am.slice(1, 3), ...report.plan.routine.pm.slice(1, 2)];
    ctx.font = '500 25px -apple-system, "PingFang SC", sans-serif';
    for (const step of picks) {
      ctx.fillStyle = p.accent;
      ctx.fillText(`• ${step.step}`, 92, y);
      ctx.fillStyle = p.muted;
      const text = step.ingredient.length > 30 ? `${step.ingredient.slice(0, 30)}...` : step.ingredient;
      ctx.fillText(text, 92, y + 36);
      y += 84;
    }

    // 6. 底部精致注脚与引流入口卡片
    drawPosterFooter(ctx, W, H, p, theme, '日常皮肤外观参考 · 非医疗诊断');

    latestPosterDataUrl = canvas.toDataURL('image/png');
    latestPosterFilename = `浅光-测肤报告-${report.plan.baumann.code}-${report.cv.overallScore}分.png`;
    $('posterModalTitle').textContent = '小红书 3:4 测肤晒图海报';
    $('posterPreviewImg').src = latestPosterDataUrl;
    $('xhsCopyText').textContent = buildXiaohongshuNoteCopy(report);
    $('posterModal').hidden = false;
  };

  const img = new Image();
  img.onload = () => finishRender(img);
  img.onerror = () => finishRender(null);
  img.src = report.imageUrl;
}

/* ==================== GlowUp AI 虚拟试妆 + 试发型工作室 ==================== */

function renderTryonPresetGrids() {
  renderStudio(state.tryon, MAKEUP_PRESETS, HAIR_PRESETS, resetMakeover);
}

function loadEntryPoint() {
  if (location.hash === '#tryon') switchTab('tryon');
  if (location.hash === '#face' || new URLSearchParams(location.search).get('page') === 'face') switchTab('face');
  if (PRIVATE || !location.hash.startsWith('#look=')) return;
  const [makeup,hair,color,mode]=location.hash.slice(6).split(',');
  state.tryon.makeupId=getMakeupPreset(makeup).id;
  state.tryon.hairId=getHairPreset(hair).id;
  state.tryon.colorId=COLORS.find(c=>c[0]===color)?.[0] || 'keep';
  document.querySelector(mode==='reference'?'[data-tryon-mode="reference"]':'[data-tryon-mode="preset"]').click();
  renderTryonPresetGrids();
  switchTab('tryon');
  history.replaceState(null,'',location.pathname+location.search);
  showToast('搭配已带入，请重新选图');
}

function setCompareSliderPosition(pct) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(Number(pct)) ? Number(pct) : 50));
  state.tryon.sliderPct = clamped;
  const beforeImg = $('tryonBeforeImg');
  const divider = $('compareDivider');
  const range = $('compareRange');
  if (beforeImg && state.tryon.resultImageUrl) {
    beforeImg.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`;
  }
  if (divider) divider.style.left = `${clamped}%`;
  if (range) range.value = String(clamped);
}

function renderTryonMirror() {
  const beforeImg = $('tryonBeforeImg');
  const afterImg = $('tryonAfterImg');
  const empty = $('tryonEmpty');
  const sliderUi = $('compareSliderUi');

  const hasPhoto = Boolean(state.tryon.sourceImageUrl);
  const canImport = !hasPhoto && state.currentImageUrl && !state.isSample;
  $('clearPortrait').hidden = !hasPhoto || !$('tryonLoading').hidden;
  $('btnTryonCamera').disabled = $('btnTryonUpload').disabled = !$('tryonLoading').hidden;
  $('tryonFromScan').hidden = !canImport;
  $('photoActions').hidden = !canImport;
  if (!state.tryon.sourceImageUrl) {
    beforeImg.hidden = true;
    afterImg.hidden = true;
    sliderUi.hidden = true;
    beforeImg.removeAttribute('src');
    afterImg.removeAttribute('src');
    $('tryonResultActions').hidden = true;
    empty.hidden = false;
    return;
  }

  empty.hidden = true;
  beforeImg.src = state.tryon.sourceImageUrl;
  beforeImg.hidden = false;

  if (state.tryon.resultImageUrl) {
    afterImg.src = state.tryon.resultImageUrl;
    afterImg.hidden = false;
    sliderUi.hidden = false;
    setCompareSliderPosition(state.tryon.sliderPct);
    $('tryonResultActions').hidden = false;
  } else {
    beforeImg.style.clipPath = 'none';
    afterImg.hidden = true;
    sliderUi.hidden = true;
    $('tryonResultActions').hidden = true;
  }
}

function resizeDataUrlForEdit(srcUrl, maxDim = 640) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      c.width = Math.max(128, Math.round(img.width * scale));
      c.height = Math.max(128, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => reject(new Error('图片预处理失败'));
    img.src = srcUrl;
  });
}

let tryonRevision = 0;
const photoRequest = {source: 0, ref: 0};

function resetMakeover() {
  $('allowTryon').checked = false;
  ++tryonRevision;
  state.tryon.resultImageUrl = null;
  state.tryon.guide = null;
  $('makeoverGuideBox').hidden = true;
  $('tryonStatusMsg').hidden = true;
  $('btnRunTryon').textContent = '生成试妆效果';
  renderTryonMirror();
}

function setTryonSource(url) {
  ++photoRequest.source;
  state.tryon.sourceImageUrl = url;
  resetMakeover();
}


async function loadTryonFile(file, target) {
  if (!file) return;
  const revision = ++photoRequest[target];
  try {
    const img = await readImage(file);
    if (revision !== photoRequest[target]) return;
    const scale = Math.min(1, 680 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', 0.88);
    if (target === 'ref') {
      state.tryon.referenceImageUrl = dataUrl;
      $('refPreviewImg').src = dataUrl;
      $('refPreviewImg').hidden = false;
      $('refUploadHint').hidden = true;
      resetMakeover();
    } else {
      setTryonSource(dataUrl);
    }
  } catch (error) {
    if (revision === photoRequest[target]) showToast(error.message);
  }
}

async function runTryonMakeover() {
  if ($('btnRunTryon').disabled) return;
  const gate = checkFeatureAccess(state.membership, 'tryon');
  if (!gate.allowed) {
    openProModal(gate.message);
    return;
  }
  let completed=false;
  const revision = ++tryonRevision;
  const msg = $('tryonStatusMsg');
  if (!state.tryon.sourceImageUrl) {
    msg.hidden = false;
    msg.style.color = '#C13D4D';
    msg.textContent = '请先拍照或上传自己的正脸照。';
    showToast(msg.textContent);
    $('btnTryonCamera').scrollIntoView({block:'center'});
    return;
  }
  if (state.tryon.mode === 'reference' && !state.tryon.referenceImageUrl) {
    msg.hidden = false;
    msg.style.color = '#C13D4D';
    msg.textContent = '请选择一张带妆参考图。';
    return;
  }

  if (!$('allowTryon')?.checked) {
    msg.textContent = '请先勾选上方照片授权确认框，再生成试妆效果。';
    msg.hidden = false;
    msg.style.color = '#A23438';
    $('allowTryon')?.focus();
    return;
  }
  const btn = $('btnRunTryon');
  btn.disabled = true;
  btn.textContent = 'AI 正在为你精细上妆...';
  $('tryonLoading').hidden = false;
  renderTryonMirror();
  msg.hidden = true;
  $('makeoverGuideBox').hidden = true;

  try {
    const srcSmall = await resizeDataUrlForEdit(state.tryon.sourceImageUrl, 576);
    const refSmall =
      state.tryon.mode === 'reference' && state.tryon.referenceImageUrl
        ? await resizeDataUrlForEdit(state.tryon.referenceImageUrl, 576)
        : null;

    if (revision !== tryonRevision) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 125000);
    const started = performance.now();
    let data;
    try {
      const res = await fetch(TRYON_ENDPOINT, {
        method: 'POST',
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consent: true,
          imageBase64: srcSmall,
          referenceImageBase64: refSmall,
          makeupId: state.tryon.makeupId,
          hairId: state.tryon.hairId,
          colorId: state.tryon.colorId,
          customNote: $('tryonCustomNote').value.slice(0, 60)
        })
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          data = {
            ok: false,
            message: '当前公网纯静态版暂未绑定独立云端出图代理（同 Wi-Fi 电脑完整版可直接实时 AI 出图）。你可先自由搭配妆容、发型与发色。'
          };
        } else {
          data = await res.json().catch(() => ({ ok: false, message: '试妆服务暂时无法访问，请稍后再试。' }));
        }
      } else {
        if(!/^image\/(jpeg|png|webp)/.test(res.headers.get('content-type')||'')) throw Error();
        const blob=await res.blob();
        const resultImageUrl=await new Promise((resolve,reject)=>{
          const reader=new FileReader(); reader.onload=()=>resolve(reader.result);
          reader.onerror=reject;reader.readAsDataURL(blob);
        });
        const decoded=new Image();decoded.src=resultImageUrl;await decoded.decode();
        data={ok:true,resultImageUrl,latencyMs:performance.now()-started,usedReference:!!refSmall};
      }
    } finally {clearTimeout(timeout)}
    if (revision !== tryonRevision) return;
    if (!data.ok || !data.resultImageUrl) {
      msg.hidden = false;
      msg.style.color = '#C13D4D';
      msg.textContent = data.message || 'AI 试妆未能返回结果，请稍后重试。';
      return;
    }

    completed=true;
    state.membership = consumeFeatureQuota(state.membership, 'tryon');
    saveMembership();
    state.tryon.resultImageUrl = data.resultImageUrl;
    state.tryon.usedReference = Boolean(data.usedReference);
    state.tryon.sliderPct = 46;
    renderTryonMirror();
    msg.hidden = false;
    msg.style.color = '#178870';
    msg.textContent = `上妆完成（耗时 ${(data.latencyMs / 1000).toFixed(1)}s），左右拖动上方滑杆对比素颜与妆后！`;
  } catch (err) {
    if (revision !== tryonRevision) return;
    msg.hidden = false;
    msg.style.color = '#C13D4D';
    msg.textContent = '云端连接中断或超时，请检查网络。为避免重复消耗额度，未自动重试。';
  } finally {
    $('tryonLoading').hidden = true;
    renderTryonMirror();
    btn.disabled = false;
    btn.textContent = state.tryon.resultImageUrl ? '再换一套风格试妆' : '生成试妆效果';
    if (revision === tryonRevision && !msg.hidden) {
      (completed ? $('tryonMirror') : msg).scrollIntoView({block:'center'});
    }
  }
}

async function runMakeoverGuide() {
  if (!state.tryon.resultImageUrl) return;
  const revision = tryonRevision;
  const btn = $('btnGenMakeoverGuide');
  btn.disabled = true;
  btn.textContent = '正在为你拆解 4 步化妆教程与显白色号...';

  try {
    const imgForVlm = await resizeDataUrlForEdit(state.tryon.resultImageUrl, 640);
    if (revision !== tryonRevision) return;
    const skinContext = state.latestReport?.imageUrl === state.tryon.sourceImageUrl
      ? {
          ita: state.latestReport.cv.ita,
          baumannCode: state.latestReport.plan.baumann.title,
          topConcerns: state.latestReport.cv.topConcerns
        }
      : {};

    const res = await fetch('/api/makeover-guide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: imgForVlm,
        makeupId: state.tryon.makeupId,
        hairId: state.tryon.hairId,
        colorId: state.tryon.colorId,
        usedReference: state.tryon.usedReference,
        skinContext
      })
    });
    const data = await res.json();
    if (revision !== tryonRevision) return;
    if (!data.ok || !data.guide) {
      alert(data.message || '生成化妆教程失败，请稍后重试。');
      return;
    }

    state.tryon.guide = data.guide;
    $('guideSummaryText').textContent = data.guide.lookSummary;
    const sp = data.guide.shadePicks || {};
    $('guideShadesGrid').innerHTML = [
      ['推荐底妆色调', sp.foundation],
      ['推荐腮红色系', sp.blush],
      ['显白口红色系', sp.lip],
      ['发型打理建议', sp.hairAdvice]
    ]
      .map(
        ([k, v]) => `
        <div class="fine-cell">
          <div class="fine-label">${k}</div>
          <p class="fine-detail" style="margin-top:4px;font-weight:600">${v || '-'}</p>
        </div>`
      )
      .join('');

    $('guideStepsList').innerHTML = (data.guide.steps || [])
      .map(
        (s, i) => `
        <div class="timeline-step">
          <div class="step-top"><span class="step-name">Step ${i + 1} · ${s.step}</span></div>
          <p class="step-guide">${s.technique}</p>
          ${s.avoid ? `<div class="step-ing" style="margin-top:4px">避坑：${s.avoid}</div>` : ''}
        </div>`
      )
      .join('');

    $('makeoverGuideBox').hidden = false;
    $('makeoverGuideBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch {
    if (revision === tryonRevision) showToast('暂时无法生成教程，请稍后重试');
  } finally {
    btn.disabled = false;
    btn.textContent = '重新生成 4 步化妆教程与色号';
  }
}

function openTryonComparisonPosterModal() {
  if (!state.tryon.sourceImageUrl || !state.tryon.resultImageUrl) return;
  const canvas = $('posterCanvas');
  const W = 1080;
  const H = 1440;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const theme = getCurrentTheme();
  const p = theme.poster;

  const loadImg = (src) =>
    new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = src;
    });

  Promise.all([loadImg(state.tryon.sourceImageUrl), loadImg(state.tryon.resultImageUrl)]).then(([beforeIm, afterIm]) => {
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, p.bgStops[0]);
    bgGrad.addColorStop(0.55, p.bgStops[1]);
    bgGrad.addColorStop(1, p.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = p.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    // 刊头
    ctx.fillStyle = p.ink;
    ctx.font = '700 34px "Songti SC", Georgia, serif';
    ctx.fillText(`${theme.wordmarkEn}  ${theme.wordmarkCn}`, 92, 118);
    ctx.fillStyle = p.muted;
    ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('AI 变美试妆对比', W - 92, 118);
    ctx.textAlign = 'left';

    ctx.strokeStyle = p.divider;
    ctx.beginPath();
    ctx.moveTo(92, 146);
    ctx.lineTo(W - 92, 146);
    ctx.stroke();

    const makeupName = state.tryon.usedReference ? '参考图同款仿妆' : getMakeupPreset(state.tryon.makeupId).name;
    const hairName = hairLabel(state.tryon);

    ctx.fillStyle = p.ink;
    ctx.font = '700 50px "Songti SC", "PingFang SC", serif';
    ctx.fillText(`${makeupName}`, 92, 232);
    ctx.fillStyle = p.accent;
    ctx.font = '600 28px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(`发型发色：${hairName}   ·   100% 保留本人五官`, 92, 282);

    // 左右大幅 Before / After 对比镜
    const cardW = 434;
    const cardH = 680;
    const topY = 336;
    if (beforeIm) drawRoundedPortrait(ctx, beforeIm, 92, topY, cardW, cardH, 26);
    if (afterIm) drawRoundedPortrait(ctx, afterIm, 554, topY, cardW, cardH, 26);

    // 轻标签
    ctx.fillStyle = 'rgba(24, 41, 36, 0.65)';
    ctx.fillRect(114, topY + 22, 120, 44);
    ctx.fillRect(576, topY + 22, 138, 44);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 24px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText('BEFORE', 128, topY + 52);
    ctx.fillText('AFTER ✨', 590, topY + 52);

    // 底部风格摘要
    ctx.fillStyle = p.ink;
    ctx.font = '700 32px "Songti SC", "PingFang SC", serif';
    ctx.fillText('素颜 vs AI 试妆一键上脸实测', 92, 1110);
    ctx.fillStyle = p.muted;
    ctx.font = '400 26px -apple-system, "PingFang SC", sans-serif';
    const subLine = state.tryon.guide?.lookSummary
      ? state.tryon.guide.lookSummary.slice(0, 36)
      : '先试妆再买彩妆，不花冤枉钱轻松找到你的本命妆造。';
    ctx.fillText(subLine, 92, 1166);

    if (state.tryon.guide?.shadePicks?.lip) {
      ctx.fillStyle = p.accentDeep;
      ctx.font = '600 25px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(`显白色号灵感：${state.tryon.guide.shadePicks.lip.slice(0, 32)}`, 92, 1226);
    }

    drawPosterFooter(ctx, W, H, p, theme, 'AI 虚拟试妆预览 · 非医疗建议');

    latestPosterDataUrl = canvas.toDataURL('image/png');
    latestPosterFilename = `浅光-试妆对比-${makeupName}.png`;
    $('posterModalTitle').textContent = '小红书 3:4 素颜 vs 试妆对比海报';
    $('posterPreviewImg').src = latestPosterDataUrl;
    $('xhsCopyText').textContent = `姐妹们看下这个对比！原相机素颜 vs AI 一键试妆「${makeupName}」+「${hairName}」✨
居然 100% 保留了我的五官没有换脸，妆前先试好风格和发色再买彩妆真的太省钱了！
你们觉得左边素颜自然，还是右边这套更显白？评论区帮我选一下～

#AI试妆 #我的本命妆容 #${makeupName} #小红书美妆 #低成本变美`;
    $('posterModal').hidden = false;
  });
}

// 单张正脸照。换图时让上一张照片的解码和复核结果失效。
let faceRevision = 0;
function showFacePreview(visible) {
  $('faceEmpty').hidden = visible;
  $('ownFace').hidden = $('clearFace').hidden = $('faceHint').hidden = !visible;
}

function resetFacePhoto() {
  ++faceRevision;
  Object.assign(state.faceScore, {sourceImageUrl:null, sourceImageData:null, geo:null, rating:null});
  $('flipFacePhoto').hidden = true;
  $('facePhoto').removeAttribute('src');
  showFacePreview(false);
  $('facePicker').hidden = false;
  $('faceMeasureBlock').hidden = $('faceReportContent').hidden = true;
  $('btnFaceAnalyze').hidden = $('faceScoreStatus').hidden = true;
  $('faceMeasureCanvas').width = 0;
}

function faceMessage(message) {
  $('faceScoreStatus').textContent = message;
  $('faceScoreStatus').hidden = !message;
}

function setFaceCanvas(canvas) {
  state.faceScore.sourceImageData = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  state.faceScore.sourceImageUrl = canvas.toDataURL('image/jpeg', 0.92);
  showFacePreview(true);
  $('facePhoto').src = state.faceScore.sourceImageUrl;
  $('btnFaceAnalyze').hidden = false;
  $('flipFacePhoto').hidden = false;
}

async function loadFacePhoto(source) {
  if (!source) return;
  resetFacePhoto();
  const revision = faceRevision;
  try {
    const img = await readImage(source);
    if (revision !== faceRevision) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 760 / Math.max(img.width, img.height));
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    setFaceCanvas(canvas);
  } catch (error) {
    if (revision === faceRevision) faceMessage(error.message);
  }
}

function drawFaceMeasureCanvas() {
  const geo = state.faceScore.geo;
  if (!geo || !state.faceScore.sourceImageUrl) return;
  const canvas = $('faceMeasureCanvas');
  const ctx = canvas.getContext('2d');
  const img = new Image();
  img.onload = () => {
    if (state.faceScore.geo !== geo) return;
    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);

    const w = canvas.width;
    const h = canvas.height;
    const fb = geo.faceBox;
    const fx0 = fb.x * w;
    const fx1 = (fb.x + fb.width) * w;
    const fy0 = fb.y * h;
    const fy1 = (fb.y + fb.height) * h;

    // 1. 中轴对称虚线
    if (state.faceScore.activeLayers.has('axis')) {
      ctx.save();
      ctx.strokeStyle = 'rgba(23, 198, 163, 0.9)';
      ctx.lineWidth = Math.max(1.5, w / 260);
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(geo.axisX * w, Math.max(12, fy0 - 16));
      ctx.lineTo(geo.axisX * w, Math.min(h - 12, fy1 + 16));
      ctx.stroke();
      ctx.restore();
    }

    // 2. 三庭 4 条水平黄金标尺 + 右侧精确百分比
    if (state.faceScore.activeLayers.has('courts')) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = Math.max(1.4, w / 280);
      const fontSize = Math.max(12, Math.round(w / 28));
      ctx.font = `600 ${fontSize}px -apple-system, "PingFang SC", sans-serif`;

      const lineLeft = Math.max(14, fx0 - w * 0.06);
      const lineRight = Math.min(w - 14, fx1 + w * 0.06);

      for (let i = 0; i < geo.threeCourtLines.length; i++) {
        const line = geo.threeCourtLines[i];
        const py = line.y * h;
        ctx.beginPath();
        ctx.moveTo(lineLeft, py);
        ctx.lineTo(lineRight, py);
        ctx.stroke();

        if (i > 0) {
          const prevY = geo.threeCourtLines[i - 1].y * h;
          const midY = (prevY + py) / 2;
          const text = line.label;
          const tw = ctx.measureText(text).width + 12;
          const tx = Math.min(w - tw - 8, lineRight - tw + 4);
          ctx.fillStyle = 'rgba(24, 41, 36, 0.74)';
          ctx.fillRect(tx, midY - fontSize * 0.7, tw, fontSize * 1.4);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(text, tx + 6, midY + fontSize * 0.35);
        }
      }
      ctx.restore();
    }

    // 3. 五眼 6 条垂直刻度线
    if (state.faceScore.activeLayers.has('eyes')) {
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 232, 206, 0.72)';
      ctx.lineWidth = Math.max(1.1, w / 340);
      ctx.setLineDash([3, 4]);
      const ey0 = fy0 + (fy1 - fy0) * 0.22;
      const ey1 = fy0 + (fy1 - fy0) * 0.56;
      for (const nx of geo.fiveEyeLines) {
        const px = nx * w;
        ctx.beginPath();
        ctx.moveTo(px, ey0);
        ctx.lineTo(px, ey1);
        ctx.stroke();
      }
      ctx.restore();
    }

    $('faceMeasureBlock').hidden = false;
  };
  img.src = state.faceScore.sourceImageUrl;
}

function renderFaceScoreReport(geo, rating, sourceLabel = '本机估算') {
  const data = rating || geo;
  $('faceReportContent').hidden = false;
  $('faceOverallNum').textContent = Number(data.overallScore).toFixed(1);
  $('facePotentialNum').textContent = Number(data.potentialScore).toFixed(1);
  $('facePercentileLine').textContent = `三庭比例估算 ${geo.threeCourtRatio.upper}% : ${geo.threeCourtRatio.middle}% : ${geo.threeCourtRatio.lower}%`;
  $('faceArchetypeTitle').textContent = data.styleArchetype;
  $('faceShapeBadge').textContent = `${data.faceShape} · 宽高比 ${geo.aspectRatio}`;
  $('faceArchetypeSummary').textContent = data.archetypeSummary || geo.faceShapeNote;
  $('faceEngineTag').textContent = sourceLabel;

  $('faceSubscoreBars').innerHTML = FACE_SUBSCORE_META.map((m) => {
    const val = data.subscores[m.id] ?? 80;
    const color = val >= 84 ? '#178870' : val >= 76 ? '#B57632' : '#C13D4D';
    return `
      <div class="dim-row">
        <span>${m.label}</span>
        <div class="dim-track"><div class="dim-fill" style="width:${val}%;background:${color}"></div></div>
        <span class="dim-val" style="color:${color}">${val}</span>
      </div>`;
  }).join('');

  $('faceHighlightsList').innerHTML = (data.highlights || []).map((t) => `<li>${t}</li>`).join('');
  $('faceUpgradesList').innerHTML = (data.upgrades || []).map((t) => `<li>${t}</li>`).join('');

  const sg = data.stylingGuide || geo.stylingGuide;
  $('faceStylingGrid').innerHTML = [
    ['最衬眉形', sg.browShape],
    ['轮廓发型', sg.hairAdvice],
    ['耳饰 / 镜框', sg.accessory],
    ['最出片角度', sg.cameraAngle]
  ]
    .map(
      ([k, v]) => `
      <div class="fine-cell">
        <div class="fine-label">${k}</div>
        <p class="fine-detail" style="margin-top:4px;font-weight:600">${v}</p>
      </div>`
    )
    .join('');

  const rec = data.recommendedTryon || geo.recommendedTryon;
  const mPreset = getMakeupPreset(rec.makeupId);
  const hPreset = getHairPreset(rec.hairId);
  $('faceBridgeTitle').textContent = `为你匹配的本命妆造：${mPreset.name} + ${hPreset.name}`;
  $('faceBridgeReason').textContent = rec.reason || '';
}

async function runFaceScoreAnalysis() {
  const face = state.faceScore;
  if (!face.sourceImageData || face.geo) return;
  const revision = faceRevision;
  const geo = analyzeFaceGeometry(face.sourceImageData);
  if (geo.status === 'rejected') {
    faceMessage('请换一张光线均匀、清晰居中的正脸照。');
    return;
  }
  face.geo = geo;
  $('facePicker').hidden = true;
  faceMessage('');
  drawFaceMeasureCanvas();
  renderFaceScoreReport(geo, null, '本机估算');
  if ($('tab-face').classList.contains('active')) window.scrollTo(0, 0);
  if (PRIVATE || !state.settings.autoAi) return;
  await fetchServerConfig();
  if (revision !== faceRevision || !state.settings.autoAi || !state.serverConfig.vlm?.configured) return;
  faceMessage('正在复核这张正脸照…');
  try {
    const response = await fetch('/api/face-rating', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({imageBase64: face.sourceImageUrl, geoResult: geo})
    });
    const result = await response.json();
    if (revision !== faceRevision) return;
    if (!state.settings.autoAi) return faceMessage('');
    if (!response.ok || !result.ok || !result.rating) throw new Error();
    renderFaceScoreReport(geo, result.rating, 'AI 复核');
    face.rating = result.rating;
    faceMessage('');
  } catch {
    if (revision === faceRevision) faceMessage('云端复核未完成，已保留本机结果。');
  }
}

function openFaceScorePosterModal() {
  const geo = state.faceScore.geo;
  if (!geo) return;
  const data = state.faceScore.rating || geo;
  const canvas = $('posterCanvas');
  const W = 1080;
  const H = 1440;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const theme = getCurrentTheme();
  const p = theme.poster;

  const measureImgUrl = $('faceMeasureCanvas').toDataURL('image/jpeg', 0.92);
  const portraitIm = new Image();
  portraitIm.onload = () => {
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, p.bgStops[0]);
    bgGrad.addColorStop(0.55, p.bgStops[1]);
    bgGrad.addColorStop(1, p.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = p.frame;
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    ctx.fillStyle = p.ink;
    ctx.font = '700 34px "Songti SC", Georgia, serif';
    ctx.fillText(`${theme.wordmarkEn}  ${theme.wordmarkCn}`, 92, 118);
    ctx.fillStyle = p.muted;
    ctx.font = '400 24px -apple-system, "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('骨相与颜值报告', W - 92, 118);
    ctx.textAlign = 'left';

    ctx.strokeStyle = p.divider;
    ctx.beginPath();
    ctx.moveTo(92, 146);
    ctx.lineTo(W - 92, 146);
    ctx.stroke();

    // 左侧双分 + 右侧带三庭五眼标尺实测图
    ctx.fillStyle = p.accent;
    ctx.font = '700 132px "Songti SC", Georgia, serif';
    ctx.fillText(Number(data.overallScore).toFixed(1), 92, 286);
    ctx.fillStyle = p.muted;
    ctx.font = '500 26px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(`颜值综合分 / 10  ·  潜力 ${Number(data.potentialScore).toFixed(1)}`, 92, 336);

    ctx.fillStyle = p.ink;
    ctx.font = '700 42px "Songti SC", "PingFang SC", serif';
    ctx.fillText(data.styleArchetype, 92, 404);
    ctx.fillStyle = p.accentDeep;
    ctx.font = '500 24px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(
      `${data.faceShape}  ·  三庭 ${geo.threeCourtRatio.upper}:${geo.threeCourtRatio.middle}:${geo.threeCourtRatio.lower}`,
      92,
      450
    );

    drawRoundedPortrait(ctx, portraitIm, W - 322, 178, 230, 286, 26);

    // 6 大骨相五官子分
    let y = 532;
    ctx.fillStyle = p.ink;
    ctx.font = '700 30px "Songti SC", "PingFang SC", serif';
    ctx.fillText('六大五官骨相拆解', 92, y);
    y += 44;

    for (const m of FACE_SUBSCORE_META) {
      const val = data.subscores[m.id] ?? 80;
      ctx.fillStyle = p.ink;
      ctx.font = '500 27px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(m.label, 92, y);

      const barX = 258;
      const barW = 610;
      ctx.fillStyle = p.track;
      ctx.fillRect(barX, y - 15, barW, 11);
      ctx.fillStyle = val >= 84 ? p.accent : '#B57632';
      ctx.fillRect(barX, y - 15, (barW * val) / 100, 11);

      ctx.textAlign = 'right';
      ctx.fillStyle = p.ink;
      ctx.font = '700 28px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(String(val), W - 92, y);
      ctx.textAlign = 'left';
      y += 58;
    }

    // 底部颜值王牌与造型建议
    y += 18;
    ctx.strokeStyle = p.divider;
    ctx.beginPath();
    ctx.moveTo(92, y);
    ctx.lineTo(W - 92, y);
    ctx.stroke();

    y += 52;
    ctx.fillStyle = p.ink;
    ctx.font = '700 30px "Songti SC", "PingFang SC", serif';
    ctx.fillText('原生优势与本命造型方向', 92, y);

    y += 46;
    const rec = data.recommendedTryon || geo.recommendedTryon;
    const lines = [
      `• 原生王牌：${(data.highlights?.[0] || '').slice(0, 30)}`,
      `• 最佳妆造：${getMakeupPreset(rec.makeupId).name} + ${getHairPreset(rec.hairId).name}`,
      `• 眉形建议：${(data.stylingGuide?.browShape || geo.stylingGuide.browShape).slice(0, 28)}`
    ];
    ctx.font = '500 25px -apple-system, "PingFang SC", sans-serif';
    for (const line of lines) {
      ctx.fillStyle = p.muted;
      ctx.fillText(line, 92, y);
      y += 54;
    }

    drawPosterFooter(ctx, W, H, p, theme, '骨相美学趣味参考 · 非医疗标准');

    latestPosterDataUrl = canvas.toDataURL('image/png');
    latestPosterFilename = `浅光-骨相颜值-${Number(data.overallScore).toFixed(1)}分.png`;
    $('posterModalTitle').textContent = '小红书 3:4 骨相颜值成绩单海报';
    $('posterPreviewImg').src = latestPosterDataUrl;
    $('xhsCopyText').textContent = `家人们快看我的三庭五眼骨相报告！测出来颜值 ${Number(data.overallScore).toFixed(1)} 分（妆造潜力居然能冲到 ${Number(data.potentialScore).toFixed(1)} ✨）
风格基因是「${data.styleArchetype}」· ${data.faceShape}，三庭比例 ${geo.threeCourtRatio.upper}% : ${geo.threeCourtRatio.middle}% : ${geo.threeCourtRatio.lower}%！
终于知道为什么以前照搬别人的妆总怪怪的，换上推荐的「${getMakeupPreset(rec.makeupId).name} + ${getHairPreset(rec.hairId).name}」真的瞬间对味～

#测脸 #三庭五眼 #骨相分析 #颜值打分 #找到自己的风格`;
    $('posterModal').hidden = false;
  };
  portraitIm.src = measureImgUrl;
}

/* ==================== 变美日记与对比 ==================== */

function makeThumbnail(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const scale = Math.min(1, 140 / img.width, 210 / img.height);
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function saveReportToHistory(report) {
  const epoch = historyEpoch;
  const thumb = await makeThumbnail(report.imageUrl);
  if (!thumb || epoch !== historyEpoch || !state.settings.autoSaveHistory) {
    if (report === state.latestReport) $('reportContext').textContent = '本次未保存';
    return;
  }
  const history = loadHistory();
  history.unshift({
    id: report.id,
    createdAt: report.createdAt,
    thumb,
    overallScore: report.cv.overallScore,
    baumannCode: report.plan.baumann.code,
    baumannTitle: getPersonaName(report.plan.baumann.code),
    dimensions: report.cv.dimensions
  });
  history.sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const saved = saveHistory(history);
  if (state.latestReport === report) $('reportContext').textContent = saved ? '已存入本机日记 · 仅保留缩略图与分析数据' : '未保存，请检查本机存储空间';
  if ($('tab-history').classList.contains('active')) renderHistoryPage();
}

function renderHistoryPage() {
  const history = loadHistory();
  $('diaryTools').hidden = history.length < 2;
  state.compareSelection = state.compareSelection.filter(id => history.some(item => item.id === id));
  $('historyCountText').textContent =
    history.length > 0
      ? `已为你保存 ${history.length} 次测肤日记（仅存本机），勾选任意两次即可对比变化。`
      : state.settings.autoSaveHistory ? '用自己的照片测肤后，记录会保存在这台设备上。' : '自动保存已关闭，可在设置中开启。';

  const trendWrap = $('trendChartWrap');
  if (history.length >= 2) {
    trendWrap.hidden = false;
    const recent = history.slice(0, 8).reverse();
    const w = 360;
    const h = 112;
    const pts = recent.map((item, i) => {
      const x = 24 + (i * (w - 48)) / Math.max(1, recent.length - 1);
      const y = h - 22 - ((item.overallScore - 30) / 70) * (h - 42);
      return [x, Math.max(18, Math.min(h - 20, y)), item.overallScore];
    });
    const theme = getCurrentTheme();
    const polyline = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    trendWrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="112">
        <polyline fill="none" stroke="${theme.accent}" stroke-width="2.2" points="${polyline}" />
        ${pts
          .map(
            ([x, y, s]) =>
              `<circle cx="${x}" cy="${y}" r="4" fill="${theme.accent}"/><text x="${x}" y="${y - 9}" text-anchor="middle" font-size="11" fill="${theme.trendText}">${s}</text>`
          )
          .join('')}
      </svg>`;
  } else {
    trendWrap.hidden = true;
  }

  const listEl = $('historyList');
  if (!history.length) {
    listEl.innerHTML = '<div class="empty-atelier"><p class="muted">样图不会影响你的个人记录。</p></div>';
    $('compareCard').hidden = true;
    return;
  }

  listEl.innerHTML = history
    .map((item) => {
      const checked = state.compareSelection.includes(item.id) ? 'checked' : '';
      const timeText = new Date(item.createdAt).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
      return `
        <div class="diary-item">
          <img class="diary-thumb" src="${item.thumb}" alt="测肤日记缩略图" />
          <div class="diary-info">
            <div class="diary-top">
              <span class="diary-name">${item.baumannTitle || getPersonaName(item.baumannCode)}</span>
              <span class="diary-score">${item.overallScore}</span>
            </div>
            <p class="muted">${timeText} · ${item.baumannCode}</p>
            <div class="diary-bottom">
              <label class="diary-check" ${history.length < 2 ? 'hidden' : ''}>
                <input type="checkbox" class="cmp-check" data-id="${item.id}" ${checked} /> ${checked ? '已选对比' : '加入对比'}
              </label>
              <button type="button" class="link-action diary-remove" data-id="${item.id}" aria-label="删除 ${timeText} 的日记">删除</button>
            </div>
          </div>
        </div>`;
    })
    .join('');

  listEl.querySelectorAll('.diary-remove').forEach(button => {
    button.onclick = () => {
      if (!confirm('删除这条日记及其缩略图？删除后无法恢复。')) return;
      const id = button.dataset.id;
      if (!saveHistory(loadHistory().filter(row => row.id !== id))) return;
      if (state.latestReport?.id === id) $('reportContext').textContent = '这条日记已删除';
      renderHistoryPage();
      showToast('已删除这条日记');
    };
  });

  listEl.querySelectorAll('.cmp-check').forEach((cb) => {
    cb.onchange = () => {
      const id = cb.dataset.id;
      if (cb.checked) {
        state.compareSelection = [...state.compareSelection.filter((x) => x !== id), id].slice(-2);
      } else {
        state.compareSelection = state.compareSelection.filter((x) => x !== id);
      }
      renderHistoryPage();
      if (state.compareSelection.length === 2) $('compareCard').scrollIntoView({block:'start'});
    };
  });

  renderCompareCard(history);
}

function renderCompareCard(history) {
  const card = $('compareCard');
  if (state.compareSelection.length !== 2) {
    card.hidden = true;
    return;
  }
  const [a, b] = state.compareSelection.map((id) => history.find((h) => h.id === id)).filter(Boolean);
  if (!a || !b) {
    card.hidden = true;
    return;
  }
  const [older, newer] = new Date(a.createdAt) <= new Date(b.createdAt) ? [a, b] : [b, a];
  card.hidden = false;
  const stamp = entry => new Date(entry.createdAt).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const delta = newer.overallScore - older.overallScore;
  $('compareSubtitle').textContent = `${stamp(older)} → ${stamp(newer)} · 综合分${delta === 0 ? '持平' : (delta > 0 ? '+' : '') + delta}`;
  $('compareGrid').innerHTML = DIMENSION_META.map((m) => {
    const diff = newer.dimensions[m.id] - older.dimensions[m.id];
    const cls = diff > 0 ? 'delta-pos' : diff < 0 ? 'delta-neg' : '';
    const sign = diff > 0 ? `+${diff}` : `${diff}`;
    return `<div class="compare-cell"><span>${m.label}</span><span class="${cls}">${older.dimensions[m.id]} → ${newer.dimensions[m.id]} (${sign})</span></div>`;
  }).join('');
}

/* ==================== 事件绑定与初始化 ==================== */

function bindEvents() {
  window.addEventListener('scroll', () => {
    $('topbar').classList.toggle('scrolled', window.scrollY > 16);
  });

  document.querySelectorAll('.tab-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('btnPrimaryAction').addEventListener('click', () => {
    if (!state.currentImageData) {
      requirePrivacyConsent(() => openCamera());
    } else {
      runAnalysis({ allowForceAnalyze: false });
    }
  });

  $('btnSampleReport').onclick = () => loadUploadedFile(galleries.scan.src, true, true);
  $('btnReportScan').onclick = startNewScan;
  $('btnRestartCamera').onclick = () => requirePrivacyConsent(() => openCamera());
  $('btnReupload').addEventListener('click', () => requirePrivacyConsent(() => $('fileInput').click()));
  $('btnViewLastReport')?.addEventListener('click', () => {
    if (state.latestReport) switchTab('report');
  });
  $('btnOpenCamera').addEventListener('click', () => requirePrivacyConsent(() => $('fileInput').click()));
  $('btnCancelCamera').addEventListener('click', stopCamera);
  $('selfie').oncancel = stopCamera;
  $('flipLive').onclick = () => {
    saveViewDirection(!reverseLive);
    drawCameraFrame();
  };
  $('useSelfie').onclick = useSelfie;
  $('retakeSelfie').onclick = $('retrySelfie').onclick = () => openCamera(cameraTarget);
  $('nativeFallback').onclick = () => { if (cameraTarget === 'tryon') return; stopCamera(); nativePicker(cameraTarget); };
  $('albumFallback').onclick = () => {
    stopCamera();
    $(cameraTarget === 'tryon' ? 'tryonFileInput' : cameraTarget === 'face' ? 'faceFileInput' : 'fileInput').click();
  };
  $('nativeChoice').oncancel = $('discardPhoto').onclick = discardNative;
  $('useOriginal').onclick = () => acceptNative('original');
  $('useReverse').onclick = () => acceptNative('reverse');
  $('resetCameraChoice').onclick = () => {
    saveViewDirection(false);
    showToast('已恢复摄像头原始方向');
  };
  $('flipPhoto').onclick = () => flipStill('scan');
  $('flipFacePhoto').onclick = () => flipStill('face');
  function flipStill(target) {
    const source = target === 'face' ? state.faceScore.sourceImageData : state.currentImageData;
    if (!source) return;
    const canvas = $('workCanvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    const flipped = ctx.createImageData(source.width,source.height);
    const from = new Uint32Array(source.data.buffer,source.data.byteOffset,source.data.length/4);
    const to = new Uint32Array(flipped.data.buffer);
    for (let y=0; y<source.height; y++) {
      const row = y * source.width;
      for (let x=0; x<source.width; x++) to[row+x] = from[row+source.width-1-x];
    }
    ctx.putImageData(flipped,0,0);
    if (target === 'face') setFaceCanvas(canvas);
    else ingestCanvasAsCurrentImage(canvas, state.isSample);
  }
  for (const [id,target] of [['cameraFileInput','scan'],['faceCameraInput','face']]) {
    $(id).onchange = e => { readNativePhoto(e.target.files?.[0], target); e.target.value = ''; };
  }
  $('btnCompareRecent').onclick = () => {
    const gate = checkFeatureAccess(state.membership, 'compare');
    if (!gate.allowed) {
      openProModal(gate.message);
      return;
    }
    state.compareSelection = loadHistory().slice(0, 2).map(item => item.id);
    renderHistoryPage();
    $('compareCard').scrollIntoView({ block: 'start' });
  };
  $('btnClearCompare').onclick = () => {
    state.compareSelection = [];
    renderHistoryPage();
  };
  $('btnDiaryScan').addEventListener('click', startNewScan);
  $('btnSnapPhoto').addEventListener('click', snapFromCamera);
  $('fileInput').addEventListener('change', (e) => { loadUploadedFile(e.target.files?.[0]); e.target.value = ''; });

  document.querySelectorAll('.sample-link[data-sample]').forEach((btn) => {
    btn.addEventListener('click', () => generateSyntheticSample(btn.dataset.sample));
  });

  $('btnToggleProfile').addEventListener('click', () => {
    const body = $('profileFields');
    const isHidden = body.hidden;
    body.hidden = !isHidden;
    $('btnToggleProfile').setAttribute('aria-expanded', String(isHidden));
  });

  document.querySelectorAll('.seg-track[data-field]').forEach((grp) => {
    const field = grp.dataset.field;
    grp.querySelectorAll('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        grp.querySelectorAll('.seg-opt').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.profile[field] = btn.dataset.val;
        updateProfileSummaryLine();
      });
    });
  });

  $('btnForceAnalyze').addEventListener('click', () => runAnalysis({ allowForceAnalyze: true }));
  $('btnRetake').addEventListener('click', () => {
    $('qualityGateCard').hidden = true;
    $('fileInput').click();
  });

  $('btnGoScanFromReport').addEventListener('click', () => switchTab('scan'));
  $('btnGoTryonFromReport').addEventListener('click', () => {
    if (state.latestReport && !state.latestReport.isSample) setTryonSource(state.latestReport.imageUrl);
    switchTab('tryon');
  });
  $('btnNewScan').addEventListener('click', startNewScan);

  // GlowUp 试妆间事件绑定
  $('btnTryonCamera').onclick = () => requirePrivacyConsent(() => openCamera('tryon'));
  $('resetLook').onclick = () => {
    Object.assign(state.tryon, {makeupId:'seoul_dew',hairId:'keep',colorId:'keep',referenceImageUrl:null});
    ++photoRequest.ref;
    $('refPreviewImg').removeAttribute('src');
    $('refPreviewImg').hidden = true;
    $('refUploadHint').hidden = false;
    $('tryonCustomNote').value = '';
    $('noteCount').textContent='0 / 60';
    document.querySelector('[data-tryon-mode="preset"]').click();
    resetMakeover();
    renderTryonPresetGrids();
    showToast('已恢复默认搭配');
  };
  $('btnTryonUpload').addEventListener('click', () => requirePrivacyConsent(() => $('tryonFileInput').click()));
  $('tryonFileInput').addEventListener('change', (e) => { loadTryonFile(e.target.files?.[0], 'source'); e.target.value = ''; });


  $('refUploadBox').onkeydown = e => {
    if (e.key==='Enter' || e.key===' ') { e.preventDefault(); $('refFileInput').click(); }
  };
  $('refFileInput').addEventListener('change', (e) => { loadTryonFile(e.target.files?.[0], 'ref'); e.target.value = ''; });

  document.querySelectorAll('#tryonModeSeg .seg-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#tryonModeSeg .seg-opt').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (state.tryon.mode !== btn.dataset.tryonMode) resetMakeover();
      state.tryon.mode = btn.dataset.tryonMode;
      $('selectedMakeupText').hidden = state.tryon.mode !== 'preset';
      $('tryonPresetPane').hidden = state.tryon.mode !== 'preset';
      $('tryonRefPane').hidden = state.tryon.mode !== 'reference';
    });
  });

  $('tryonCustomNote').addEventListener('input', e => {
    $('noteCount').textContent=e.target.value.length+' / 60';
    resetMakeover();
  });
  $('compareRange').addEventListener('input', (e) => setCompareSliderPosition(e.target.value));
  $('allowTryon')?.addEventListener('input', () => { $('tryonStatusMsg').hidden = true; });
  $('tryonQuotaBtn')?.addEventListener('click', () => openProModal());
  $('btnRunTryon').addEventListener('click', runTryonMakeover);
  $('btnSaveTryonPoster').addEventListener('click', openTryonComparisonPosterModal);
  $('btnGenMakeoverGuide').addEventListener('click', runMakeoverGuide);

  $('btnFaceCamera').onclick = () => requirePrivacyConsent(() => openCamera('face'));
  $('btnFaceAlbum').onclick = () => requirePrivacyConsent(() => $('faceFileInput').click());
  $('faceFileInput').onchange = e => { loadFacePhoto(e.target.files?.[0]); e.target.value = ''; };
  $('btnUseScan').onclick = () => {
    if (state.currentImageUrl && !state.isSample) loadFacePhoto(state.currentImageUrl);
  };
  $('faceEmpty').onclick = () => openCamera('face');
  $('clearFace').onclick = resetFacePhoto;
  $('tryonFromScan').onclick = () => {
    if (state.currentImageUrl && !state.isSample) setTryonSource(state.currentImageUrl);
  };
  $('clearPortrait').onclick = () => {
    setTryonSource(null);
    $('tryonFileInput').value = '';
  };
  $('btnFaceAnalyze').onclick = runFaceScoreAnalysis;
  $('btnNewFace').onclick = resetFacePhoto;

  function pauseCapture() {
    // 文件选择器在手机上也会切到后台，保留选图流程。
    if (!frozen && state.cameraStream) stopCamera();
  }
  window.addEventListener('pagehide', () => { if ($('selfie').open) stopCamera(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseCapture(); });
  document.querySelectorAll('#faceLayerSwitch .layer-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const layer = btn.dataset.faceLayer;
      if (state.faceScore.activeLayers.has(layer)) {
        state.faceScore.activeLayers.delete(layer);
        btn.classList.remove('active');
      } else {
        state.faceScore.activeLayers.add(layer);
        btn.classList.add('active');
      }
      drawFaceMeasureCanvas();
    });
  });
  $('btnSaveFacePoster').addEventListener('click', openFaceScorePosterModal);
  $('btnJumpTryonWithRec').addEventListener('click', () => {
    const rec = state.faceScore.rating?.recommendedTryon || state.faceScore.geo?.recommendedTryon;
    if (state.faceScore.sourceImageUrl) {
      setTryonSource(state.faceScore.sourceImageUrl);
    }
    if (rec) {
      document.querySelector('[data-tryon-mode="preset"]').click();
      state.tryon.makeupId = getMakeupPreset(rec.makeupId).id;
      state.tryon.hairId = getHairPreset(rec.hairId).id;
      state.tryon.colorId = ({ash_brown:'ash',collarbone_black:'tea'})[rec.hairId] || 'keep';
      $('selectedMakeupText').textContent = getMakeupPreset(rec.makeupId).name;
      $('selectedHairText').textContent = getHairPreset(rec.hairId).name;
      renderTryonPresetGrids();
    }
    renderTryonMirror();
    switchTab('tryon');
  });
  $('btnDownloadPoster').addEventListener('click', () => openXiaohongshuPosterModal(state.latestReport));
  $('btnClosePoster').addEventListener('click', () => ($('posterModal').hidden = true));
  $('posterBackdrop').addEventListener('click', () => ($('posterModal').hidden = true));
  $('btnConfirmSavePoster').addEventListener('click', () => {
    if (!latestPosterDataUrl) return;
    const link = document.createElement('a');
    link.href = latestPosterDataUrl;
    link.download = latestPosterFilename || `浅光-${Date.now()}.png`;
    link.click();
  });
  $('btnCopyXhsCopy').addEventListener('click', async () => {
    const text = $('xhsCopyText').textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      $('btnCopyXhsCopy').textContent = '已复制，去小红书粘贴吧';
      setTimeout(() => ($('btnCopyXhsCopy').textContent = '一键复制文案'), 2000);
    } catch {
      alert('请长按上方文字手动复制。');
    }
  });

  document.querySelectorAll('#overlayToggles .layer-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      const layer = opt.dataset.layer;
      if (state.activeLayers.has(layer)) {
        state.activeLayers.delete(layer);
        opt.classList.remove('active');
      } else {
        state.activeLayers.add(layer);
        opt.classList.add('active');
      }
      if (state.latestReport) renderOverlayCanvas(state.latestReport);
    });
  });

  document.querySelectorAll('.routine-seg .seg-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.latestReport) renderRoutineTab(state.latestReport, btn.dataset.rtab);
    });
  });

  $('btnExportReport').addEventListener('click', () => {
    if (!state.latestReport) return;
    const exportObj = { ...state.latestReport, imageUrl: '[omitted-for-privacy]' };
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qianguang-report-${Date.now()}.json`;
    a.click();
  });

  // 偏好开关（替代原分析模式单选）
  $('prefAutoAi')?.addEventListener('change', (e) => {
    if (e.target.checked && !confirm('开启后，测肤照片、问卷和测脸照片会自动发送给已配置的云端 AI 服务。确定开启吗？')) {
      e.target.checked = false;
      return;
    }
    state.settings.autoAi = e.target.checked;
    saveSettings();
    showToast(e.target.checked ? '已开启 AI 精细点评与骨相解读' : '已切换为仅本机快速分析');
  });
  $('prefAutoSave')?.addEventListener('change', (e) => {
    state.settings.autoSaveHistory = e.target.checked;
    saveSettings();
  });
  $('prefFaceGuide')?.addEventListener('change', (e) => {
    state.settings.showFaceGuide = e.target.checked;
    saveSettings();
  });

  // 右上角胶囊双按钮真实交互
  const closeCapsuleMenu = () => {
    const menu = $('capsuleMenu');
    if (menu) menu.hidden = true;
    $('btnCapsuleMore')?.setAttribute('aria-expanded', 'false');
  };

  $('btnCapsuleMore')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('capsuleMenu');
    if (!menu) return;
    const nextOpen = menu.hidden;
    if (nextOpen) $('shareFeedback').textContent = '';
    menu.hidden = !nextOpen;
    $('btnCapsuleMore').setAttribute('aria-expanded', String(nextOpen));
  });

  // Always share the public home page. Never forward a visitor's URL, hash or local state.
  const appLink = $('appLink');
  const shareInfo = { title: '浅光', url: appLink.href };
  const feedback = $('shareFeedback');
  const shareButton = $('shareAppLink');
  shareButton.hidden = typeof navigator.share !== 'function';
  shareButton.onclick = async () => {
    feedback.textContent = '';
    try {
      await navigator.share(shareInfo);
      closeCapsuleMenu();
    } catch (error) {
      if (error.name !== 'AbortError') feedback.textContent = '无法打开系统分享，请复制链接。';
    }
  };
  $('copyAppLink').onclick = async () => {
    try {
      await navigator.clipboard.writeText(shareInfo.url);
      feedback.textContent = '链接已复制，可以粘贴给朋友了。';
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(appLink);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      feedback.textContent = '请长按上方网址，选择「复制链接」。';
    }
  };

  $('brandHome').onclick = () => { closeCapsuleMenu(); stopCamera(); switchTab('scan'); };
  $('btnSettings').onclick = () => { closeCapsuleMenu(); switchTab('settings'); };
  $('menuPro')?.addEventListener('click', () => { closeCapsuleMenu(); openProModal(); });
  $('trialRibbonBtn')?.addEventListener('click', () => openProModal());
  $('btnOpenProFromSettings')?.addEventListener('click', () => openProModal());
  $('btnClosePro')?.addEventListener('click', closeProModal);
  $('proBackdrop')?.addEventListener('click', closeProModal);
  $('btnRedeemCode')?.addEventListener('click', handleRedeemCode);
  $('inputRedeemCode')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleRedeemCode();
  });
  $('btnSavePosterHandle')?.addEventListener('click', () => {
    state.settings.posterHandle = ($('inputPosterHandle')?.value || '').trim().slice(0, 32);
    saveSettings();
    showToast(state.settings.posterHandle ? '海报底部引流名片已保存' : '已恢复默认海报引流文案');
  });
  $('chkPrivacyAgree')?.addEventListener('change', (e) => {
    if ($('btnPrivacyConfirm')) $('btnPrivacyConfirm').disabled = !e.target.checked;
  });
  $('btnPrivacyConfirm')?.addEventListener('click', () => {
    state.privacyAccepted = true;
    try {
      localStorage.setItem(PRIVACY_CONSENT_KEY, '1');
    } catch {
      // 忽略
    }
    const dlg = $('privacyDialog');
    if (dlg?.open) dlg.close();
    const next = pendingConsentAction;
    pendingConsentAction = null;
    if (next) next();
  });
  $('btnPrivacyDecline')?.addEventListener('click', () => {
    pendingConsentAction = null;
    const dlg = $('privacyDialog');
    if (dlg?.open) dlg.close();
    showToast('已取消授权，你也可以先体验内置样图');
  });
  $('menuTips').onclick = () => {
    closeCapsuleMenu();
    $('shootHelp').showModal();
  };
  $('menuProfile').onclick = () => {
    closeCapsuleMenu();
    stopCamera();
    switchTab('scan');
    if ($('profileFields').hidden) $('btnToggleProfile').click();
    $('btnToggleProfile').scrollIntoView({block:'start'});
  };
  $('menuLook').onclick = () => { closeCapsuleMenu(); switchTab('tryon'); };
  document.addEventListener('keydown', e => {
    if (e.key==='Escape' && !$('capsuleMenu').hidden) {
      closeCapsuleMenu();
      $('btnCapsuleMore').focus();
    }
  });

  document.addEventListener('click', (e) => {
    const menu = $('capsuleMenu');
    if (menu && !menu.hidden && !menu.contains(e.target) && !e.target.closest('#btnCapsuleMore')) {
      closeCapsuleMenu();
    }
  });

  const runVlmConnectivityTest = async () => {
    const fb = $('vlmTestFeedback');
    fb.hidden = false;
    fb.style.color = '#6E5A63';
    fb.textContent = '正在向云端模型发送轻量握手测试...';
    try {
      const res = await fetch('/api/test-vlm', { method: 'POST' });
      const data = await res.json();
      await fetchServerConfig();
      if (data.ok) {
        fb.style.color = '#2D7A67';
        fb.textContent = data.message;
        // 测试连通性不改变照片上传偏好。
      } else {
        fb.style.color = '#C13D4D';
        fb.textContent = data.message || '未能连通云端模型，请核对密钥或模型选择。';
      }
    } catch (err) {
      fb.style.color = '#C13D4D';
      fb.textContent = `请求本地服务失败：${err.message}`;
    }
  };

  const vendorModelOptions = {
    siliconflow: [
      ['Qwen/Qwen3-VL-32B-Instruct', 'Qwen3-VL-32B（新一代旗舰，推荐测肤）'],
      ['Qwen/Qwen3-VL-8B-Instruct', 'Qwen3-VL-8B（极速省额度）']
    ],
    dashscope: [
      ['qwen-vl-max', 'qwen-vl-max（旗舰视觉）'],
      ['qwen-vl-plus', 'qwen-vl-plus（高性价比）']
    ],
    gemini: [['gemini-2.5-flash', 'gemini-2.5-flash（原生多模态）']]
  };

  $('inputVendor').addEventListener('change', () => {
    const list = vendorModelOptions[$('inputVendor').value] || vendorModelOptions.siliconflow;
    $('inputModel').innerHTML = list.map(([val, label]) => `<option value="${val}">${label}</option>`).join('');
  });

  $('btnSaveAndTestKey').addEventListener('click', async () => {
    const keyInput = $('inputApiKey');
    const apiKey = (keyInput.value || '').trim();
    const fb = $('vlmTestFeedback');
    if (!apiKey) {
      fb.hidden = false;
      fb.style.color = '#C13D4D';
      fb.textContent = '请先点击上方密码输入框，按 Cmd+V 粘贴你的 API Key。';
      keyInput.focus();
      return;
    }

    const btn = $('btnSaveAndTestKey');
    btn.disabled = true;
    btn.textContent = '正在安全写入本机 .env 并测通...';
    fb.hidden = false;
    fb.style.color = '#6E5A63';
    fb.textContent = '正在保存密钥至本机 .env...';

    try {
      const saveRes = await fetch('/api/save-local-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendor: $('inputVendor').value,
          model: $('inputModel').value,
          apiKey
        })
      });
      const saveData = await saveRes.json();
      // 无论成功与否，立刻清空前端输入框，绝不在页面残留密钥
      keyInput.value = '';
      if (!saveData.ok) {
        fb.style.color = '#C13D4D';
        fb.textContent = saveData.message || '保存密钥失败。';
        return;
      }
      await runVlmConnectivityTest();
    } catch (err) {
      keyInput.value = '';
      fb.style.color = '#C13D4D';
      fb.textContent = `保存失败：${err.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = '保存密钥并一键测通';
    }
  });

  $('btnCheckServer').addEventListener('click', fetchServerConfig);
  $('btnTestVlm').addEventListener('click', runVlmConnectivityTest);

  $('btnExportAllHistory').addEventListener('click', () => {
    const data = loadHistory();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qianguang-diary-${Date.now()}.json`;
    a.click();
  });

  $('btnClearHistory').addEventListener('click', () => {
    if (confirm('确定彻底删除本机保存的全部测肤日记吗？此操作不可撤销。')) {
      ++historyEpoch;
      localStorage.removeItem(STORAGE_KEY);
      if (state.latestReport && !state.latestReport.isSample) $('reportContext').textContent = '本机日记已清空';
      state.compareSelection = [];
      renderHistoryPage();
    }
  });

  const triggerForceUpdate = async () => {
    const btn = $('btnForceUpdate');
    const label = btn?.querySelector('span');
    if (btn) btn.disabled = true;
    if (label) label.textContent = '正在更新...';
    showToast('正在清理缓存并更新至最新版本…');
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith('qianguang-')).map(k => caches.delete(k)));
      }
    } catch {
      // 忽略个别浏览器隐私模式下的缓存清理限制
    }
    const url = new URL(window.location.href);
    url.searchParams.set('v', String(Date.now()));
    window.location.replace(url.toString());
  };

  $('btnForceUpdate')?.addEventListener('click', triggerForceUpdate);
}

// Only the skin page uses AI sample portraits.
const portraitNames = ['清透裸妆','杏桃日光','冷调短发','蜜棕微光','柔雾蔷薇','复古红茶'];
const galleries = {};
const portraitPath = i => './portraits/0' + (i + 1) + '.webp';

function portraitGallery(page, initialIndex) {
  const host = $(page + 'Gallery');
  const frame = host.querySelector('.portrait-frame');
  const track = host.querySelector('.portrait-track');
  const count = portraitNames.length;
  const wrap = i => (i + count) % count;
  let index = initialIndex;
  let drag, timer;
  const thumbs = host.querySelector('.portrait-choices');
  const choices = portraitNames.map((name, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', '0' + (i + 1) + ' ' + name);
    button.style.setProperty('--pos', (i * 100 / (count - 1)) + '%');
    button.onclick = () => select(i);
    thumbs.append(button);
    return button;
  });
  const cards = [...track.children];
  function settle() {
    clearTimeout(timer);
    timer = drag = null;
    track.style.transition = 'none';
    track.style.transform = 'translateX(-100%)';
    cards.forEach((img, slot) => {
      const i = wrap(index + slot - 1);
      const src = portraitPath(i);
      img.alt = slot === 1 ? 'AI 样图 · ' + portraitNames[i] : '';
      img.style.setProperty('--pos', (i * 100 / (count - 1)) + '%');
      if (img.getAttribute('src') !== src) img.src = src;
    });
  }
  function update() {
    choices.forEach((b,i) => b.setAttribute('aria-pressed', String(index === i)));
    host.querySelector('.portrait-number').textContent = '0' + (index + 1) + ' / 06';
    host.querySelector('.portrait-title').textContent = portraitNames[index];
    host.dataset.person = index + 1;
  }
  function select(next, direction = 0) {
    index = next;
    update();
    if (direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      track.getBoundingClientRect();
      track.style.transition = 'transform 210ms ease-out';
      track.style.transform = 'translateX(' + (-100 - direction * 100) + '%)';
      timer = setTimeout(settle, 225);
    } else settle();
  }
  function step(direction) {
    if (timer) settle();
    select(wrap(index + direction), direction);
  }
  host.querySelector('.portrait-prev').onclick = () => step(-1);
  host.querySelector('.portrait-next').onclick = () => step(1);
  frame.onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  frame.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    if (timer) settle();
    frame.setPointerCapture(e.pointerId);
    drag = { x:e.clientX, y:e.clientY, id:e.pointerId, width:frame.clientWidth };
  };
  frame.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const percent = Math.max(-100,Math.min(100,(e.clientX - drag.x) * 100 / drag.width));
    track.style.transform = 'translateX(' + (-100 + percent) + '%)';
  };
  frame.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag = null;
    step(Math.abs(dx) > Math.max(30, Math.abs(dy)) ? -Math.sign(dx) : 0);
  };
  frame.onpointercancel = settle;
  frame.onlostpointercapture = () => { if (drag) settle(); };
  update();
  settle();
  return { get src() { return portraitPath(index); } };
}

function initPortraits() {
  galleries.scan = portraitGallery('scan', 1);
  $('btnScanSamples').onclick = startNewScan;
}


function init() {
  initPortraits();
  initDesignTheme();
  loadSettings();
  loadMembership();
  updateProfileSummaryLine();
  renderTryonPresetGrids();
  bindEvents();
  {
    $('prefAutoAi').closest('label').hidden = true;
    $('serverStatusBox').closest('.editorial-section').hidden = true;
    $('vlmCard').closest('details').hidden = true;
  }
  loadEntryPoint();
  initCaptureEntry();
  window.addEventListener('hashchange', loadEntryPoint);
  fetchServerConfig();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
