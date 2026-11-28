const STAGES = [
  { key: 'script', label: '1. السكريبت' },
  { key: 'voice', label: '2. الصوت' },
  { key: 'timing', label: '3. التوقيت' },
  { key: 'storyboard', label: '4. الستوري بورد' },
  { key: 'render', label: '5. التصيير' }
];

let projects = [];
let currentProject = null;
let selectedStage = 'script';
let eventSource = null;
let previewTab = 'interactive';
let previewPlaying = false;
let previewRaf = null;
let previewPlayTime = 0;
let previewLastTs = 0;
let previewDuration = 10;

const $ = (id) => document.getElementById(id);

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function connectSSE(projectId) {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  eventSource = new EventSource(`/api/projects/${projectId}/events`);
  eventSource.addEventListener('state', (e) => {
    const data = JSON.parse(e.data);
    if (data.project) {
      currentProject = data.project;
      renderProjectUI();
      syncInteractivePreview();
    }
  });
  eventSource.addEventListener('llm', (e) => {
    const data = JSON.parse(e.data);
    $('llmStreamWrap').classList.remove('hidden');
    $('llmStreamPre').textContent = data.accumulated || '';
    $('llmStreamPre').scrollTop = $('llmStreamPre').scrollHeight;
  });
  eventSource.addEventListener('render-progress', (e) => {
    const data = JSON.parse(e.data);
    $('renderProgressWrap').classList.remove('hidden');
    $('renderProgressPct').textContent = `${data.percent ?? 0}%`;
    $('renderProgressFill').style.width = `${data.percent ?? 0}%`;
    if (data.message) {
      $('renderProgressLabel').textContent = data.message;
    } else if (data.frame) {
      $('renderProgressLabel').textContent = `إطار ${data.frame} / ${data.totalFrames} (${data.fps} fps — متبقي ~${data.etaSec}ث)`;
    }
  });
  eventSource.addEventListener('preview-frame', (e) => {
    const data = JSON.parse(e.data);
    if (data.dataUrl) {
      $('liveFrameImg').src = data.dataUrl;
      if (previewTab === 'interactive' && currentProject?.stages?.render?.status === 'running') {
        setPreviewTab('frame');
      }
    }
  });
}

function setPreviewTab(tab) {
  previewTab = tab;
  $('tabInteractivePreview').classList.toggle('active', tab === 'interactive');
  $('tabLiveFrame').classList.toggle('active', tab === 'frame');
  $('tabFinalVideo').classList.toggle('active', tab === 'video');

  $('previewIframe').classList.toggle('hidden', tab !== 'interactive');
  $('liveFrameImg').classList.toggle('hidden', tab !== 'frame');
  $('finalVideoPlayer').classList.toggle('hidden', tab !== 'video');
  $('scrubberBar').classList.toggle('hidden', tab !== 'interactive');
}

async function syncInteractivePreview() {
  if (!currentProject) return;
  try {
    const payload = await api(`/api/projects/${currentProject.id}/render-payload`);
    previewDuration = payload.durationSec || 10;
    $('timeScrubber').max = String(previewDuration);
    const iframe = $('previewIframe');
    if (iframe.contentWindow && typeof iframe.contentWindow.initProject === 'function') {
      iframe.contentWindow.initProject(payload);
      iframe.contentWindow.drawFrame(previewPlayTime);
    }
  } catch {
    // ignore before storyboard exists
  }
}

function renderApprovals(project) {
  const grid = $('approvalsGrid');
  grid.innerHTML = '';
  for (const st of STAGES) {
    const val = project.approvals?.[st.key] || 'auto';
    const chip = document.createElement('div');
    chip.className = 'approval-chip';
    chip.innerHTML = `<span>${st.label}</span>`;
    const sel = document.createElement('select');
    sel.innerHTML = `<option value="auto">متابعة تلقائية</option><option value="wait">انتظار موافقتي</option>`;
    sel.value = val;
    sel.addEventListener('change', async () => {
      const next = { ...currentProject.approvals, [st.key]: sel.value };
      const res = await api(`/api/projects/${currentProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ approvals: next })
      });
      currentProject = res.project;
    });
    chip.appendChild(sel);
    grid.appendChild(chip);
  }
}

function renderStagesStrip(project) {
  const strip = $('stagesStrip');
  strip.innerHTML = '';
  for (const st of STAGES) {
    const stObj = project.stages[st.key] || { status: 'idle' };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `stage-tab ${selectedStage === st.key ? 'selected' : ''}`;
    btn.innerHTML = `
      <span class="stage-tab-name">${st.label}</span>
      <span class="status-badge status-${stObj.status}">${stObj.status}</span>
    `;
    btn.addEventListener('click', () => {
      selectedStage = st.key;
      renderProjectUI();
    });
    strip.appendChild(btn);
  }
}

function renderProjectUI() {
  const p = currentProject;
  if (!p) return;

  $('projectIdTag').textContent = p.id;
  $('topicInput').value = p.topic || '';

  // Duration pills
  document.querySelectorAll('#durationPills .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.dur) === Number(p.durationSec));
  });

  // Voice source
  document.querySelectorAll('input[name="voiceSource"]').forEach((r) => {
    r.checked = r.value === (p.voiceSource || 'tts');
  });
  $('uploadAudioWrap').classList.toggle('hidden', p.voiceSource !== 'upload');
  $('uploadedFileLabel').textContent = p.uploadedAudioFile
    ? `تم رفع: ${p.uploadedAudioFile}`
    : 'لم يتم رفع ملف بعد';

  const anyRunning = STAGES.some((s) => p.stages[s.key]?.status === 'running');
  $('btnStartPipeline').disabled = anyRunning;
  $('btnCancelPipeline').classList.toggle('hidden', !anyRunning);
  if (!anyRunning) {
    $('llmStreamWrap').classList.add('hidden');
  }

  renderApprovals(p);
  renderStagesStrip(p);

  // Active stage header & controls
  const stMeta = STAGES.find((s) => s.key === selectedStage);
  const stState = p.stages[selectedStage] || { status: 'idle', log: [] };
  $('activeStageTitle').textContent = `${stMeta.label} (${selectedStage})`;
  const badge = $('activeStageBadge');
  badge.textContent = stState.status;
  badge.className = `status-badge status-${stState.status}`;

  $('btnApproveStage').classList.toggle('hidden', stState.status !== 'review');
  $('btnRerunStage').disabled = anyRunning;
  $('btnRerunSingle').disabled = anyRunning;

  const errBanner = $('stageErrorBanner');
  if (stState.status === 'error' && stState.error) {
    errBanner.textContent = `خطأ في المرحلة: ${stState.error}`;
    errBanner.classList.remove('hidden');
  } else {
    errBanner.classList.add('hidden');
  }

  // Show active stage pane
  for (const st of STAGES) {
    $(`pane-${st.key}`).classList.toggle('hidden', st.key !== selectedStage);
  }

  // Pane: script
  $('scriptTitleInput').value = p.script?.title || '';
  $('scriptTextInput').value = p.script?.text || '';
  $('scriptSourcesInput').value = (p.script?.sources || []).join('\n');
  const wc = (p.script?.text || '').trim().split(/\s+/).filter(Boolean).length;
  $('scriptWordCount').textContent = wc ? `(${wc} كلمة)` : '';

  // Pane: voice
  if (p.voice?.audioFile) {
    $('voiceInfoBox').textContent = `المصدر: ${p.voice.source || '—'} | المدة: ${(p.voice.durationSec || 0).toFixed(2)} ثانية | كلمات مرصودة: ${(p.voice.rawWords || []).length}`;
    const vp = $('voicePlayer');
    vp.src = `/api/projects/${p.id}/files/${p.voice.audioFile}?t=${encodeURIComponent(p.updatedAt)}`;
    vp.classList.remove('hidden');
  } else {
    $('voiceInfoBox').textContent = 'لم يتم تجهيز الصوت بعد.';
    $('voicePlayer').classList.add('hidden');
  }

  // Pane: timing
  const words = p.timing?.words || [];
  if (words.length > 0) {
    $('timingSummary').textContent = `إجمالي الكلمات المتزامنة: ${words.length} | الكلمات الضعيفة (Flagged): ${p.timing.weakCount || 0}`;
    $('timingTbody').innerHTML = words
      .map(
        (w) => `<tr class="${w.weak ? 'row-weak' : ''}">
          <td>${w.index}</td>
          <td>${w.word}</td>
          <td class="mono-ltr">${w.start.toFixed(2)}s</td>
          <td class="mono-ltr">${w.end.toFixed(2)}s</td>
          <td class="mono-ltr">${Math.round((w.matchRatio || 0) * 100)}%</td>
          <td>${w.weak ? `⚠ ${w.weakReasons.join(', ')}` : '✓ متطابق'}</td>
        </tr>`
      )
      .join('');
  } else {
    $('timingSummary').textContent = 'لا توجد بيانات توقيت بعد.';
    $('timingTbody').innerHTML = '';
  }

  // Pane: storyboard
  const scenes = p.storyboard?.scenes || [];
  const iconCount = Object.keys(p.storyboard?.icons || {}).length;
  if (scenes.length > 0) {
    $('storyboardSummary').textContent = `عدد المشاهد: ${scenes.length} | الكلمات المميزة: ${(p.storyboard.accents || []).length} | الأيقونات المستخدمة: ${iconCount}`;
    $('scenesCardsGrid').innerHTML = scenes
      .map(
        (s, idx) => `<div class="scene-mini">
          <div class="scene-mini-top"><span>#${idx + 1} ${s.type}</span><span>${s.template}</span></div>
          <div>${s.title || ''}</div>
          <div class="muted-text">كلمة #${s.at} • أيقونة: ${s.icon || '—'}</div>
        </div>`
      )
      .join('');
    $('storyboardJsonInput').value = JSON.stringify(
      { scenes: p.storyboard.scenes, accents: p.storyboard.accents },
      null,
      2
    );
  } else {
    $('storyboardSummary').textContent = 'لم يتم إنشاء الـ Storyboard بعد.';
    $('scenesCardsGrid').innerHTML = '';
    $('storyboardJsonInput').value = '';
  }

  // Pane: render
  if (p.render?.videoFile) {
    $('renderSummary').textContent = `تم التصيير بنجاح: ${p.render.width}×${p.render.height} @ ${p.render.fps}fps (${p.render.durationSec.toFixed(2)} ثانية).`;
    const dl = $('btnDownloadMp4');
    dl.href = `/api/projects/${p.id}/files/${p.render.videoFile}`;
    dl.classList.remove('hidden');

    const vid = $('finalVideoPlayer');
    const targetSrc = `/api/projects/${p.id}/files/${p.render.videoFile}?v=${encodeURIComponent(p.updatedAt)}`;
    if (!vid.src.endsWith(targetSrc)) {
      vid.src = targetSrc;
    }
    if (stState.status === 'done' && previewTab === 'frame') {
      setPreviewTab('video');
    }
  } else {
    $('renderSummary').textContent = 'جاهز للتصيير بدقة 1080×1920 بمعدل 30 إطار/ثانية.';
    $('btnDownloadMp4').classList.add('hidden');
  }

  if (p.render?.previewImage && $('liveFrameImg').src === '') {
    $('liveFrameImg').src = `/api/projects/${p.id}/files/${p.render.previewImage}`;
  }

  // Logs
  const logLines = stState.log || [];
  $('stageLogsPre').textContent = logLines.length ? logLines.join('\n') : 'في انتظار التشغيل...';
  $('stageLogsPre').scrollTop = $('stageLogsPre').scrollHeight;
}

async function refreshProjects(selectId = null) {
  const data = await api('/api/projects');
  projects = data.projects || [];
  if (projects.length === 0) {
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        topic: 'ليه القهوة بتصحينا الصبح؟',
        durationSec: 10,
        voiceSource: 'tts'
      })
    });
    projects = [created.project];
  }

  const sel = $('projectSelect');
  sel.innerHTML = projects
    .map((p) => `<option value="${p.id}">${p.topic || p.id} (${p.durationSec}ث)</option>`)
    .join('');

  const target = selectId || currentProject?.id || projects[0].id;
  sel.value = target;
  const full = await api(`/api/projects/${target}`);
  currentProject = full.project;
  connectSSE(currentProject.id);
  renderProjectUI();
  syncInteractivePreview();
}

async function loadSettingsUI() {
  const s = await api('/api/settings');
  $('vercelBanner').classList.toggle('hidden', !s.isVercel);
  $('setLlmBaseUrl').value = s.llmBaseUrl || '';
  $('setLlmModel').value = s.llmModel || 'auto';
  $('setLlmApiKey').value = s.llmApiKeyMasked || '';
  $('setElBaseUrl').value = s.elevenlabsBaseUrl || '';
  $('setElModelId').value = s.elevenlabsModelId || 'eleven_multilingual_v2';
  $('setElApiKey').value = s.elevenlabsApiKeyMasked || '';
  $('setDgBaseUrl').value = s.deepgramBaseUrl || '';
  $('setDgApiKey').value = s.deepgramApiKeyMasked || '';
  $('setFontFolder').value = s.fontFolder || '';
  $('customFontsInfo').textContent = s.customFonts?.length
    ? `تم العثور على ${s.customFonts.length} ملف خط في المجلد.`
    : 'يستخدم الخط المدمج: IBM Plex Sans Arabic (OFL).';

  const voiceSel = $('setElVoiceSelect');
  if (s.elevenlabsVoiceId) {
    voiceSel.innerHTML = `<option value="${s.elevenlabsVoiceId}">${s.elevenlabsVoiceId}</option>`;
    voiceSel.value = s.elevenlabsVoiceId;
  }
}

// Interactive Preview Scrubber Loop
function stepPreviewPlay(ts) {
  if (!previewPlaying) return;
  if (!previewLastTs) previewLastTs = ts;
  const dt = (ts - previewLastTs) / 1000;
  previewLastTs = ts;
  previewPlayTime += dt;
  if (previewPlayTime > previewDuration) previewPlayTime = 0;

  $('timeScrubber').value = String(previewPlayTime);
  $('timeReadout').textContent = `${previewPlayTime.toFixed(2)}s`;
  const iframe = $('previewIframe');
  if (iframe.contentWindow?.drawFrame) {
    iframe.contentWindow.drawFrame(previewPlayTime);
  }
  previewRaf = requestAnimationFrame(stepPreviewPlay);
}

// Event Bindings
function bindEvents() {
  $('projectSelect').addEventListener('change', async (e) => {
    await refreshProjects(e.target.value);
  });

  $('btnNewProject').addEventListener('click', async () => {
    const topic = prompt('أدخل موضوع الريل العلمي الجديد:', 'ليه بنحس بالتعب بعد الأكل؟');
    if (!topic) return;
    const res = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ topic, durationSec: 10, voiceSource: 'tts' })
    });
    await refreshProjects(res.project.id);
  });

  $('topicInput').addEventListener('change', async () => {
    if (!currentProject) return;
    const res = await api(`/api/projects/${currentProject.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ topic: $('topicInput').value })
    });
    currentProject = res.project;
  });

  document.querySelectorAll('#durationPills .pill-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!currentProject) return;
      const res = await api(`/api/projects/${currentProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ durationSec: Number(btn.dataset.dur) })
      });
      currentProject = res.project;
      renderProjectUI();
    });
  });

  document.querySelectorAll('input[name="voiceSource"]').forEach((r) => {
    r.addEventListener('change', async () => {
      if (!currentProject) return;
      const res = await api(`/api/projects/${currentProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ voiceSource: r.value })
      });
      currentProject = res.project;
      renderProjectUI();
    });
  });

  $('audioFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !currentProject) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const res = await api(`/api/projects/${currentProject.id}/voice/upload`, {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, base64: reader.result })
      });
      currentProject = res.project;
      renderProjectUI();
    };
    reader.readAsDataURL(file);
  });

  $('btnStartPipeline').addEventListener('click', async () => {
    if (!currentProject) return;
    await api(`/api/projects/${currentProject.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ topic: $('topicInput').value })
    });
    $('llmStreamPre').textContent = '';
    await api(`/api/projects/${currentProject.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ stage: 'script' })
    });
  });

  $('btnCancelPipeline').addEventListener('click', async () => {
    if (!currentProject) return;
    await api(`/api/projects/${currentProject.id}/cancel`, { method: 'POST', body: '{}' });
  });

  $('btnApproveStage').addEventListener('click', async () => {
    if (!currentProject) return;
    await api(`/api/projects/${currentProject.id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ stage: selectedStage })
    });
  });

  $('btnRerunStage').addEventListener('click', async () => {
    if (!currentProject) return;
    await api(`/api/projects/${currentProject.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ stage: selectedStage, singleStage: false })
    });
  });

  $('btnRerunSingle').addEventListener('click', async () => {
    if (!currentProject) return;
    await api(`/api/projects/${currentProject.id}/run`, {
      method: 'POST',
      body: JSON.stringify({ stage: selectedStage, singleStage: true })
    });
  });

  $('btnSaveScript').addEventListener('click', async () => {
    if (!currentProject) return;
    const sources = $('scriptSourcesInput').value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await api(`/api/projects/${currentProject.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        script: {
          title: $('scriptTitleInput').value,
          text: $('scriptTextInput').value,
          sources
        }
      })
    });
    currentProject = res.project;
    renderProjectUI();
  });

  $('btnSaveStoryboard').addEventListener('click', async () => {
    if (!currentProject) return;
    try {
      const parsed = JSON.parse($('storyboardJsonInput').value);
      const res = await api(`/api/projects/${currentProject.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ storyboard: parsed })
      });
      currentProject = res.project;
      renderProjectUI();
      syncInteractivePreview();
    } catch (err) {
      alert('JSON غير صالح: ' + err.message);
    }
  });

  // Preview Tabs & Scrubber
  $('tabInteractivePreview').addEventListener('click', () => setPreviewTab('interactive'));
  $('tabLiveFrame').addEventListener('click', () => setPreviewTab('frame'));
  $('tabFinalVideo').addEventListener('click', () => setPreviewTab('video'));

  $('previewIframe').addEventListener('load', () => syncInteractivePreview());

  $('timeScrubber').addEventListener('input', (e) => {
    previewPlayTime = Number(e.target.value);
    $('timeReadout').textContent = `${previewPlayTime.toFixed(2)}s`;
    if ($('previewIframe').contentWindow?.drawFrame) {
      $('previewIframe').contentWindow.drawFrame(previewPlayTime);
    }
  });

  $('btnPlayPreview').addEventListener('click', () => {
    previewPlaying = !previewPlaying;
    $('btnPlayPreview').textContent = previewPlaying ? '⏸ إيقاف' : '▶ تشغيل';
    if (previewPlaying) {
      previewLastTs = 0;
      previewRaf = requestAnimationFrame(stepPreviewPlay);
    } else if (previewRaf) {
      cancelAnimationFrame(previewRaf);
    }
  });

  // Settings Modal
  $('btnOpenSettings').addEventListener('click', async () => {
    await loadSettingsUI();
    $('settingsSaveMsg').textContent = '';
    $('settingsModal').classList.remove('hidden');
  });
  $('btnCloseSettings').addEventListener('click', () => {
    $('settingsModal').classList.add('hidden');
  });

  $('btnSaveSettings').addEventListener('click', async () => {
    try {
      const updated = await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          llmBaseUrl: $('setLlmBaseUrl').value,
          llmModel: $('setLlmModel').value,
          llmApiKey: $('setLlmApiKey').value,
          elevenlabsBaseUrl: $('setElBaseUrl').value,
          elevenlabsModelId: $('setElModelId').value,
          elevenlabsApiKey: $('setElApiKey').value,
          elevenlabsVoiceId: $('setElVoiceSelect').value,
          deepgramBaseUrl: $('setDgBaseUrl').value,
          deepgramApiKey: $('setDgApiKey').value,
          fontFolder: $('setFontFolder').value
        })
      });
      $('settingsSaveMsg').textContent = '✓ تم الحفظ';
      $('setLlmApiKey').value = updated.llmApiKeyMasked || '';
      $('setElApiKey').value = updated.elevenlabsApiKeyMasked || '';
      $('setDgApiKey').value = updated.deepgramApiKeyMasked || '';
      await loadSettingsUI();
    } catch (err) {
      $('settingsSaveMsg').textContent = 'خطأ: ' + err.message;
    }
  });

  $('btnLoadVoices').addEventListener('click', async () => {
    try {
      // Save key first if user just typed it
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          elevenlabsBaseUrl: $('setElBaseUrl').value,
          elevenlabsApiKey: $('setElApiKey').value
        })
      });
      const data = await api('/api/voices');
      const sel = $('setElVoiceSelect');
      sel.innerHTML = (data.voices || [])
        .map((v) => {
          const isFree = v.category === 'premade' || v.category === 'default';
          const tag = isFree ? '✓ متاح مجاناً' : '★ باقة مدفوعة';
          return `<option value="${v.voice_id}">${v.name} (${tag})</option>`;
        })
        .join('');
      $('settingsSaveMsg').textContent = `✓ تم تحميل ${data.voices.length} صوت`;
    } catch (err) {
      $('settingsSaveMsg').textContent = 'خطأ: ' + err.message;
    }
  });
}

(async () => {
  bindEvents();
  await loadSettingsUI();
  await refreshProjects();
})();
