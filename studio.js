// Styling choices are separate. A cut must not silently switch the chosen hair colour.
export const COLORS = [
  ['keep', '原发色', 'transparent'],
  ['black', '自然黑', '#232222'],
  ['tea', '黑茶', '#47342c'],
  ['chestnut', '栗棕', '#884831'],
  ['ash', '冷茶棕', '#806a5d'],
  ['honey', '蜜糖棕', '#b7855b']
];
const CUTS = {
  keep: ['原发型', ''],
  eight_bangs: ['八字刘海','M6 36Q10 27 8 18C7 8 13 3 22 4C32 3 37 10 36 19Q34 31 39 36L28 36L30 23Q30 15 24 12L22 8Q21 15 14 18L14 36Z'],
  seoul_wave: ['大波浪','M6 38Q1 34 6 28Q9 25 7 19C3 9 13 2 22 4C33 1 39 11 37 19Q34 25 39 29Q44 35 37 39L28 38L29 24Q34 14 24 11Q18 18 13 18Q11 23 16 30L15 39Z'],
  sleek_bob: ['一刀切','M6 30L7 17Q8 4 22 4Q35 4 37 17L38 30H28L30 21L28 15Q25 13 21 10Q19 15 13 18L15 30Z'],
  ash_brown: ['层次发','M5 39Q10 21 8 16Q8 3 23 4Q36 4 36 19L39 39L30 35L28 30L31 17Q24 16 18 11L13 18L15 29L12 37L10 34Z'],
  collarbone_black: ['锁骨发','M4 34Q9 34 8 20Q7 4 22 4Q37 4 36 20Q35 34 40 34Q36 39 28 33L30 18L22 10L14 18L16 33Q8 39 4 34Z']
};
export function hairLabel(look) {
  return CUTS[look.hairId][0] + ' · ' + COLORS.find(c=>c[0]===look.colorId)[1];
}
function hairIcon(id) {
  const path = CUTS[id][1];
  return '<svg viewBox="0 0 44 44" aria-hidden="true">' + (path
    ? '<path fill="#f4d7bf" d="M18 25h8v7l6 4q-10 5-20 0l6-4Z"/><ellipse cx="22" cy="19" rx="10" ry="11.5" fill="#f8dfcb"/><path fill="var(--hair-ink)" d="'+path+'"/><path d="M17 21q1 1 3 0m4 0q2 1 3 0m-7 5q2 1 4 0" fill="none" stroke="#935f4a" stroke-width=".9"/>'
    : '<g stroke="currentColor" fill="none" stroke-width="1.7" stroke-linecap="round"><circle cx="22" cy="22" r="13"/><path d="M13 31 31 13"/></g>') + '</svg>';
}
const shortMakeup = ['清透','水光','蜜桃','暖棕','冷粉','红唇'];
export function renderStudio(look, makeup, cuts, invalidate) {
  const byId = id => document.getElementById(id);
  const selected = COLORS.find(c=>c[0]===look.colorId);
  byId('hairPresetGrid').style.setProperty('--hair-ink',look.colorId==='keep'?'#49372e':selected[2]);
  byId('selectedMakeupText').textContent=makeup.find(m=>m.id===look.makeupId).name;
  byId('selectedHairText').textContent=CUTS[look.hairId][0];
  byId('selectedColorText').textContent=selected[1];
  const group = (container, key, data, options) => {
    const grid = byId(container);
    if (!grid.childElementCount) {
      for (const [index,entry] of data.entries()) {
        const [id,name,art] = options(entry,index);
        const button = document.createElement('button');
        button.type='button';
        button.dataset[key]=id;
        button.className='preset-tile';
        button.innerHTML=art+'<span class="preset-title">'+name+'</span>';
        button.onclick=()=>{
          if (look[key]===id) return;
          look[key]=id;
          invalidate();
          renderStudio(look, makeup, cuts, invalidate);
        };
        grid.append(button);
      }
    }
    for (const button of grid.children) {
      const active=button.dataset[key]===look[key];
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed',String(active));
    }
  };
  group('makeupPresetGrid','makeupId',makeup,(m,i)=>[m.id,shortMakeup[i],'<span class="preset-swatch" style="--tone:'+m.swatch+'"></span>']);
  group('hairPresetGrid','hairId',cuts,h=>[h.id,CUTS[h.id][0],hairIcon(h.id)]);
  group('colorPresetGrid','colorId',COLORS,([id,name,hex])=>[id,name,'<span class="preset-swatch" style="--tone:'+hex+'"></span>']);
}
