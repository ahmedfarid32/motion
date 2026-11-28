import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.REEL_STUDIO_DATA_DIR = path.resolve('data', 'test-templates-data');

const { handleRequest } = await import('../src/app-handler.mjs');
const { ROOT_DIR } = await import('../src/config.mjs');
const { extractProjectIcons } = await import('../src/lib/icons.mjs');
const { alignWordsToScript } = await import('../src/lib/lcs.mjs');
const { getFfmpegPath } = await import('../src/lib/media.mjs');
const { runRenderStage } = await import('../src/pipeline/render.mjs');
const { SCENE_TEMPLATES } = await import('../src/pipeline/storyboard.mjs');
const { createProject, getProjectDir, saveProject } = await import('../src/store.mjs');

const PORT = 4312;
const SERVER_URL = `http://127.0.0.1:${PORT}`;

const TEMPLATE_SPECS = {
  body: {
    topic: 'قلب الإنسان وضخ الدم',
    title: 'عضلة لا تتوقف أبداً',
    script: 'قلبك بينبض مية ألف مرة في اليوم. عارف ليه؟ العضلة دي فيها نظام كهرباء ذاتي بينظم كل نبضة بدقة.',
    scene: {
      type: 'concept',
      template: 'body',
      at: 0,
      title: 'ضخ الدم داخل الجسم',
      subtitle: 'Heart Pump',
      organ: 'heart',
      icon: 'heart',
      tone: 'accent'
    },
    accents: [[0, 'accent'], [7, 'accent2'], [13, 'success']]
  },
  zoom: {
    topic: 'الدماغ والـ Neuron',
    title: 'من المخ للخلية العصبية',
    script: 'جوه دماغك شبكة من مليارات الخلايا. عارف ليه؟ كل فكرة هي شرارة كهربائية بتعدي بين Neuron والتاني.',
    scene: {
      type: 'intro',
      template: 'zoom',
      at: 0,
      title: 'رحلة جوه المخ',
      subtitle: 'Brain → Neuron',
      icon: 'brain',
      targetIcon: 'neuron',
      tone: 'accent2'
    },
    accents: [[1, 'accent'], [13, 'accent2']]
  },
  flow: {
    topic: 'المناعة ومقاومة الفيروسات',
    title: 'خط الدفاع المناعي',
    script: 'جسمك بيهزم ملايين الفيروسات يومياً. عارف ليه؟ الخلايا بترصد الـ Virus وتبني Antibodies تحمي الجسم كله.',
    scene: {
      type: 'process',
      template: 'flow',
      at: 0,
      title: 'آلية الدفاع المناعي',
      subtitle: 'Immune Response',
      icon: 'virus',
      tone: 'accent',
      steps: [
        { label: 'رصد Virus', icon: 'virus' },
        { label: 'إنتاج Antibody', icon: 'antibody' },
        { label: 'حماية كاملة', icon: 'shield' }
      ]
    },
    accents: [[4, 'warning'], [9, 'accent'], [11, 'success']]
  },
  cycle: {
    topic: 'الساعة البيولوجية والنوم',
    title: 'دورة النوم اليومية',
    script: 'بتنعس في نفس الوقت كل ليلة. عارف ليه؟ هرمون الـ Melatonin بيدور في دورة منتظمة مع الضوء والظلام.',
    scene: {
      type: 'process',
      template: 'cycle',
      at: 0,
      title: 'Circadian Cycle',
      subtitle: 'Melatonin & Light',
      icon: 'cycle',
      tone: 'accent',
      steps: [
        { label: 'ضوء النهار', icon: 'sun' },
        { label: 'انخفاض Melatonin', icon: 'clock' },
        { label: 'ظلام الليل', icon: 'moon' },
        { label: 'نوم عميق', icon: 'sleep' }
      ]
    },
    accents: [[9, 'accent2'], [14, 'success']]
  },
  timeline: {
    topic: 'تأثير التوتر على الجسم',
    title: 'ماذا يحدث وقت التوتر؟',
    script: 'في ثواني قلبك بيدق أسرع وقت الخطر. عارف ليه؟ إشارة من المخ بتفرز Adrenaline و Cortisol فوراً.',
    scene: {
      type: 'process',
      template: 'timeline',
      at: 0,
      title: 'استجابة التوتر السريعة',
      subtitle: 'Fight or Flight',
      icon: 'clock',
      tone: 'warning',
      steps: [
        { label: 'تنبيه المخ الفوري', icon: 'brain' },
        { label: 'إفراز Adrenaline', icon: 'lightning' },
        { label: 'طاقة عضلية مضاعفة', icon: 'pulse' }
      ]
    },
    accents: [[1, 'warning'], [12, 'accent'], [14, 'accent2']]
  },
  chart: {
    topic: 'نمو الذاكرة أثناء النوم',
    title: 'كيف تثبت المعلومات؟',
    script: 'المذاكرة قبل النوم بتثبت أكتر بكتير. عارف ليه؟ المخ بيعيد ترتيب البيانات ويرفع كفاءة التذكر بنسبة كبيرة.',
    scene: {
      type: 'stat',
      template: 'chart',
      at: 0,
      title: 'تحسن استرجاع الذاكرة',
      subtitle: 'Memory Consolidation',
      icon: 'chart',
      tone: 'success',
      points: [22, 45, 71, 94]
    },
    accents: [[2, 'accent'], [14, 'success']]
  },
  layers: {
    topic: 'الـ DNA داخل الخلية',
    title: 'طبقات الشفرة الوراثية',
    script: 'معلومة واحدة جوه جسمك بتحكي تاريخك كله. عارف ليه؟ الـ DNA ملفوف في طبقات دقيقة جوه نواة كل Cell.',
    scene: {
      type: 'concept',
      template: 'layers',
      at: 0,
      title: 'مستويات التنظيم الحيوي',
      subtitle: 'Cell → Nucleus → DNA',
      icon: 'layers',
      tone: 'accent2',
      items: [
        { label: 'الخلية Cell', icon: 'cell' },
        { label: 'النواة Nucleus', icon: 'cell-nuclei' },
        { label: 'شريط DNA', icon: 'dna' }
      ]
    },
    accents: [[8, 'accent'], [15, 'accent2']]
  },
  cards: {
    topic: 'الفرق بين الفيروس والبكتيريا',
    title: 'مقارنة سريعة ومهمة',
    script: 'مش كل عدوى بتتعالج بنفس الدوا. عارف ليه؟ الـ Bacteria خلية حية كاملة إنما الـ Virus محتاج عائل يتكاثر جواه.',
    scene: {
      type: 'compare',
      template: 'cards',
      at: 0,
      title: 'Bacteria vs Virus',
      subtitle: 'الفرق الجوهري',
      icon: 'bacteria',
      targetIcon: 'virus',
      tone: 'accent',
      items: [
        { label: 'Bacteria', value: 'خلية مستقلة', icon: 'bacteria' },
        { label: 'Virus', value: 'يحتاج إلى عائل', icon: 'virus' }
      ]
    },
    accents: [[8, 'accent'], [13, 'warning']]
  },
  meter: {
    topic: 'نسبة الماء في جسم الإنسان',
    title: 'قياس نسبة السوائل',
    script: 'أكتر من نص وزنك حرفياً مية. عارف ليه؟ كل التفاعلات الكيميائية جوه الخلايا بتحصل في وسط مائي بنسبة 60%.',
    scene: {
      type: 'stat',
      template: 'meter',
      at: 0,
      title: 'محتوى الماء بالجسم',
      subtitle: 'Hydration Ratio',
      icon: 'water',
      value: 60,
      unit: '%',
      tone: 'accent'
    },
    accents: [[4, 'accent'], [15, 'success']]
  }
};

async function main() {
  const srv = http.createServer((req, res) => handleRequest(req, res, { serverUrl: SERVER_URL }));
  await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
  console.log(`[templates] Server running on ${SERVER_URL}`);

  const outDir = path.join(ROOT_DIR, 'data', 'template-sheets');
  fs.mkdirSync(outDir, { recursive: true });
  const ffmpeg = await getFfmpegPath();

  const argTemplates = process.argv.slice(2).filter((t) => SCENE_TEMPLATES.includes(t));
  const listToRun = argTemplates.length > 0 ? argTemplates : SCENE_TEMPLATES;

  try {
    for (const tpl of listToRun) {
      const spec = TEMPLATE_SPECS[tpl];
      const project = createProject({ topic: spec.topic, durationSec: 10 });
      project.script = {
        title: spec.title,
        text: spec.script,
        sources: ['Reel Studio Template Verification'],
        raw: spec.script
      };

      const wordsList = spec.script.split(/\s+/).filter(Boolean);
      const rawWords = wordsList.map((w, i) => ({
        word: w,
        start: Number((i * 0.22).toFixed(3)),
        end: Number(((i + 0.9) * 0.22).toFixed(3)),
        confidence: 1
      }));
      const aligned = alignWordsToScript(spec.script, rawWords, 4.0);
      project.voice = {
        audioFile: null,
        durationSec: 4.0,
        rawWords,
        source: 'template-test'
      };
      project.timing = aligned;

      const scenes = [spec.scene];
      const icons = extractProjectIcons(scenes);
      project.storyboard = {
        scenes,
        accents: spec.accents,
        icons
      };
      saveProject(project);

      process.env.KEEP_FRAMES = '1';
      await runRenderStage(project.id, { serverUrl: SERVER_URL });
      const framesPattern = path.join(getProjectDir(project.id), 'frames', 'frame_%05d.png');
      const sheetPath = path.join(outDir, `contact_${tpl}.png`);
      spawnSync(
        ffmpeg,
        [
          '-y',
          '-framerate',
          '30',
          '-i',
          framesPattern,
          '-vf',
          "select='not(mod(n\\,18))',scale=360:640,tile=3x2",
          '-frames:v',
          '1',
          sheetPath
        ],
        { windowsHide: true }
      );
      fs.rmSync(path.join(getProjectDir(project.id), 'frames'), { recursive: true, force: true });
      console.log(`[templates] ✓ Rendered & generated contact sheet for "${tpl}" -> ${sheetPath}`);
    }
    console.log('[templates] All 9 template contact sheets generated!');
  } finally {
    delete process.env.KEEP_FRAMES;
    srv.close();
  }
}

main().catch((err) => {
  console.error('[templates] FAILED:', err);
  process.exit(1);
});
