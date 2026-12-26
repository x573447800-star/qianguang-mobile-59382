/**
 * 拍照质检门禁模块（纯 JS，零 DOM / 零 Node 依赖，可直接复用于微信小程序）
 * 负责在皮肤分析前拦截暗光、过曝、严重模糊、强烈偏色、无有效人脸/肤色区域的照片
 */

/**
 * 判断单个 RGB 像素是否落在广谱人种肤色空间（YCbCr + RGB 联合规则）
 * 兼顾冷白皮、自然黄调、小麦色与轻微泛红皮肤
 */
export function isSkinPixel(r, g, b) {
  // 排除纯黑背景与严重死白过曝背景
  if (r < 55 || (r > 250 && g > 250 && b > 250)) return false;

  // RGB 显式肤色边界（暖色主导，排除纯灰/冷白墙与发带，兼容自然黄调、白皙与红润肤色）
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const delta = maxC - minC;
  if (delta < 14) return false;
  if (r < g - 2 || r < b + 14) return false;

  // YCbCr 经典广谱肤色域（收紧 Cr 下界，避免浅米色发带与灰白背景误入）
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

  return cb >= 76 && cb <= 128 && cr >= 134 && cr <= 178;
}

/**
 * 计算像素感知亮度 (Rec.709)
 */
export function rgbToLuma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 将输入图像降采样到统一分析网格（保持宽高比，最长边 <= maxDim），确保手机端毫秒级运算
 */
export function downsampleImageData(imageData, maxDim = 240) {
  const { width, height, data } = imageData;
  if (!width || !height || !data) {
    throw new Error('无效的图像数据：缺少 width/height/data');
  }
  const longest = Math.max(width, height);
  if (longest <= maxDim) {
    return { width, height, data };
  }
  const scale = maxDim / longest;
  const dstW = Math.max(32, Math.round(width * scale));
  const dstH = Math.max(32, Math.round(height * scale));
  const dst = new Uint8ClampedArray(dstW * dstH * 4);

  for (let y = 0; y < dstH; y++) {
    const srcY = Math.min(height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < dstW; x++) {
      const srcX = Math.min(width - 1, Math.floor((x + 0.5) / scale));
      const si = (srcY * width + srcX) * 4;
      const di = (y * dstW + x) * 4;
      dst[di] = data[si];
      dst[di + 1] = data[si + 1];
      dst[di + 2] = data[si + 2];
      dst[di + 3] = 255;
    }
  }
  return { width: dstW, height: dstH, data: dst };
}

/**
 * 估算拍照质检各项指标与人脸粗定位框
 * @param {{ width: number, height: number, data: Uint8ClampedArray|number[] }} rawImageData
 * @returns {object} 质检结果
 */
export function evaluateCaptureQuality(rawImageData) {
  const img = downsampleImageData(rawImageData, 220);
  const { width, height, data } = img;
  const totalPixels = width * height;

  const lumaBuf = new Float32Array(totalPixels);
  const skinMask = new Uint8Array(totalPixels);

  let sumLuma = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let midToneCount = 0;
  let overexposedCount = 0;
  let underexposedCount = 0;
  let skinCount = 0;

  // 肤色空间分布直方图（用于稳健剔除背景零散噪点，定位人脸核心包围盒）
  const colSkin = new Uint16Array(width);
  const rowSkin = new Uint16Array(height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const luma = rgbToLuma(r, g, b);
      lumaBuf[idx] = luma;
      sumLuma += luma;

      if (luma >= 244) overexposedCount++;
      if (luma <= 26) underexposedCount++;

      if (luma > 35 && luma < 235) {
        sumR += r;
        sumG += g;
        sumB += b;
        midToneCount++;
      }

      if (isSkinPixel(r, g, b)) {
        skinMask[idx] = 1;
        skinCount++;
        colSkin[x]++;
        rowSkin[y]++;
      }
    }
  }

  const meanLuma = sumLuma / totalPixels;
  const overexposedRatio = overexposedCount / totalPixels;
  const underexposedRatio = underexposedCount / totalPixels;
  const skinRatio = skinCount / totalPixels;

  // 稳健定位人脸包围盒（按行/列 5%–95% 累计肤色分位，过滤手部或边缘杂色干扰）
  let faceBox = { x: 0.2, y: 0.14, width: 0.6, height: 0.72, detected: false };
  let centerOffset = 1;

  if (skinCount >= totalPixels * 0.04) {
    const findBounds = (hist, total, lowP = 0.04, highP = 0.96) => {
      const lowTarget = total * lowP;
      const highTarget = total * highP;
      let acc = 0;
      let minIdx = 0;
      let maxIdx = hist.length - 1;
      let foundMin = false;
      for (let i = 0; i < hist.length; i++) {
        acc += hist[i];
        if (!foundMin && acc >= lowTarget) {
          minIdx = i;
          foundMin = true;
        }
        if (acc >= highTarget) {
          maxIdx = i;
          break;
        }
      }
      return [minIdx, Math.max(minIdx + 1, maxIdx)];
    };

    const [minX, maxX] = findBounds(colSkin, skinCount, 0.02, 0.98);
    const [minY, rawMaxY] = findBounds(rowSkin, skinCount, 0.03, 0.97);

    // 真实半身自拍通常带颈部与领口肤色：寻找颈部最窄拐点，精准截断在下巴底端（不误伤下颌与下巴）
    let peakY = minY;
    let peakW = 0;
    const searchPeakEnd = Math.min(rawMaxY, Math.floor(minY + (rawMaxY - minY) * 0.65));
    for (let y = minY; y <= searchPeakEnd; y++) {
      if (rowSkin[y] > peakW) {
        peakW = rowSkin[y];
        peakY = y;
      }
    }

    let maxY = rawMaxY;
    const faceSpanX = Math.max(1, maxX - minX);
    if (peakW > width * 0.16) {
      // 仅在发际线往下超过 1.18 倍脸宽后（真正进入下巴尖下方与颈部区域）才寻找颈部收窄拐点，绝不误切嘴唇或下巴
      const startCheck = Math.min(rawMaxY, Math.max(minY + Math.round(faceSpanX * 1.18), peakY + Math.round(faceSpanX * 0.68)));
      let minNeckW = peakW;
      let neckY = rawMaxY;
      for (let y = startCheck; y <= rawMaxY; y++) {
        if (rowSkin[y] < minNeckW) {
          minNeckW = rowSkin[y];
          neckY = y;
        }
      }
      if (minNeckW < peakW * 0.72 && neckY > startCheck) {
        maxY = neckY;
      }
      // 兜底解剖比例：标准正脸发际线到下巴尖高度约为真实双耳/双颊外缘宽度的 1.28–1.36 倍
      const maxAnatomicalH = Math.round(faceSpanX * 1.35);
      if (maxY - minY > maxAnatomicalH) {
        maxY = minY + maxAnatomicalH;
      }
    }

    const boxW = (maxX - minX) / width;
    const boxH = (maxY - minY) / height;

    if (boxW >= 0.16 && boxH >= 0.18) {
      faceBox = {
        x: Number((minX / width).toFixed(4)),
        y: Number((minY / height).toFixed(4)),
        width: Number(boxW.toFixed(4)),
        height: Number(boxH.toFixed(4)),
        detected: true
      };
      const cx = (minX + maxX) / (2 * width);
      const cy = (minY + maxY) / (2 * height);
      centerOffset = Math.hypot(cx - 0.5, cy - 0.5);
    }
  }

  // 计算 Laplacian 梯度能量评估图像清晰度（在人脸包围盒内缩 14% 的核心区域计算，避免外轮廓/背景硬边欺骗）
  const padX = faceBox.width * 0.14;
  const padY = faceBox.height * 0.14;
  const rx0 = Math.max(1, Math.floor((faceBox.x + padX) * width));
  const rx1 = Math.min(width - 2, Math.ceil((faceBox.x + faceBox.width - padX) * width));
  const ry0 = Math.max(1, Math.floor((faceBox.y + padY) * height));
  const ry1 = Math.min(height - 2, Math.ceil((faceBox.y + faceBox.height - padY) * height));

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  let skinLapSum = 0;
  let skinLapCount = 0;

  for (let y = ry0; y <= ry1; y++) {
    for (let x = rx0; x <= rx1; x++) {
      const idx = y * width + x;
      const lap =
        4 * lumaBuf[idx] -
        lumaBuf[idx - 1] -
        lumaBuf[idx + 1] -
        lumaBuf[idx - width] -
        lumaBuf[idx + width];
      const absLap = Math.abs(lap);
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;

      if (skinMask[idx] === 1) {
        skinLapSum += absLap;
        skinLapCount++;
      }
    }
  }

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const lapVariance = lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;
  const sharpness = Math.sqrt(lapVariance); // 标准差形式，直观稳定
  const skinMicroTexture = skinLapCount > 0 ? skinLapSum / skinLapCount : 0;

  // Gray-World 灯光偏色估算
  const avgR = midToneCount > 0 ? sumR / midToneCount : 128;
  const avgG = midToneCount > 0 ? sumG / midToneCount : 128;
  const avgB = midToneCount > 0 ? sumB / midToneCount : 128;
  const avgGray = (avgR + avgG + avgB) / 3 || 1;
  const warmShift = (avgR - avgB) / avgGray; // >0.38 说明明显暖黄光，< -0.25 说明冷蓝光
  const colorCastIndex = Math.max(
    Math.abs(avgR - avgGray) / avgGray,
    Math.abs(avgG - avgGray) / avgGray,
    Math.abs(avgB - avgGray) / avgGray
  );

  // 逐项规则判定
  const checks = [];
  const guidance = [];

  // 1. 人脸与有效肤色占比
  const faceOk = faceBox.detected && skinRatio >= 0.08 && faceBox.width >= 0.2 && faceBox.height >= 0.22;
  checks.push({
    id: 'face',
    label: '人脸定位与占比',
    status: faceOk ? (centerOffset <= 0.24 ? 'pass' : 'warn') : 'fail',
    valueText: faceBox.detected
      ? `有效肤色 ${(skinRatio * 100).toFixed(1)}% · 居中偏差 ${(centerOffset * 100).toFixed(0)}%`
      : '未检测到清晰人脸皮肤区域',
    advice: faceOk
      ? centerOffset <= 0.24
        ? '人脸位置与距离理想'
        : '请尽量将脸部移至取景框正中央'
      : '请确保素颜正脸充满屏幕中央 50% 以上区域，避免大面积遮挡或纯风景图'
  });
  if (!faceOk) {
    guidance.push('未检测到足够面积的清晰人脸，请正对镜头靠近至脸部占画面 50%~70%。');
  }

  // 2. 光照与曝光
  const tooDark = meanLuma < 58 || underexposedRatio > 0.45;
  const tooBright = meanLuma > 228 || overexposedRatio > 0.28;
  const lightWarn = !tooDark && !tooBright && (meanLuma < 82 || meanLuma > 205 || overexposedRatio > 0.14);
  checks.push({
    id: 'lighting',
    label: '曝光与均匀光照',
    status: tooDark || tooBright ? 'fail' : lightWarn ? 'warn' : 'pass',
    valueText: `平均亮度 ${Math.round(meanLuma)} / 255 · 过曝 ${(overexposedRatio * 100).toFixed(1)}%`,
    advice: tooDark
      ? '环境光线过暗，容易误判黑眼圈与暗沉'
      : tooBright
        ? '局部强光过曝，会掩盖毛孔与泛红细节'
        : lightWarn
          ? '光线略偏不均，建议面向自然窗光拍摄'
          : '光照亮度适中，细节层次良好'
  });
  if (tooDark) guidance.push('环境太暗，请移步至自然窗边或明亮白光下重拍。');
  if (tooBright) guidance.push('画面过曝或强逆光，请避开直射强灯并关闭闪光灯。');

  // 3. 清晰度与防重度美颜
  const tooBlurry = sharpness < 5.5;
  const likelyFiltered = !tooBlurry && faceOk && skinMicroTexture < 1.35;
  checks.push({
    id: 'sharpness',
    label: '清晰度与纹理保留',
    status: tooBlurry ? 'fail' : likelyFiltered ? 'warn' : 'pass',
    valueText: `边缘清晰度 ${sharpness.toFixed(1)} · 肌理微纹理 ${skinMicroTexture.toFixed(2)}`,
    advice: tooBlurry
      ? '画面失焦模糊，无法识别毛孔、细纹与斑点'
      : likelyFiltered
        ? '皮肤纹理异常平滑，疑似开启美颜磨皮，可能高估细腻度'
        : '纹理清晰，支持像素级分析'
  });
  if (tooBlurry) guidance.push('照片失焦或抖动模糊，请擦拭镜头、握稳手机对焦后重拍。');
  if (likelyFiltered) guidance.push('提示：检测到肌理非常平滑，若开了美颜滤镜建议关闭后重测以获得更准结果。');

  // 4. 色温与白平衡
  const heavyWarm = warmShift > 0.48;
  const heavyCool = warmShift < -0.25;
  checks.push({
    id: 'whiteBalance',
    label: '环境光色温校准',
    status: heavyWarm || heavyCool ? 'warn' : 'pass',
    valueText: heavyWarm
      ? `偏暖黄光（偏移 +${(warmShift * 100).toFixed(0)}%，已自动补偿）`
      : heavyCool
        ? `偏冷蓝光（偏移 ${(warmShift * 100).toFixed(0)}%，已自动补偿）`
        : '接近自然日光色温',
    advice:
      heavyWarm || heavyCool
        ? '已启用 Gray-World 白平衡校正抵消偏色；下次在自然窗光下拍摄精度更高'
        : '色温纯净，肤色与红斑还原准确'
  });

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');

  return {
    passed: !hasFail,
    grade: hasFail ? 'rejected' : hasWarn ? 'acceptable' : 'excellent',
    faceBox,
    metrics: {
      width: rawImageData.width,
      height: rawImageData.height,
      meanLuma: Number(meanLuma.toFixed(1)),
      overexposedRatio: Number(overexposedRatio.toFixed(4)),
      underexposedRatio: Number(underexposedRatio.toFixed(4)),
      skinRatio: Number(skinRatio.toFixed(4)),
      sharpness: Number(sharpness.toFixed(2)),
      skinMicroTexture: Number(skinMicroTexture.toFixed(2)),
      warmShift: Number(warmShift.toFixed(3)),
      colorCastIndex: Number(colorCastIndex.toFixed(3)),
      centerOffset: Number(centerOffset.toFixed(3)),
      likelyFiltered
    },
    checks,
    retakeGuidance: guidance
  };
}
