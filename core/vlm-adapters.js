/**
 * 云端多模态视觉大模型（VLM）双协议适配器
 * 支持：
 * 1. 国内直连 OpenAI 兼容视觉协议（首选阿里百炼通义千问 qwen-vl-max / 豆包 / 智谱 GLM-4V）
 * 2. Google Gemini 原生协议（gemini-2.5-flash 等）
 *
 * 精细语义覆盖 6 大高价值维度：
 * 痘痘与闭口分型 / 黑头 vs 脂质微丝 / 黑眼圈 3 分型 / 毛孔形态 / 眼纹与法令纹 / 红黑痘印（PIE vs PIH）
 *
 * 安全护栏：所有云端模型返回的护肤建议与 6 维文本均强制经过本地成分冲突二次安检与非医疗合规清洗
 */

import { auditIngredientsAndConflicts, sanitizeNonMedicalCopy } from './baumann-routine-engine.js';

/**
 * 构造发送给多模态大模型的精细皮肤语义分析 Prompt（锚定本地 CV 实测数据防漂移）
 */
export function buildVlmPrompt(cvResult, profile = {}) {
  const summaryPayload = {
    overallScore: cvResult.overallScore,
    dimensions: cvResult.dimensions,
    ita: cvResult.ita,
    isCombinationPattern: cvResult.isCombinationPattern,
    zones: Object.fromEntries(
      Object.entries(cvResult.zones || {}).map(([k, z]) => [k, z.scores])
    ),
    userProfile: {
      afterWashFeeling: profile.afterWashFeeling || 'unknown',
      sensitivity: profile.sensitivity || 'unknown',
      pigmentTendency: profile.pigmentTendency || 'unknown',
      primaryGoal: profile.primaryGoal || 'balanced',
      barrierDamaged: Boolean(profile.barrierDamaged),
      redFlags: profile.redFlags || {}
    }
  };

  return `你是一名懂成分、讲话温柔真诚、极受小红书女性信赖的专业皮肤美学评估顾问。请仔细观察用户上传的素颜人脸照片，结合端侧光学引擎已经测得的 6 分区量化数据，输出一份细粒度、不说空话、严格遵守非医疗合规边界（严禁出现“确诊、治疗、治愈、处方、根治”等医疗词汇）的 JSON 深度复核报告。

【端侧 6 分区光学锚点数据】
${JSON.stringify(summaryPayload, null, 2)}

【硬性要求】
1. 仅输出合法 JSON 对象，不要附加任何开场白或 Markdown 之外的文字。
2. 仔细看图完成以下 6 项肉眼精细观察，没看到的客观写“未见明显问题”，绝不为了显得专业而无中生有制造容貌焦虑：
   - 痘痘与闭口分型（炎性红肿痘 / 闭口粉刺 / 白头 / 未见明显）
   - 黑头 vs 脂质微丝鉴别（很多鼻头灰点只是正常脂质微丝，如属此类务必提醒不要暴力撕拉）
   - 黑眼圈 3 分型（青紫血管型 / 茶褐色素型 / 泪沟结构阴影型 / 混合型 / 未见明显；若是结构型阴影要坦诚说明眼霜作用有限）
   - 毛孔形态判别（出油堵塞圆形毛孔 / 胶原流失水滴型松弛毛孔 / 整体细腻）
   - 眼周细纹与法令纹分级（补水可缓的假性干纹 / 动态纹 / 静态纹 / 未见明显）
   - 红痘印(PIE) vs 黑痘印(PIH) 辨析及对应成分方向
3. 若用户敏感、泛红明显或存在红旗信号，严禁推荐高浓度酸类、A 醇或原型 VC，必须优先修护屏障。
4. 严格按以下 JSON 结构返回：
{
  "expertInsight": "90字以内一针见血的核心肤质总评，温柔有网感但不浮夸",
  "visualFindings": ["3条具体看得见的局部视觉细节观察"],
  "fineDetails": {
    "acneAndClosedComedones": {
      "type": "例如：下巴零星闭口 / 脸颊轻度炎性痘 / 未见明显痘痘",
      "detail": "50字以内部位观察与温和护理重点"
    },
    "blackheadVsFilament": {
      "type": "例如：正常脂质微丝 / 轻度氧化黑头 / 鼻翼干净细腻",
      "detail": "50字以内鉴别依据与是否需要酸类溶解/劝退撕拉建议"
    },
    "darkCircles": {
      "type": "例如：青紫血管型 / 茶褐色素型 / 泪沟结构阴影型 / 未见明显",
      "detail": "50字以内成因说明与眼周护理/防踩雷建议"
    },
    "poreMorphology": {
      "type": "例如：T区出油圆形毛孔 / 双颊轻度水滴型毛孔 / 整体细腻",
      "detail": "50字以内分布区域与针对性控油或抗初老思路"
    },
    "linesAndFolds": {
      "type": "例如：眼下轻度干纹 / 鼻唇沟轻度法令纹 / 平滑紧致",
      "detail": "50字以内干纹与真性纹区分及日常护理建议"
    },
    "pieVsPih": {
      "type": "例如：以血管泛红/红印(PIE)为主 / 轻度色沉黑印(PIH) / 均匀净澈",
      "detail": "50字以内红印舒缓抗炎与黑印抑黑提亮的精准成分方向"
    }
  },
  "routineTweaks": {
    "am": [{"step": "步骤名", "ingredient": "核心成分与参考浓度", "frequency": "频次", "guidance": "实操要点"}],
    "pm": [{"step": "步骤名", "ingredient": "核心成分与参考浓度", "frequency": "频次", "guidance": "实操要点"}]
  },
  "priorityIngredients": ["现阶段最值得优先关注的3个活性成分"],
  "cautionIngredients": ["现阶段最该避坑或慎用的2到3个成分"],
  "redFlagObserved": false,
  "redFlagReason": ""
}`;
}

/**
 * 构造不同模型提供方的 HTTP 请求体（Gemini 原生 vs OpenAI 兼容协议）
 */
export function buildProviderRequest(providerConfig, imageBase64, mimeType, prompt) {
  const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const safeMime = mimeType || 'image/jpeg';

  if (providerConfig.provider === 'gemini') {
    const baseUrl = (providerConfig.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const model = providerConfig.model || 'gemini-2.5-flash';
    return {
      url: `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(providerConfig.apiKey)}`,
      headers: { 'Content-Type': 'application/json' },
      body: {
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: safeMime,
                  data: cleanBase64
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json'
        }
      }
    };
  }

  if (providerConfig.provider === 'openai_compatible') {
    const baseUrl = (providerConfig.baseUrl || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/$/, '');
    const model = providerConfig.model || 'qwen-vl-max';
    return {
      url: `${baseUrl}/chat/completions`,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerConfig.apiKey}`
      },
      body: {
        model,
        temperature: 0.2,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${safeMime};base64,${cleanBase64}`
                }
              }
            ]
          }
        ]
      }
    };
  }

  throw new Error(`不支持的 VLM 协议类型：${providerConfig.provider}`);
}

/**
 * 构造最小开销连通性测试请求（纯文本 10 token 内，不传大图）
 */
export function buildConnectivityTestRequest(providerConfig) {
  if (providerConfig.provider === 'gemini') {
    const baseUrl = (providerConfig.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const model = providerConfig.model || 'gemini-2.5-flash';
    return {
      url: `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(providerConfig.apiKey)}`,
      headers: { 'Content-Type': 'application/json' },
      body: {
        contents: [{ role: 'user', parts: [{ text: '请仅回复OK' }] }],
        generationConfig: { maxOutputTokens: 8, temperature: 0 }
      }
    };
  }

  if (providerConfig.provider === 'openai_compatible') {
    const baseUrl = (providerConfig.baseUrl || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/$/, '');
    const model = providerConfig.model || 'qwen-vl-max';
    return {
      url: `${baseUrl}/chat/completions`,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${providerConfig.apiKey}`
      },
      body: {
        model,
        max_tokens: 8,
        temperature: 0,
        messages: [{ role: 'user', content: '请仅回复OK' }]
      }
    };
  }

  throw new Error(`不支持的 VLM 协议类型：${providerConfig.provider}`);
}

/**
 * 从不同提供方的原始响应 JSON 中提取模型文本
 */
export function extractTextFromProviderResponse(provider, rawResponseJson) {
  if (provider === 'gemini') {
    const parts = rawResponseJson?.candidates?.[0]?.content?.parts || [];
    return parts.map((p) => p.text || '').join('\n').trim();
  }
  if (provider === 'openai_compatible') {
    const content = rawResponseJson?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
      return content.map((item) => item.text || '').join('\n').trim();
    }
  }
  return '';
}

function sanitizeFineItem(item, fallbackType = '待进一步观察') {
  if (!item || typeof item !== 'object') {
    return { type: fallbackType, detail: '' };
  }
  return {
    type: sanitizeNonMedicalCopy(String(item.type || fallbackType)),
    detail: sanitizeNonMedicalCopy(String(item.detail || ''))
  };
}

/**
 * 容错提取 JSON 对象并对 VLM 结果执行本地成分冲突二次安检与全字段非医疗合规清洗
 */
export function parseAndValidateVlmResponse(rawText, context = {}) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('云端模型未返回有效文本');
  }

  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('云端模型输出未包含可解析的 JSON 对象');
  }

  const parsed = JSON.parse(stripped.slice(firstBrace, lastBrace + 1));

  // 二次安全校验：强制把 VLM 建议送入本地确定性成分冲突拦截器
  const audited = auditIngredientsAndConflicts(
    {
      am: Array.isArray(parsed.routineTweaks?.am) ? parsed.routineTweaks.am : [],
      pm: Array.isArray(parsed.routineTweaks?.pm) ? parsed.routineTweaks.pm : [],
      weekly: []
    },
    {
      isSensitive: Boolean(context.isSensitive),
      barrierDamaged: Boolean(context.barrierDamaged),
      redFlagTriggered: Boolean(context.redFlagTriggered || parsed.redFlagObserved)
    }
  );

  const rawFine = parsed.fineDetails || {};
  const fineDetails = {
    acneAndClosedComedones: sanitizeFineItem(rawFine.acneAndClosedComedones, '未见明显痘痘'),
    blackheadVsFilament: sanitizeFineItem(rawFine.blackheadVsFilament, '未见明显氧化黑头'),
    darkCircles: sanitizeFineItem(rawFine.darkCircles, '未见明显黑眼圈'),
    poreMorphology: sanitizeFineItem(rawFine.poreMorphology, '毛孔形态平稳'),
    linesAndFolds: sanitizeFineItem(rawFine.linesAndFolds, '纹路整体平缓'),
    pieVsPih: sanitizeFineItem(
      rawFine.pieVsPih || (parsed.pieVsPihNote ? { type: '红黑痘印辨析', detail: parsed.pieVsPihNote } : null),
      '肤色过渡均匀'
    )
  };

  return {
    visualFindings: (Array.isArray(parsed.visualFindings) ? parsed.visualFindings : []).map(sanitizeNonMedicalCopy),
    expertInsight: sanitizeNonMedicalCopy(parsed.expertInsight || ''),
    pieVsPihNote: fineDetails.pieVsPih.detail || sanitizeNonMedicalCopy(parsed.pieVsPihNote || ''),
    fineDetails,
    priorityIngredients: (Array.isArray(parsed.priorityIngredients) ? parsed.priorityIngredients : []).map(
      sanitizeNonMedicalCopy
    ),
    cautionIngredients: (Array.isArray(parsed.cautionIngredients) ? parsed.cautionIngredients : []).map(
      sanitizeNonMedicalCopy
    ),
    redFlagObserved: Boolean(parsed.redFlagObserved),
    redFlagReason: sanitizeNonMedicalCopy(parsed.redFlagReason || ''),
    auditedRoutineTweaks: audited.routine,
    safetyAudit: audited.safetyAudit
  };
}
