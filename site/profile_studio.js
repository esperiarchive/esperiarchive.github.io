// The profile collection is independent of the two wardrobe renderers.
// This module is imported only for /cosmetics/profile.
const labels = {
  cosmetics: ['Cosmetics', '外观', 'コスチューム', '코스튬'],
  profile: ['Profile', '个人资料', 'プロフィール', '프로필'],
  wardrobe: ['Wardrobe', '衣橱', 'ワードローブ', '옷장'],
  animated: ['Animated', '动态头像', 'アニメ', '움직이는 프로필'],
  pause: ['Pause animation', '暂停动画', 'アニメーションを一時停止', '애니메이션 일시 정지'],
  play: ['Play animation', '播放动画', 'アニメーションを再生', '애니메이션 재생'],
  reset: ['Reset', '重置', 'リセット', '초기화'],
  frames: ['Frames', '头像框', 'フレーム', '프레임'],
  titles: ['Titles', '称号', '称号', '칭호'],
  full: ['Singular Title', '整体称号', '全体称号', '칭호'],
  combined: ['Combined Title', '组合称号', '複合称号', '칭호 조합'],
  refined: ['Refined', '华丽', '華やか', '화려'],
  basic: ['Basic', '简约', 'シンプル', '심플'],
  prefixes: ['Prefix', '称号前缀', '称号の前半', '칭호 접두사'],
  suffixes: ['Suffix', '称号后缀', '称号の後半', '칭호 접미사'],
  choose: ['Choose avatar', '选择头像', 'アイコンを選択', '프로필 선택'],
  merlin: ['My Merlin', '我的梅林', '自分のマーリン', '나의 멀린'],
  male: ['Male', '男', '男性', '남성'],
  female: ['Female', '女', '女性', '여성'],
  previous: ['Previous avatar', '上一个头像', '前のアイコン', '이전 프로필'],
  next: ['Next avatar', '下一个头像', '次のアイコン', '다음 프로필'],
  obtain: ['How to obtain', '获取方式', '入手方法', '획득 방법'],
  search: ['Search by name or source', '搜索名称或获取方式', '名前や入手方法で検索', '이름 또는 획득 방법 검색'],
  searchAvatar: ['Search avatars', '搜索头像', 'アイコンを検索', '프로필 검색'],
  empty: ['No matches', '没有结果', '該当なし', '검색 결과 없음'],
  save: ['Save PNG', '保存 PNG', 'PNG 保存', 'PNG 저장'],
  close: ['Close', '关闭', '閉じる', '닫기'],
  error: ['Couldn’t load this preview.', '无法加载预览。', 'プレビューを読み込めません。', '미리보기를 불러올 수 없습니다.'],
  retry: ['Retry', '重试', '再試行', '다시 시도']
};
const initial = {frames:169, avatars:12, titles:10004, prefixes:7, suffixes:17};
const SAVED = 'afkReader.profile';
// The game gives its default avatars one shared name.
const defaultAvatars = {'avatars/spui_avatarhead_male.webp':'male', 'avatars/spui_avatarhead_female.webp':'female'};
function avatarLabel(avatar) {
  return avatar.heroName ? avatar.heroName + ' · ' + avatar.name : avatar.name;
}
function art(item) {
  if (item.source) return item.source;
  const path = 'assets/profile_cosmetics/' + item.image;
  return window.ReaderPublication?.url(path) || new URL(path, import.meta.url).href;
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function thumbnail(item) {
  const img = element('img', 'thumbnail');
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.src = ReaderPublication.url(art(item));
  if (!item.sequence) return img;
  const {columns, frames, fps} = item.sequence;
  const crop = element('span', 'sheet');
  crop.style.setProperty('--columns', columns);
  crop.style.setProperty('--rows', frames / columns);
  crop.style.setProperty('--loop', (frames / fps) + 's');
  crop.append(img);
  return crop;
}

// Draw the same portrait and frame in the live preview and in the PNG.
function portrait(canvas, avatar, face, frame, index = 0) {
  const ctx = canvas.getContext('2d');
  const side = canvas.width, size = side * .60, middle = side / 2;
  ctx.clearRect(0, 0, side, side);
  ctx.save();
  ctx.beginPath();
  ctx.arc(middle, middle, size / 2, 0, 2 * Math.PI);
  ctx.clip();
  const gradient = ctx.createLinearGradient(0, middle - size / 2, 0, middle + size / 2);
  gradient.addColorStop(0, '#56495e');
  gradient.addColorStop(1, '#988161');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, side, side);
  const w = size * (avatar.zoom || 1), h = w * face.naturalHeight / face.naturalWidth;
  const x = middle - (avatar.focusX ?? .5) * w;
  const y = avatar.focusYTop == null ? middle - size / 2 - .25 * (h - size) : middle - avatar.focusYTop * h;
  if (avatar.sequence) {
    // The same row-major sheet layout is used in the avatar picker.
    const {columns, frames} = avatar.sequence;
    const cw = face.naturalWidth / columns, ch = face.naturalHeight / (frames / columns);
    ctx.drawImage(face, (index % columns) * cw, Math.floor(index / columns) * ch, cw, ch,
      middle - size / 2, middle - size / 2, size, size);
  } else {
    ctx.drawImage(face, x, y, w, h);
  }
  ctx.restore();
  ctx.drawImage(frame, 0, 0, side, side);
}

// Both styles use the game's ColorLevel. Keep the original level lookup for
// older catalogs which only shipped Refined artwork.
const levelColors = {2:'#70b0ff', 3:'#c680ff', 4:'#ffbd3b', 5:'#ff5c55'};
const titleLevels = {
  4: [10002,10009,10011,10012,10018,10025,10028,10030,30002,42002,44501,45002,46002,49001,54001,55001,
    56001,57003,59001,61002,61005,62002,63001,63002,63003,63005,63006,63007,64001,65003,67001,67002,
    68001,69002,69003,71003,72002,81002,81003,82001,82005,83002,91002,91003,91005,91007],
  5: [10003,10004,10006,10007,10014,10015,10017,10024,10027,10029,10031,10033,10035,30001,40001,42003,
    44001,45001,46003,47001,48001,51001,52001,53001,58001,58003,58005,61003,61006,62001,63004,63008,
    66001,66003,66005,70001,72001,80003,80005,80007,81004,82003,82004,83001,90001,90003,90005,91001,
    91004,91006,91009,91010]
};
const plainPlate = {image:'titles/spui_setting_title_mix_bg_1.webp', color:'#5f4349', height:47, padding:10.5, radius:15};
const isPlain = title => !title.image || title.image === plainPlate.image;
function titleColor(title) {
  if (title.parts) return '#f8f1e9';
  const level = title.level || (isPlain(title) ? 2 : [4, 5].find(n => titleLevels[n].includes(title.id)) || 3);
  return levelColors[level];
}

// A name keeps its height and gets narrower first, then smaller, as in the game.
const ruler = document.createElement('canvas').getContext('2d');
function titleArt(title, basic) {
  if (basic) return title.basicImage ? {image:title.basicImage} : null;
  return isPlain(title) ? null : title;
}

// The gallery, selected title and PNG share one 320 × 88 coordinate system.
function fitTitle(title, font, basic) {
  const plain = isPlain(title);
  // Basic keeps the same text size and puts a 56-unit icon right beside the name.
  const emblem = basic && title.basicImage ? 56 : 0;
  const box = basic ? 312 - emblem : plain ? 260 : 188;
  const narrowest = basic || plain ? .7 : .54;
  ruler.font = '100px ' + font;
  const natural = ruler.measureText(title.name).width / 100;
  const narrow = Math.max(narrowest, Math.min(1, box / (natural * 30)));
  const size = Math.min(30, box / (natural * narrow));
  return {plain, narrow, size, width:natural * narrow * size, emblem};
}

function download(avatar, title, frameCanvas, banner, font, basic) {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 940;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(400, 310, 10, 400, 310, 650);
  gradient.addColorStop(0, '#46374b');
  gradient.addColorStop(1, '#171518');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 800, 940);
  ctx.drawImage(frameCanvas, 72, 4, 656, 656);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#100b12';
  ctx.shadowBlur = 5;
  function line(text, x, y, max, size, color) {
    ctx.fillStyle = color;
    ctx.font = size + 'px ' + font;
    const width = ctx.measureText(text).width;
    if (width > max) ctx.font = Math.floor(size * max / width) + 'px ' + font;
    ctx.fillText(text, x, y);
  }
  line(avatarLabel(avatar), 400, 675, 720, 64, '#fff9eb');
  const {plain, narrow, size, width, emblem} = fitTitle(title, font, basic);
  const unit = 2.1;
  ctx.shadowColor = 'transparent';
  ctx.translate(400, 806);
  ctx.scale(unit, unit);
  if (basic) {
    if (emblem) ctx.drawImage(banner, -(width + emblem) / 2, -emblem / 2, emblem, emblem);
    ctx.translate(emblem / 2, 0);
  } else if (plain) {
    const {color, height, padding, radius} = plainPlate;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-width / 2 - padding, -height / 2, width + padding * 2, height, radius);
    ctx.fill();
  } else {
    ctx.drawImage(banner, -160, -44, 320, 88);
    ctx.translate(18.6, 0);
  }
  ctx.scale(narrow, 1);
  ctx.fillStyle = titleColor(title);
  ctx.font = size + 'px ' + font;
  if (basic) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * .13;
    ctx.strokeStyle = '#120f13';
    ctx.strokeText(title.name, 0, 1);
  }
  ctx.fillText(title.name, 0, 1);
  const link = element('a');
  link.download = 'Esperia-profile.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function plaque(title, font, basic) {
  const el = element('div', basic ? 'plaque basic' : isPlain(title) ? 'plaque plain' : 'plaque');
  const image = titleArt(title, basic);
  if (image) el.append(thumbnail(image));
  const label = element('span', '', title.name);
  label.style.color = titleColor(title);
  el.append(label);
  el.fit = () => {
    const {narrow, size, width, emblem} = fitTitle(title, font, basic);
    const share = units => units / 3.2 + 'cqw';
    el.style.setProperty('--size', share(size));
    el.style.setProperty('--narrow', narrow);
    if (basic) {
      el.style.setProperty('--emblem', share(emblem));
      el.style.setProperty('--start', share((320 - width - emblem) / 2));
    } else el.style.setProperty('--plate', share(width + plainPlate.padding * 2));
  };
  el.fit();
  return el;
}

export function create(host, {read, wardrobe, merlin}) {
  const shadow = host.attachShadow({mode:'open'});
  const css = element('link');
  css.rel = 'stylesheet';
  css.href = new URL('profile_studio.css', import.meta.url).href;
  shadow.append(css);
  const root = element('section', 'studio');
  // All catalog text is inserted via textContent, including names of saved looks.
  root.innerHTML = `
    <header>
      <nav id="pages"><button data-label="wardrobe"></button><h1><button data-label="profile" aria-current="page"></button></h1></nav>
    </header>
    <aside>
      <div class="stage">
        <div class="face">
          <button id="previous">‹</button>
          <div class="portrait">
            <button id="choose" aria-haspopup="dialog"><canvas width="640" height="640"></canvas></button>
            <button id="motion" hidden></button>
          </div>
          <button id="next">›</button>
        </div>
        <div class="identity">
          <button id="name"></button>
          <button id="title"></button>
          <div class="actions">
            <button data-label="save" disabled></button>
            <button data-label="reset"></button>
          </div>
        </div>
      </div>
      <section id="details" aria-live="polite">
        <div class="eyebrow"></div><h2></h2><p></p>
        <div class="requirement"><strong data-label="obtain"></strong><p></p></div>
        <p class="duration"></p>
      </section>
    </aside>
    <main>
      <div class="tools"><input id="search" type="search"><output></output></div>
      <div id="modes">
        <div class="chips"><button data-label="frames"></button><button data-label="titles"></button></div>
        <nav id="kinds"><button data-label="full"></button><button data-label="combined"></button></nav>
        <nav id="styles"><button data-label="refined"></button><button data-label="basic"></button></nav>
      </div>
      <div id="gallery"></div>
    </main>
    <dialog>
      <form method="dialog" class="row"><h2 data-label="choose"></h2><button id="close">×</button></form>
      <div class="tools"><input id="searchAvatar" type="search">
        <button data-label="animated" aria-pressed="false"></button><button data-label="merlin"></button>
      </div>
      <div id="avatars" class="grid"></div>
    </dialog>
    <div class="problem" role="alert" hidden><span data-label="error"></span> <button data-label="retry"></button></div>`;
  shadow.append(root);
  const $ = selector => root.querySelector(selector);
  const button = key => $('button[data-label="' + key + '"]');
  const input = $('#search'), gallery = $('#gallery'), dialog = $('dialog');
  const selection = {...initial}, picked = new Set(), offsets = {}, queries = {};
  let data, lang, custom, tab = 'frames', combined = false, basic = false, detail = 'frames';
  let revision = 0, painting = 0, retry;
  const t = key => labels[key][['en','cn','jp','kr'].indexOf(lang)];
  const font = () => getComputedStyle(root).fontFamily;
  // Names measured before the reader's font arrived need a second look.
  document.fonts.addEventListener('loadingdone', () => {
    for (const el of shadow.querySelectorAll('.plaque')) el.fit();
  });
  const group = () => tab === 'titles' && combined ? 'combined' : tab;
  const current = key => (key === 'avatars' && custom) || data[key].find(row => row.id === selection[key]) || data[key][0];
  // Keep only what the reader chose, so untouched parts follow the defaults.
  function save() {
    const chosen = Object.fromEntries([...picked].map(key => [key, selection[key]]));
    try { localStorage.setItem(SAVED, JSON.stringify({...chosen, combined, basic})); } catch (_) {}
  }
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED)) || {};
    combined = saved.combined === true;
    basic = saved.basic === true;
    for (const key of Object.keys(initial)) {
      if (Number.isInteger(saved[key]) || (key === 'avatars' && saved[key] === 'merlin')) {
        selection[key] = saved[key];
        picked.add(key);
      }
    }
  } catch (_) {}
  function title() {
    if (!combined) return current('titles');
    const parts = [current('prefixes').name, current('suffixes').name];
    return {parts, name:parts.join(['jp','cn'].includes(lang) ? '' : ' ')};
  }
  function problem(error, action) {
    console.warn('Profile preview', error);
    retry = action;
    $('.problem').hidden = false;
  }
  button('retry').onclick = () => { $('.problem').hidden = true; retry(); };
  button('wardrobe').onclick = wardrobe;
  // Phones show Frames and Titles beside the page tabs, like the wardrobe's 2D/3D switch.
  const phone = matchMedia('(max-width: 780px)'), chips = $('.chips');
  const placeChips = () => phone.matches ? $('header').append(chips) : $('#modes').prepend(chips);
  phone.addEventListener('change', placeChips);
  placeChips();

  const motion = $('#motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduced.matches, sequence, timer;
  function updatePlayback() {
    clearInterval(timer);
    motion.hidden = !sequence;
    if (!sequence) return;
    motion.textContent = paused ? '▶' : 'Ⅱ';
    motion.title = t(paused ? 'play' : 'pause');
    motion.setAttribute('aria-label', motion.title);
    if (!paused && !document.hidden && !host.hidden && !dialog.open) {
      timer = setInterval(sequence.advance, 1000 / sequence.fps);
    }
  }
  motion.onclick = () => { paused = !paused; updatePlayback(); };
  reduced.onchange = () => { paused = reduced.matches; updatePlayback(); };
  document.addEventListener('visibilitychange', updatePlayback);

  async function preview() {
    sequence = null;
    updatePlayback();
    const tick = ++painting;
    const avatar = current('avatars'), frame = current('frames'), label = title();
    $('#name').textContent = (avatar.heroName || avatar.name) + '  ▾';
    if (avatar.heroName) $('#name').append(element('small', 'skin', avatar.name));
    $('#title').replaceChildren(plaque(label, font(), basic));
    button('save').disabled = true;
    $('.problem').hidden = true;
    const load = async item => {
      const image = new Image();
      // The media origin must allow canvas readback for Save PNG.
      image.crossOrigin = 'anonymous';
      image.src = ReaderPublication.url(art(item));
      await image.decode();
      return image;
    };
    try {
      const fallback = avatar.sequence && data.avatars.find(row => row.id === avatar.sequence.fallback);
      let portraitItem = avatar;
      const faceRequest = load(avatar).catch(error => {
        if (!fallback || tick !== painting) throw error;
        portraitItem = fallback;
        return load(fallback);
      });
      const titleImage = titleArt(label, basic);
      const [face, border, banner] = await Promise.all([faceRequest, load(frame), titleImage ? load(titleImage) : null]);
      if (tick !== painting) return;
      const canvas = $('canvas');
      portrait(canvas, portraitItem, face, border);
      if (portraitItem.sequence) {
        const {frames, fps} = portraitItem.sequence;
        let index = 0;
        sequence = {fps, advance() {
          index = (index + 1) % frames;
          portrait(canvas, portraitItem, face, border, index);
        }};
        updatePlayback();
      }
      button('save').disabled = false;
      button('save').onclick = () => {
        try { download(avatar, label, canvas, banner, font(), basic); }
        catch (error) { problem(error, preview); }
      };
    } catch (error) {
      if (tick === painting) problem(error, preview);
    }
  }

  function describe() {
    const item = current(detail);
    const text = key => item[key] ? (item.fallback?.includes(key) ? '[CN] ' : '') + item[key] : '';
    $('#details .eyebrow').textContent = t(detail);
    $('#details h2').textContent = text('name');
    $('#details > p').textContent = text('description');
    $('.requirement').hidden = !item.obtain;
    $('.requirement p').textContent = text('obtain');
    $('.duration').textContent = text('duration');
    $('#details').scrollTop = 0;
  }

  function select(key, item) {
    if (key === 'avatars') {
      custom = item.source ? item : null;
      dialog.close();
    }
    selection[key] = item.id;
    picked.add(key);
    save();
    if (key !== 'avatars') detail = key;
    const old = $('[data-group="' + key + '"][aria-pressed="true"]');
    if (old) old.setAttribute('aria-pressed', 'false');
    $('[data-group="' + key + '"][data-id="' + item.id + '"]')?.setAttribute('aria-pressed', 'true');
    if (key !== 'avatars') describe();
    preview();
  }

  function avatarList(animated) {
    return data.avatars.filter(row => Boolean(row.sequence) === animated);
  }

  function fill(container, key, query) {
    const cards = document.createDocumentFragment();
    const source = key === 'avatars' ? avatarList(button('animated').getAttribute('aria-pressed') === 'true') : data[key];
    const rows = source.filter(row => !query || [row.name, row.heroName, row.obtain, row.description].some(
      value => value?.toLowerCase().includes(query)));
    const selected = current(key).id, titleFont = font();
    for (const item of rows) {
      const card = element('button', 'choice');
      card.dataset.group = key;
      card.dataset.id = item.id;
      card.setAttribute('aria-pressed', String(selected === item.id));
      card.onclick = () => select(key, item);
      if (item.fallback?.includes('name')) card.classList.add('cn');
      if (key === 'titles') card.append(plaque(item, titleFont, basic));
      else {
        if (item.image) card.append(thumbnail(item));
        const gender = key === 'avatars' && defaultAvatars[item.image];
        const mainName = item.heroName || item.name;
        const name = element('span', '', mainName + (gender ? '\n' + t(gender) : ''));
        const word = Math.max(...mainName.split(/[^a-zA-Z]+/).map(w => w.length));
        if (item.image && word > 9) name.style.setProperty('--word', Math.max(12, 170 / word) + 'cqw');
        // Japanese brackets can hang outside the line box at near-fit widths.
        if (item.image && lang === 'jp' && mainName.includes('（')) {
          name.style.setProperty('--word', Math.max(8, 98 / Array.from(mainName).length) + 'cqw');
        }
        card.append(name);
        if (item.heroName) card.append(element('small', 'skin', item.name));
        if (item.sequence) {
          card.classList.add('animated');
          card.setAttribute('aria-label', item.name + ' · ' + t('animated'));
        }
        if (key === 'avatars' && item.description) card.title = item.description;
      }
      cards.append(card);
    }
    if (!rows.length) cards.append(element('p', 'empty', t('empty')));
    container.replaceChildren(cards);
    return rows.length;
  }

  // Lists start at the top until the reader has chosen something in them.
  // Only move the list that owns this card. scrollIntoView can also
  // move the reader or the avatar dialog on a short screen.
  function revealSelection(grid) {
    const card = grid.querySelector('.choice[aria-pressed="true"]');
    if (!card || !grid.clientHeight || !picked.has(card.dataset.group)) return;
    const bounds = grid.getBoundingClientRect();
    const item = card.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom) grid.scrollTop += item.top - bounds.top;
  }
  function revealGallery() {
    for (const grid of gallery.querySelectorAll('.grid')) revealSelection(grid);
  }
  css.addEventListener('load', revealGallery);

  function remember() {
    queries[group()] = input.value;
    for (const grid of gallery.querySelectorAll('.grid')) offsets[grid.id] = grid.scrollTop;
  }
  function renderGallery(restore = false) {
    const mode = group();
    input.value = queries[mode] || '';
    const query = input.value.trim().toLowerCase();
    let count = 0;
    gallery.classList.toggle('pair', mode === 'combined');
    gallery.replaceChildren();
    for (const key of mode === 'combined' ? ['prefixes','suffixes'] : [tab]) {
      const column = element('section', 'column');
      if (mode === 'combined') column.append(element('strong', '', t(key)));
      const grid = element('div', 'grid');
      grid.id = key;
      count += fill(grid, key, query);
      column.append(grid);
      gallery.append(column);
    }
    $('output').textContent = count;
    $('#kinds').hidden = $('#styles').hidden = tab !== 'titles';
    button('refined').setAttribute('aria-pressed', String(!basic));
    button('basic').setAttribute('aria-pressed', String(basic));
    // Return to where each list was left, or else to the reader's choice.
    const fresh = [];
    for (const grid of gallery.querySelectorAll('.grid')) {
      if (restore && grid.id in offsets) grid.scrollTop = offsets[grid.id];
      else fresh.push(grid);
    }
    if (restore || !query) requestAnimationFrame(() => fresh.forEach(revealSelection));
    for (const key of ['frames','titles','full','combined']) {
      button(key).setAttribute('aria-pressed', String(key === tab || key === (combined ? 'combined' : 'full')));
    }
  }

  function switchTo(next, mix = combined) {
    remember();
    tab = next;
    if (combined !== mix) {
      combined = mix;
      save();
    }
    detail = group() === 'combined' ? 'prefixes' : tab;
    renderGallery(true);
    describe();
    preview();
  }
  button('frames').onclick = () => switchTo('frames');
  $('#title').onclick = button('titles').onclick = () => switchTo('titles');
  button('full').onclick = () => switchTo('titles', false);
  button('combined').onclick = () => switchTo('titles', true);
  function setTitleStyle(next) {
    if (basic === next) return;
    remember();
    basic = next;
    save();
    renderGallery(true);
    preview();
  }
  button('refined').onclick = () => setTitleStyle(false);
  button('basic').onclick = () => setTitleStyle(true);
  input.oninput = () => { queries[group()] = input.value; renderGallery(); };
  button('reset').onclick = () => {
    Object.assign(selection, initial);
    picked.clear();
    try { localStorage.removeItem(SAVED); } catch (_) {}
    custom = null;
    combined = false;
    basic = false;
    detail = tab;
    for (const key of Object.keys(queries)) delete queries[key];
    for (const key of Object.keys(offsets)) delete offsets[key];
    renderGallery();
    describe();
    preview();
  };

  function chooseAvatar() {
    $('#searchAvatar').value = '';
    button('animated').setAttribute('aria-pressed', String(Boolean(current('avatars').sequence)));
    renderAvatars();
    dialog.showModal();
    // Otherwise the dialog highlights its first control beside the current avatar.
    $('#avatars .choice[aria-pressed="true"]')?.focus({preventScroll:true});
    updatePlayback();
  }
  $('#choose').onclick = $('#name').onclick = chooseAvatar;
  function renderAvatars() {
    const grid = $('#avatars');
    const query = $('#searchAvatar').value.trim().toLowerCase();
    fill(grid, 'avatars', query);
    grid.scrollTop = 0;
    if (!query) requestAnimationFrame(() => revealSelection(grid));
  }
  $('#searchAvatar').oninput = renderAvatars;
  button('animated').onclick = event => {
    const control = event.currentTarget;
    control.setAttribute('aria-pressed', String(control.getAttribute('aria-pressed') !== 'true'));
    renderAvatars();
  };
  dialog.onclose = () => {
    $('#avatars').replaceChildren();
    updatePlayback();
  };
  async function merlinAvatar() {
    const look = await merlin();
    if (!look?.source) throw Error('Missing Merlin portrait');
    return {...look, id:'merlin', name:look.displayName || t('merlin')};
  }
  async function useMerlin() {
    const request = revision;
    try {
      const avatar = await merlinAvatar();
      if (request === revision && dialog.open) select('avatars', avatar);
    } catch (error) {
      if (request !== revision) return;
      dialog.close();
      problem(error, chooseAvatar);
    }
  }
  button('merlin').onclick = useMerlin;
  for (const [id, step] of [['previous', -1], ['next', 1]]) {
    $('#' + id).onclick = () => {
      const list = avatarList(Boolean(current('avatars').sequence));
      const index = list.findIndex(row => row.id === selection.avatars);
      select('avatars', list[index < 0 ? 0 : (index + step + list.length) % list.length]);
    };
  }
  async function show(language) {
    const request = ++revision;
    if (custom || selection.avatars === 'merlin') {
      try {
        const avatar = await merlinAvatar();
        if (revision !== request) return;
        custom = avatar;
      } catch (_) {
        if (revision !== request) return;
        custom = null;
      }
      if (!custom) selection.avatars = initial.avatars;
    }
    if (data && lang === language) {
      requestAnimationFrame(revealGallery);
      return preview();
    }
    if (data) remember();
    data = null;
    ++painting;
    sequence = null;
    updatePlayback();
    dialog.close();
    lang = language;
    for (const el of root.querySelectorAll('[data-label]')) el.textContent = t(el.dataset.label);
    $('#pages').setAttribute('aria-label', t('cosmetics'));
    root.dataset.lang = lang;
    for (const id of ['previous','next','choose','search','searchAvatar','close']) {
      const control = $('#' + id);
      control.setAttribute('aria-label', t(id));
      if (control.tagName === 'INPUT') control.placeholder = t(id);
    }
    root.classList.add('loading');
    $('.problem').hidden = true;
    try {
      const catalog = await read('catalogs/profile_cosmetics/' + lang + '.json');
      if (request !== revision) return;
      // Use this language's original portrait name, including when switching languages.
      const names = new Map(catalog.avatars.map(row => [row.id, row.name]));
      data = {...catalog, avatars: catalog.avatars.map(row =>
        row.skinOf == null ? row : {...row, heroName: names.get(row.skinOf)})};
      for (const key of Object.keys(initial)) {
        // A saved item can leave the catalogue.
        if ((key !== 'avatars' || !custom) && !data[key].some(row => row.id === selection[key])) {
          selection[key] = initial[key];
          picked.delete(key);
        }
      }
      root.classList.remove('loading');
      renderGallery(true);
      describe();
      preview();
    } catch (error) {
      if (request !== revision) return;
      data = null;
      problem(error, () => show(language));
    }
  }
  function hide() {
    ++revision;
    ++painting;
    sequence = null;
    updatePlayback();
    dialog.close();
  }
  return {show, hide};
}
