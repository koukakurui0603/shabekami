import { cleanDisplayText, processRubyTags, sleep } from './utils.mjs';

export const DEFAULT_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash'
];

export const RETRY_WAIT_MINUTES = 15;
export const MAX_WAIT_CYCLES = 24;

export function buildModelList(modelStr) {
  const userModels = String(modelStr || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const source = userModels.length > 0 ? userModels : DEFAULT_FALLBACK_MODELS;
  const merged = [];
  for (const m of source) {
    if (!merged.includes(m)) merged.push(m);
  }
  return merged;
}

export async function fetchLocalModels(baseUrl) {
  try {
    const url = `${String(baseUrl || '').replace(/\/$/, '')}/models`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.data) ? data.data : [];
    return list.map((m) => m.id).filter(Boolean);
  } catch {
    return [];
  }
}

export function normalizeLineObj(x, autoAddDict = true) {
  if (!x) return null;
  const sp = String(x.speaker || '').trim().toUpperCase();
  if (sp !== 'A' && sp !== 'B') return null;

  const rawSpeech = String(x.speech ?? x.text ?? '').trim();
  const rawDisplay = String(x.display ?? x.text ?? rawSpeech).trim();
  if (!rawSpeech && !rawDisplay) return null;

  const dProc = processRubyTags(rawDisplay, autoAddDict);
  const sProc = processRubyTags(rawSpeech, autoAddDict);

  const display = cleanDisplayText(dProc.display) || cleanDisplayText(sProc.display) || rawSpeech;
  const speech = sProc.speech || dProc.speech || display;

  return { speaker: sp, display, speech };
}

export function extractJsonLinesFromRaw(raw, autoAddDict = true) {
  let cleaned = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  const m = cleaned.match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return null;
    const lines = arr.map((x) => normalizeLineObj(x, autoAddDict)).filter(Boolean);
    return lines.length ? lines : null;
  } catch {
    return null;
  }
}

async function waitWithCountdown(minutes, cycleIdx, logFn) {
  logFn(`\n⏳ 全モデルが429/503等のため、${minutes}分間待機して再開します (待機 ${cycleIdx}/${MAX_WAIT_CYCLES}回目)`);
  for (let rem = minutes; rem > 0; rem--) {
    if (process.stdout?.isTTY) {
      process.stdout.write(`\r   [${new Date().toLocaleTimeString('ja-JP')}] 待機中... あと約 ${rem} 分   `);
    }
    await sleep(60 * 1000);
  }
  logFn('\n🔄 待機完了！ モデルの試行を再開します。');
}

export async function generateDialoguePart({
  llm,
  models,
  systemPrompt,
  userPrompt,
  rateLimitPolicy = 'fail_fast', // 'wait' | 'stop_on_all_429' | 'fail_fast'
  autoAddDict = true,
  logFn = console.log
}) {
  if (llm.provider !== 'gemini') {
    const endpoint = `${(llm.baseUrl || 'http://127.0.0.1:1234/v1').replace(/\/$/, '')}/chat/completions`;
    const headers = { 'Content-Type': 'application/json' };
    if (llm.apiKey) headers['Authorization'] = `Bearer ${llm.apiKey}`;
    const localName = llm.model || 'local-model';

    let lastLocalErr = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      logFn(`  🤖 AI生成中 [ローカル: ${localName}] (試行 ${attempt}/3)...`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(600000),
        body: JSON.stringify({
          model: localName,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: attempt === 1 ? 0.85 : 0.65
        })
      });
      if (!res.ok) throw new Error(`ローカルLLMエラー (${res.status}): ${await res.text()}`);
      const data = await res.json();
      const lines = extractJsonLinesFromRaw(data.choices?.[0]?.message?.content || '', autoAddDict);
      if (lines) {
        logFn(`  ✅ AI生成成功 [ローカル: ${localName}] (${lines.length}セリフ)`);
        return { lines, usedModel: localName, exhausted: false };
      }
      lastLocalErr = `JSON抽出失敗 (試行 ${attempt}/3)`;
      logFn(`    ⚠️ ローカルLLMのJSON形式が崩れたため再生成します (${attempt}/3)...`);
    }
    throw new Error(`ローカルLLM: ${lastLocalErr}`);
  }

  if (!llm.apiKey) throw new Error('Gemini APIキーが設定されていません。');
  const tryModels = (Array.isArray(models) && models.length) ? models : buildModelList(llm.model);
  const maxCycles = rateLimitPolicy === 'wait' ? MAX_WAIT_CYCLES : 0;

  let lastErr = '';
  let sawRetryableErr = false;

  for (let cycle = 0; cycle <= maxCycles; cycle++) {
    let saw429Count = 0;
    sawRetryableErr = false;

    for (const mName of tryModels) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          logFn(`  🤖 AI生成中 [${mName}]${attempt > 1 ? ` (再試行${attempt})` : ''}...`);
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mName)}:generateContent?key=${encodeURIComponent(llm.apiKey)}`;
          const gRes = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: { temperature: 0.9 }
            })
          });

          if (gRes.ok) {
            const gData = await gRes.json();
            const raw = gData.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const lines = extractJsonLinesFromRaw(raw, autoAddDict);
            if (!lines) {
              lastErr = `[${mName}] JSON抽出失敗`;
              logFn(`    ⚠️ [${mName}] JSON形式崩れ → 次のモデルへ`);
              break;
            }
            logFn(`  ✅ AI生成成功 [${mName}] (${lines.length}セリフ)`);
            return { lines, usedModel: mName, exhausted: false };
          }

          const errTxt = await gRes.text();
          lastErr = `[${mName}] (${gRes.status}): ${errTxt.slice(0, 140)}`;
          if (errTxt.includes('API_KEY_INVALID') || errTxt.includes('API key not valid')) {
            throw new Error(`APIキーが無効です: ${errTxt.slice(0, 120)}`);
          }
          if (gRes.status === 429) {
            saw429Count++;
            sawRetryableErr = true;
            logFn(`    ⚠️ [${mName}] 429 制限/枯渇 → 次のモデルへ`);
            break;
          }
          if (gRes.status === 503 || gRes.status === 500) {
            sawRetryableErr = true;
            if (attempt === 1) {
              logFn(`    ⏳ [${mName}] ${gRes.status} 混雑中 → 8秒待機`);
              await sleep(8000);
              continue;
            }
            logFn(`    ⚠️ [${mName}] エラー (${gRes.status}) → 次のモデルへ`);
            break;
          }
          logFn(`    ⚠️ [${mName}] エラー (${gRes.status}) → 次のモデルへ`);
          break;
        } catch (netErr) {
          if (String(netErr.message).includes('APIキーが無効')) throw netErr;
          sawRetryableErr = true;
          lastErr = `[${mName}] 通信エラー: ${netErr.message}`;
          if (attempt === 1) {
            logFn(`    ⏳ [${mName}] 通信エラー → 8秒待機`);
            await sleep(8000);
            continue;
          }
          break;
        }
      }
    }

    if (rateLimitPolicy === 'stop_on_all_429' && saw429Count > 0) {
      return { lines: null, usedModel: '', exhausted: true, error: lastErr };
    }
    if (cycle < maxCycles) {
      await waitWithCountdown(RETRY_WAIT_MINUTES, cycle + 1, logFn);
    }
  }

  if (rateLimitPolicy === 'stop_on_all_429') {
    return { lines: null, usedModel: '', exhausted: true, error: lastErr };
  }
  const finalErr = new Error(`全モデル失敗: ${lastErr}`);
  finalErr.retryable = sawRetryableErr;
  throw finalErr;
}