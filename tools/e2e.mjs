import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const MOCK_PORT = 4399;
const APP_PORT = 4311;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;

// Isolate E2E test data/settings so we NEVER overwrite user data/settings.json
process.env.REEL_STUDIO_DATA_DIR = path.resolve('data', 'test-e2e-data');
process.env.PORT = String(APP_PORT);
process.env.FORCE_ENV_APIS = '1';
process.env.LLM_BASE_URL = `${MOCK_URL}/v1`;
process.env.ELEVENLABS_BASE_URL = MOCK_URL;
process.env.DEEPGRAM_BASE_URL = MOCK_URL;

const { handleRequest } = await import('../src/app-handler.mjs');
const { ROOT_DIR, saveSettings } = await import('../src/config.mjs');
const { getFfmpegPath, probeDurationSec } = await import('../src/lib/media.mjs');
const { getProjectDir } = await import('../src/store.mjs');
const { startMockServer } = await import('./mock-apis.mjs');

async function api(p, opts = {}) {
  const res = await fetch(`${APP_URL}${p}`, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${p} -> ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

async function waitForStage(projectId, stage, targets, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { project } = await api(`/api/projects/${projectId}`);
    const st = project.stages[stage]?.status;
    if (targets.includes(st)) return project;
    if (st === 'error') {
      throw new Error(`Stage "${stage}" failed: ${project.stages[stage].error}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for stage "${stage}" to reach ${targets.join('/')}`);
}

async function main() {
  const mockSrv = await startMockServer(MOCK_PORT);
  const appSrv = http.createServer((req, res) => handleRequest(req, res, { serverUrl: APP_URL }));
  await new Promise((r) => appSrv.listen(APP_PORT, '127.0.0.1', r));
  console.log(`[e2e] App listening on ${APP_URL}`);

  try {
    const savedSettings = saveSettings({
      llmBaseUrl: `${MOCK_URL}/v1`,
      llmModel: 'auto',
      llmApiKey: 'sk-test-key-9876',
      elevenlabsBaseUrl: MOCK_URL,
      elevenlabsApiKey: 'el-mock-secret-4321',
      elevenlabsVoiceId: 'mock_adam_ar',
      deepgramBaseUrl: MOCK_URL,
      deepgramApiKey: 'dg-mock-secret-5555'
    });
    assert.equal(savedSettings.llmApiKeyMasked, '••••••••9876');
    assert.equal(savedSettings.elevenlabsApiKeyMasked, '••••••••4321');
    assert.equal(savedSettings.deepgramApiKeyMasked, '••••••••5555');
    console.log('[e2e] ✓ Settings masking verified');

    const voicesRes = await api('/api/voices');
    assert.ok(voicesRes.voices.length >= 2, 'Expected mock ElevenLabs voices');
    console.log(`[e2e] ✓ Loaded ${voicesRes.voices.length} ElevenLabs voices`);

    const { project } = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        topic: 'ليه القهوة بتصحينا الصبح؟',
        durationSec: 10,
        voiceSource: 'tts',
        approvals: {
          script: 'wait',
          voice: 'auto',
          timing: 'auto',
          storyboard: 'auto',
          render: 'auto'
        }
      })
    });
    console.log(`[e2e] ✓ Created 10s project: ${project.id}`);

    await api(`/api/projects/${project.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ stage: 'script' })
    });
    const afterScript = await waitForStage(project.id, 'script', ['review']);
    assert.ok(!afterScript.script.text.includes('<think>'), '<think> must be stripped');
    assert.ok(afterScript.script.text.includes('عارف ليه؟'), 'Script must include «عارف ليه؟»');
    assert.ok(afterScript.script.sources.length >= 1, 'Script must have sources');
    console.log('[e2e] ✓ Script stage reached review, <think> stripped, structure verified');

    await api(`/api/projects/${project.id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ stage: 'script' })
    });

    const finalProj = await waitForStage(project.id, 'render', ['done'], 240000);
    assert.equal(finalProj.stages.voice.status, 'done');
    assert.equal(finalProj.stages.timing.status, 'done');
    assert.equal(finalProj.stages.storyboard.status, 'done');
    assert.equal(finalProj.stages.render.status, 'done');
    assert.equal(finalProj.storyboard.scenes[0].type, 'intro');
    assert.equal(finalProj.storyboard.scenes[0].at, 0);
    assert.ok(Object.keys(finalProj.storyboard.icons).length > 0, 'Project icons subset extracted');
    console.log('[e2e] ✓ All 5 stages completed (script -> voice -> timing -> storyboard -> render)');

    const projDir = getProjectDir(project.id);
    const mp4Path = path.join(projDir, 'output.mp4');
    assert.ok(fs.existsSync(mp4Path), 'output.mp4 must exist');
    const dur = await probeDurationSec(mp4Path);
    assert.ok(dur >= 8 && dur <= 13, `Expected ~10s duration, got ${dur}s`);

    const ffmpeg = await getFfmpegPath();
    const probe = spawnSync(ffmpeg, ['-i', mp4Path], { encoding: 'utf8', windowsHide: true });
    assert.ok(probe.stderr.includes('1080x1920'), 'Video resolution must be 1080x1920');
    assert.ok(probe.stderr.includes('30 fps'), 'Video FPS must be 30');
    assert.ok(probe.stderr.includes('Audio: aac'), 'Audio AAC stream must exist');
    console.log(`[e2e] ✓ Verified output.mp4 (${dur}s, 1080x1920, 30fps, H.264 + AAC) at ${mp4Path}`);

    const sheetDir = path.join(ROOT_DIR, 'data', 'e2e-artifacts');
    fs.mkdirSync(sheetDir, { recursive: true });
    const e2eSheet = path.join(sheetDir, 'e2e_10s_contact.png');
    spawnSync(
      ffmpeg,
      ['-y', '-i', mp4Path, '-vf', "select='not(mod(n\\,25))',scale=360:640,tile=4x3", '-frames:v', '1', e2eSheet],
      { windowsHide: true }
    );
    console.log(`[e2e] ✓ Saved E2E contact sheet to ${e2eSheet}`);

    const voiceMp3 = fs.readFileSync(path.join(projDir, 'voice.mp3'));
    const upProjRes = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        topic: 'اختبار رفع الصوت و Deepgram',
        durationSec: 10,
        voiceSource: 'upload',
        approvals: { script: 'auto', voice: 'auto', timing: 'auto', storyboard: 'wait', render: 'wait' }
      })
    });
    const upId = upProjRes.project.id;
    await api(`/api/projects/${upId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        script: finalProj.script
      })
    });
    await api(`/api/projects/${upId}/voice/upload`, {
      method: 'POST',
      body: JSON.stringify({ filename: 'my_voice.mp3', base64: voiceMp3.toString('base64') })
    });
    await api(`/api/projects/${upId}/run`, {
      method: 'POST',
      body: JSON.stringify({ stage: 'voice' })
    });
    const afterDg = await waitForStage(upId, 'timing', ['done'], 60000);
    assert.equal(afterDg.voice.source, 'deepgram');
    assert.ok(afterDg.timing.words.length > 10, 'Deepgram LCS alignment produced script tokens');
    assert.ok(afterDg.timing.weakCount >= 1, 'Weak words flagged when confidence/match is low');
    console.log(`[e2e] ✓ Verified uploaded audio + Deepgram + LCS weak-word flagging (${afterDg.timing.weakCount} flagged)`);

    fs.copyFileSync(mp4Path, path.join(sheetDir, 'test_reel_10s.mp4'));
    console.log('[e2e] ALL TESTS PASSED!');
  } finally {
    appSrv.close();
    mockSrv.close();
  }
}

main().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
