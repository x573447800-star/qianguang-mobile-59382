/**
 * LUMIÈRE 肌镜 · 5 套面向小红书女性的高定视觉提案定义（单一事实来源 SSOT）
 */

export const DESIGN_THEMES = [
  {
    id: 'ivory', code: 'V6', name: '素白画报', tagline: '奶油白 · 香槟金 · 低饱和橄榄绿',
    audience: '年轻女性', wordmarkEn: '浅光', wordmarkCn: '',
    heroTitle: '素颜，自有光', heroSub: '一张照片，读懂你的肌肤。',
    heroImage: './themes/ivory.jpg',
    swatches: ['#FAF8F5', '#EFEDE6', '#4B5B44', '#292720'],
    accent: '#4B5B44', accentSoft: 'rgba(75,91,68,.15)', radarGrid: 'rgba(75,91,68,.18)',
    radarText: '#676A5E', trendText: '#292720', isDark: false,
    poster: { bgStops: ['#FAF8F5','#F0EDE6','#E7E2D8'], frame: '#D3CABD', ink: '#292720',
      muted: '#746F64', accent: '#4B5B44', accentDeep: '#363B31', track: '#E5E1D7', divider: '#DCD6CB' }
  },
  {
    id: 'rose',
    code: 'V1',
    name: '法式珍珠玫瑰',
    tagline: '香奈儿山茶花 · 温柔高定杂志感',
    audience: '25–35岁精致轻奢女性，偏爱温柔高级、出片晒图感',
    wordmarkEn: 'LUMIÈRE',
    wordmarkCn: '肌镜',
    heroTitle: '读懂肌肤的每一寸微光',
    heroSub: '素颜一拍完成六分区光学解析，定制不踩雷的早晚护肤配方。',
    heroImage: './hero-atelier.jpg',
    swatches: ['#FDFBFC', '#F8EFF3', '#A63D57', '#24171D'],
    accent: '#A63D57',
    accentSoft: 'rgba(166, 61, 87, 0.18)',
    radarGrid: 'rgba(166, 61, 87, 0.16)',
    radarText: '#5F4B53',
    trendText: '#24171D',
    isDark: false,
    poster: {
      bgStops: ['#FDFBFC', '#FAF0F4', '#F3E4EB'],
      frame: 'rgba(166, 61, 87, 0.22)',
      ink: '#24171D',
      muted: '#6E5A63',
      accent: '#A63D57',
      accentDeep: '#872B43',
      track: 'rgba(36, 23, 29, 0.08)',
      divider: 'rgba(36, 23, 29, 0.1)'
    }
  },
  {
    id: 'swiss',
    code: 'V2',
    name: '瑞士临床冰川白',
    tagline: '莱珀妮 / 修丽可 · 硬核成分党院线风',
    audience: '早C晚A硬核成分党、功效护肤与轻医美高客单人群',
    wordmarkEn: 'DERMA LAB',
    wordmarkCn: '肌研',
    heroTitle: '皮肤光学临床评估',
    heroSub: '精准定位六大面部区域，用成分循证替代盲目试错。',
    heroImage: './themes/hero-swiss.svg',
    swatches: ['#F6F9FC', '#EBF1F7', '#1A53B8', '#0E1A2B'],
    accent: '#1A53B8',
    accentSoft: 'rgba(26, 83, 184, 0.16)',
    radarGrid: 'rgba(26, 83, 184, 0.16)',
    radarText: '#495D78',
    trendText: '#0E1A2B',
    isDark: false,
    poster: {
      bgStops: ['#F7FAFD', '#EEF4FA', '#E3EDF8'],
      frame: 'rgba(26, 83, 184, 0.22)',
      ink: '#0E1A2B',
      muted: '#4B5E78',
      accent: '#1A53B8',
      accentDeep: '#133F8D',
      track: 'rgba(14, 26, 43, 0.08)',
      divider: 'rgba(14, 26, 43, 0.1)'
    }
  },
  {
    id: 'seoul',
    code: 'V3',
    name: '韩系清透水光',
    tagline: '清潭洞皮肤科 · 奶油薄荷水光少女风',
    audience: '18–26岁年轻白领与大学生，喜爱清透水光与高频打卡分享',
    wordmarkEn: '浅光',
    wordmarkCn: '',
    heroTitle: '拍出你的水光底色',
    heroSub: '三秒看懂水油、泛红与毛孔，轻松养成素颜发光肌。',
    heroImage: './themes/hero-seoul.svg',
    swatches: ['#F6FBF9', '#E5F5EE', '#178870', '#182924'],
    accent: '#178870',
    accentSoft: 'rgba(23, 136, 112, 0.18)',
    radarGrid: 'rgba(23, 136, 112, 0.16)',
    radarText: '#46645C',
    trendText: '#182924',
    isDark: false,
    poster: {
      bgStops: ['#F7FCF9', '#EBF8F2', '#DCF3EA'],
      frame: 'rgba(23, 136, 112, 0.22)',
      ink: '#182924',
      muted: '#4E6B63',
      accent: '#178870',
      accentDeep: '#116856',
      track: 'rgba(24, 41, 36, 0.08)',
      divider: 'rgba(24, 41, 36, 0.1)'
    }
  },
  {
    id: 'noir',
    code: 'V4',
    name: '午夜黑金奢护',
    tagline: '赫莲娜黑绷带 · 暗夜黑曜石与香槟流金',
    audience: '贵妇抗老、熬夜急救与追求极高辨识度的轻熟龄人群',
    wordmarkEn: 'NOIR ATELIER',
    wordmarkCn: '曜夜',
    heroTitle: '暗夜奢宠 焕亮肌底',
    heroSub: '高定夜间修护光学测肤，精准定制你的抗老维稳配方。',
    heroImage: './themes/hero-noir.svg',
    swatches: ['#121013', '#1E1920', '#D4AF7A', '#F5EFE8'],
    accent: '#D4AF7A',
    accentSoft: 'rgba(212, 175, 122, 0.22)',
    radarGrid: 'rgba(212, 175, 122, 0.22)',
    radarText: '#C5B8AC',
    trendText: '#F5EFE8',
    isDark: true,
    poster: {
      bgStops: ['#121013', '#1A161D', '#251F24'],
      frame: 'rgba(212, 175, 122, 0.34)',
      ink: '#F5EFE8',
      muted: '#B6A89C',
      accent: '#D4AF7A',
      accentDeep: '#E9C997',
      track: 'rgba(245, 239, 232, 0.12)',
      divider: 'rgba(212, 175, 122, 0.18)'
    }
  },
  {
    id: 'celadon',
    code: 'V5',
    name: '东方青瓷玉兰',
    tagline: '观夏 / 闻献 · 宋代青瓷新中式养肤美学',
    audience: '小红书新中式养肤、内调外养、东方静奢美学爱好者',
    wordmarkEn: 'SUCI',
    wordmarkCn: '素瓷肌镜',
    heroTitle: '观肤如观玉 养颜先养本',
    heroSub: '六区光学辨识气色水油，以温和循证养出透亮好底。',
    heroImage: './themes/hero-celadon.svg',
    swatches: ['#FAF9F4', '#EDF2EC', '#376657', '#B5453C'],
    accent: '#376657',
    accentSoft: 'rgba(55, 102, 87, 0.18)',
    radarGrid: 'rgba(55, 102, 87, 0.16)',
    radarText: '#53645C',
    trendText: '#1D2521',
    isDark: false,
    poster: {
      bgStops: ['#FAF9F4', '#F1F4EE', '#E4ECE5'],
      frame: 'rgba(55, 102, 87, 0.24)',
      ink: '#1D2521',
      muted: '#596961',
      accent: '#376657',
      accentDeep: '#264B3F',
      track: 'rgba(29, 37, 33, 0.08)',
      divider: 'rgba(29, 37, 33, 0.1)'
    }
  }
];

export function getThemeById(id) {
  return DESIGN_THEMES.find((t) => t.id === id) || DESIGN_THEMES[0];
}
