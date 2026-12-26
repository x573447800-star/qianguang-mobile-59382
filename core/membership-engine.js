/**
 * 浅光商业化权益与 7 天免费试用引擎（纯 JS，零 DOM / 零 Node 依赖，微信小程序直接复用）
 * 负责：
 * 1. 首次进入自动激活 7 天 Pro 免费试用与到期自动回落免费版
 * 2. 免费版 / 7 天试用 / Pro 会员 3 档权益边界与单日配额守卫
 * 3. 会员兑换码格式归一化与时长叠加激活
 */

export const TRIAL_DAYS = 7;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const PLAN_TIERS = {
  free: {
    id: 'free',
    label: '免费版',
    dailyLimits: { scan: 1, face: 1, vlm: 0, tryon: 0 },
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
    dailyLimits: { scan: 99, face: 99, vlm: 5, tryon: 3 },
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
    dailyLimits: { scan: 99, face: 99, vlm: 20, tryon: 10 },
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
    price: '19.9',
    unit: '元 / 月',
    days: 30,
    desc: '一杯奶茶钱，解锁 AI 试妆、参考图扒妆与 6 维精评',
    highlight: false,
    badge: ''
  },
  {
    id: 'quarterly',
    name: '季卡会员',
    price: '39.9',
    unit: '元 / 3个月',
    days: 90,
    desc: '折合 ¥13.3/月 · 覆盖完整 28 天肌肤焕新周期',
    highlight: true,
    badge: '小红书热选'
  },
  {
    id: 'yearly',
    name: '年度闺蜜卡',
    price: '99',
    unit: '元 / 年',
    days: 365,
    desc: '折合 ¥8.2/月 · 全年不限次肤质追踪与妆发焕新',
    highlight: false,
    badge: '最划算'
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
    version: 1,
    trialStartedAt: nowMs,
    trialEndsAt: nowMs + TRIAL_DAYS * MS_PER_DAY,
    proExpiresAt: null,
    activatedPlan: null,
    usageDate: getLocalDateKey(nowMs),
    dailyUsage: { scan: 0, face: 0, vlm: 0, tryon: 0 }
  };
}

/**
 * 归一化并自动跨日清零每日使用次数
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

  const today = getLocalDateKey(nowMs);
  const isSameDay = raw.usageDate === today;
  const srcUsage = isSameDay && raw.dailyUsage && typeof raw.dailyUsage === 'object' ? raw.dailyUsage : {};

  return {
    version: 1,
    trialStartedAt,
    trialEndsAt,
    proExpiresAt,
    activatedPlan: typeof raw.activatedPlan === 'string' ? raw.activatedPlan : null,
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
 * 评估当前用户的会员等级、剩余试用/Pro 天数与今日各维度剩余次数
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

  const remaining = {
    scan: Math.max(0, tier.dailyLimits.scan - state.dailyUsage.scan),
    face: Math.max(0, tier.dailyLimits.face - state.dailyUsage.face),
    vlm: Math.max(0, tier.dailyLimits.vlm - state.dailyUsage.vlm),
    tryon: Math.max(0, tier.dailyLimits.tryon - state.dailyUsage.tryon)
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
    limits: tier.dailyLimits,
    usage: state.dailyUsage,
    remaining,
    allowVlm: tier.allowVlm,
    allowTryon: tier.allowTryon,
    allowGuide: tier.allowGuide,
    allowCompare: tier.allowCompare,
    watermarkFreePoster: tier.watermarkFreePoster,
    bannerText
  };
}

/**
 * 校验某项功能是否放行（支持免费/试用/Pro 软拦截与每日防刷配额熔断）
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
        message: '7 天免费试用已结束，开通浅光 Pro 即可继续使用 AI 上脸试妆与参考图扒妆。',
        remaining: 0,
        limit: 0,
        status
      };
    }
    if (status.remaining.tryon <= 0) {
      return {
        allowed: false,
        reasonCode: 'daily_limit_reached',
        message: `今日 AI 试妆次数（${status.limits.tryon} 次）已用完，明天 0 点自动恢复${status.isPro ? '。' : '，升级 Pro 可享每日 10 次。'}`,
        remaining: 0,
        limit: status.limits.tryon,
        status
      };
    }
    return { allowed: true, reasonCode: 'ok', message: '', remaining: status.remaining.tryon, limit: status.limits.tryon, status };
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
 * 扣减 1 次当日配额并返回新状态
 */
export function consumeFeatureQuota(rawState, feature, nowMs = Date.now()) {
  const state = normalizeMembershipState(rawState, nowMs);
  if (feature in state.dailyUsage) {
    state.dailyUsage[feature] += 1;
  }
  return state;
}

/**
 * 激活或续期 Pro 会员（已在有效期内则顺延叠加天数）
 */
export function applyProActivation(rawState, { days = 30, planId = 'monthly' } = {}, nowMs = Date.now()) {
  const state = normalizeMembershipState(rawState, nowMs);
  const validDays = Math.max(1, Math.round(Number(days) || 30));
  const baseTime = state.proExpiresAt && state.proExpiresAt > nowMs ? state.proExpiresAt : nowMs;
  state.proExpiresAt = baseTime + validDays * MS_PER_DAY;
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
