/**
 * 骨相与颜值比例测量引擎（纯 JS，零 DOM / 零 Node 依赖，微信小程序直接复用）
 * 1. 纯端侧确定性几何测量：抗侧光左右脸对称度、三庭 4 线比例、五眼参考刻度、脸型轮廓判别
 * 2. 云端 Qwen3-VL-32B 骨相美学与风格基因精评 Prompt + 容错解析 + 推荐一键试妆联动
 */

import { downsampleImageData, evaluateCaptureQuality, isSkinPixel, rgbToLuma } from './quality-gate.js';
import { sanitizeNonMedicalCopy } from './baumann-routine-engine.js';
import { HAIR_PRESETS, MAKEUP_PRESETS } from './makeover-presets.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export const FACE_SUBSCORE_META = [
  { id: 'symmetry', label: '面部对称度', short: '对称' },
  { id: 'proportions', label: '三庭五眼', short: '比例' },
  { id: 'eyes', label: '眉眼表现力', short: '眉眼' },
  { id: 'nose', label: '鼻梁立体度', short: '鼻型' },
  { id: 'lips', label: '唇形与人中', short: '唇形' },
  { id: 'jawline', label: '下颌与骨相', short: '骨相' }
];

/**
 * 纯端侧确定性面部几何测量：输出三庭 4 线、五眼 6 线、抗侧光对称度、脸型与离线基线评分
 */
export function analyzeFaceGeometry(rawImageData, options = {}) {
  const quality = evaluateCaptureQuality(rawImageData);
  if (!quality.passed && !options.allowForceAnalyze) {
    return {
      status: 'rejected',
      quality
    };
  }

  const img = downsampleImageData(rawImageData, 220);
  const { width, height, data } = img;
  const luma = new Float32Array(width * height);
  const skinMask = new Uint8Array(width * height);

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    luma[i] = rgbToLuma(r, g, b);
    if (isSkinPixel(r, g, b)) skinMask[i] = 1;
  }

  const fb = quality.faceBox;
  const fx0 = clamp(Math.floor(fb.x * width), 2, width - 4);
  const fx1 = clamp(Math.ceil((fb.x + fb.width) * width), fx0 + 4, width - 3);
  const fy0 = clamp(Math.floor(fb.y * height), 2, height - 4);
  const fy1 = clamp(Math.ceil((fb.y + fb.height) * height), fy0 + 4, height - 3);
  const fw = fx1 - fx0;
  const fh = fy1 - fy0;
  const midX = (fx0 + fx1) * 0.5;

  // 1. 抗单侧窗光的左右脸对称度计算（先扣减左右半脸平均亮度差，再测结构镜像相似度）
  let leftSum = 0;
  let rightSum = 0;
  let pairCount = 0;
  const maxHalf = Math.floor(fw * 0.42);
  const sy0 = fy0 + Math.floor(fh * 0.14);
  const sy1 = fy0 + Math.floor(fh * 0.88);

  for (let y = sy0; y <= sy1; y++) {
    for (let dx = 2; dx <= maxHalf; dx++) {
      const lx = Math.round(midX - dx);
      const rx = Math.round(midX + dx);
      if (lx < 0 || rx >= width) continue;
      leftSum += luma[y * width + lx];
      rightSum += luma[y * width + rx];
      pairCount++;
    }
  }
  const meanBias = pairCount > 0 ? (leftSum - rightSum) / pairCount : 0;

  let diffAccum = 0;
  for (let y = sy0; y <= sy1; y++) {
    for (let dx = 2; dx <= maxHalf; dx++) {
      const lx = Math.round(midX - dx);
      const rx = Math.round(midX + dx);
      if (lx < 0 || rx >= width) continue;
      const lVal = luma[y * width + lx] - meanBias * 0.85;
      const rVal = luma[y * width + rx];
      diffAccum += Math.abs(lVal - rVal);
    }
  }
  const meanAbsDiff = pairCount > 0 ? diffAccum / pairCount : 18;
  const symmetryScore = Math.round(clamp(97 - meanAbsDiff * 0.95, 68, 96));

  // 2. 三庭 4 条水平线搜索（发际线 -> 眉心暗谷 -> 鼻底阴影谷 -> 下巴尖）
  const scanDarkRow = (relStart, relEnd, xStartRel, xEndRel, fallbackRel) => {
    const r0 = clamp(fy0 + Math.floor(fh * relStart), fy0 + 2, fy1 - 2);
    const r1 = clamp(fy0 + Math.floor(fh * relEnd), r0 + 1, fy1 - 2);
    const c0 = clamp(fx0 + Math.floor(fw * xStartRel), 1, width - 2);
    const c1 = clamp(fx0 + Math.floor(fw * xEndRel), c0 + 1, width - 2);

    let bestY = Math.round(fy0 + fh * fallbackRel);
    let minAvg = Infinity;
    for (let y = r0; y <= r1; y++) {
      let s = 0;
      for (let x = c0; x <= c1; x++) s += luma[y * width + x];
      const avg = s / (c1 - c0 + 1);
      if (avg < minAvg) {
        minAvg = avg;
        bestY = y;
      }
    }
    return bestY;
  };

  // 眉眼带在脸高 28%–39% 之间，鼻底阴影在脸高 61%–71% 之间
  const browY = scanDarkRow(0.28, 0.38, 0.2, 0.8, 0.33);
  const noseY = scanDarkRow(0.61, 0.71, 0.4, 0.6, 0.66);

  const upperPx = Math.max(1, browY - fy0);
  const middlePx = Math.max(1, noseY - browY);
  const lowerPx = Math.max(1, fy1 - noseY);
  const sumPx = upperPx + middlePx + lowerPx;

  const upperPct = Math.round((upperPx / sumPx) * 100);
  const middlePct = Math.round((middlePx / sumPx) * 100);
  const lowerPct = 100 - upperPct - middlePct;

  const ratioDeviation =
    Math.abs(upperPct - 33.3) + Math.abs(middlePct - 33.3) + Math.abs(lowerPct - 33.3);
  const proportionsScore = Math.round(clamp(96 - ratioDeviation * 1.15, 70, 96));

  // 3. 脸型几何特征（像素高宽比 + 下颌收窄度）
  const rowWidthAt = (relY) => {
    const ry = clamp(fy0 + Math.round(fh * relY), fy0, fy1);
    let minC = width;
    let maxC = 0;
    for (let x = fx0; x <= fx1; x++) {
      if (skinMask[ry * width + x] === 1) {
        if (x < minC) minC = x;
        if (x > maxC) maxC = x;
      }
    }
    return maxC > minC ? maxC - minC : fw * 0.7;
  };

  const cheekW = Math.max(1, rowWidthAt(0.52));
  const jawW = rowWidthAt(0.8);
  const jawTaper = jawW / cheekW;
  const aspectRatio = fh / Math.max(1, fw);

  let faceShape = '标准鹅蛋脸';
  let faceShapeNote = '轮廓流畅匀称，几乎百搭各类眉形与中长发造型。';
  let recMakeupId = 'seoul_dew';
  let recHairId = 'eight_bangs';

  if (jawTaper < 0.74 && aspectRatio >= 1.24) {
    faceShape = '精致心形 / 瓜子脸';
    faceShapeNote = '下颌线条轻盈收尖，上镜自带精致立体感，微蓬松发尾更显高级。';
    recMakeupId = 'cool_heiress';
    recHairId = 'seoul_wave';
  } else if (jawTaper >= 0.86 && aspectRatio < 1.24) {
    faceShape = '大气方圆脸';
    faceShapeNote = '骨相撑得住面部软组织、极度抗老上镜，蓬松高颅顶与长弧度刘海最出彩。';
    recMakeupId = 'maillard';
    recHairId = 'eight_bangs';
  } else if (aspectRatio < 1.18) {
    faceShape = '软萌幼态圆脸';
    faceShapeNote = '面中饱满减龄显嫩，拉长微挑眉尾与轻盈锁骨发能瞬间拉高精致度。';
    recMakeupId = 'peach_tipsy';
    recHairId = 'collarbone_black';
  } else if (aspectRatio >= 1.38) {
    faceShape = '清冷舒展长鹅蛋脸';
    faceShapeNote = '面部纵向线条优雅大气，横向扫开面中腮红与空气刘海能平衡中庭。';
    recMakeupId = 'water_clean';
    recHairId = 'ash_brown';
  }

  // 4. 离线基线 6 维子分与综合颜值分（0-10.0）
  const baseSubscores = {
    symmetry: symmetryScore,
    proportions: proportionsScore,
    eyes: Math.round(clamp(76 + (symmetryScore - 75) * 0.55 + (proportionsScore - 75) * 0.25, 74, 93)),
    nose: Math.round(clamp(77 + (proportionsScore - 75) * 0.5 + (symmetryScore - 75) * 0.25, 74, 93)),
    lips: Math.round(clamp(78 + (100 - Math.abs(lowerPct - 33) * 2.2) * 0.14, 75, 93)),
    jawline: Math.round(clamp(76 + (1 - Math.abs(jawTaper - 0.76)) * 16, 74, 94))
  };

  const avgSub =
    Object.values(baseSubscores).reduce((a, b) => a + b, 0) / Object.values(baseSubscores).length;
  const overallScore = Number(clamp(avgSub / 10, 7.2, 9.3).toFixed(1));
  const potentialScore = Number(clamp(overallScore + 0.8, overallScore + 0.4, 9.7).toFixed(1));
  const percentile = Math.round(clamp((overallScore - 6.0) * 24 + 28, 62, 97));

  // 5. 生成用于原图绘制的辅助标尺线（全部归一化 0..1）
  const threeCourtLines = [
    { label: '发际线', y: Number((fy0 / height).toFixed(4)) },
    { label: `上庭 ${upperPct}%`, y: Number((browY / height).toFixed(4)) },
    { label: `中庭 ${middlePct}%`, y: Number((noseY / height).toFixed(4)) },
    { label: `下庭 ${lowerPct}%`, y: Number((fy1 / height).toFixed(4)) }
  ];

  const fiveEyeLines = [];
  for (let i = 0; i <= 5; i++) {
    fiveEyeLines.push(Number(((fx0 + (fw * i) / 5) / width).toFixed(4)));
  }

  return {
    status: 'analyzed',
    engineVersion: 'face-geo-v1.0',
    quality,
    axisX: Number((midX / width).toFixed(4)),
    faceBox: fb,
    threeCourtRatio: { upper: upperPct, middle: middlePct, lower: lowerPct },
    threeCourtLines,
    fiveEyeLines,
    aspectRatio: Number(aspectRatio.toFixed(2)),
    jawTaper: Number(jawTaper.toFixed(2)),
    faceShape,
    faceShapeNote,
    overallScore,
    potentialScore,
    percentile,
    subscores: baseSubscores,
    styleArchetype: aspectRatio < 1.2 ? '初恋幼态 · 清甜氛围系' : '清冷舒展 · 耐看骨相系',
    highlights: [
      `左右中轴对称度达到 ${symmetryScore} 分，正面镜头平衡感自然舒展。`,
      `三庭比例为 ${upperPct}% : ${middlePct}% : ${lowerPct}%，整体符合「${faceShape}」的视觉协调基线。`
    ],
    upgrades: [
      middlePct >= 36
        ? '中庭略占优势，可用横向面中腮红与卧蚕提亮缩短中庭留白，瞬间减龄显精致。'
        : '加强眉峰微立体感与眼尾轻拉长，可进一步放大面部视觉重心。',
      faceShapeNote
    ],
    stylingGuide: {
      browShape: aspectRatio < 1.2 ? '微挑小弓眉（拉长面部纵深）' : '柔和自然平缓野生眉',
      hairAdvice: `${HAIR_PRESETS.find((h) => h.id === recHairId)?.name || '空气八字刘海'}最修饰轮廓`,
      accessory: jawTaper >= 0.84 ? '细长流苏耳线（拉长下颌视觉）' : '珍珠小圆环/水滴耳钉',
      cameraAngle: '略高于视线 10° 平视，微微侧转 15° 最显立体骨相'
    },
    recommendedTryon: {
      makeupId: recMakeupId,
      hairId: recHairId,
      reason: `最契合「${faceShape}」轮廓，放大原生骨相优势`
    }
  };
}

/**
 * 从单张正脸照生成造型建议。
 */
export function buildFaceRatingPrompt(geoResult) {
  const makeupIds = MAKEUP_PRESETS.map((m) => `${m.id}(${m.name})`).join(', ');
  const hairIds = HAIR_PRESETS.map((h) => `${h.id}(${h.name})`).join(', ');
  return `你是一名深受小红书女性信赖的资深骨相美学与颜值风格顾问（语言温暖真诚、发掘原生优势与变美潜力，严禁羞辱或制造容貌焦虑，严禁出现医疗诊疗或整容手术推销词汇）。

只根据这一张正脸照中可见的特征给出建议，避免推断侧面轮廓和深度。

【端侧几何测量实测锚点】
- 实测左右对称度：${geoResult.subscores.symmetry} / 100
- 实测三庭比例（上:中:下）：${geoResult.threeCourtRatio.upper}% : ${geoResult.threeCourtRatio.middle}% : ${geoResult.threeCourtRatio.lower}%
- 实测面部高宽比：${geoResult.aspectRatio}，下颌收窄度：${geoResult.jawTaper}
- 端侧几何基线分：${geoResult.overallScore} / 10

【硬性要求】
1. 仅输出合法 JSON 对象，不要包含额外文字。
2. 仔细观察照片真实骨相与五官（眉眼走势、眼距、鼻梁山根、唇峰人中、下颌折角、整体浓颜/淡颜氛围），结合端侧锚点输出客观且正向的评分（overallScore 在 7.2–9.5 之间保留 1 位小数；potentialScore 比 overallScore 高 0.6–1.1，最高不超过 9.8）。
3. recommendedTryon.makeupId 必须从 [${makeupIds}] 中选 1 个最适合她的 ID；recommendedTryon.hairId 必须从 [${hairIds}] 中选 1 个最修饰她脸型的 ID。
4. 严格按以下 JSON 格式返回：
{
  "overallScore": 8.4,
  "potentialScore": 9.2,
  "percentile": 86,
  "faceShape": "例如：标准鹅蛋脸 / 大气方圆脸 / 精致心形脸",
  "styleArchetype": "例如：清冷淡颜 · 留白舒展系 / 甜美幼态 · 初恋水光系 / 明艳浓颜 · 港风骨相系",
  "archetypeSummary": "70字以内点评她的原生风格基因与最迷人的气质点",
  "subscores": {
    "symmetry": 86,
    "proportions": 85,
    "eyes": 88,
    "nose": 82,
    "lips": 84,
    "jawline": 83
  },
  "highlights": ["2条具体看得见的原生五官/骨相优势（What's working）"],
  "upgrades": ["2条通过妆容、眉形或发型即可立竿见影提分的视觉杠杆"],
  "stylingGuide": {
    "browShape": "最适合她的具体眉形建议",
    "hairAdvice": "最修饰她脸型的发型与颅顶/刘海建议",
    "accessory": "最衬脸型的耳饰/眼镜框型建议",
    "cameraAngle": "最出片的自拍角度与布光技巧"
  },
  "recommendedTryon": {
    "makeupId": "seoul_dew",
    "hairId": "eight_bangs",
    "reason": "35字以内说明为什么这套妆容+发型最能放大她的颜值潜力"
  }
}`;
}

/**
 * 容错解析并校验云端骨相美学评分响应
 */
export function parseFaceRatingResponse(rawText, geoFallback) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('云端颜值评估未返回有效文本');
  }
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
  const first = stripped.indexOf('{');
  const last = stripped.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) {
    throw new Error('云端颜值评估返回非合法 JSON');
  }

  const parsed = JSON.parse(stripped.slice(first, last + 1));
  const validMakeupIds = new Set(MAKEUP_PRESETS.map((m) => m.id));
  const validHairIds = new Set(HAIR_PRESETS.map((h) => h.id));

  const overall = Number(clamp(Number(parsed.overallScore) || geoFallback.overallScore, 7.0, 9.5).toFixed(1));
  const potential = Number(
    clamp(Number(parsed.potentialScore) || overall + 0.8, overall + 0.4, 9.8).toFixed(1)
  );
  const rawSub = parsed.subscores || {};
  const subscores = {
    symmetry: Math.round(clamp(Number(rawSub.symmetry) || geoFallback.subscores.symmetry, 68, 98)),
    proportions: Math.round(clamp(Number(rawSub.proportions) || geoFallback.subscores.proportions, 68, 98)),
    eyes: Math.round(clamp(Number(rawSub.eyes) || geoFallback.subscores.eyes, 68, 98)),
    nose: Math.round(clamp(Number(rawSub.nose) || geoFallback.subscores.nose, 68, 98)),
    lips: Math.round(clamp(Number(rawSub.lips) || geoFallback.subscores.lips, 68, 98)),
    jawline: Math.round(clamp(Number(rawSub.jawline) || geoFallback.subscores.jawline, 68, 98))
  };

  const recM = validMakeupIds.has(parsed.recommendedTryon?.makeupId)
    ? parsed.recommendedTryon.makeupId
    : geoFallback.recommendedTryon.makeupId;
  const recH = validHairIds.has(parsed.recommendedTryon?.hairId)
    ? parsed.recommendedTryon.hairId
    : geoFallback.recommendedTryon.hairId;

  return {
    overallScore: overall,
    potentialScore: potential,
    percentile: Math.round(clamp(Number(parsed.percentile) || geoFallback.percentile, 60, 98)),
    faceShape: sanitizeNonMedicalCopy(String(parsed.faceShape || geoFallback.faceShape)),
    styleArchetype: sanitizeNonMedicalCopy(String(parsed.styleArchetype || geoFallback.styleArchetype)),
    archetypeSummary: sanitizeNonMedicalCopy(String(parsed.archetypeSummary || geoFallback.faceShapeNote)),
    subscores,
    highlights: (Array.isArray(parsed.highlights) && parsed.highlights.length
      ? parsed.highlights
      : geoFallback.highlights
    )
      .slice(0, 3)
      .map((s) => sanitizeNonMedicalCopy(String(s))),
    upgrades: (Array.isArray(parsed.upgrades) && parsed.upgrades.length
      ? parsed.upgrades
      : geoFallback.upgrades
    )
      .slice(0, 3)
      .map((s) => sanitizeNonMedicalCopy(String(s))),
    stylingGuide: {
      browShape: sanitizeNonMedicalCopy(String(parsed.stylingGuide?.browShape || geoFallback.stylingGuide.browShape)),
      hairAdvice: sanitizeNonMedicalCopy(String(parsed.stylingGuide?.hairAdvice || geoFallback.stylingGuide.hairAdvice)),
      accessory: sanitizeNonMedicalCopy(String(parsed.stylingGuide?.accessory || geoFallback.stylingGuide.accessory)),
      cameraAngle: sanitizeNonMedicalCopy(String(parsed.stylingGuide?.cameraAngle || geoFallback.stylingGuide.cameraAngle))
    },
    recommendedTryon: {
      makeupId: recM,
      hairId: recH,
      reason: sanitizeNonMedicalCopy(String(parsed.recommendedTryon?.reason || geoFallback.recommendedTryon.reason))
    }
  };
}
