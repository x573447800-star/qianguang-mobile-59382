/**
 * 浅光商业化权益与 7 天免费试用引擎（纯 JS，零 DOM / 零 Node 依赖，微信小程序直接复用）
 * 负责：
 * 1. 首次进入自动激活 7 天 Pro 免费试用与到期自动回落免费版
 * 2. 免费版 / 7 天试用 / Pro 会员 3 档权益边界、AI 精评每日限额与 AI 试妆「周期总次数封顶」
 * 3. 会员兑换码格式归一化、Pro 时长与试妆总次数叠加激活
 */

export const TRIAL_DAYS = 7;
export const TRIAL_TRYON_CREDITS = 2;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const PLAN_TRYON_CREDITS = {
  monthly: 15,
  quarterly: 45,
  yearly: 120
};

export function getTryonCreditsForPlan(planId, days = 30) {
  if (planId && Object.prototype.hasOwnProperty.call(PLAN_TRYON_CREDITS, planId)) {
    return PLAN_TRYON_CREDITS[planId];
  }
  const d = Number(days) || 30;
  if (d >= 300) return PLAN_TRYON_CREDITS.yearly;
  if (d >= 80) return PLAN_TRYON_CREDITS.quarterly;
  return PLAN_TRYON_CREDITS.monthly;
}

export const PLAN_TIERS = {
  free: {
    id: 'free',
    label: '免费版',
    dailyLimits: { scan: 1, face: 1, vlm: 0, tryon: 0 },
    tryonCycleLimit: 0,
    maxHistory: 3,
    allowVlm: false,
    allowTryon: false,
    allowGuide: false,
    allowCompare: false,
    watermarkFreePoster: false
  },
  trial: {
    id: 'trial',
    label: '7天免费试用',
    dailyLimits: { scan: 99, face: 99, vlm: 5, tryon: TRIAL_TRYON_CREDITS },
    tryonCycleLimit: TRIAL_TRYON_CREDITS,
    maxHistory: 24,
    allowVlm: true,
    allowTryon: true,
    allowGuide: true,
    allowCompare: true,
    watermarkFreePoster: true
  },
  pro: {
    id: 'pro',
    label: '浅光 Pro',
    dailyLimits: { scan: 99, face: 99, vlm: 20, tryon: PLAN_TRYON_CREDITS.monthly },
    tryonCycleLimit: PLAN_TRYON_CREDITS.monthly,
    maxHistory: 99,
    allowVlm: true,
    allowTryon: true,
    allowGuide: true,
    allowCompare: true,
    watermarkFreePoster: true
  }
};

export const PRICING_PLANS = [
  {
    id: 'monthly',
    name: '月卡会员',
    price: '12.9',
    unit: '元/月 · 15次试妆',
    days: 30,
    tryonCredits: PLAN_TRYON_CREDITS.monthly,
    desc: '一杯奶茶钱 · 含 15 次 AI 上脸试妆 + 无限测肤/精评',
    highlight: false,
    badge: ''
  },
  {
    id: 'quarterly',
    name: '季卡会员',
    price: '29.9',
    unit: '元/季 · 45次试妆',
    days: 90,
    tryonCredits: PLAN_TRYON_CREDITS.quarterly,
    desc: '折合 ¥9.97/月 · 立省 ¥8.8，含 45 次 AI 试妆',
    highlight: true,
    badge: '热选立省¥8.8'
  },
  {
    id: 'yearly',
    name: '年度闺蜜卡',
    price: '79.9',
    unit: '元/年 · 120次试妆',
    days: 365,
    tryonCredits: PLAN_TRYON_CREDITS.yearly,
    desc: '折合 ¥6.66/月 · 约 5.2 折，全年 120 次 AI 试妆',
    highlight: false,
    badge: '5.2折最值'
  }
];

/**
 * 返回本地自然日键值 YYYY-MM-DD（用于每日配额自动归零）
 */
export function getLocalDateKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 首次进入自动创建并开启 7 天 Pro 免费试用状态
 */
export function createInitialMembershipState(nowMs = Date.now()) {
  return {
    version: 2,
    trialStartedAt: nowMs,
    trialEndsAt: nowMs + TRIAL_DAYS * MS_PER_DAY,
    proExpiresAt: null,
    activatedPlan: null,
    trialTryonUsed: 0,
    proTryonTotal: 0,
    proTryonUsed: 0,
    usageDate: getLocalDateKey(nowMs),
    dailyUsage: { scan: 0, face: 0, vlm: 0, tryon: 0 }
  };
}

/**
 * 归一化并自动跨日清零每日使用次数（AI 试妆为周期总次数，跨日不归零）
 */
export function normalizeMembershipState(raw, nowMs = Date.now()) {
  const base = createInitialMembershipState(nowMs);
  if (!raw || typeof raw !== 'object') return base;

  const trialStartedAt = Number.isFinite(Number(raw.trialStartedAt)) ? Number(raw.trialStartedAt) : base.trialStartedAt;
  const trialEndsAt = Number.isFinite(Number(raw.trialEndsAt))
    ? Number(raw.trialEndsAt)
    : trialStartedAt + TRIAL_DAYS * MS_PER_DAY;
  const proExpiresAt = Number.isFinite(Number(raw.proExpiresAt)) && Number(raw.proExpiresAt) > 0
    ? Number(raw.proExpiresAt)
    : null;
  const activatedPlan = typeof raw.activatedPlan === 'string' ? raw.activatedPlan : null;

  const today = getLocalDateKey(nowMs);
  const isSameDay = raw.usageDate === today;
  const srcUsage = isSameDay && raw.dailyUsage && typeof raw.dailyUsage === 'object' ? raw.dailyUsage : {};

  // 兼容旧版 v1 数据：若旧版用户在有效 Pro 期内但缺少 proTryonTotal，按对应套餐补齐
  const hasProPool = Number.isFinite(Number(raw.proTryonTotal)) && Number(raw.proTryonTotal) > 0;
  const isProActive = Boolean(proExpiresAt && proExpiresAt > nowMs);
  const proTryonTotal = hasProPool
    ? Math.max(0, Math.round(Number(raw.proTryonTotal)))
    : isProActive
      ? getTryonCreditsForPlan(activatedPlan)
      : 0;
  const proTryonUsed = Number.isFinite(Number(raw.proTryonUsed))
    ? Math.max(0, Math.round(Number(raw.proTryonUsed)))
    : 0;
  const trialTryonUsed = Number.isFinite(Number(raw.trialTryonUsed))
    ? Math.max(0, Math.round(Number(raw.trialTryonUsed)))
    : Math.min(TRIAL_TRYON_CREDITS, Math.max(0, Number(srcUsage.tryon) || 0));

  return {
    version: 2,
    trialStartedAt,
    trialEndsAt,
    proExpiresAt,
    activatedPlan,
    trialTryonUsed,
    proTryonTotal,
    proTryonUsed,
    usageDate: today,
    dailyUsage: {
      scan: Math.max(0, Number(srcUsage.scan) || 0),
      face: Math.max(0, Number(srcUsage.face) || 0),
      vlm: Math.max(0, Number(srcUsage.vlm) || 0),
      tryon: Math.max(0, Number(srcUsage.tryon) || 0)
    }
  };
}

/**
 * 评估当前用户的会员等级、剩余试用/Pro 天数、每日精评余量与周期总试妆余量
 */
export function evaluateMembership(rawState, nowMs = Date.now()) {
  const state = normalizeMembershipState(rawState, nowMs);
  const isPro = Boolean(state.proExpiresAt && state.proExpiresAt > nowMs);
  const isTrialActive = !isPro && state.trialEndsAt > nowMs;
  const tierId = isPro ? 'pro' : isTrialActive ? 'trial' : 'free';
  const tier = PLAN_TIERS[tierId];

  const remainingMs = isPro
    ? Math.max(0, state.proExpiresAt - nowMs)
    : isTrialActive
      ? Math.max(0, state.trialEndsAt - nowMs)
      : 0;
  const daysRemaining = remainingMs > 0 ? Math.max(1, Math.ceil(remainingMs / MS_PER_DAY)) : 0;

  const tryonTotal = isPro ? state.proTryonTotal : isTrialActive ? TRIAL_TRYON_CREDITS : 0;
  const tryonUsed = isPro ? state.proTryonUsed : isTrialActive ? state.trialTryonUsed : 0;
  const tryonRemaining = Math.max(0, tryonTotal - tryonUsed);

  const limits = {
    scan: tier.dailyLimits.scan,
    face: tier.dailyLimits.face,
    vlm: tier.dailyLimits.vlm,
    tryon: tryonTotal
  };

  const remaining = {
    scan: Math.max(0, limits.scan - state.dailyUsage.scan),
    face: Math.max(0, limits.face - state.dailyUsage.face),
    vlm: Math.max(0, limits.vlm - state.dailyUsage.vlm),
    tryon: tryonRemaining
  };

  let bannerText = '7 天免费试用已结束 · 升级浅光 Pro';
  if (isPro) {
    bannerText = `浅光 Pro 已开通 · 剩余 ${daysRemaining} 天`;
  } else if (isTrialActive) {
    bannerText = `新客 7 天免费试用 · 剩余 ${daysRemaining} 天`;
  }

  return {
    tier: tierId,
    tierLabel: tier.label,
    isPro,
    isTrialActive,
    trialExpired: !isPro && !isTrialActive,
    daysRemaining,
    maxHistory: tier.maxHistory,
    limits,
    usage: state.dailyUsage,
    remaining,
    tryonPool: {
      mode: 'cycle',
      total: tryonTotal,
      used: tryonUsed,
      remaining: tryonRemaining
    },
    allowVlm: tier.allowVlm,
    allowTryon: tier.allowTryon,
    allowGuide: tier.allowGuide,
    allowCompare: tier.allowCompare,
    watermarkFreePoster: tier.watermarkFreePoster,
    bannerText
  };
}

/**
 * 校验某项功能是否放行（AI 试妆采用周期总次数封顶，精评/测肤采用每日配额）
 * @param {object} rawState
 * @param {'scan'|'face'|'vlm'|'tryon'|'guide'|'compare'} feature
 */
export function checkFeatureAccess(rawState, feature, nowMs = Date.now()) {
  const status = evaluateMembership(rawState, nowMs);

  if (feature === 'compare') {
    if (!status.allowCompare) {
      return {
        allowed: false,
        reasonCode: 'pro_required',
        message: '7 天试用已结束，开通浅光 Pro 即可解锁无限次历史日记与六维对比。',
        status
      };
    }
    return { allowed: true, reasonCode: 'ok', message: '', status };
  }

  if (feature === 'guide') {
    if (!status.allowGuide) {
      return {
        allowed: false,
        reasonCode: 'pro_required',
        message: '专属 4 步跟练化妆教程属于浅光 Pro 权益，开通即可无限查看。',
        status
      };
    }
    return { allowed: true, reasonCode: 'ok', message: '', status };
  }

  if (feature === 'tryon') {
    if (!status.allowTryon) {
      return {
        allowed: false,
        reasonCode: 'pro_required',
        message: '7 天免费试用已结束，开通浅光 Pro（月卡 15 次 / 季卡 45 次 / 年卡 120 次）即可继续使用 AI 试妆。',
        remaining: 0,
        limit: 0,
        status
      };
    }
    if (status.tryonPool.remaining <= 0) {
      return {
        allowed: false,
        reasonCode: 'tryon_credits_exhausted',
        message: status.isPro
          ? `当前周期的 ${status.tryonPool.total} 次 AI 试妆额度已用完，续费或兑换新激活码即可叠加试妆次数。`
          : `7 天免费试用赠送的 ${TRIAL_TRYON_CREDITS} 次 AI 试妆已用完，开通浅光 Pro（月卡 15 次 / 季卡 45 次 / 年卡 120 次）即可继续试妆。`,
        remaining: 0,
        limit: status.tryonPool.total,
        status
      };
    }
    return {
      allowed: true,
      reasonCode: 'ok',
      message: '',
      remaining: status.tryonPool.remaining,
      limit: status.tryonPool.total,
      status
    };
  }

  if (feature === 'vlm') {
    if (!status.allowVlm) {
      return {
        allowed: false,
        reasonCode: 'pro_required',
        message: '7 天免费试用已结束，开通浅光 Pro 即可解锁 AI 6 维专家精评与骨相深度解读。',
        remaining: 0,
        limit: 0,
        status
      };
    }
    if (status.remaining.vlm <= 0) {
      return {
        allowed: false,
        reasonCode: 'daily_limit_reached',
        message: `今日 AI 深度精评次数（${status.limits.vlm} 次）已用完，明天 0 点自动恢复。`,
        remaining: 0,
        limit: status.limits.vlm,
        status
      };
    }
    return { allowed: true, reasonCode: 'ok', message: '', remaining: status.remaining.vlm, limit: status.limits.vlm, status };
  }

  if (feature === 'scan' || feature === 'face') {
    const rem = status.remaining[feature];
    const lim = status.limits[feature];
    if (rem <= 0) {
      return {
        allowed: false,
        reasonCode: 'daily_limit_reached',
        message: `免费版每日含 ${lim} 次${feature === 'scan' ? '本机测肤' : '正脸测脸'}，今日额度已用完，升级浅光 Pro 即可无限次使用。`,
        remaining: 0,
        limit: lim,
        status
      };
    }
    return { allowed: true, reasonCode: 'ok', message: '', remaining: rem, limit: lim, status };
  }

  return { allowed: true, reasonCode: 'ok', message: '', status };
}

/**
 * 扣减 1 次配额并返回新状态（tryon 同步计入周期总消耗，跨日不归零）
 */
export function consumeFeatureQuota(rawState, feature, nowMs = Date.now()) {
  const state = normalizeMembershipState(rawState, nowMs);
  if (feature in state.dailyUsage) {
    state.dailyUsage[feature] += 1;
  }
  if (feature === 'tryon') {
    const isPro = Boolean(state.proExpiresAt && state.proExpiresAt > nowMs);
    if (isPro) {
      state.proTryonUsed += 1;
    } else if (state.trialEndsAt > nowMs) {
      state.trialTryonUsed += 1;
    }
  }
  return state;
}

/**
 * 激活或续期 Pro 会员（已在有效期内则顺延天数并叠加周期 AI 试妆次数）
 */
export function applyProActivation(
  rawState,
  { days = 30, planId = 'monthly', tryonCredits = null } = {},
  nowMs = Date.now()
) {
  const state = normalizeMembershipState(rawState, nowMs);
  const validDays = Math.max(1, Math.round(Number(days) || 30));
  const grantedCredits =
    Number.isFinite(Number(tryonCredits)) && Number(tryonCredits) > 0
      ? Math.round(Number(tryonCredits))
      : getTryonCreditsForPlan(planId, validDays);

  const isCurrentlyPro = Boolean(state.proExpiresAt && state.proExpiresAt > nowMs);
  if (isCurrentlyPro) {
    state.proExpiresAt += validDays * MS_PER_DAY;
    state.proTryonTotal += grantedCredits;
  } else {
    state.proExpiresAt = nowMs + validDays * MS_PER_DAY;
    state.proTryonTotal = grantedCredits;
    state.proTryonUsed = 0;
  }
  state.activatedPlan = planId;
  return state;
}

/**
 * 清洗并校验兑换码格式（去空格与短横线、统一大写、6–24 位字母数字）
 */
export function normalizeRedeemCode(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9]{6,24}$/.test(cleaned)) return '';
  return cleaned;
}
