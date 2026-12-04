import {
  $,
  EMOJI_OPTS,
  EMOJI_LABELS,
  appState,
  escapeHtml,
  stripEmojis,
  extractEmoji,
  replaceTailEmoji,
  isLightBgColor,
  getCurPreset,
  collectFormIntoConfig,
  fetchTtsUrl
} from './state.js';

const RADIO_HINTS = {
  1: ['導入から雑談、自然な締めまで1パートで完結させてください。'],
  3: ['【パート1/3：導入】', '【パート2/3：深掘り＆脱線】', '【パート3/3：まとめ】'],
  5: ['【パート1/5：導入】', '【パート2/5：展開】', '【パート3/5：脱線】', '【パート4/5：近い雑談】', '【パート5/5：締め】']
};
const EXPLAIN_HINTS = {
  1: ['【解説1/1：完結】挨拶と概要 → 機能や手順の要点 → まとめまで分かりやすく説明してください。'],
  3: ['【解説1/3：導入と概要】', '【解説2/3：手順・ポイント】', '【解説3/3：まとめ】'],
  5: ['【解説1/5：導入】', '【解説2/5：特徴】', '【解説3/5：使い方】', '【解説4/5：応用・Q&A】', '【解説5/5：まとめ】']
};

let genAborted = false;
let genAbortController = null;
function setGenStatus(msg) {
  if ($('status-line')) $('status-line').textContent = msg;
  if ($('gen-status-line')) $('gen-status-line').textContent = msg;
}

export function linesToPlainText(lines) {
  const p = getCurPreset();
  return lines.map((l) => {
    const name = l.speaker === 'A' ? p.charA.name : p.charB.name;
    const bgTag = l.bg ? `[BG:${l.bg === '__none__' ? '標準ダーク' : l.bg}] ` : '';
    if (l.display && l.speech && l.display !== l.speech) return `${bgTag}${name}: ${l.display} || ${l.speech}`;
    return `${bgTag}${name}: ${l.speech || l.display}`;
  }).join('\n');
}

export function parsePlainTextToLines(raw) {
  const p = getCurPreset();
  const aName = p.charA.name.trim(), bName = p.charB.name.trim();
  const out = [];
  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;

    let bg = '';
    const bgMatch = line.match(/^\[BG:([^\]]+)\]\s*(.*)$/i);
    if (bgMatch) {
      const tagVal = bgMatch[1].trim();
      bg = (tagVal === '標準ダーク' || tagVal === '__none__') ? '__none__' : tagVal;
      line = bgMatch[2].trim();
      if (!line) continue;
    }

    let speaker = null, body = line;
    const m = line.match(/^([^:：]{1,20})[:：]\s*(.+)$/);
    if (m) {
      const label = m[1].trim();
      body = m[2].trim();
      if (label === aName || label === 'A') speaker = 'A';
      else if (label === bName || label === 'B') speaker = 'B';
      else if (aName && label.includes(aName.slice(0, 2))) speaker = 'A';
      else if (bName && label.includes(bName.slice(0, 2))) speaker = 'B';
    }
    if (!speaker) speaker = out.length % 2 === 0 ? 'A' : 'B';
    if (body.includes('||')) {
      const pts = body.split('||');
      out.push({ speaker, display: stripEmojis(pts[0]), speech: pts.slice(1).join('||').trim(), bg });
    } else {
      out.push({ speaker, display: stripEmojis(body), speech: body, bg });
    }
  }
  return out;
}

export function getCurrentLines() {
  return appState.editorViewMode === 'text'
    ? parsePlainTextToLines($('batch-script').value)
    : appState.editorLines;
}

export function renderEditorList() {
  const p = getCurPreset();
  const wrap = $('editor-list-wrap');
  const lines = appState.editorLines;
  const bgList = appState.assets?.backgrounds || [];

  if (!lines.length) {
    wrap.innerHTML = '<div style="text-align:center;color:var(--muted);padding:20px;font-size:12px;">セリフがありません。「＋ セリフ追加」または「🤖 AIで台本生成」で追加できます。</div>';
    return;
  }
  wrap.innerHTML = lines.map((l, idx) => {
    const isA = l.speaker === 'A';
    const spCol = isA ? (p.charA.color || '#fb7185') : (p.charB.color || '#38bdf8');
    const spTxtCol = isLightBgColor(spCol) ? '#070b14' : '#ffffff';
    const spName = isA ? p.charA.name : p.charB.name;
    const curEmoji = extractEmoji(l.speech);
    const emoOptions = EMOJI_OPTS.map((em) =>
      `<option value="${em}" ${curEmoji === em ? 'selected' : ''}>${EMOJI_LABELS[em]}</option>`
    ).join('');

    const curBg = l.bg || '';
    const bgOptions = [
      `<option value="" ${curBg === '' ? 'selected' : ''}>🖼️ 背景: そのまま</option>`,
      `<option value="__none__" ${curBg === '__none__' ? 'selected' : ''}>🖼️ 背景: 標準ダーク</option>`,
      ...bgList.map((b) => `<option value="${escapeHtml(b)}" ${curBg === b ? 'selected' : ''}>🖼️ ${escapeHtml(b)}</option>`),
      ...(curBg && curBg !== '__none__' && !bgList.includes(curBg)
        ? [`<option value="${escapeHtml(curBg)}" selected>🖼️ ${escapeHtml(curBg)} (保存値)</option>`]
        : [])
    ].join('');

    return `
      <div class="line-card" data-idx="${idx}" style="border-left:3px solid ${escapeHtml(spCol)};">
        <div class="line-top">
          <button type="button" class="sp-btn" data-act="toggle-sp" style="background:${escapeHtml(spCol)}; color:${spTxtCol};">${escapeHtml(spName)}</button>
          <select data-act="emo" style="width:auto; padding:3px 6px; font-size:11.5px;">${emoOptions}</select>
          <select class="bg-line-sel" data-act="bg" title="このセリフから背景を切り替えます">${bgOptions}</select>
          <div style="margin-left:auto; display:flex; gap:4px;">
            <button type="button" class="mini-btn" data-act="speak" title="この1行だけ試聴">🔊 試聴</button>
            <button type="button" class="mini-btn" data-act="up">▲</button>
            <button type="button" class="mini-btn" data-act="down">▼</button>
            <button type="button" class="mini-btn" data-act="del">×</button>
          </div>
        </div>
        <input type="text" data-act="disp" value="${escapeHtml(l.display)}" placeholder="字幕用（[漢字/ルビ]タグ使えます）">
        <input type="text" class="speech-sub" data-act="speech" value="${escapeHtml(l.speech)}" placeholder="読み上げ用（空欄なら字幕と同じ文字を読みます）">
      </div>
    `;
  }).join('');
}

function switchEditorView(mode) {
  if (mode === appState.editorViewMode) return;
  if (mode === 'text') {
    $('batch-script').value = linesToPlainText(appState.editorLines);
    $('editor-list-wrap').style.display = 'none';
    $('editor-text-wrap').style.display = 'block';
  } else {
    appState.editorLines = parsePlainTextToLines($('batch-script').value);
    renderEditorList();
    $('editor-list-wrap').style.display = 'flex';
    $('editor-text-wrap').style.display = 'none';
  }
  appState.editorViewMode = mode;
  $('btn-view-list').classList.toggle('active', mode === 'list');
  $('btn-view-text').classList.toggle('active', mode === 'text');
}

export function initScriptEditorEvents() {
  const listWrap = $('editor-list-wrap');

  listWrap.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const card = btn.closest('.line-card');
    if (!card) return;
    const idx = Number(card.dataset.idx);
    const act = btn.dataset.act;
    const lines = appState.editorLines;

    if (act === 'toggle-sp') {
      lines[idx].speaker = lines[idx].speaker === 'A' ? 'B' : 'A';
      renderEditorList();
    } else if (act === 'up' && idx > 0) {
      [lines[idx - 1], lines[idx]] = [lines[idx], lines[idx - 1]];
      renderEditorList();
    } else if (act === 'down' && idx < lines.length - 1) {
      [lines[idx + 1], lines[idx]] = [lines[idx], lines[idx + 1]];
      renderEditorList();
    } else if (act === 'del') {
      lines.splice(idx, 1);
      renderEditorList();
    } else if (act === 'speak') {
      const l = lines[idx];
      if (!l) return;
      try {
        const url = await fetchTtsUrl(l.speaker, l.speech || l.display);
        const a = new Audio(url);
        a.onended = () => URL.revokeObjectURL(url);
        await a.play();
      } catch (err) { $('status-line').textContent = '試聴エラー: ' + err.message; }
    }
  });

  listWrap.addEventListener('change', (e) => {
    const emoSel = e.target.closest('select[data-act="emo"]');
    if (emoSel) {
      const idx = Number(emoSel.closest('.line-card').dataset.idx);
      const l = appState.editorLines[idx];
      l.speech = replaceTailEmoji(l.speech || l.display, emoSel.value);
      return;
    }
    const bgSel = e.target.closest('select[data-act="bg"]');
    if (bgSel) {
      const idx = Number(bgSel.closest('.line-card').dataset.idx);
      appState.editorLines[idx].bg = bgSel.value;
    }
  });

  listWrap.addEventListener('input', (e) => {
    const inp = e.target.closest('input[data-act]');
    if (!inp) return;
    const card = inp.closest('.line-card');
    const idx = Number(card.dataset.idx);
    const l = appState.editorLines[idx];

    if (inp.dataset.act === 'disp') {
      const prevDisp = l.display;
      const prevSpBase = stripEmojis(l.speech);
      l.display = inp.value;
      if (!l.speech || prevSpBase === prevDisp) {
        const em = extractEmoji(l.speech);
        l.speech = em ? `${inp.value} ${em}`.trim() : inp.value;
        const spInput = card.querySelector('.speech-sub');
        if (spInput) spInput.value = l.speech;
      }
    } else if (inp.dataset.act === 'speech') {
      l.speech = inp.value;
    }
  });

  $('btn-view-list').addEventListener('click', () => switchEditorView('list'));
  $('btn-view-text').addEventListener('click', () => switchEditorView('text'));

  $('btn-add-line').addEventListener('click', () => {
    if (appState.editorViewMode === 'text') appState.editorLines = parsePlainTextToLines($('batch-script').value);
    const lines = appState.editorLines;
    const nextSp = lines.length && lines[lines.length - 1].speaker === 'A' ? 'B' : 'A';
    lines.push({ speaker: nextSp, display: '', speech: '', bg: '' });
    if (appState.editorViewMode === 'text') $('batch-script').value = linesToPlainText(lines);
    else renderEditorList();
  });

  $('btn-apply-ruby').addEventListener('click', async () => {
    if (appState.editorViewMode === 'text') appState.editorLines = parsePlainTextToLines($('batch-script').value);
    const lines = appState.editorLines;
    const totalAdded = [];
    for (const l of lines) {
      if (!/\[[^[\]\/]+\/[^[\]\/]+\]|<[^<>\/]+\/[^<>\/]+>/.test(l.display + ' ' + l.speech)) continue;
      const em = extractEmoji(l.speech);
      const r = await fetch('/api/dict/parse-ruby', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: l.display })
      }).then((res) => res.json());
      l.display = r.display;
      l.speech = em ? `${r.speech} ${em}`.trim() : r.speech;
      if (Array.isArray(r.addedDict)) totalAdded.push(...r.addedDict);
    }
    if (appState.editorViewMode === 'text') $('batch-script').value = linesToPlainText(lines);
    else renderEditorList();
    $('status-line').textContent = totalAdded.length
      ? `辞書(dict.txt)に ${totalAdded.length}件 追加して整形しました: ` + totalAdded.map((x) => `${x.from}=${x.to}`).join(', ')
      : 'ルビタグの変換が完了しました。';
  });

$('btn-gen-long').addEventListener('click', async () => {
    collectFormIntoConfig();
    const p = getCurPreset();
    const mode = $('gen-mode').value;
    const parts = Number($('batch-len').value) || 1;
    const hints = (mode === 'explain' ? EXPLAIN_HINTS : RADIO_HINTS)[parts] || RADIO_HINTS[5];
    const linesPerPart = (parts === 1) ? 20 : (appState.config.llm.provider === 'gemini' ? 20 : 10);

    genAborted = false;
    $('btn-gen-long').disabled = true;
    $('btn-gen-abort').disabled = false;
    const allLines = [];
    let hist = [];
    try {
      for (let i = 0; i < parts; i++) {
        let partDone = false;
        let waitCycle = 0;

        while (!genAborted && !partDone) {
          setGenStatus(`台本生成中... パート ${i + 1} / ${parts}`);
          $('queue-info').textContent = `パート ${i + 1}/${parts} 生成中...`;
          genAbortController = new AbortController();
          const res = await fetch('/api/generate-dialogue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: genAbortController.signal,
            body: JSON.stringify({
              llm: appState.config.llm, preset: p, mode,
              topic: $('batch-theme').value.trim(), docFile: $('doc-file').value, docText: $('doc-text').value,
              isAutoFromCharMd: (mode === 'radio' && !$('batch-theme').value.trim()),
              history: hist, linesCount: linesPerPart, sectionHint: hints[i]
            })
          });
          genAbortController = null;
          const data = await res.json();

          if (res.ok) {
            for (const l of data.lines) {
              allLines.push({ ...l, bg: '' });
              hist.push({ speakerName: l.speaker === 'A' ? p.charA.name : p.charB.name, text: l.display });
            }
            if (hist.length > 14) hist = hist.slice(-10);
            appState.editorLines = [...allLines];
            if (appState.editorViewMode === 'text') $('batch-script').value = linesToPlainText(appState.editorLines);
            else renderEditorList();
            $('queue-info').textContent = `${allLines.length}セリフ (${data.usedModel || ''})`;
            partDone = true;
            break;
          }

          if (data.retryable && waitCycle < 24) {
            waitCycle++;
            for (let rem = 900; rem > 0; rem--) {
              if (genAborted) break;
              const mm = Math.floor(rem / 60);
              const ss = String(rem % 60).padStart(2, '0');
              setGenStatus(
                `⏳ 全モデルが混雑/制限中です（パート ${i + 1}/${parts}）… あと ${mm}分${ss}秒 待機して自動再リクエストします（${waitCycle}回目）`
              );
              $('queue-info').textContent = `待機 ${mm}:${ss}`;
              await new Promise((r) => setTimeout(r, 1000));
            }
            continue;
          }

          throw new Error(data.error || '生成エラー');
        }

        if (genAborted) {
          setGenStatus(`台本生成を中止しました（${allLines.length}セリフ保持）。`);
          break;
        }
      }
      if (!genAborted) setGenStatus(`台本完成（${allLines.length}セリフ）！手直ししてから収録や保存ができます。`);
    } catch (err) {
      if (err.name === 'AbortError' || genAborted) {
        setGenStatus(`台本生成を中止しました（${allLines.length}セリフ保持）。`);
      } else {
        setGenStatus(`生成エラー: ${err.message}`);
      }
    } finally {
      genAbortController = null;
      $('btn-gen-long').disabled = false;
      $('btn-gen-abort').disabled = true;
    }
  });
  $('btn-gen-abort').addEventListener('click', () => {
    genAborted = true;
    if (genAbortController) genAbortController.abort();
    setGenStatus('中止しています...');
  });

  $('btn-save-scripts-dir').addEventListener('click', async () => {
    collectFormIntoConfig();
    const lines = getCurrentLines();
    if (!lines.length) return alert('台本が空です。');
    const p = getCurPreset();
    const res = await fetch('/api/scripts/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: $('batch-theme').value.trim() || p.title, charA: p.charA, charB: p.charB, lines })
    }).then((r) => r.json());
    if (res.ok) $('status-line').textContent = `scripts\\${res.filename} に保存しました！`;
  });

  $('btn-dl-json').addEventListener('click', () => {
    const lines = getCurrentLines();
    if (!lines.length) return alert('台本が空です。');
    const p = getCurPreset();
    const blob = new Blob([JSON.stringify({
      version: 2, createdAt: new Date().toISOString(),
      title: $('batch-theme').value.trim() || p.title,
      charAName: p.charA.name, charBName: p.charB.name, charA: p.charA, charB: p.charB, lines
    }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `script_${p.title}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  });

  $('script-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const text = await file.text();
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const obj = JSON.parse(text);
        if (Array.isArray(obj.lines)) {
          appState.editorLines = obj.lines.map((l) => ({
            speaker: l.speaker === 'B' ? 'B' : 'A',
            display: l.display || stripEmojis(l.text || l.speech),
            speech: l.speech || l.text || l.display,
            bg: l.bg || ''
          }));
        }
      } else {
        appState.editorLines = parsePlainTextToLines(text);
      }
      if (appState.editorViewMode === 'text') $('batch-script').value = linesToPlainText(appState.editorLines);
      else renderEditorList();
      $('status-line').textContent = `「${file.name}」を読み込みました（${appState.editorLines.length}セリフ）。`;
    } catch (err) { alert('読込失敗: ' + err.message); }
    e.target.value = '';
  });
}