import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const runtime = fileURLToPath(new URL('./deck.mjs', import.meta.url));
const sourceText = '# 实验报告\n\n样本共 120 份，成功 96 份，成功率为 80%。\n';
let browserAvailability;

async function hasBrowser(t) {
  browserAvailability ||= (async () => {
    try {
      const { chromium } = await import('playwright');
      const browser = await chromium.launch({ headless: true });
      await browser.close();
      return null;
    } catch (error) {
      return error.message.split('\n')[0];
    }
  })();
  const error = await browserAvailability;
  if (error) t.skip(`Chromium unavailable: ${error}`);
  return !error;
}

function run(command, ...args) {
  const result = spawnSync(process.execPath, [runtime, command, ...args], {
    encoding: 'utf8', timeout: 45000,
  });
  assert.ifError(result.error);
  return { ...result, output: `${result.stdout || ''}${result.stderr || ''}` };
}
function success(result) {
  assert.equal(result.status, 0, result.output);
  return result;
}
function failure(result, pattern) {
  assert.notEqual(result.status, 0, result.output);
  if (pattern) assert.match(result.output, pattern);
  return result;
}
async function readPlan(project) {
  return JSON.parse(await fs.readFile(path.join(project, 'plan.json'), 'utf8'));
}
async function editPlan(project, edit) {
  const plan = await readPlan(project);
  edit(plan);
  await fs.writeFile(path.join(project, 'plan.json'), JSON.stringify(plan, null, 2));
}
async function fixture(t, mode, { initialize = true, preserveWhenRequested = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ppt-skill-regression-'));
  t.after(() => {
    if (preserveWhenRequested && process.env.PPT_TEST_KEEP_ARTIFACTS === '1') {
      t.diagnostic(`Preserved integration artifacts: ${root}`);
      return;
    }
    return fs.rm(root, { recursive: true, force: true });
  });
  const project = path.join(root, '演示项目');
  const source = path.join(root, '实验报告.md');
  const name = '回归演示';
  await fs.writeFile(source, sourceText);
  const command = (cmd, ...args) => run(cmd, project, name, ...args);
  if (initialize) {
    success(command('init', source, ...(mode ? ['--mode', mode] : [])));
    await editPlan(project, plan => {
      plan.audience = '课堂汇报';
      plan.slides = [
        { id: 's02', title: '80% 的样本成功', purpose: '呈现结果', source: '实验报告.md 第 3 行' },
        { id: 's01', title: '成功率来自 120 份样本', purpose: '解释依据', source: '实验报告.md 第 3 行' },
      ];
      plan.design = { fonts: { body: 'sans-serif' }, accent: '#2e7d32' };
      plan.samples = ['s02'];
    });
    await fs.mkdir(path.join(project, 'notes'), { recursive: true });
    for (const [id, title] of [['s02', '80% 的样本成功'], ['s01', '成功率来自 120 份样本']]) {
      await fs.writeFile(path.join(project, 'slides', `${id}.html`),
        `<!doctype html><html><meta charset="utf-8"><body style="margin:0;width:1920px;height:1080px;background:#fff"><h1>${title}</h1><p>${id}</p><script>window.__PPT_READY__=true</script></body></html>`);
      await fs.writeFile(path.join(project, 'notes', `${id}.md`),
        `# ${id} — ${title}\n\n${id === 's02' ? '结果页讲稿唯一标记' : '依据页讲稿唯一标记'}。这里展示的成功率是 80%，对应 120 份样本中的 96 份。\n\n来源：实验报告.md 第 3 行。\n`);
    }
  }
  return { root, project, source, name, command };
}
function approve(f, phase, status = 'approved') {
  return success(f.command('record-review', phase, status, '--text',
    status === 'approved' ? `我已审阅并确认 ${phase}，请继续。` : `我授权你决定 ${phase}，无需再询问。`));
}
function reviewNotes(f, id) {
  return success(f.command('review-notes', '--slide', id, '--status', 'pass', '--notes',
    '已对照本页 HTML、材料和讲稿检查数字、页意及转场。'));
}

test('new projects default to guided and modes reject unknown values', async t => {
  const f = await fixture(t);
  assert.equal((await readPlan(f.project)).mode, 'guided');
  for (const mode of ['delegated', 'detailed', 'guided']) {
    success(f.command('set-mode', mode, '--text', `本次使用 ${mode}`));
    const plan = await readPlan(f.project);
    assert.equal(plan.mode, mode);
    assert.ok(!Object.values(plan.approvals || {}).some(x => x.status === 'approved'),
      'changing modes must not manufacture user approvals');
  }
  failure(f.command('set-mode', 'unknown-mode'), /mode|模式/i);
  assert.equal((await readPlan(f.project)).mode, 'guided');
  const fresh = await fixture(t, undefined, { initialize: false });
  failure(fresh.command('init', fresh.source, '--mode', 'unknown-mode'), /mode|模式/i);
});

test('guided requires only the current consolidated brief; changed design invalidates it', async t => {
  const f = await fixture(t);
  failure(f.command('export'), /brief|总.*方案/i);
  approve(f, 'brief');
  const downstream = failure(f.command('export'));
  assert.doesNotMatch(downstream.output, /(?:outline|design|samples|brief).*approval.*(?:missing|stale)/i);
  await editPlan(f.project, plan => { plan.design.accent = '#c62828'; });
  failure(f.command('export'), /brief|总.*方案/i);
});

test('delegated reaches production validation without any user approval records', async t => {
  const f = await fixture(t, 'delegated');
  const result = failure(f.command('export'));
  assert.doesNotMatch(result.output, /(?:outline|design|samples|brief).*approval.*(?:missing|stale)/i);
  assert.deepEqual((await readPlan(f.project)).approvals, {});
});

test('detailed requires global checkpoints and each page, with explicit per-page delegation', async t => {
  const f = await fixture(t, 'detailed');
  for (const phase of ['outline', 'design', 'samples']) {
    failure(f.command('export'), new RegExp(phase));
    approve(f, phase);
  }
  failure(f.command('export'), /slide:s02|s02/i);
  approve(f, 'slide:s02');
  failure(f.command('export'), /slide:s01|s01/i);
  approve(f, 'slide:s01', 'delegated');
  const result = failure(f.command('export'));
  assert.doesNotMatch(result.output, /approval.*(?:missing|stale)/i);
});

test('editing an approved page invalidates its detailed user approval', async t => {
  const f = await fixture(t, 'detailed');
  for (const phase of ['outline', 'design', 'samples', 'slide:s02', 'slide:s01']) approve(f, phase);
  await fs.appendFile(path.join(f.project, 'slides', 's02.html'), '\n<!-- New layout after user review -->\n');
  failure(f.command('export'), /s02.*(?:stale|changed)|(?:stale|changed).*s02/i);
});

test('reinitializing an existing project preserves its plan and scripts', async t => {
  const f = await fixture(t);
  const before = await fs.readFile(path.join(f.project, 'plan.json'), 'utf8');
  failure(f.command('init', f.source, '--mode', 'delegated'), /already|overwrite|已|覆盖/i);
  assert.equal(await fs.readFile(path.join(f.project, 'plan.json'), 'utf8'), before);
  assert.match(await fs.readFile(path.join(f.project, 'notes', 's02.md'), 'utf8'), /结果页讲稿唯一标记/);
});

test('duplicate or unsafe slide identifiers cannot enter rendering or export', async t => {
  for (const id of ['s02', '../outside', '/tmp/outside', 'bad/name']) {
    const f = await fixture(t, 'delegated');
    await editPlan(f.project, plan => { plan.slides[1].id = id; });
    failure(f.command('export'), /duplicate|unique|invalid|safe|id|重复|标识/i);
    assert.equal(await fs.stat(path.join(f.root, 'outside')).catch(() => null), null);
  }
});

test('missing and empty page scripts cannot receive a passing review', async t => {
  const f = await fixture(t, 'delegated');
  await fs.rm(path.join(f.project, 'notes', 's02.md'));
  failure(f.command('review-notes', '--slide', 's02', '--status', 'pass', '--notes', '检查'), /notes|讲稿|ENOENT/i);
  await fs.writeFile(path.join(f.project, 'notes', 's02.md'), '  \n');
  failure(f.command('review-notes', '--slide', 's02', '--status', 'pass', '--notes', '检查'), /empty|notes|讲稿/i);
  failure(f.command('assemble-notes'), /notes|讲稿|review/i);
});

test('assembled Markdown follows plan order rather than filename sorting', async t => {
  const f = await fixture(t, 'delegated');
  reviewNotes(f, 's01');
  reviewNotes(f, 's02');
  success(f.command('assemble-notes'));
  const output = await fs.readFile(path.join(f.project, 'speaker-notes.md'), 'utf8');
  const first = output.indexOf('结果页讲稿唯一标记');
  const second = output.indexOf('依据页讲稿唯一标记');
  assert.ok(first >= 0 && second > first, output);
  assert.match(output, /s02/);
  assert.match(output, /s01/);
});

test('page script, HTML and semantic plan edits invalidate script reviews', async t => {
  const edits = [
    f => fs.appendFile(path.join(f.project, 'notes', 's02.md'), '\n人工改写了本页讲述。\n'),
    f => fs.appendFile(path.join(f.project, 'slides', 's02.html'), '\n<!-- revised page -->\n'),
    f => editPlan(f.project, plan => { plan.slides[0].title = '本页结论已经改变'; }),
  ];
  for (const edit of edits) {
    const f = await fixture(t, 'delegated');
    reviewNotes(f, 's01');
    reviewNotes(f, 's02');
    success(f.command('assemble-notes'));
    await edit(f);
    failure(f.command('assemble-notes'), /stale|changed|notes|讲稿|过期|review/i);
  }
});

test('assembly preserves a manually edited combined draft', async t => {
  const f = await fixture(t, 'delegated');
  reviewNotes(f, 's01');
  reviewNotes(f, 's02');
  success(f.command('assemble-notes'));
  const file = path.join(f.project, 'speaker-notes.md');
  const edited = `${await fs.readFile(file, 'utf8')}\n用户人工修改，必须保留。\n`;
  await fs.writeFile(file, edited);
  failure(f.command('assemble-notes'), /manual|modified|changed|overwrite|人工|覆盖|修改/i);
  assert.equal(await fs.readFile(file, 'utf8'), edited);

  await fs.appendFile(path.join(f.project, 'notes', 's02.md'), '\n用户人工修改，必须保留。\n');
  reviewNotes(f, 's02');
  success(f.command('assemble-notes', '--replace-after-merge'));
  const backups = (await fs.readdir(path.join(f.project, 'reviews')))
    .filter(name => name.startsWith('speaker-notes-manual-') && name.endsWith('.md'));
  assert.equal(backups.length, 1);
  assert.equal(await fs.readFile(path.join(f.project, 'reviews', backups[0]), 'utf8'), edited);
  assert.match(await fs.readFile(file, 'utf8'), /用户人工修改，必须保留/);
});

test('single-page render can precede approvals and unrelated HTML creation', async t => {
  if (!await hasBrowser(t)) return;
  const f = await fixture(t);
  await fs.rm(path.join(f.project, 'slides', 's01.html'));
  success(f.command('render', '--slide', 's02'));
  assert.ok((await fs.stat(path.join(f.project, 'slides', 's02', 'render.png'))).size > 0);
  assert.equal(await fs.stat(path.join(f.project, 'slides', 's01', 'render.png')).catch(() => null), null);
});

test('rendering refuses a hidden slide instead of capturing a blank stage', async t => {
  if (!await hasBrowser(t)) return;
  const f = await fixture(t, 'delegated');
  await fs.writeFile(path.join(f.project, 'slides', 's02.html'),
    '<!doctype html><style>.slide{visibility:hidden;opacity:0}</style><section class="slide">Hidden slide</section><script>window.__PPT_READY__=true</script>');
  failure(f.command('render', '--slide', 's02'), /visible.*slide|active|visible class/i);
});

test('rendering refuses a broken local image instead of capturing an empty asset', async t => {
  if (!await hasBrowser(t)) return;
  const f = await fixture(t, 'delegated');
  await fs.writeFile(path.join(f.project, 'slides', 's02.html'),
    '<!doctype html><img src="missing-image.png"><script>window.__PPT_READY__=true</script>');
  failure(f.command('render', '--slide', 's02'), /broken.*image|image.*broken|缺图/i);
});

test('all interaction modes produce verified image decks and reject stale artifacts', async t => {
  if (!await hasBrowser(t)) return;
  for (const mode of ['guided', 'delegated', 'detailed']) {
    await t.test(mode, async t => {
      const f = await fixture(t, mode, { preserveWhenRequested: mode === 'delegated' });
      success(f.command('render'));
      for (const id of ['s02', 's01']) {
        const png = await fs.readFile(path.join(f.project, 'slides', id, 'render.png'));
        assert.equal(png.readUInt32BE(16), 1920);
        assert.equal(png.readUInt32BE(20), 1080);
        success(f.command('review-visual', '--slide', id, '--status', 'pass', '--notes',
          '页面标题与数字完整，画布无缺图、溢出与遮挡。'));
        reviewNotes(f, id);
      }
      success(f.command('assemble-notes'));
      if (mode === 'guided') approve(f, 'brief');
      if (mode === 'detailed') {
        for (const phase of ['outline', 'design', 'samples', 'slide:s02', 'slide:s01']) approve(f, phase);
      }
      success(f.command('export'));
      success(f.command('verify'));
      const report = JSON.parse(await fs.readFile(path.join(f.project, 'verification.json'), 'utf8'));
      assert.equal(report.passed, true);
      assert.equal(report.slides.length, 2);
      for (const slide of report.slides) {
        assert.equal(slide.pictureObjects, 1);
        assert.equal(slide.textRuns, 0);
        assert.equal(slide.shapeObjects, 0);
      }

      const pngFile = path.join(f.project, 'slides', 's02', 'render.png');
      const originalPng = await fs.readFile(pngFile);
      await fs.appendFile(pngFile, Buffer.from('changed image'));
      failure(f.command('verify'), /render|visual|stale|过期/i);
      await fs.writeFile(pngFile, originalPng);

      const noteFile = path.join(f.project, 'notes', 's02.md');
      const originalNote = await fs.readFile(noteFile);
      await fs.appendFile(noteFile, '\n讲稿已发生变化。\n');
      failure(f.command('export'), /notes|讲稿|stale|过期/i);
      failure(f.command('verify'), /notes|讲稿|stale|过期/i);
      await fs.writeFile(noteFile, originalNote);
      success(f.command('verify'));
    });
  }
});
