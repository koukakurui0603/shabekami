import {
  $,
  IMAGE_SLOTS,
  appState,
  uiHooks,
  escapeHtml,
  getCurPreset,
  buildSafeOptions,
  collectFormIntoConfig
} from './state.js';

let draggingImgRef = null;

function isExternalFileDrag(e) {
  if (draggingImgRef) return false;
  const types = e.dataTransfer?.types;
  return types ? Array.from(types).includes('Files') : false;
}

export function syncTtsUrlInputFromConfig() {
  const eng = $('tts-engine').value;
  const tts = appState.config.tts;
  if (eng === 'openjtalk') $('tts-url').value = tts.openjtalkUrl || 'http://127.0.0.1:5050';
  else if (eng === 'voicevox') $('tts-url').value = tts.voicevoxUrl || 'http://127.0.0.1:50021';
  else $('tts-url').value = tts.irodoriUrl || 'http://127.0.0.1:8088';
}

export function updateTtsPanelsVisibility() {
  const eng = $('tts-engine').value;
  $('irodori-dir-wrap').style.display = eng === 'irodori' ? 'block' : 'none';
  ['a', 'b'].forEach((s) => {
    $(`${s}-oj-panel`).style.display = eng === 'openjtalk' ? 'flex' : 'none';
    $(`${s}-iro-panel`).style.display = eng === 'irodori' ? 'flex' : 'none';
    $(`${s}-vv-panel`).style.display = eng === 'voicevox' ? 'flex' : 'none';
    $(`${s}-iro-cap-wrap`).style.display = $(`${s}-iro-voice`).value === 'none' ? 'flex' : 'none';
  });
}

export function updateVolumeLabels() {
  const v = Number($('audio-voice-pct').value) || 100;
  const b = Number($('audio-bgm-pct').value);
  $('audio-voice-pct-val').textContent = `${v}%`;
  $('audio-bgm-pct-val').textContent = b === 0 ? '0% (BGMなし)' : `${b}%`;
}

export function updateStageScaleLabels() {
  if ($('stage-scale-a') && $('stage-scale-a-val')) {
    $('stage-scale-a-val').textContent = `${$('stage-scale-a').value}%`;
  }
  if ($('stage-scale-b') && $('stage-scale-b-val')) {
    $('stage-scale-b-val').textContent = `${$('stage-scale-b').value}%`;
  }
}

export function updateCharColors() {
  $('char-box-a').style.borderLeftColor = $('a-color').value || '#fb7185';
  $('char-box-b').style.borderLeftColor = $('b-color').value || '#38bdf8';
}

export function populateVoiceAndAssetSelects() {
  const p = getCurPreset();
  const eng = $('tts-engine').value;
  const assets = appState.assets;
  const voiceList = appState.voiceList;

  const charOpts = '<option value="">(設定.mdなし)</option>' +
    (assets.chars || []).map((f) => `<option value="${escapeHtml(f.filename)}">${escapeHtml(f.filename)}</option>`).join('');
  $('a-file').innerHTML = charOpts;
  $('b-file').innerHTML = charOpts;

  const docList = [...(assets.docs || []), ...(assets.chars || [])];
  $('doc-file').innerHTML = '<option value="">(資料ファイルを使わない)</option>' +
    docList.map((f) => `<option value="${escapeHtml(f.filename)}">${escapeHtml(f.filename)}</option>`).join('');

  const dirItems = (assets.dirNames || []).map((d) => ({ id: d, name: d }));
  $('a-image-dir').innerHTML = buildSafeOptions(dirItems, p.charA.imageDir, '<option value="">(キャラ名で自動)</option>');
  $('b-image-dir').innerHTML = buildSafeOptions(dirItems, p.charB.imageDir, '<option value="">(キャラ名で自動)</option>');

  const bgItems = (assets.backgrounds || []).map((b) => ({ id: b, name: b }));
  const curBgVal = $('stage-bg-file')?.value || appState.config?.stage?.bgFile || '';
  if ($('stage-bg-file')) {
    $('stage-bg-file').innerHTML = buildSafeOptions(bgItems, curBgVal, '<option value="">ダークスタジオ(標準)</option>');
  }

  if (eng === 'openjtalk') {
    $('a-oj-voice').innerHTML = buildSafeOptions(voiceList, p.charA.openjtalkVoice);
    $('b-oj-voice').innerHTML = buildSafeOptions(voiceList, p.charB.openjtalkVoice);
  } else if (eng === 'irodori') {
    $('a-iro-voice').innerHTML = buildSafeOptions(voiceList, p.charA.irodoriVoice, '<option value="none">none (言葉で声を作る)</option>');
    $('b-iro-voice').innerHTML = buildSafeOptions(voiceList, p.charB.irodoriVoice, '<option value="none">none (言葉で声を作る)</option>');
  } else if (eng === 'voicevox') {
    $('a-vv-speaker').innerHTML = buildSafeOptions(voiceList, p.charA.voicevoxSpeaker);
    $('b-vv-speaker').innerHTML = buildSafeOptions(voiceList, p.charB.voicevoxSpeaker);
  }
}

function resolveEffectiveImgDir(side) {
  const s = side.toLowerCase();
  const selDir = $(`${s}-image-dir`).value;
  const charName = $(`${s}-name`).value.trim();
  const dirs = appState.assets.dirNames || [];
  if (selDir && dirs.includes(selDir)) return selDir;
  if (charName && dirs.includes(charName)) return charName;
  if (charName.length >= 2) {
    const partial = dirs.find((d) => d.includes(charName.slice(0, 2)) || charName.includes(d));
    if (partial) return partial;
  }
  return '';
}

export function loadCharImagesFromDisk(side, force = false) {
  const state = appState.charImgState[side];
  if (state.dirty && !force) return;

  const slots = {};
  IMAGE_SLOTS.forEach((sl) => { slots[sl.key] = null; });
  const pool = [];

  const dir = resolveEffectiveImgDir(side);
  const files = dir ? (appState.assets.imageDirs?.[dir] || []) : [];

  const unmatched = [];
  for (const f of files) {
    const stem = f.replace(/\.[^.]+$/, '').toLowerCase();
    const matchedSlot = IMAGE_SLOTS.find((sl) => sl.hints.some((h) => stem === h.toLowerCase()));
    const item = {
      sourceType: 'existing',
      existingFile: f,
      previewUrl: `/images/${encodeURIComponent(dir)}/${encodeURIComponent(f)}?v=${appState.imgCacheBust}`,
      label: f
    };
    if (matchedSlot && !slots[matchedSlot.key]) slots[matchedSlot.key] = item;
    else unmatched.push(item);
  }
  for (const item of unmatched) {
    if (!slots.normal) slots.normal = item;
    else pool.push(item);
  }

  state.dirty = false;
  state.slots = slots;
  state.pool = pool;
  renderCharImageArea(side);
}

export function renderCharImageArea(side) {
  const s = side.toLowerCase();
  const state = appState.charImgState[side];
  const grid = $(`${s}-slot-grid`);
  const poolEl = $(`${s}-pool-wrap`);
  const saveBtn = $(`${s}-img-save`);
  const sel = appState.selectedSlotRef;

  saveBtn.classList.toggle('dirty-btn', state.dirty);
  saveBtn.textContent = state.dirty ? '💾 立ち絵保存 (未保存)' : '💾 立ち絵保存';

  grid.innerHTML = IMAGE_SLOTS.map((sl) => {
    const item = state.slots[sl.key];
    const isSel = sel && sel.side === side && sel.type === 'slot' && sel.key === sl.key;
    return `
      <div class="emo-slot ${isSel ? 'selected' : ''}" data-side="${side}" data-type="slot" data-key="${sl.key}"
           ${item ? `draggable="true" data-hover-url="${escapeHtml(item.previewUrl)}" data-hover-cap="【${sl.label}】${escapeHtml(item.label)}"` : 'draggable="false"'}>
        <div class="emo-slot-thumb">
          ${item ? `<img src="${item.previewUrl}" alt="${sl.label}" draggable="false">` : `<span class="emo-slot-empty">未設定</span>`}
        </div>
        <div class="emo-slot-label">${sl.label}</div>
        ${item ? `<button type="button" class="slot-del" data-del-side="${side}" data-del-key="${sl.key}" title="枠から外して上の一覧へ戻す">×</button>` : ''}
      </div>
    `;
  }).join('');

  poolEl.style.display = 'flex';
  if (state.pool.length > 0) {
    poolEl.classList.remove('empty');
    poolEl.innerHTML =
      `<span style="font-size:10.5px; color:var(--muted); width:100%;">読み込んだ画像一覧（使いたい画像をクリックして下の表情枠をクリック、または枠へドラッグで配置）:</span>` +
      state.pool.map((item, idx) => {
        const isSel = sel && sel.side === side && sel.type === 'pool' && sel.key === idx;
        return `
          <div class="pool-item ${isSel ? 'selected' : ''}" draggable="true" data-side="${side}" data-type="pool" data-key="${idx}"
               data-hover-url="${escapeHtml(item.previewUrl)}" data-hover-cap="【一覧】${escapeHtml(item.label)}">
            <img src="${item.previewUrl}" alt="" draggable="false">
            <button type="button" class="pool-del" data-pool-del-side="${side}" data-pool-del-idx="${idx}" title="一覧から消す">×</button>
          </div>
        `;
      }).join('');
  } else {
    poolEl.classList.add('empty');
    poolEl.innerHTML =
      `<span style="font-size:10.5px; color:var(--muted); width:100%;">読み込んだ画像一覧（まだ枠に入っていない画像や、枠から外した画像がここに並びます）</span>`;
  }
}

function swapOrMoveImage(side, fromRef, toRef) {
  if (!fromRef || !toRef) return;
  if (fromRef.type === toRef.type && fromRef.key === toRef.key) return;

  const state = appState.charImgState[side];

  if (toRef.type === 'pool-area') {
    if (fromRef.type === 'slot') {
      const item = state.slots[fromRef.key];
      if (!item) return;
      state.slots[fromRef.key] = null;
      state.pool.push(item);
      state.dirty = true;
    }
    appState.selectedSlotRef = null;
    renderCharImageArea(side);
    return;
  }

  const getVal = (ref) => (ref.type === 'slot' ? state.slots[ref.key] : state.pool[ref.key]);
  const setVal = (ref, val) => {
    if (ref.type === 'slot') state.slots[ref.key] = val;
    else state.pool[ref.key] = val;
  };

  const fromVal = getVal(fromRef);
  const toVal = getVal(toRef);
  if (!fromVal && !toVal) {
    appState.selectedSlotRef = null;
    renderCharImageArea(side);
    return;
  }

  setVal(fromRef, toVal || null);
  setVal(toRef, fromVal || null);
  state.pool = state.pool.filter(Boolean);
  state.dirty = true;
  appState.selectedSlotRef = null;
  renderCharImageArea(side);
}

function handleBulkImageFiles(side, fileList) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;

  const state = appState.charImgState[side];
  Promise.all(files.map((file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      resolve({
        sourceType: 'upload',
        dataBase64: base64,
        origName: file.name,
        previewUrl: dataUrl,
        label: file.name
      });
    };
    reader.readAsDataURL(file);
  }))).then((items) => {
    const leftovers = [];
    for (const item of items) {
      const stem = item.origName.replace(/\.[^.]+$/, '').toLowerCase();
      const matched = IMAGE_SLOTS.find((sl) => sl.hints.some((h) => stem.includes(h.toLowerCase())));
      if (matched && !state.slots[matched.key]) state.slots[matched.key] = item;
      else leftovers.push(item);
    }
    for (const item of leftovers) {
      const emptySlot = IMAGE_SLOTS.find((sl) => !state.slots[sl.key]);
      if (emptySlot) state.slots[emptySlot.key] = item;
      else state.pool.push(item);
    }
    state.dirty = true;
    renderCharImageArea(side);
    $('status-line').textContent = `${items.length}枚の画像を読み込みました。必要ならドラッグ等で入れ替えて「💾 立ち絵保存」を押してください。`;
  });
}

function handleSlotAreaClick(e) {
  const delBtn = e.target.closest('.slot-del');
  if (delBtn) {
    e.stopPropagation();
    const side = delBtn.dataset.delSide;
    const key = delBtn.dataset.delKey;
    const item = appState.charImgState[side].slots[key];
    if (item) appState.charImgState[side].pool.push(item);
    appState.charImgState[side].slots[key] = null;
    appState.charImgState[side].dirty = true;
    appState.selectedSlotRef = null;
    renderCharImageArea(side);
    $('status-line').textContent = '枠から外して上の「読み込んだ画像一覧」へ戻しました。';
    return;
  }

  const poolDelBtn = e.target.closest('.pool-del');
  if (poolDelBtn) {
    e.stopPropagation();
    const side = poolDelBtn.dataset.poolDelSide;
    const idx = Number(poolDelBtn.dataset.poolDelIdx);
    if (!Number.isNaN(idx)) {
      appState.charImgState[side].pool.splice(idx, 1);
      appState.charImgState[side].dirty = true;
      appState.selectedSlotRef = null;
      renderCharImageArea(side);
    }
    return;
  }

  const card = e.target.closest('[data-side][data-type]');
  if (card) {
    const side = card.dataset.side;
    const type = card.dataset.type;
    const key = type === 'pool' ? Number(card.dataset.key) : card.dataset.key;
    const sel = appState.selectedSlotRef;

    if (!sel || sel.side !== side) {
      if (type === 'slot' && !appState.charImgState[side].slots[key]) return;
      appState.selectedSlotRef = { side, type, key };
      renderCharImageArea(side);
      return;
    }
    if (sel.type === type && sel.key === key) {
      appState.selectedSlotRef = null;
      renderCharImageArea(side);
      return;
    }

    swapOrMoveImage(side, sel, { type, key });
    return;
  }

  const poolWrap = e.target.closest('.pool-wrap[data-side]');
  if (poolWrap) {
    const side = poolWrap.dataset.side;
    const sel = appState.selectedSlotRef;
    if (sel && sel.side === side && sel.type === 'slot') {
      swapOrMoveImage(side, sel, { type: 'pool-area' });
    }
  }
}

async function saveCharacterImages(side) {
  const s = side.toLowerCase();
  const state = appState.charImgState[side];
  let dirName = $(`${s}-image-dir`).value.trim();
  if (!dirName) dirName = $(`${s}-name`).value.trim() || `キャラ${side}`;

  const btn = $(`${s}-img-save`);
  btn.disabled = true;
  btn.textContent = '保存中...';

  try {
    const res = await fetch('/api/images/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dirName, slots: state.slots })
    }).then((r) => r.json());

    if (!res.ok) throw new Error(res.error || '立ち絵保存に失敗しました');

    appState.assets.dirNames = res.dirNames || appState.assets.dirNames;
    appState.assets.imageDirs = res.imageDirs || appState.assets.imageDirs;
    appState.imgCacheBust = Date.now();

    const p = getCurPreset();
    if (side === 'A') p.charA.imageDir = res.dirName;
    else p.charB.imageDir = res.dirName;

    const dirItems = (appState.assets.dirNames || []).map((d) => ({ id: d, name: d }));
    $(`${s}-image-dir`).innerHTML = buildSafeOptions(dirItems, res.dirName, '<option value="">(キャラ名で自動)</option>');
    $(`${s}-image-dir`).value = res.dirName;

    collectFormIntoConfig();
    await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(appState.config)
    });

    loadCharImagesFromDisk(side, true);
    $('status-line').textContent = `images/${res.dirName}/ に立ち絵を自動リネーム保存しました！`;
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    renderCharImageArea(side);
  }
}

export function initHoverPreview() {
  const hoverBox = $('img-hover-preview');
  const hoverImg = $('img-hover-img');
  const hoverCap = $('img-hover-cap');

  function moveHoverPreview(e) {
    if (hoverBox.style.display !== 'block') return;
    const pad = 16;
    const bw = hoverBox.offsetWidth || 260;
    const bh = hoverBox.offsetHeight || 300;
    let x = e.clientX + pad;
    let y = e.clientY - bh / 2;
    if (x + bw > window.innerWidth - 10) x = e.clientX - bw - pad;
    if (x < 10) x = 10;
    if (y + bh > window.innerHeight - 10) y = window.innerHeight - bh - 10;
    if (y < 10) y = 10;
    hoverBox.style.left = `${x}px`;
    hoverBox.style.top = `${y}px`;
  }

  document.addEventListener('mouseover', (e) => {
    if (draggingImgRef) { hoverBox.style.display = 'none'; return; }
    const target = e.target.closest('[data-hover-url]');
    if (!target) { hoverBox.style.display = 'none'; return; }
    hoverImg.src = target.dataset.hoverUrl;
    hoverCap.textContent = target.dataset.hoverCap || '';
    hoverBox.style.display = 'block';
    moveHoverPreview(e);
  });
  document.addEventListener('mousemove', moveHoverPreview);
}

export function applyConfigToForm() {
  const cfg = appState.config;
  const p = getCurPreset();
  $('tts-engine').value = cfg.tts.engine || 'openjtalk';
  syncTtsUrlInputFromConfig();
  $('tts-irodori-dir').value = cfg.tts.irodoriDir || '';

  populateVoiceAndAssetSelects();

  ['A', 'B'].forEach((side) => {
    const s = side.toLowerCase();
    const ch = side === 'A' ? p.charA : p.charB;
    $(`${s}-name`).value = ch.name || '';
    $(`${s}-file`).value = ch.file || '';
    $(`${s}-color`).value = ch.color || (side === 'A' ? '#fb7185' : '#38bdf8');
    $(`${s}-image-dir`).value = ch.imageDir || '';
    $(`${s}-speed-oj`).value = ch.speed ?? 1.0;
    $(`${s}-speed-iro`).value = ch.speed ?? 1.0;
    $(`${s}-speed-vv`).value = ch.speed ?? 1.0;
    $(`${s}-prompt`).value = ch.prompt || '';

    $(`${s}-oj-voice`).value = ch.openjtalkVoice || '';
    $(`${s}-oj-tone`).value = ch.openjtalkHalfTone ?? 0;
    $(`${s}-oj-alpha`).value = ch.openjtalkAlpha ?? 0.5;
    $(`${s}-oj-gv`).value = ch.openjtalkGv ?? 0.8;

    $(`${s}-iro-voice`).value = ch.irodoriVoice || 'none';
    $(`${s}-iro-seed`).value = ch.irodoriSeed || '';
    $(`${s}-iro-caption`).value = ch.irodoriCaption || '';

    $(`${s}-vv-speaker`).value = ch.voicevoxSpeaker || '';
    loadCharImagesFromDisk(side, false);
  });

  $('gen-mode').value = p.mode || 'explain';
  $('doc-area').style.display = ($('gen-mode').value === 'radio') ? 'none' : 'flex';
  $('batch-theme').value = p.theme || '';
  $('theme-input').value = p.theme || '';
  $('doc-file').value = p.docFile || '';
  $('rel-pos').value = p.relPosition || '解説役と相棒・聞き手';
  $('rel-mood').value = p.relMood || '友情・相棒（信頼し合う仲）';
  $('rel-note').value = p.relNote || '';

  $('audio-voice-pct').value = cfg.audio?.voicePercent ?? 100;
  $('audio-bgm-pct').value = cfg.audio?.bgmPercent ?? 100;
  updateVolumeLabels();

  if ($('stage-bg-file')) $('stage-bg-file').value = cfg.stage?.bgFile || '';
  if ($('stage-scale-a')) $('stage-scale-a').value = cfg.stage?.scaleA ?? 100;
  if ($('stage-scale-b')) $('stage-scale-b').value = cfg.stage?.scaleB ?? 100;
  if ($('stage-shadow')) $('stage-shadow').checked = cfg.stage?.shadow !== false;
  updateStageScaleLabels();

  if (appState.bgmSelection.source !== 'temp') {
    const m = cfg.audio?.bgmMode || 'random';
    const f = cfg.audio?.bgmFile || '';
    if (m === 'none') {
      appState.bgmSelection = { mode: 'none', source: 'none', file: '', tempFile: '', displayName: 'BGMなし' };
    } else if (m === 'file' && f && (appState.assets.bgms || []).includes(f)) {
      appState.bgmSelection = { mode: 'file', source: 'dir', file: f, tempFile: '', displayName: f };
    } else {
      appState.bgmSelection = { mode: 'random', source: 'random', file: '', tempFile: '', displayName: 'bgm/ フォルダからランダム' };
    }
  }
  uiHooks.syncBgmSelectOptions();

  updateCharColors();
  updateTtsPanelsVisibility();

  $('llm-provider').value = cfg.llm?.provider || 'gemini';
  $('llm-url').value = cfg.llm?.baseUrl || 'http://127.0.0.1:1234/v1';
  $('llm-key').value = cfg.llm?.apiKey || '';
  $('llm-model').value = cfg.llm?.model || 'gemini-4-hydrogen, gemini-3.8-flash, gemini-3.6-flash';
  $('use-emoji').checked = cfg.llm?.useEmoji !== false;
  $('llm-url-wrap').style.display = ($('llm-provider').value === 'gemini') ? 'none' : 'flex';
}

export function renderPresetBar() {
  const cfg = appState.config;
  const bar = $('preset-bar');
  bar.innerHTML = cfg.presets.map((p, idx) =>
    `<button type="button" class="${idx === cfg.activePreset ? 'active' : ''}" data-preset-idx="${idx}">${escapeHtml(p.title || 'ペア' + (idx + 1))}</button>`
  ).join('') +
  `<button type="button" data-preset-action="add">＋ 追加</button>` +
  (cfg.presets.length > 1 ? `<button type="button" data-preset-action="del" title="現在のペアを削除">🗑️</button>` : '');
}

export async function refreshHealthAndAssets() {
  const eng = $('tts-engine').value || appState.config?.tts?.engine || 'openjtalk';
  try {
    const [h, a, r] = await Promise.all([
      fetch(`/api/health?engine=${encodeURIComponent(eng)}`).then((res) => res.json()),
      fetch('/api/assets').then((res) => res.json()),
      fetch('/api/record-status').then((res) => res.json())
    ]);
    appState.assets = a;
    appState.voiceList = h.voices || [];
    const st = $('tts-status');
    st.textContent = h.message || (h.ok ? '接続OK' : '未接続');
    st.className = `pill ${h.ok ? 'ok' : 'ng'}`;
    applyConfigToForm();
    uiHooks.renderEditorList();
    uiHooks.updateRecUi(r);
  } catch {
    $('tts-status').textContent = 'サーバー接続エラー';
    $('tts-status').className = 'pill ng';
  }
}

export function initCharAndConfigEvents() {
  document.addEventListener('dragend', () => {
    draggingImgRef = null;
    document.querySelectorAll('.dragging, .drop-target, .dragover').forEach((el) => {
      el.classList.remove('dragging', 'drop-target', 'dragover');
    });
  });

  $('preset-bar').addEventListener('click', (e) => {
    const idxBtn = e.target.closest('[data-preset-idx]');
    if (idxBtn) {
      collectFormIntoConfig();
      appState.config.activePreset = Number(idxBtn.dataset.presetIdx);
      appState.charImgState.A.dirty = false;
      appState.charImgState.B.dirty = false;
      appState.selectedSlotRef = null;
      renderPresetBar();
      applyConfigToForm();
      uiHooks.renderEditorList();
      return;
    }
    const actBtn = e.target.closest('[data-preset-action]');
    if (!actBtn) return;
    const act = actBtn.dataset.presetAction;
    if (act === 'add') {
      collectFormIntoConfig();
      const cur = getCurPreset();
      appState.config.presets.push(JSON.parse(JSON.stringify({ ...cur, title: `ペア${appState.config.presets.length + 1}` })));
      appState.config.activePreset = appState.config.presets.length - 1;
      appState.charImgState.A.dirty = false;
      appState.charImgState.B.dirty = false;
      renderPresetBar();
      applyConfigToForm();
    } else if (act === 'del' && appState.config.presets.length > 1) {
      if (!confirm('現在選択中のペアを削除しますか？')) return;
      appState.config.presets.splice(appState.config.activePreset, 1);
      appState.config.activePreset = Math.max(0, appState.config.activePreset - 1);
      appState.charImgState.A.dirty = false;
      appState.charImgState.B.dirty = false;
      renderPresetBar();
      applyConfigToForm();
    }
  });

  ['A', 'B'].forEach((side) => {
    const s = side.toLowerCase();
    const sec = $(`img-sec-${s}`);
    $(`${s}-img-upload`).addEventListener('change', (e) => {
      handleBulkImageFiles(side, e.target.files);
      e.target.value = '';
    });
    $(`${s}-img-save`).addEventListener('click', () => saveCharacterImages(side));
    $(`${s}-image-dir`).addEventListener('change', () => loadCharImagesFromDisk(side, true));
    sec.addEventListener('click', handleSlotAreaClick);

    sec.addEventListener('dragstart', (e) => {
      const itemEl = e.target.closest('[data-side][data-type]');
      if (!itemEl || itemEl.getAttribute('draggable') !== 'true') {
        e.preventDefault();
        return;
      }
      const elSide = itemEl.dataset.side;
      const type = itemEl.dataset.type;
      const key = type === 'pool' ? Number(itemEl.dataset.key) : itemEl.dataset.key;
      if (type === 'slot' && !appState.charImgState[elSide].slots[key]) {
        e.preventDefault();
        return;
      }
      draggingImgRef = { side: elSide, type, key };
      itemEl.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', `${elSide}:${type}:${key}`); } catch {}
      }
      const hoverBox = $('img-hover-preview');
      if (hoverBox) hoverBox.style.display = 'none';
    });

    sec.addEventListener('dragover', (e) => {
      if (isExternalFileDrag(e)) {
        e.preventDefault();
        sec.classList.add('dragover');
        return;
      }
      if (!draggingImgRef || draggingImgRef.side !== side) return;

      sec.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
      const targetSlot = e.target.closest('.emo-slot[data-side]');
      if (targetSlot && targetSlot.dataset.side === side) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (!(draggingImgRef.type === 'slot' && draggingImgRef.key === targetSlot.dataset.key)) {
          targetSlot.classList.add('drop-target');
        }
        return;
      }
      const targetPool = e.target.closest('.pool-wrap[data-side]');
      if (targetPool && targetPool.dataset.side === side && draggingImgRef.type === 'slot') {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        targetPool.classList.add('drop-target');
      }
    });

    sec.addEventListener('dragleave', (e) => {
      if (!sec.contains(e.relatedTarget)) {
        sec.classList.remove('dragover');
        sec.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
      }
    });

    sec.addEventListener('drop', (e) => {
      e.preventDefault();
      sec.classList.remove('dragover');
      sec.querySelectorAll('.dragging, .drop-target').forEach((el) => el.classList.remove('dragging', 'drop-target'));

      if (isExternalFileDrag(e)) {
        handleBulkImageFiles(side, e.dataTransfer?.files);
        return;
      }

      if (draggingImgRef && draggingImgRef.side === side) {
        const fromRef = draggingImgRef;
        draggingImgRef = null;
        const targetSlot = e.target.closest('.emo-slot[data-side]');
        if (targetSlot && targetSlot.dataset.side === side) {
          swapOrMoveImage(side, fromRef, { type: 'slot', key: targetSlot.dataset.key });
          return;
        }
        const targetPool = e.target.closest('.pool-wrap[data-side]');
        if (targetPool && targetPool.dataset.side === side && fromRef.type === 'slot') {
          swapOrMoveImage(side, fromRef, { type: 'pool-area' });
          return;
        }
      }
      draggingImgRef = null;
    });
  });

  $('tts-engine').addEventListener('change', () => {
    appState.config.tts.engine = $('tts-engine').value;
    syncTtsUrlInputFromConfig();
    updateTtsPanelsVisibility();
    refreshHealthAndAssets();
  });
  $('gen-mode').addEventListener('change', (e) => {
    $('doc-area').style.display = e.target.value === 'radio' ? 'none' : 'flex';
  });
  $('a-iro-voice').addEventListener('change', updateTtsPanelsVisibility);
  $('b-iro-voice').addEventListener('change', updateTtsPanelsVisibility);
  $('a-color').addEventListener('input', updateCharColors);
  $('b-color').addEventListener('input', updateCharColors);
  $('audio-voice-pct').addEventListener('input', updateVolumeLabels);
  $('audio-bgm-pct').addEventListener('input', updateVolumeLabels);
  $('stage-scale-a')?.addEventListener('input', updateStageScaleLabels);
  $('stage-scale-b')?.addEventListener('input', updateStageScaleLabels);
  $('llm-provider').addEventListener('change', (e) => {
    $('llm-url-wrap').style.display = e.target.value === 'gemini' ? 'none' : 'flex';
  });

  $('bg-upload-input')?.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('ファイル読込失敗'));
        reader.readAsDataURL(f);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      const r = await fetch('/api/backgrounds/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: f.name, dataBase64: base64 })
      }).then((res) => res.json());
      if (!r.ok) throw new Error(r.error || '背景保存に失敗しました');
      appState.assets.backgrounds = r.backgrounds || [];
      const bgItems = appState.assets.backgrounds.map((b) => ({ id: b, name: b }));
      $('stage-bg-file').innerHTML = buildSafeOptions(bgItems, r.filename, '<option value="">ダークスタジオ(標準)</option>');
      $('stage-bg-file').value = r.filename;
      uiHooks.renderEditorList();
      $('status-line').textContent = `backgrounds/${r.filename} を追加して選択しました！`;
    } catch (err) {
      alert(err.message);
    }
    e.target.value = '';
  });

  $('char-upload-input').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await fetch('/api/chars', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: f.name, content: await f.text() })
    }).then((res) => res.json());
    appState.assets.chars = r.chars || [];
    populateVoiceAndAssetSelects();
    $('status-line').textContent = `chars/${r.filename} を追加しました。`;
    e.target.value = '';
  });

  $('doc-upload-input').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await fetch('/api/docs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: f.name, content: await f.text() })
    }).then((res) => res.json());
    appState.assets.docs = r.docs || [];
    populateVoiceAndAssetSelects();
    $('doc-file').value = r.filename;
    $('status-line').textContent = `docs/${r.filename} を追加しました。`;
    e.target.value = '';
  });

  $('btn-refresh').addEventListener('click', refreshHealthAndAssets);
  $('btn-save-config').addEventListener('click', async () => {
    collectFormIntoConfig();
    renderPresetBar();
    await fetch('/api/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(appState.config)
    });
    $('status-line').textContent = '設定を config.json に保存しました。';
  });
}