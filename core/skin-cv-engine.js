/**
 * 面部 6 分区像素级视觉分析引擎（纯 JS，零 DOM / 零 Node 依赖，微信小程序直接复用）
 * 核心流程：
 * 1. 调用拍照质检门禁，获取人脸包围盒
 * 2. Gray-World 柔和白平衡校正（削弱室内黄光干扰，不误洗真实红斑）
 * 3. 解剖学 6 大 ROI 分区：额头 / T区 / 左颊 / 右颊 / 眼周 / 下颌
 * 4. sRGB -> CIE-Lab 精确色彩空间转换，量化 6 维皮肤指标（0-100 确定性评分）
 * 5. 生成可交互叠加回原图的 4 类热力标注点（泛红 / 油光 / 色沉 / 毛孔）
 */

import { downsampleImageData, evaluateCaptureQuality, isSkinPixel, rgbToLuma } from './quality-gate.js';

export const SKIN_ZONES = [
  { id: 'forehead', name: '额头', rx: 0.24, ry: 0.08, rw: 0.52, rh: 0.18 },
  { id: 'tzone', name: 'T区（眉心/鼻梁）', rx: 0.41, ry: 0.27, rw: 0.18, rh: 0.31 },
  { id: 'leftCheek', name: '左脸颊', rx: 0.62, ry: 0.51, rw: 0.24, rh: 0.22 },
  { id: 'rightCheek', name: '右脸颊', rx: 0.14, ry: 0.51, rw: 0.24, rh: 0.22 },
  { id: 'eyeArea', name: '眼周', rx: 0.18, ry: 0.35, rw: 0.64, rh: 0.13, excludeCenter: true },
  { id: 'chin', name: '下颌与下巴', rx: 0.33, ry: 0.84, rw: 0.34, rh: 0.14 }
];

export const DIMENSION_META = [
  { id: 'oilBalance', label: '水油平衡', short: '控油', unit: '分' },
  { id: 'rednessCalm', label: '舒缓抗红', short: '抗红', unit: '分' },
  { id: 'pigmentClarity', label: '净澈淡斑', short: '淡斑', unit: '分' },
  { id: 'poreSmoothness', label: '毛孔细腻', short: '毛孔', unit: '分' },
  { id: 'toneEvenness', label: '匀净透亮', short: '匀亮', unit: '分' },
  { id: 'fineLineFirmness', label: '平滑紧致', short: '平滑', unit: '分' }
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * 精确 sRGB -> CIE-Lab (D65) 色彩转换
 * 返回 { L: 0..100, a: -128..127 (正值偏红), b: -128..127 (正值偏黄褐) }
 */
export function rgbToLab(r, g, b) {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;

  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  // D65 白点归一化 XYZ
  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = sr * 0.2126729 + sg * 0.7151522 + sb * 0.072175;
  const z = (sr * 0.0193339 + sg * 0.119192 + sb * 0.9503041) / 1.08883;

  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz)
  };
}

/**
 * 计算中位数（确定性排序）
 */
function median(values) {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values).sort();
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * 计算皮肤 ITA°（Individual Typology Angle）个体肤色分型角
 */
export function computeITA(meanL, meanB) {
  const safeB = Math.abs(meanB) < 0.5 ? 0.5 : meanB;
  const ita = (Math.atan((meanL - 50) / safeB) * 180) / Math.PI;
  let toneCategory = '自然中性肤色';
  if (ita > 55) toneCategory = '极白皙（Very Light）';
  else if (ita > 41) toneCategory = '白皙透亮（Light）';
  else if (ita > 28) toneCategory = '自然暖白（Intermediate）';
  else if (ita > 10) toneCategory = '健康小麦（Tan）';
  else toneCategory = '深邃棕调（Brown/Deep）';
  return { angle: Number(ita.toFixed(1)), label: toneCategory };
}

/**
 * 将点集均匀下采样到上限（确定性步长采样，零随机）
 */
function capPointsDeterministic(points, limit = 160) {
  if (points.length <= limit) return points;
  const step = points.length / limit;
  const out = [];
  for (let i = 0; i < limit; i++) {
    out.push(points[Math.floor(i * step)]);
  }
  return out;
}

/**
 * 主分析入口：输出完整质检 + 6 分区量化 + 6 维评分 + 可视化热力层数据
 * @param {{ width: number, height: number, data: Uint8ClampedArray|number[] }} rawImageData
 * @param {{ allowForceAnalyze?: boolean }} options
 */
export function analyzeSkinImage(rawImageData, options = {}) {
  const quality = evaluateCaptureQuality(rawImageData);
  if (!quality.passed && !options.allowForceAnalyze) {
    return {
      status: 'rejected',
      quality,
      lowConfidence: true
    };
  }

  // 使用 240px 分析网格兼顾速度与毛孔/纹路细节
  const img = downsampleImageData(rawImageData, 240);
  const { width, height, data } = img;
  const total = width * height;

  // 第一遍：估算背景与非肤色中性区增益，仅对极端偏色做阻尼白平衡校正，避免洗掉真实红斑
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgN = 0;
  let allR = 0;
  let allG = 0;
  let allB = 0;
  let allN = 0;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const luma = rgbToLuma(r, g, b);
    if (luma > 35 && luma < 238) {
      allR += r;
      allG += g;
      allB += b;
      allN++;
      if (!isSkinPixel(r, g, b)) {
        bgR += r;
        bgG += g;
        bgB += b;
        bgN++;
      }
    }
  }

  const refR = bgN > total * 0.08 ? bgR / bgN : allN > 0 ? allR / allN : 128;
  const refG = bgN > total * 0.08 ? bgG / bgN : allN > 0 ? allG / allN : 128;
  const refB = bgN > total * 0.08 ? bgB / bgN : allN > 0 ? allB / allN : 128;
  const refGray = (refR + refG + refB) / 3 || 128;

  // 阻尼系数 0.45，仅温和纠偏环境光色温
  const damp = 0.45;
  const gainR = clamp(1 + (refGray / Math.max(20, refR) - 1) * damp, 0.86, 1.16);
  const gainG = clamp(1 + (refGray / Math.max(20, refG) - 1) * damp, 0.9, 1.12);
  const gainB = clamp(1 + (refGray / Math.max(20, refB) - 1) * damp, 0.86, 1.18);

  // 预计算全图 CIE-Lab 缓冲与皮肤掩码
  const LBuf = new Float32Array(total);
  const aBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  const chromaBuf = new Float32Array(total);
  const skinBuf = new Uint8Array(total);

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const rawR = data[p];
    const rawG = data[p + 1];
    const rawB = data[p + 2];
    const cr = clamp(rawR * gainR, 0, 255);
    const cg = clamp(rawG * gainG, 0, 255);
    const cb = clamp(rawB * gainB, 0, 255);

    const lab = rgbToLab(cr, cg, cb);
    LBuf[i] = lab.L;
    aBuf[i] = lab.a;
    bBuf[i] = lab.b;
    chromaBuf[i] = Math.hypot(lab.a, lab.b);
    if (isSkinPixel(rawR, rawG, rawB) || isSkinPixel(cr, cg, cb)) {
      skinBuf[i] = 1;
    }
  }

  // 计算全脸基线中位数（L*, a*, b*）用于相对病灶检测（抗不同人种与底色差异）
  const fb = quality.faceBox;
  const fx0 = Math.max(2, Math.floor(fb.x * width));
  const fx1 = Math.min(width - 3, Math.ceil((fb.x + fb.width) * width));
  const fy0 = Math.max(2, Math.floor(fb.y * height));
  const fy1 = Math.min(height - 3, Math.ceil((fb.y + fb.height) * height));

  const faceLs = [];
  const faceAs = [];
  const faceBs = [];
  const faceChromas = [];

  for (let y = fy0; y <= fy1; y++) {
    for (let x = fx0; x <= fx1; x++) {
      const idx = y * width + x;
      if (skinBuf[idx] === 1 && LBuf[idx] > 38) {
        faceLs.push(LBuf[idx]);
        faceAs.push(aBuf[idx]);
        faceBs.push(bBuf[idx]);
        faceChromas.push(chromaBuf[idx]);
      }
    }
  }

  const baseL = faceLs.length > 20 ? median(faceLs) : 64;
  const baseA = faceAs.length > 20 ? median(faceAs) : 13.0;
  const baseB = faceBs.length > 20 ? median(faceBs) : 16.5;
  const baseChroma = faceChromas.length > 20 ? median(faceChromas) : 21.0;

  // 逐分区分析 6 大临床 ROI
  const overlays = {
    redness: [],
    oil: [],
    pigment: [],
    pores: []
  };

  const zoneResults = {};
  const zoneBoxList = [];

  for (const zone of SKIN_ZONES) {
    const zx0 = clamp(Math.floor((fb.x + zone.rx * fb.width) * width), 2, width - 3);
    const zx1 = clamp(Math.ceil((fb.x + (zone.rx + zone.rw) * fb.width) * width), zx0 + 2, width - 3);
    const zy0 = clamp(Math.floor((fb.y + zone.ry * fb.height) * height), 2, height - 3);
    const zy1 = clamp(Math.ceil((fb.y + (zone.ry + zone.rh) * fb.height) * height), zy0 + 2, height - 3);

    zoneBoxList.push({
      id: zone.id,
      name: zone.name,
      x: Number((zx0 / width).toFixed(4)),
      y: Number((zy0 / height).toFixed(4)),
      width: Number(((zx1 - zx0) / width).toFixed(4)),
      height: Number(((zy1 - zy0) / height).toFixed(4))
    });

    const centerX0 = Math.floor((fb.x + 0.42 * fb.width) * width);
    const centerX1 = Math.ceil((fb.x + 0.58 * fb.width) * width);

    // 先采样本分区底色基准（排除眼珠/睫毛等极暗非皮肤像素）
    const zoneLs = [];
    const zoneChromas = [];
    for (let y = zy0; y <= zy1; y++) {
      for (let x = zx0; x <= zx1; x++) {
        if (zone.excludeCenter && x >= centerX0 && x <= centerX1) continue;
        const idx = y * width + x;
        if (skinBuf[idx] === 1 && LBuf[idx] > 38 && LBuf[idx] < 92) {
          zoneLs.push(LBuf[idx]);
          zoneChromas.push(chromaBuf[idx]);
        }
      }
    }
    const zoneBaseL = zoneLs.length > 12 ? median(zoneLs) : baseL;
    const zoneBaseChroma = zoneChromas.length > 12 ? median(zoneChromas) : baseChroma;

    let count = 0;
    let sumL = 0;
    let sumA = 0;
    let sumB = 0;
    let rednessAccum = 0;
    let oilAccum = 0;
    let pigmentAccum = 0;
    let poreAccum = 0;
    let lineAccum = 0;

    for (let y = zy0; y <= zy1; y++) {
      for (let x = zx0; x <= zx1; x++) {
        if (zone.excludeCenter && x >= centerX0 && x <= centerX1) continue;
        const idx = y * width + x;
        // 严格过滤非皮肤五官（黑眼珠/睫毛/眉毛），仅保留真实皮肤、强泛红区或镜面油光高光区
        const isSpecularCandidate = LBuf[idx] > zoneBaseL + 9 && LBuf[idx] > 74 && chromaBuf[idx] < zoneBaseChroma * 0.78;
        const isRedCandidate = aBuf[idx] > 16.5 && LBuf[idx] > 42 && LBuf[idx] < 88;
        const isValid = (skinBuf[idx] === 1 && LBuf[idx] > 38) || isSpecularCandidate || isRedCandidate;
        if (!isValid) continue;

        count++;
        const L = LBuf[idx];
        const a = aBuf[idx];
        const b = bBuf[idx];
        const chroma = chromaBuf[idx];
        sumL += L;
        sumA += a;
        sumB += b;

        // 1. 泛红 / PIE 检测（临床 CIE a*：健康亚洲肤质多在 10-13.5，>14.8 即偏红，>16.8 为显著红斑）
        const redAbs = Math.max(0, a - 14.8);
        const redRel = Math.max(0, a - (baseA + 2.4));
        const redStrength = redAbs * 0.9 + redRel * 0.6;
        if (redStrength > 1.0) {
          rednessAccum += Math.min(4.5, redStrength);
          if (redStrength > 1.8 && (x + y) % 2 === 0) {
            overlays.redness.push({
              x: Number((x / width).toFixed(4)),
              y: Number((y / height).toFixed(4)),
              intensity: Number(clamp(redStrength / 6.5, 0.25, 1).toFixed(2)),
              zone: zone.id
            });
          }
        }

        // 2. 出油 / 镜面高光检测（双色反射发白油膜 + 高频微反光颗粒，排除均匀侧窗柔光）
        const localLift = L - zoneBaseL;
        const globalLift = L - baseL;
        const chromaRatio = chroma / Math.max(8, zoneBaseChroma);
        const neighLAvg =
          (LBuf[idx - 1] + LBuf[idx + 1] + LBuf[idx - width] + LBuf[idx + width]) * 0.25;
        const microSparkle = L - neighLAvg;
        const isSparkleOil = microSparkle > 2.5 && L > zoneBaseL + 5.5 && chromaRatio < 0.8;
        const isGlareOil =
          (L > 86 && globalLift > 13 && chroma < 14.5) ||
          (localLift > 9.5 && chroma < 14.8 && chromaRatio < 0.72 && L > 68);
        if (isSparkleOil || isGlareOil) {
          const oilStrength = clamp(
            (isSparkleOil ? microSparkle * 0.65 : 0) + Math.max(0, localLift - 7) / 9 + (0.85 - chromaRatio) * 2.5,
            0.45,
            3.2
          );
          oilAccum += oilStrength;
          if ((x + y) % 2 === 0) {
            overlays.oil.push({
              x: Number((x / width).toFixed(4)),
              y: Number((y / height).toFixed(4)),
              intensity: Number(clamp(oilStrength / 2.2, 0.3, 1).toFixed(2)),
              zone: zone.id
            });
          }
        }

        // 局部 4 邻域平均明度（仅当邻域也是皮肤像素时才计入毛孔/色斑/细纹，避免五官边缘误报）
        const allSkinNeighbors =
          skinBuf[idx - 1] === 1 &&
          skinBuf[idx + 1] === 1 &&
          skinBuf[idx - width] === 1 &&
          skinBuf[idx + width] === 1;

        if (allSkinNeighbors) {
          const neighL =
            (LBuf[idx - 1] + LBuf[idx + 1] + LBuf[idx - width] + LBuf[idx + width]) * 0.25;
          const wideNeighL =
            (LBuf[idx - 2] + LBuf[idx + 2] + LBuf[idx - width * 2] + LBuf[idx + width * 2]) * 0.25;

          // 3. 色斑 / PIH 检测：相对本分区与全脸底色显著变暗偏褐（排除泛红与边缘柔和立体阴影）
          const darkFromBase = baseL - L;
          const darkFromZone = zoneBaseL - L;
          const darkFromLocal = wideNeighL - L;
          const isPatchPigment = darkFromZone > 8.0 && darkFromBase > 7.5 && L > 40 && b > 10;
          const isSpotPigment = darkFromLocal > 5.0 && darkFromZone > 3.0 && L > 40;
          if ((isPatchPigment || isSpotPigment) && a < baseA + 4.0) {
            const pigStrength = clamp((Math.max(darkFromZone, darkFromLocal) + darkFromBase * 0.4) / 14, 0.45, 3.2);
            pigmentAccum += pigStrength;
            if (pigStrength > 0.65 && (x + y) % 2 === 0) {
              overlays.pigment.push({
                x: Number((x / width).toFixed(4)),
                y: Number((y / height).toFixed(4)),
                intensity: Number(clamp(pigStrength / 2.2, 0.3, 1).toFixed(2)),
                zone: zone.id
              });
            }
          }

          // 4. 毛孔凹陷点检测：3x3 中心明度显著低于周围皮肤形成微暗孔
          const poreDepth = neighL - L;
          if (poreDepth > 2.0 && poreDepth < 14) {
            poreAccum += poreDepth;
            if (poreDepth > 3.2 && (x + y) % 2 === 0) {
              overlays.pores.push({
                x: Number((x / width).toFixed(4)),
                y: Number((y / height).toFixed(4)),
                intensity: Number(clamp(poreDepth / 8.5, 0.3, 1).toFixed(2)),
                zone: zone.id
              });
            }
          }

          // 5. 细纹定向边缘能量（仅在纯皮肤内部，防睫毛/眉弓边缘误计）
          const gy = Math.abs(LBuf[idx + width] - LBuf[idx - width]);
          const gx = Math.abs(LBuf[idx + 1] - LBuf[idx - 1]);
          const directionalLine = zone.id === 'forehead' || zone.id === 'eyeArea' ? gy : Math.max(gx, gy) * 0.85;
          if (directionalLine > 3.8 && directionalLine < 18) {
            lineAccum += directionalLine - 3.2;
          }
        }
      }
    }

    const safeN = Math.max(1, count);
    const meanL = sumL / safeN;
    const meanA = sumA / safeN;
    const meanB = sumB / safeN;

    // 归一化为 0-100 健康分（分数越高状态越好）
    const rednessDensity = rednessAccum / safeN;
    const oilDensity = oilAccum / safeN;
    const pigmentDensity = pigmentAccum / safeN;
    const poreDensity = poreAccum / safeN;
    const lineDensity = lineAccum / safeN;

    const rednessCalm = Math.round(clamp(96 - rednessDensity * 42, 24, 98));
    const oilBalance = Math.round(clamp(95 - oilDensity * 220, 24, 98));
    const pigmentClarity = Math.round(clamp(96 - pigmentDensity * 240, 28, 98));
    const poreSmoothness = Math.round(clamp(95 - poreDensity * 68, 28, 98));
    const fineLineFirmness = Math.round(clamp(96 - lineDensity * 28, 34, 98));

    zoneResults[zone.id] = {
      id: zone.id,
      name: zone.name,
      pixelCount: count,
      lab: {
        L: Number(meanL.toFixed(1)),
        a: Number(meanA.toFixed(1)),
        b: Number(meanB.toFixed(1))
      },
      scores: {
        oilBalance,
        rednessCalm,
        pigmentClarity,
        poreSmoothness,
        fineLineFirmness
      }
    };
  }

  // 计算跨分区均匀度（L* 与 b* 标准差越小，肤色越匀净）
  const validZones = Object.values(zoneResults).filter((z) => z.pixelCount > 10);
  const avgZoneL = validZones.reduce((s, z) => s + z.lab.L, 0) / Math.max(1, validZones.length);
  const avgZoneB = validZones.reduce((s, z) => s + z.lab.b, 0) / Math.max(1, validZones.length);

  const stdL = Math.sqrt(
    validZones.reduce((s, z) => s + Math.pow(z.lab.L - avgZoneL, 2), 0) / Math.max(1, validZones.length)
  );
  const stdB = Math.sqrt(
    validZones.reduce((s, z) => s + Math.pow(z.lab.b - avgZoneB, 2), 0) / Math.max(1, validZones.length)
  );
  const toneEvenness = Math.round(clamp(96 - (stdL * 4.5 + stdB * 3.8), 32, 98));

  // 加权聚合 6 大全局核心维度分（重点分区赋予更高临床权重）
  const weightedAvg = (metricKey, weights) => {
    let wSum = 0;
    let vSum = 0;
    for (const [zoneId, w] of Object.entries(weights)) {
      const zr = zoneResults[zoneId];
      if (zr && zr.pixelCount > 0) {
        wSum += w;
        vSum += zr.scores[metricKey] * w;
      }
    }
    return wSum > 0 ? Math.round(vSum / wSum) : 78;
  };

  const dimensions = {
    oilBalance: weightedAvg('oilBalance', {
      tzone: 0.38,
      forehead: 0.24,
      leftCheek: 0.14,
      rightCheek: 0.14,
      chin: 0.1
    }),
    rednessCalm: weightedAvg('rednessCalm', {
      leftCheek: 0.3,
      rightCheek: 0.3,
      tzone: 0.2,
      chin: 0.12,
      forehead: 0.08
    }),
    pigmentClarity: weightedAvg('pigmentClarity', {
      leftCheek: 0.28,
      rightCheek: 0.28,
      forehead: 0.2,
      eyeArea: 0.14,
      chin: 0.1
    }),
    poreSmoothness: weightedAvg('poreSmoothness', {
      tzone: 0.34,
      leftCheek: 0.24,
      rightCheek: 0.24,
      forehead: 0.1,
      chin: 0.08
    }),
    toneEvenness,
    fineLineFirmness: weightedAvg('fineLineFirmness', {
      eyeArea: 0.38,
      forehead: 0.28,
      leftCheek: 0.17,
      rightCheek: 0.17
    })
  };

  // 混合肌差值判断（T区出油显著重于双颊）
  const cheekOil = Math.round(
    ((zoneResults.leftCheek?.scores.oilBalance ?? 80) + (zoneResults.rightCheek?.scores.oilBalance ?? 80)) / 2
  );
  const tZoneOil = zoneResults.tzone?.scores.oilBalance ?? 80;
  const isCombinationPattern = cheekOil - tZoneOil >= 11;

  // 综合肤质总分
  const overallScore = Math.round(
    dimensions.oilBalance * 0.16 +
      dimensions.rednessCalm * 0.2 +
      dimensions.pigmentClarity * 0.18 +
      dimensions.poreSmoothness * 0.16 +
      dimensions.toneEvenness * 0.15 +
      dimensions.fineLineFirmness * 0.15
  );

  // 自动提炼前 3 优先改善点
  const sortedConcerns = DIMENSION_META.map((meta) => ({
    ...meta,
    score: dimensions[meta.id]
  })).sort((a, b) => a.score - b.score);

  const ita = computeITA(baseL, baseB);

  return {
    status: 'analyzed',
    engineVersion: 'skin-cv-v1.0',
    lowConfidence: !quality.passed || quality.metrics.likelyFiltered,
    quality,
    overallScore,
    ita,
    baselineLab: {
      L: Number(baseL.toFixed(1)),
      a: Number(baseA.toFixed(1)),
      b: Number(baseB.toFixed(1))
    },
    dimensions,
    topConcerns: sortedConcerns.slice(0, 3),
    isCombinationPattern,
    tZoneVsCheekOilDiff: cheekOil - tZoneOil,
    zones: zoneResults,
    zoneBoxes: zoneBoxList,
    overlays: {
      redness: capPointsDeterministic(overlays.redness, 150),
      oil: capPointsDeterministic(overlays.oil, 150),
      pigment: capPointsDeterministic(overlays.pigment, 150),
      pores: capPointsDeterministic(overlays.pores, 150)
    }
  };
}
