import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import {
  REC_DIR,
  ensureWorkspaceDirs,
  formatTime,
  loadConfig,
  loadJson,
  scanWorkspaceAssets
} from './lib/utils.mjs';
import { convertTimelineToMp4, detectNvencAvailable } from './lib/video_maker.mjs';
import { hasFfmpeg } from './lib/audio_bake.mjs';

ensureWorkspaceDirs();

async function main() {
  const config = loadConfig();

  // スタジオ画面からバックグラウンド起動された場合
  if (process.env.SHABEKAMI_VIDEO_JOB) {
    const job = JSON.parse(process.env.SHABEKAMI_VIDEO_JOB);
    if (!hasFfmpeg()) throw new Error('ffmpeg が見つかりません。');
    convertTimelineToMp4({
      timelineFile: job.timelineFile,
      bgFile: job.bgFile,
      scaleA: job.scaleA,
      scaleB: job.scaleB,
      shadow: job.shadow,
      config
    });
    return;
  }

  console.log('======================================================');
  console.log('  しゃべかみ ゆっくり風 MP4動画書き出し');
  console.log('======================================================');

  if (!hasFfmpeg()) {
    console.log('❌ ffmpeg が見つかりません。PATHを確認してください。');
    return;
  }

  const useNvenc = detectNvencAvailable();
  console.log(`高速化エンジン: ${useNvenc ? 'NVIDIA NVENC 対応 (爆速モード)' : 'CPU モード (libx264)'}`);

  const assets = scanWorkspaceAssets();
  const timelines = fs.readdirSync(REC_DIR).filter((f) => /\.timeline\.json$/i.test(f)).sort().reverse();

  if (!timelines.length) {
    console.log('\n📭 recordings\\ にタイムライン付き番組 (.timeline.json) がありません。');
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\n【動画にする番組を選択】');
    timelines.forEach((f, idx) => {
      const tl = loadJson(path.join(REC_DIR, f), {});
      const base = f.replace(/\.timeline\.json$/i, '');
      const hasMp4 = fs.existsSync(path.join(REC_DIR, `${base}.mp4`));
      const dur = tl.durationSec ? ` (${formatTime(tl.durationSec)})` : '';
      console.log(`  [${idx + 1}] ${tl.title || base}${dur} ${hasMp4 ? '[動画済]' : '[未変換]'} - ${f}`);
    });
    console.log('  [A] まだ動画にしていない番組をすべて一括変換');

    const ans = (await rl.question('\n番号または A を入力 (Enter＝1の最新番組): ')).trim();

    let bgFile;
    if (assets.backgrounds.length > 0) {
      console.log('\n【初期背景画像を選択 (backgrounds/)】');
      console.log('  [Enter] 番組の保存設定（未設定なら標準ダーク）を使う');
      console.log('  [0] 背景画像なし（ダークスタジオ）');
      assets.backgrounds.forEach((b, idx) => console.log(`  [${idx + 1}] ${b}`));
      const bgAns = (await rl.question('番号を入力: ')).trim();
      if (bgAns === '0') {
        bgFile = '';
      } else if (bgAns) {
        const bgIdx = Math.max(0, Math.min(assets.backgrounds.length - 1, Number(bgAns) - 1));
        bgFile = assets.backgrounds[bgIdx];
      }
    }

    let targets = [];
    if (ans.toUpperCase() === 'A') {
      targets = timelines.filter((f) => !fs.existsSync(path.join(REC_DIR, `${f.replace(/\.timeline\.json$/i, '')}.mp4`)));
      if (!targets.length) {
        console.log('\n✨ 未変換の番組はありません（すべて動画化済みです）。');
        return;
      }
    } else {
      const idx = ans ? Math.max(0, Math.min(timelines.length - 1, Number(ans) - 1)) : 0;
      targets = [timelines[idx]];
    }

    for (const timelineFile of targets) {
      convertTimelineToMp4({ timelineFile, bgFile, config });
    }
    console.log('\n🎉 すべての動画書き出しが完了しました！');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('\n❌ エラー終了:', err.message);
  process.exitCode = 1;
});