import path from 'node:path';
import readline from 'node:readline/promises';
import {
  SCRIPTS_DIR,
  ensureWorkspaceDirs,
  loadConfig,
  saveConfig,
  saveJson,
  scanWorkspaceAssets,
  sleep
} from './lib/utils.mjs';
import { buildModelList, fetchLocalModels } from './lib/llm.mjs';
import {
  generateFullScript,
  guessSectionIndex,
  parseTopicsMd,
  pickTopicWithoutRepeat
} from './lib/script_gen.mjs';

ensureWorkspaceDirs();

async function chooseLlmConfig(rl, savedLlm) {
  const llm = {
    provider: savedLlm?.provider || 'gemini',
    baseUrl: savedLlm?.baseUrl || 'http://127.0.0.1:1234/v1',
    apiKey: savedLlm?.apiKey || '',
    model: savedLlm?.model || 'gemini-4-hydrogen, gemini-3.8-flash, gemini-3.6-flash',
    useEmoji: savedLlm?.useEmoji !== false
  };

  console.log('\n【AIエンジン選択】');
  console.log(`  現在の設定: ${llm.provider === 'gemini' ? 'Google Gemini API (クラウド)' : `ローカルLLM (${llm.baseUrl})`}`);
  console.log('  [Enter] 現在の設定のまま使う');
  console.log('  [1] Google Gemini API（クラウド）');
  console.log('  [2] ローカルLLM（LM Studio / Ollama 等）');

  const eAns = (await rl.question('選択 (Enter / 1 / 2): ')).trim();
  if (eAns === '1') llm.provider = 'gemini';
  else if (eAns === '2') llm.provider = 'openai';

  if (llm.provider !== 'gemini') {
    const curUrl = llm.baseUrl || 'http://127.0.0.1:1234/v1';
    console.log('\n【ローカルLLM 接続先を選択】');
    console.log(`  [Enter] 現在のURLを使う (${curUrl})`);
    console.log('  [1] LM Studio 標準 (http://127.0.0.1:1234/v1)');
    console.log('  [2] LM Studio 別ポート (http://127.0.0.1:1235/v1)');
    console.log('  [3] Ollama 標準 (http://127.0.0.1:11434/v1)');
    const uAns = (await rl.question('番号またはURL: ')).trim();
    if (uAns === '1') llm.baseUrl = 'http://127.0.0.1:1234/v1';
    else if (uAns === '2') llm.baseUrl = 'http://127.0.0.1:1235/v1';
    else if (uAns === '3') llm.baseUrl = 'http://127.0.0.1:11434/v1';
    else if (uAns.startsWith('http')) llm.baseUrl = uAns;

    console.log(`🔍 ${llm.baseUrl} のモデル一覧を確認中...`);
    const found = await fetchLocalModels(llm.baseUrl);
    if (found.length > 0) {
      found.forEach((m, idx) => console.log(`  [${idx + 1}] ${m}`));
      const mAns = (await rl.question(`モデル番号 (Enter＝1の ${found[0]}): `)).trim();
      const mIdx = mAns ? Math.max(0, Math.min(found.length - 1, Number(mAns) - 1)) : 0;
      llm.model = found[mIdx];
    } else {
      const defModel = (llm.model && !llm.model.includes('gemini')) ? llm.model : 'local-model';
      llm.model = (await rl.question(`モデル名を入力 (Enter＝${defModel}): `)).trim() || defModel;
    }
  }
  return llm;
}

async function waitBreakMinutes(mins) {
  console.log(`\n☕ 制限予防のため ${mins}分間休憩してから次の台本を作ります...`);
  for (let rem = mins; rem > 0; rem--) {
    process.stdout.write(`\r   [${new Date().toLocaleTimeString('ja-JP')}] あと約 ${rem} 分...   `);
    await sleep(60 * 1000);
  }
  console.log('\n🔄 再開します！');
}

async function main() {
  const config = loadConfig();
  const assets = scanWorkspaceAssets();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  try {
    console.log('======================================================');
    console.log('  しゃべかみ 台本メーカー（雑談・解説・カスタム）');
    console.log('======================================================');

    console.log('\n【台本の種類を選択】');
    console.log('  [1] 雑談・キャラ語りラジオ（ネタバレ防止・お題/設定膨らまし）');
    console.log('  [2] 解説・紹介動画（docs/ のマニュアルやメモを分かりやすく説明）');
    console.log('  [3] カスタム（自由指示）');
    const modeAns = (await rl.question('番号を入力 (Enter＝1): ')).trim() || '1';
    const mode = modeAns === '2' ? 'explain' : (modeAns === '3' ? 'custom' : 'radio');

    const llm = await chooseLlmConfig(rl, config.llm);
    if (llm.provider === 'gemini' && !llm.apiKey) {
      console.log('\n❌ Gemini APIキーが未設定です。1_スタジオ起動.bat で設定保存するか、ローカルLLMをお選びください。');
      return;
    }

    const models = llm.provider === 'gemini' ? buildModelList(llm.model) : [llm.model];
    console.log(`\n確定AI: ${llm.provider === 'gemini' ? 'Gemini' : `ローカルLLM (${llm.baseUrl})`} / ${models.join(' -> ')}`);

    console.log('\n【出演ペアを選択】');
    config.presets.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.title} (${p.charA?.name} × ${p.charB?.name})`));
    const pAns = (await rl.question(`番号を入力 (デフォルト ${(config.activePreset || 0) + 1}): `)).trim();
    const pIdx = pAns ? Math.max(0, Math.min(config.presets.length - 1, Number(pAns) - 1)) : (config.activePreset || 0);
    const preset = config.presets[pIdx];

    let topicMode = 'manual';
    let chosenSection = null;
    let manualTopic = '';
    let docFile = '';

    if (mode === 'explain' || mode === 'custom') {
      const docFiles = [...assets.docs, ...assets.chars];
      if (docFiles.length > 0) {
        console.log('\n【解説・参考にする資料ファイル (docs/ または chars/)】');
        console.log('  [0] ファイルは使わずテーマ入力のみ');
        docFiles.forEach((d, i) => console.log(`  [${i + 1}] ${d.filename}`));
        const dAns = (await rl.question('番号を入力 (Enter＝1): ')).trim();
        if (dAns !== '0') {
          const dIdx = dAns ? Math.max(0, Math.min(docFiles.length - 1, Number(dAns) - 1)) : 0;
          docFile = docFiles[dIdx].filename;
        }
      }
      manualTopic = (await rl.question('\n動画のテーマ・切り口・補足指示（Enterで資料におまかせ）: ')).trim();
    } else {
      const sections = parseTopicsMd();
      if (sections.length > 0) {
        const defSecIdx = guessSectionIndex(sections, preset);
        console.log('\n【話題ソース (topics.md)】');
        sections.forEach((s, i) => console.log(`  [${i + 1}] #${s.title} (${s.items.length}件)${i === defSecIdx ? ' ★おすすめ' : ''}`));
        console.log('  [0] 手入力で自由テーマ / 設定おまかせ');
        const tAns = (await rl.question(`番号を入力 (Enter＝${defSecIdx + 1}): `)).trim();
        if (tAns === '0') {
          manualTopic = (await rl.question('テーマを入力（空Enter＝設定.mdおまかせ）: ')).trim();
        } else {
          const sIdx = tAns ? Math.max(0, Math.min(sections.length - 1, Number(tAns) - 1)) : defSecIdx;
          chosenSection = sections[sIdx];
          topicMode = 'section';
          preset.topicSection = chosenSection.title;
          saveConfig(config);
        }
      } else {
        manualTopic = (await rl.question('\nテーマを入力（空Enter＝設定.mdおまかせ）: ')).trim();
      }
    }

    console.log('\n【長さ】 [1] 短め(約5〜10分/20セリフ)  [2] 中(約15〜20分/60セリフ)  [3] 長め(約30分/100セリフ)');
    const lenAns = (await rl.question('番号を入力 (Enter＝3): ')).trim() || '3';
    const parts = lenAns === '1' ? 1 : (lenAns === '2' ? 3 : 5);

    console.log('\n【作成スタイル（連続制限対策）】');
    console.log('  [1] 指定本数をそのまま連続生成（全モデル429時は15分待って粘る）');
    console.log('  [2] 1本できたら15分休憩してから次を作る（制限予防）');
    console.log('  [3] 登録モデルが全部429で枯渇するまで作り溜めて自動終了');
    const polAns = (await rl.question('番号を入力 (Enter＝1): ')).trim() || '1';

    let totalBooks = 1;
    if (polAns === '3') {
      const maxAns = (await rl.question('上限本数 (Enter＝10本): ')).trim();
      totalBooks = Math.max(1, Math.min(30, Number(maxAns) || 10));
    } else {
      const cntAns = (await rl.question('何本作りますか？ (Enter＝1本): ')).trim();
      totalBooks = Math.max(1, Math.min(20, Number(cntAns) || 1));
    }

    const rateLimitPolicy = polAns === '3' ? 'stop_on_all_429' : 'wait';
    const breakBetweenBooks = (polAns === '2');

    if (mode === 'radio') {
      console.log('\nネタバレ防止のため、台本中身は画面に出さず生成します。');
    }

    let madeCount = 0;
    for (let b = 1; b <= totalBooks; b++) {
      let topicText = manualTopic;
      let isAutoChar = (mode === 'radio' && topicMode === 'manual' && !manualTopic);
      if (mode === 'radio' && topicMode === 'section' && chosenSection) {
        const pick = pickTopicWithoutRepeat(chosenSection);
        topicText = pick.picked;
        console.log(`\n📻 [番組 ${b}/${totalBooks}] ランダムお題を選定しました (残り未消化 ${pick.remaining}件)`);
      } else {
        console.log(`\n📝 [台本 ${b}/${totalBooks}] 生成開始...`);
      }

      const res = await generateFullScript({
        llm,
        preset,
        mode,
        topic: topicText,
        docFile,
        isAutoFromCharMd: isAutoChar,
        parts,
        rateLimitPolicy,
        onProgress: (ev) => {
          if (ev.stage === 'part_start') process.stdout.write(`  ${ev.label} 生成中... `);
          if (ev.stage === 'part_done') console.log(`完了！ [${ev.usedModel}] (${ev.addedCount}セリフ)`);
        }
      });

      if (res.exhausted) {
        console.log(`\n🛑 全モデルが429制限に達したため、ここで綺麗に終了します（これまで ${madeCount}本 保存済）。`);
        break;
      }

      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const safeTitle = String(manualTopic || docFile || preset.title || 'shabekami').replace(/[\\/:*?"<>|]/g, '_').slice(0, 24);
      const fileName = `${stamp}_${safeTitle}_${b}.json`;

      saveJson(path.join(SCRIPTS_DIR, fileName), {
        version: 2,
        createdAt: now.toISOString(),
        mode,
        title: manualTopic || preset.title,
        topic: topicText || '(おまかせ)',
        charAName: preset.charA.name,
        charBName: preset.charB.name,
        charA: preset.charA,
        charB: preset.charB,
        lines: res.lines
      });
      madeCount++;
      console.log(`💾 保存完了: scripts\\${fileName} (合計 ${res.lines.length}セリフ)`);

      if (breakBetweenBooks && b < totalBooks) {
        await waitBreakMinutes(15);
      }
    }

    console.log(`\n✨ 台本生成完了（合計 ${madeCount}本）！次は B_番組を収録する.bat またはスタジオ画面で収録できます。`);
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('\n❌ エラー終了:', err.message);
});