/**
 * GlowUp 风格 AI 虚拟试妆 + 试发型核心预设与 Prompt 引擎（纯 JS，零 DOM 依赖，微信小程序直接复用）
 * 适配硅基流动 Qwen/Qwen-Image-Edit-2509（单图风格上妆/换发 + 双图参考扒妆）与 Qwen3-VL 分步跟练教程
 */

import { sanitizeNonMedicalCopy } from './baumann-routine-engine.js';

export const MAKEUP_PRESETS = [
  {
    id: 'water_clean',
    name: '白开水伪素颜',
    tag: '妈生清透感',
    swatch: '#E5B0A8',
    prompt:
      '化上极度自然清透的「白开水伪素颜妆」：轻薄水润雾面底妆（均匀肤色但保留真实肌肤质感，不过度磨皮）、极细棕色内眼线与根根分明自然睫毛、低饱和裸杏色微醺腮红轻扫面中、润泽清透裸豆沙水光唇釉、柔和毛流感野生眉。'
  },
  {
    id: 'seoul_dew',
    name: '韩系水光纯欲',
    tag: '清潭洞女团感',
    swatch: '#F09BA8',
    prompt:
      '化上精致的「韩系清潭洞水光纯欲妆」：透亮水光肌底妆与自然苹果肌光泽、粉嫩收缩色膨胀色叠涂苹果肌与鼻尖微红、柔和粉棕微珠光卧蚕与太阳花纤长睫毛、镜面草莓粉红水光玻璃唇釉、轻盈柔和浅咖眉形。'
  },
  {
    id: 'peach_tipsy',
    name: '日杂微醺蜜桃',
    tag: '减龄氛围感',
    swatch: '#F28E7B',
    prompt:
      '化上温柔元气的「日杂微醺蜜桃妆」：奶油清透半哑光底妆、大面积眼下到颧骨的元气蜜桃杏粉微醺腮红（轻带鼻梁连接感）、清淡暖橘粉眼影与自然卷翘睫毛、清透水润蜜桃乌龙果冻唇、毛茸茸自然弯眉。'
  },
  {
    id: 'maillard',
    name: '美拉德氛围妆',
    tag: '秋冬高级感',
    swatch: '#B06A4B',
    prompt:
      '化上高级有质感的「小红书秋冬美拉德暖棕氛围妆」：细腻柔雾丝绒底妆与克制鼻影面中提亮、低饱和焦糖杏仁与深咖层次眼影（轻微拉长眼尾提升精致度）、暖杏烤奶色斜扫修容腮红、复古肉桂红棕丝绒唇釉、利落自然微挑眉。'
  },
  {
    id: 'cool_heiress',
    name: '清冷破碎千金',
    tag: '显白高级脸',
    swatch: '#B96B7F',
    prompt:
      '化上高贵显白的「清冷千金氛围妆」：净澈冷调陶瓷柔光底妆、低饱和灰粉与碎钻微闪眼影加精致拉长细眼线与下至微晕染、清冷灰粉收缩色腮红、高级干枯玫瑰豆沙半哑光唇妆、清晰精致微弯细眉。'
  },
  {
    id: 'hk_retro',
    name: '港风复古红唇',
    tag: '明艳大气场',
    swatch: '#A82E3A',
    prompt:
      '化上明艳大气的「90年代复古港风氛围妆」：高级柔雾白皙净面底妆、立体自然深邃大地色眼窝与微上扬精致黑棕眼线、低存在感暖杏修容腮红、浓郁显白复古正红丝绒红唇（唇峰清晰饱满）、浓密毛流感复古微拱野生眉。'
  }
];

export const HAIR_PRESETS = [
  {
    id: 'keep',
    name: '保持原发型',
    desc: '只试妆不换头发',
    swatch: '#D8E3DF',
    prompt: '严格保持人物原有的发型、发带、发色与发际线100%不变。'
  },
  {
    id: 'eight_bangs',
    name: '空气八字刘海',
    desc: '修饰颧骨额角',
    swatch: '#3A2E2B',
    prompt: '去掉发带，换为轻盈自然的韩系法式空气八字刘海配中长层次碎发（自然黑茶发色），柔和修饰额角与颧骨线条。'
  },
  {
    id: 'seoul_wave',
    name: '韩系慵懒大波浪',
    desc: '显脸小温柔感',
    swatch: '#523B32',
    prompt: '去掉发带，换为蓬松高颅顶韩系慵懒大波浪长卷发（自然柔和黑茶深棕发色），发丝真实轻盈显脸小。'
  },
  {
    id: 'sleek_bob',
    name: '清冷一刀切',
    desc: '利落高级脸',
    swatch: '#242326',
    prompt: '去掉发带，换为顺滑有光泽的齐下颌清冷挂耳一刀切短发（冷调自然黑发色），发尾利落修饰下颌线。'
  },
  {
    id: 'ash_brown',
    name: '雾感冷茶棕',
    desc: '黄皮巨显白',
    swatch: '#7A6356',
    prompt: '去掉发带，换为小红书巨显白的雾感冷茶棕中长柔顺层次发，轻薄修饰碎发，质感真实自然不假发。'
  },
  {
    id: 'collarbone_black',
    name: '黑茶锁骨发',
    desc: '日常百搭耐看',
    swatch: '#2F2624',
    prompt: '去掉发带，换为蓬松显发量的自然黑茶色锁骨发，发尾微微外翻灵动，配轻柔碎发修饰脸型。'
  }
];

export function getMakeupPreset(id) {
  return MAKEUP_PRESETS.find((m) => m.id === id) || MAKEUP_PRESETS[0];
}

export function getHairPreset(id) {
  return HAIR_PRESETS.find((h) => h.id === id) || HAIR_PRESETS[0];
}

/**
 * 构造发送给 Qwen/Qwen-Image-Edit-2509 的高保真保人脸 ID 试妆/换发提示词
 */
export function buildMakeoverEditPrompt({ makeupId = 'seoul_dew', hairId = 'keep', hasReferenceImage = false, customNote = '' } = {}) {
  const hair = getHairPreset(hairId);
  const extra = customNote ? ` 额外细节微调：${String(customNote).trim().slice(0, 80)}。` : '';

  if (hasReferenceImage) {
    return `这是一次专业人像虚拟试妆任务：图1是用户本人的素颜正脸照，图2是目标妆容参考图。请把图2中的整体妆容风格（包括底妆质感、眼影配色与眼线形态、腮红位置与色调、唇妆颜色与光泽）真实服帖地迁移画到图1人物的脸上。${hair.prompt}${extra}【绝对铁律】：必须100%严格保留图1人物原本的五官比例、眼距鼻型、骨相轮廓、表情、姿势、服装与背景光影，严禁把图1的脸替换成图2的脸，保持真实自然棚拍摄影质感，拒绝塑料磨皮感。`;
  }

  const makeup = getMakeupPreset(makeupId);
  return `这是一次高定自然光人像虚拟试妆任务：请为图中的女性${makeup.prompt}${hair.prompt}${extra}【绝对铁律】：100%严格保持图中人物原本的五官结构、脸型轮廓、表情、姿势、服装与拍摄光线背景不变，绝不换脸、不改变性别或年龄，妆容贴合真实皮肤纹理与自然光影，宛如顶级明星化妆师亲手打造。`;
}

/**
 * 构造发送给 Qwen3-VL-32B 的专属 4 步化妆跟练教程 + 显白色号 Prompt
 */
export function buildMakeoverGuidePrompt({ makeupName, hairName, hasReferenceImage, skinContext = {} }) {
  const itaText = skinContext?.ita ? `ITA° ${skinContext.ita.angle}°（${skinContext.ita.label}）` : '自然亚洲肤色';
  const baumannText = skinContext?.baumannCode || '中性偏混合肌';
  const concernText = Array.isArray(skinContext?.topConcerns) && skinContext.topConcerns.length
    ? skinContext.topConcerns.map((c) => `${c.label}(${c.score}分)`).join('、')
    : '水油平衡与服帖持久';

  return `你是一名备受小红书女性喜爱的明星化妆师兼色彩搭配顾问。用户刚刚使用 AI 虚拟试妆生成了目标变美效果（妆容：${hasReferenceImage ? '参考图同款仿妆' : makeupName}；发型发色：${hairName}）。请结合你看到的素颜/妆后图以及用户的皮肤底盘，输出一份可直接照着画的 4 步保姆级化妆跟练教程与显白色号建议（非医疗声明）。

【用户皮肤光学底盘】
- 肤色分型：${itaText}
- 肤质底盘：${baumannText}
- 当前最需照顾的底妆难点：${concernText}

【硬性要求】
1. 仅输出合法 JSON 对象，不要包含额外解释文本。
2. 必须结合用户的真实肤质给出防卡粉/防暗沉/遮泛红的具体实操技巧，语言温柔真诚有小红书干货感。
3. 严格按以下 JSON 结构返回：
{
  "lookSummary": "60字以内点评这套妆容和发型为什么衬这位用户的脸型与肤色",
  "shadePicks": {
    "foundation": "推荐粉底色调与质地（如：一白/黄一白轻薄水光或柔雾持妆）",
    "blush": "推荐腮红色系与质地（如：低饱和灰粉/微醺蜜桃杏）",
    "lip": "推荐显白口红/唇釉色系（如：冰透裸豆沙/乌龙烤奶）",
    "hairAdvice": "针对所选发型/发色的日常打理或避坑一句话建议"
  },
  "steps": [
    {"step": "底妆服帖与局部校色", "technique": "结合当前肤质痛点的具体上妆手法（50字内）", "avoid": "最容易翻车的1个雷区"},
    {"step": "眉眼氛围与放大细节", "technique": "眼影范围、眼线角度与眉形要点（50字内）", "avoid": "1个雷区"},
    {"step": "腮红与面中立体修容", "technique": "腮红准确落点与高光/阴影轻重（50字内）", "avoid": "1个雷区"},
    {"step": "唇妆质感与全天定妆", "technique": "唇釉叠涂或晕染技巧 + 针对T区/双颊定妆法（50字内）", "avoid": "1个雷区"}
  ]
}`;
}

/**
 * 容错解析并清洗 4 步化妆教程 JSON
 */
export function parseMakeoverGuideResponse(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('未能获取到化妆教程文本');
  }
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
  const first = stripped.indexOf('{');
  const last = stripped.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) {
    throw new Error('化妆教程响应不是合法 JSON');
  }
  const parsed = JSON.parse(stripped.slice(first, last + 1));
  const shades = parsed.shadePicks || {};
  return {
    lookSummary: sanitizeNonMedicalCopy(String(parsed.lookSummary || '')),
    shadePicks: {
      foundation: sanitizeNonMedicalCopy(String(shades.foundation || '自然贴肤轻薄底妆')),
      blush: sanitizeNonMedicalCopy(String(shades.blush || '低饱和柔和气质腮红')),
      lip: sanitizeNonMedicalCopy(String(shades.lip || '自然显白水光豆沙色')),
      hairAdvice: sanitizeNonMedicalCopy(String(shades.hairAdvice || '保持发根蓬松更显脸小'))
    },
    steps: (Array.isArray(parsed.steps) ? parsed.steps : []).slice(0, 4).map((s) => ({
      step: sanitizeNonMedicalCopy(String(s.step || '')),
      technique: sanitizeNonMedicalCopy(String(s.technique || '')),
      avoid: sanitizeNonMedicalCopy(String(s.avoid || ''))
    }))
  };
}
