/**
 * Baumann 16 型皮肤分型 + 循证成分编排 + 配伍禁忌硬拦截 + 红旗转诊引擎
 * 纯 JS、零 DOM / 零 Node 依赖，供本地离线引擎与云端 VLM 结果二次安全审计共同调用
 */

const MEDICAL_REPLACEMENTS = [
  [/确诊|诊断为|临床诊断/g, '外观特征倾向'],
  [/治愈|根治|药到病除/g, '长期日常调理改善'],
  [/治疗方案|处方方案|医学治疗/g, '日常护肤参考方案'],
  [/开具处方|处方药/g, '专业皮肤科医生评估'],
  [/治疗/g, '护理改善']
];

/**
 * 清洗医疗器械/诊疗敏感词（满足非医疗器械合规边界 Non-SaMD）
 */
export function sanitizeNonMedicalCopy(text) {
  if (typeof text !== 'string') return '';
  let out = text;
  for (const [pattern, replacement] of MEDICAL_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * 皮肤科红旗分流评估（Red-Flag Triage）
 * 检测到严重皮损或急性屏障崩盘时，主动中止功效猛药，引导前往正规医院皮肤科
 */
export function evaluateRedFlags(cvResult, profile = {}) {
  const alerts = [];
  const flags = profile.redFlags || {};

  if (flags.severePainOrOozing) {
    alerts.push('自述存在明显刺痛、渗液、流黄水或大面积结痂，属于急性皮炎/感染高危信号。');
  }
  if (flags.nodularAcne) {
    alerts.push('自述存在深层硬结、囊肿型痤疮或大面积化脓，单靠护肤品难以改善且易留瘢痕。');
  }
  if (flags.changingMole) {
    alerts.push('自述存在近期增大、颜色不均、边缘不规则或易出血黑痣/色素斑，建议尽快面诊皮肤镜检查。');
  }
  if (flags.acuteAllergy) {
    alerts.push('自述处于急性红肿、剧烈瘙痒或大面积脱屑过敏期。');
  }
  if (cvResult?.dimensions?.rednessCalm !== undefined && cvResult.dimensions.rednessCalm < 32) {
    alerts.push('图像检测到高密度大面积泛红信号（舒缓分 < 32），建议先停用全部功效护肤品并观察，若持续发热/刺痛请及时就医。');
  }

  return {
    triggered: alerts.length > 0,
    severity: alerts.length > 0 ? 'high' : 'none',
    alerts,
    action:
      alerts.length > 0
        ? '已自动启用「红旗安全保护」：暂停全部刷酸、高浓度美白与维A类抗老推荐，仅保留极简温和修护，强烈建议前往正规医院皮肤科面诊。'
        : ''
  };
}

/**
 * 计算 Baumann 16 型皮肤分型（结合 CV 客观分数 + 用户主观快测档案）
 */
export function classifyBaumannType(cvResult, profile = {}) {
  const dim = cvResult.dimensions;

  // 1. O (油性) vs D (干性)
  let oilScore = 0;
  if (dim.oilBalance < 70) oilScore += 2;
  else if (dim.oilBalance > 82) oilScore -= 1;

  if (profile.afterWashFeeling === 'oily') oilScore += 2;
  else if (profile.afterWashFeeling === 'tight') oilScore -= 2;
  else if (profile.afterWashFeeling === 'combination') oilScore += 1;

  const isOily = oilScore >= 1;
  const isCombination = cvResult.isCombinationPattern || profile.afterWashFeeling === 'combination';

  // 2. S (敏感) vs R (耐受)
  let sensScore = 0;
  if (dim.rednessCalm < 72) sensScore += 2;
  if (dim.rednessCalm < 56) sensScore += 2;
  if (profile.sensitivity === 'high') sensScore += 3;
  else if (profile.sensitivity === 'medium') sensScore += 1;
  else if (profile.sensitivity === 'low') sensScore -= 2;
  if (profile.barrierDamaged) sensScore += 3;

  const isSensitive = sensScore >= 2;

  // 3. P (色素易沉着) vs N (非色素型)
  let pigScore = 0;
  if (dim.pigmentClarity < 74 || dim.toneEvenness < 72) pigScore += 2;
  if (profile.pigmentTendency === 'high') pigScore += 2;
  else if (profile.pigmentTendency === 'low') pigScore -= 2;

  const isPigmented = pigScore >= 1;

  // 4. W (易生纹/抗老需求) vs T (紧致)
  let wrinkleScore = 0;
  if (dim.fineLineFirmness < 74) wrinkleScore += 2;
  if (profile.ageGroup === '35+' || profile.primaryGoal === 'antiAging') wrinkleScore += 2;
  else if (profile.ageGroup === '25-34') wrinkleScore += 1;

  const isWrinkleProne = wrinkleScore >= 2;

  const code = `${isOily ? 'O' : 'D'}${isSensitive ? 'S' : 'R'}${isPigmented ? 'P' : 'N'}${isWrinkleProne ? 'W' : 'T'}`;

  const cnParts = [
    isCombination ? (isOily ? '混合偏油' : '混合偏干') : isOily ? '油性' : '干性',
    isSensitive ? '敏感' : '耐受',
    isPigmented ? '易色沉' : '非色沉',
    isWrinkleProne ? '抗初老/淡纹' : '紧致'
  ];

  return {
    code,
    isOily,
    isCombination,
    isSensitive,
    isPigmented,
    isWrinkleProne,
    title: `${code} · ${cnParts.join('型')}`,
    summary: isSensitive
      ? '核心策略为「先稳屏障、抗炎褪红，再温和进阶」，严禁盲目叠加高浓度酸类与猛药。'
      : isOily
        ? '核心策略为「分区控油疏通 + 精准抗氧化抗黑」，避免过度清洁反诱发代偿性出油。'
        : '核心策略为「脂质补水锁水 + 温和提亮抗老」，优先维持角质层含水量与柔软度。'
  };
}

/**
 * 成分配伍禁忌与安全硬拦截审核器
 * 可同时审核本地 Routine 与云端 VLM 输出的任意成分/步骤，确保 100% 守住安全底线
 */
export function auditIngredientsAndConflicts(routine, context = {}) {
  const { isSensitive = false, redFlagTriggered = false, barrierDamaged = false } = context;
  const sensitiveLock = isSensitive || barrierDamaged || redFlagTriggered;

  const strongAcidRe = /水杨酸|果酸|甘醇酸|杏仁酸|刷酸|AHA|BHA|高浓度酸/i;
  const retinoidRe = /A醇|视黄醇|维A|Retinol|Retinal|阿达帕林|Tretinoin/i;
  const pureVcRe = /原型VC|左旋VC|L-AA|高浓度VC|15%\s*VC|20%\s*VC/i;

  const intercepted = [];
  const conflictWarnings = [];

  const filterSteps = (steps = [], period = 'PM') => {
    const cleanedSteps = [];
    let hasStrongAcid = false;
    let hasRetinoid = false;
    let hasPureVc = false;

    for (const rawStep of steps) {
      const step = {
        ...rawStep,
        step: sanitizeNonMedicalCopy(rawStep.step || ''),
        ingredient: sanitizeNonMedicalCopy(rawStep.ingredient || ''),
        guidance: sanitizeNonMedicalCopy(rawStep.guidance || '')
      };
      const combinedText = `${step.step} ${step.ingredient} ${step.guidance}`;
      const isAcid = strongAcidRe.test(combinedText);
      const isRet = retinoidRe.test(combinedText);
      const isVc = pureVcRe.test(combinedText);

      // 红线 1：红旗告警或敏感/屏障受损期，100% 拦截高刺激酸类、A醇、高浓度原型VC
      if (sensitiveLock && (isAcid || isRet || isVc)) {
        intercepted.push({
          period,
          blockedItem: step.ingredient || step.step,
          reason: redFlagTriggered
            ? '红旗就医保护期禁用所有刺激性功效成分'
            : '当前处于敏感/泛红高风险状态，已自动拦截高刺激活性成分，防止屏障进一步受损',
          safeAlternative: '神经酰胺 + 泛醇（B5）+ 积雪草苷修护精华'
        });
        cleanedSteps.push({
          step: `${step.step}（已安全替换）`,
          ingredient: '神经酰胺 NP/EOP + 泛醇（维生素B5）2%-5% + 积雪草苷',
          frequency: '每日早晚可用',
          guidance: '优先修护角质屏障与舒缓泛红，待连续 2–4 周无刺痛泛红后再逐步考虑温和功效成分。',
          safetyReplaced: true
        });
        continue;
      }

      // 红线 2：同晚「强酸 + A醇」冲突硬拦截
      if (period === 'PM' && ((isAcid && hasRetinoid) || (isRet && hasStrongAcid))) {
        intercepted.push({
          period,
          blockedItem: step.ingredient || step.step,
          reason: '检测到同晚「酸类 + 维A醇」叠加冲突，极易引发脱皮灼伤与接触性皮炎',
          safeAlternative: '已自动调整为「隔晚交替（一晚疏通 / 隔晚抗老）」，严禁同晚叠涂'
        });
        conflictWarnings.push('禁忌提醒：水杨酸/果酸与 A 醇严禁同晚叠加，请至少间隔 24 小时交替使用。');
        cleanedSteps.push({
          ...step,
          frequency: '每周 2 晚（与酸类/A醇严格错开不同晚）',
          guidance: `${step.guidance}【安全规则已自动错峰：请勿与酸类或A醇同晚使用】`,
          safetyAdjusted: true
        });
        if (isAcid) hasStrongAcid = true;
        if (isRet) hasRetinoid = true;
        continue;
      }

      // 红线 3：同流程「强酸 + 原型VC」叠加刺激拦截
      if ((isAcid && hasPureVc) || (isVc && hasStrongAcid)) {
        conflictWarnings.push('禁忌提醒：高浓度原型 VC 与酸类同涂 pH 过低易刺痛泛红，建议「早抗氧化、晚温和调理」错开。');
      }

      if (isAcid) hasStrongAcid = true;
      if (isRet) hasRetinoid = true;
      if (isVc) hasPureVc = true;
      cleanedSteps.push(step);
    }

    return cleanedSteps;
  };

  const safeAm = filterSteps(routine.am || [], 'AM');
  const safePm = filterSteps(routine.pm || [], 'PM');

  // 红线 4：若晚间含 A 醇或酸类，必须强制确认日间防晒存在
  const pmText = safePm.map((s) => `${s.ingredient} ${s.guidance}`).join(' ');
  const needsStrictSunscreen = retinoidRe.test(pmText) || strongAcidRe.test(pmText);
  const hasSunscreen = safeAm.some((s) => /防晒|SPF/i.test(`${s.step} ${s.ingredient}`));

  if (needsStrictSunscreen && !hasSunscreen) {
    safeAm.push({
      step: '广谱防晒（安全规则强制补齐）',
      ingredient: '广谱防晒 SPF30+ PA+++（敏感肌优先氧化锌/二氧化钛物化结合）',
      frequency: '每日日间出门前 15 分钟',
      guidance: '晚间含光敏/促更新活性成分，日间严格防晒是防止反黑与泛红的绝对前提。'
    });
  }

  return {
    routine: {
      am: safeAm,
      pm: safePm,
      weekly: (routine.weekly || []).map((w) => ({
        ...w,
        title: sanitizeNonMedicalCopy(w.title || ''),
        guidance: sanitizeNonMedicalCopy(w.guidance || '')
      }))
    },
    safetyAudit: {
      passed: intercepted.length === 0,
      interceptCount: intercepted.length,
      intercepted,
      conflictWarnings
    }
  };
}

/**
 * 主方案生成入口：产出 Baumann 分型 + 早晚防冲突 Routine + 成分红黑榜 + 生活节律建议
 */
export function generateSkinPlan(cvResult, profile = {}) {
  const redFlags = evaluateRedFlags(cvResult, profile);
  const baumann = classifyBaumannType(cvResult, profile);
  const dim = cvResult.dimensions;

  const am = [];
  const pm = [];
  const weekly = [];
  const avoidList = [];

  if (redFlags.triggered) {
    // 红旗极简保护方案
    am.push(
      {
        step: '极简清洁',
        ingredient: '32°C 左右温清水冲洗（无需起泡皂基）',
        frequency: '每日早晨',
        guidance: '最大限度减少皮脂膜二次剥脱。'
      },
      {
        step: '纯粹屏障修护',
        ingredient: '仿生脂质神经酰胺 + 角鲨烷（无香精、无酒精、无防腐刺激体系）',
        frequency: '每日早晚',
        guidance: '轻按上脸，不揉搓、不叠加多层精华。'
      },
      {
        step: '硬防晒优先',
        ingredient: '遮阳伞 + 防晒帽 + 防晒口罩（急性期减少涂抹类防晒摩擦）',
        frequency: '每日外出',
        guidance: '避免紫外线加重炎症与色沉。'
      }
    );
    pm.push(
      {
        step: '温和洁面',
        ingredient: '纯氨基酸表活洁面（低泡无摩擦）',
        frequency: '每日晚间',
        guidance: '停留不超过 20 秒即冲净，避免洗脸仪或去角质磨砂。'
      },
      {
        step: '舒缓修护保湿',
        ingredient: '泛醇（B5）+ 神经酰胺修护霜',
        frequency: '每日晚间',
        guidance: '暂停所有面膜、酸类、美白精华与抗老精华，优先等待皮肤科面诊。'
      }
    );
    avoidList.push(
      '严禁使用任何果酸、水杨酸、A醇、原型VC、清洁泥膜与撕拉鼻贴',
      '避免高水温洗脸、蒸脸与过度敷贴片面膜（防止角质水合过度）'
    );
  } else {
    // 正常循证分型编排
    // --- AM 早间 ---
    am.push({
      step: '温和洁面',
      ingredient: baumann.isOily && !baumann.isSensitive ? '氨基酸复配 APG 控油洁面' : '纯氨基酸温和洁面（干敏可清水）',
      frequency: '每日早晨',
      guidance: baumann.isCombination
        ? '重点轻揉 T 区与鼻翼 15 秒，双颊一带而过，避免洗后紧绷。'
        : '水温控制在 30–34°C，洗后 3 分钟内完成保湿。'
    });

    if (baumann.isSensitive || dim.rednessCalm < 72) {
      am.push({
        step: '舒缓维稳精华',
        ingredient: '泛醇（B5）2%-5% + 积雪草苷 + 油橄榄叶/依克多因',
        frequency: '每日早晚',
        guidance: '针对双颊/局部泛红区重点轻拍，降低经皮水分流失与微炎症。'
      });
    } else if (baumann.isPigmented || dim.toneEvenness < 76) {
      am.push({
        step: '日间抗氧化提亮',
        ingredient: '烟酰胺 3%-5% + 温和 VC 衍生物（如乙基 VC / 抗坏血酸葡糖苷）或谷胱甘肽',
        frequency: '每日早晨',
        guidance: '协同防晒抵御日间自由基氧化暗沉，改善肤色不均。'
      });
    } else if (dim.oilBalance < 72) {
      am.push({
        step: '轻盈控油调理',
        ingredient: '烟酰胺 2%-4% + PCA 锌',
        frequency: '每日早晨',
        guidance: '减少日间皮脂分泌氧化暗沉，缓解午后 T 区反光。'
      });
    }

    am.push({
      step: '分区保湿乳/霜',
      ingredient: baumann.isOily ? '无油凝露（玻尿酸 + 神经酰胺）' : '神经酰胺 + 角鲨烷修护霜',
      frequency: '每日早晨',
      guidance: baumann.isCombination
        ? 'T 区薄涂甚至可略过，双颊与眼周重点足量涂抹。'
        : '全脸均匀锁水，为防晒打好柔顺底盘。'
    });

    am.push({
      step: '广谱防晒（抗老淡斑第一核心）',
      ingredient: baumann.isSensitive
        ? '纯物理或低敏物化结合防晒 SPF30–50 PA+++'
        : '清爽成膜广谱防晒 SPF50+ PA++++',
      frequency: '每日出门前 15 分钟（单次约 1 枚一元硬币量）',
      guidance: '80% 的色斑、暗沉与光老化源自紫外线，无论晴阴均需坚持。'
    });

    // --- PM 晚间 ---
    pm.push({
      step: '晚间清洁',
      ingredient: '温和氨基酸洁面（若涂防水防晒先用温和卸妆乳/油乳化）',
      frequency: '每日晚间',
      guidance: '彻底乳化防晒残留但不过度揉搓，避免长闭口与破坏皮脂膜。'
    });

    if (baumann.isSensitive) {
      pm.push({
        step: '屏障修护与温和匀肤',
        ingredient:
          baumann.isPigmented
            ? '传明酸 2%-3% + 神经酰胺 + 泛醇 B5'
            : '神经酰胺 NP/AP/EOP（3:1:1 黄金配比）+ 积雪草修护精华',
        frequency: '每日晚间',
        guidance: '敏感底盘严守“低刺激渐进”，待泛红指标稳定至 75 分以上再考虑进阶。'
      });
      avoidList.push(
        '敏感/易泛红期避开高浓度果酸（>5%）、水杨酸（>1%）、原型 VC 与中高浓度 A 醇',
        '避开含高比例变性乙醇（Alcohol Denat.）与浓烈香精的爽肤水'
      );
    } else {
      // 耐受肌精准功效编排
      if (dim.oilBalance < 72 || dim.poreSmoothness < 72) {
        pm.push({
          step: '毛孔疏通与控油调理',
          ingredient: '水杨酸（BHA）0.5%-2% 或 温和壬二酸 10%-15%',
          frequency: '每周 2–3 晚（仅局部用于 T 区/毛孔粗大区）',
          guidance: '脂溶性疏通毛孔油脂栓，改善黑头与粗糙纹理，勿与 A 醇同晚叠加。'
        });
      }

      if (baumann.isWrinkleProne || dim.fineLineFirmness < 76) {
        pm.push({
          step: '晚间紧致淡纹核心',
          ingredient: '缓释视黄醇（A 醇）0.1%-0.3% 或 胜肽复合物（乙酰基六肽-8 + 蓝铜胜肽）',
          frequency: '从每周 2 晚起步，建立耐受后隔晚使用（与酸类错峰）',
          guidance: '晚间使用，避开眼睑边缘；若出现轻微起皮立即停用 3 天并厚涂修护霜。'
        });
      } else if (baumann.isPigmented || dim.pigmentClarity < 76) {
        pm.push({
          step: '晚间精准淡斑提亮',
          ingredient: '壬二酸 10% 或 传明酸 3% + 熊果苷 / 烟酰胺 5%',
          frequency: '每日或隔日晚间',
          guidance: '抑制黑色素转运并温和改善痘印（PIH）与局部肤色不均。'
        });
      }

      avoidList.push(
        '酸类（水杨酸/果酸）与维 A 醇严禁同晚叠加，防止化学性灼伤与脱皮',
        '避免一天多次用皂基强力去油，否则易破坏皮脂膜引发“外油内干”'
      );
    }

    pm.push({
      step: '晚间封层修护',
      ingredient: baumann.isOily ? '轻质神经酰胺保湿乳' : '神经酰胺 + 胆固醇 + 游离脂肪酸修护面霜',
      frequency: '每日晚间最后一步',
      guidance: '锁住前序精华水分，在夜间皮肤修复黄金期巩固角质屏障。'
    });

    // --- 周期护理 ---
    if (!baumann.isSensitive && dim.oilBalance < 74) {
      weekly.push({
        title: 'T 区局部泥膜吸附',
        frequency: '每周 1 次，每次 ≤ 8 分钟',
        guidance: '高岭土/膨润土仅敷在出油与黑头明显的鼻翼与额头，半干即洗，切勿敷至开裂。'
      });
    }
    weekly.push({
      title: '同光同角度 14 天周期复测',
      frequency: '每 14 天一次',
      guidance: '角质代谢周期约 28 天，请在相同自然窗光、洗脸 15 分钟后素颜复测对比 6 维曲线。'
    });
  }

  // 强制跑一遍安全冲突硬拦截引擎
  const audited = auditIngredientsAndConflicts(
    { am, pm, weekly },
    {
      isSensitive: baumann.isSensitive,
      barrierDamaged: Boolean(profile.barrierDamaged),
      redFlagTriggered: redFlags.triggered
    }
  );

  // 生活节律循证建议
  const lifestyle = [
    '睡眠节律：23:30 前入睡有助于降低夜间皮质醇飙升导致的 T 区出油与微炎症泛红。',
    '饮食控糖：减少高 GI 甜饮与脱脂甜奶摄入，可显著降低皮脂腺过度活跃与糖化暗沉。',
    '物理卫生：每 5–7 天更换枕套，洗脸用一次性洁面巾轻按吸干，避免毛巾反复摩擦。'
  ];

  return {
    baumann,
    redFlags,
    routine: audited.routine,
    safetyAudit: audited.safetyAudit,
    avoidList,
    lifestyle,
    complianceNotice:
      '合规说明：本报告基于光学像素特征与皮肤学公开循证知识生成，仅用于日常皮肤外观状态追踪与护肤参考，不构成医疗诊断或治疗依据。如存在持续加重皮损请及时前往正规医院皮肤科就诊。'
  };
}
