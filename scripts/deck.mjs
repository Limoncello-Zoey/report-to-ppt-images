#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = path.resolve(here, '..');
const W = 1920;
const H = 1080;
const execAsync = promisify(exec);
const MODES = ['guided', 'delegated', 'detailed'];

function die(message) {
  console.error(`ERROR: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}
function hash(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}
async function fileHash(file) { return hash(await fs.readFile(file)); }
function projectPaths(project, name) {
  const root = path.resolve(project);
  return {
    root, source: path.join(root, 'source'), slides: path.join(root, 'slides'),
    notes: path.join(root, 'notes'), speakerNotes: path.join(root, 'speaker-notes.md'),
    reviews: path.join(root, 'reviews'), exports: path.join(root, 'exports'),
    previews: path.join(root, 'previews'), plan: path.join(root, 'plan.json'),
    sourceManifest: path.join(root, 'source', 'source-manifest.json'),
    output: path.join(root, 'exports', `${name}.pptx`),
  };
}
async function loadPlan(project) {
  const p = await readJson(path.join(path.resolve(project), 'plan.json')).catch(() => null);
  if (!p) die(`missing plan.json in ${project}`);
  p.mode ||= 'guided';
  if (!MODES.includes(p.mode)) die(`unknown mode: ${p.mode}; use ${MODES.join(', ')}`);
  return p;
}
async function savePlan(project, plan) { await writeJson(path.join(path.resolve(project), 'plan.json'), plan); }
function phaseFingerprint(plan, phase) {
  if (phase === 'outline') return hash({ source: plan.sourceHash, slides: plan.slides, audience: plan.audience, pageSize: plan.pageSize });
  if (phase === 'design') return hash({ outline: plan.fingerprints.outline, design: plan.design });
  if (phase === 'samples') return hash({ design: plan.fingerprints.design, samples: plan.samples });
  if (phase === 'brief') return hash({ outline: plan.fingerprints.outline, design: plan.fingerprints.design, samples: plan.fingerprints.samples });
  if (phase.startsWith('slide:')) {
    const slide = plan.slides.find(s => s.id === phase.slice(6));
    if (!slide) die(`unknown slide: ${phase.slice(6)}`);
    return hash({ design: plan.fingerprints.design, slide });
  }
  die(`unknown review phase: ${phase}`);
}
function ensureSlideShape(plan) {
  if (!Array.isArray(plan.slides) || !plan.slides.length) die('plan.slides must contain at least one slide');
  const ids = new Set();
  for (const s of plan.slides) {
    if (typeof s.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(s.id) || typeof s.title !== 'string' || !s.title.trim()) die('each slide needs a safe stable id and nonempty title');
    if (ids.has(s.id)) die(`duplicate slide id: ${s.id}`);
    ids.add(s.id);
  }
}
function recompute(plan) {
  plan.fingerprints = plan.fingerprints || {};
  plan.fingerprints.outline = phaseFingerprint(plan, 'outline');
  plan.fingerprints.design = phaseFingerprint(plan, 'design');
  plan.fingerprints.samples = phaseFingerprint(plan, 'samples');
  plan.fingerprints.brief = phaseFingerprint(plan, 'brief');
  return plan;
}
function requireApproval(plan, phase) {
  const approval = plan.approvals?.[phase];
  const statuses = phase === 'brief' ? ['approved'] : ['approved', 'delegated'];
  if (!approval || !statuses.includes(approval.status) || !approval.text?.trim() || approval.fingerprint !== phaseFingerprint(plan, phase)) die(`${phase} approval is missing or stale`);
}
async function requireInteraction(p, plan) {
  if (plan.mode === 'delegated') return;
  if (plan.mode === 'guided') return requireApproval(plan, 'brief');
  for (const phase of ['outline', 'design', 'samples']) requireApproval(plan, phase);
  for (const slide of plan.slides) {
    const phase = `slide:${slide.id}`;
    requireApproval(plan, phase);
    const file = path.join(p.slides, `${slide.id}.html`);
    if (!(await exists(file)) || plan.approvals[phase].htmlSha256 !== await fileHash(file)) die(`${phase} approval is missing or stale after HTML changes`);
  }
}
async function commandSetMode(project, name, mode, text) {
  if (!MODES.includes(mode)) die(`mode must be ${MODES.join(', ')}`);
  const plan = await loadPlan(project);
  if (plan.mode !== mode) {
    plan.mode = mode;
    plan.approvals = {};
  }
  plan.modeSelection = { mode, text: text || '', at: new Date().toISOString() };
  await savePlan(project, plan);
  console.log(`mode: ${mode}`);
}
async function commandDoctor() {
  const packageJson = await readJson(path.join(here, 'package.json'));
  const major = Number(process.versions.node.split('.')[0]);
  const checks = { node: `${process.versions.node} (requires ${packageJson.engines?.node || '>=20'})`, nodeOk: major >= 20 };
  try { await import('playwright'); checks.playwright = true; } catch { checks.playwright = false; }
  try { await import('pptxgenjs'); checks.pptxgenjs = true; } catch { checks.pptxgenjs = false; }
  checks.chromium = false;
  if (checks.playwright) {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true }).then(async b => { await b.close(); return true; }).catch(error => { checks.chromiumError = error.message.split('\n')[0]; return false; });
    checks.chromium = browser;
  }
  const fonts = await execAsync('fc-list : family 2>/dev/null | head -1').then(({ stdout }) => Boolean(stdout.trim())).catch(() => false);
  checks.fonts = fonts;
  console.log(JSON.stringify(checks, null, 2));
  if (!checks.nodeOk || !checks.playwright || !checks.pptxgenjs || !checks.chromium || !checks.fonts) die('doctor failed; install npm dependencies and a Chromium browser, then retry');
}
async function commandInit(project, name, sourceFile, mode = 'guided', text = '') {
  if (!project || !name || !sourceFile) die('usage: init <project-dir> <name> <source.md>');
  if (!MODES.includes(mode)) die(`mode must be ${MODES.join(', ')}`);
  if (path.basename(name) !== name || /[\\/]/.test(name) || name === '.' || name === '..') die('name must be a filename without a directory');
  const p = projectPaths(project, name);
  if (await exists(p.plan)) die('project already initialized; edit its plan or use set-mode instead of overwriting it');
  await fs.mkdir(p.root, { recursive: true });
  for (const dir of [p.source, p.slides, p.notes, p.reviews, p.exports, p.previews]) await fs.mkdir(dir, { recursive: true });
  const source = path.resolve(sourceFile);
  if (!(await exists(source))) die(`source not found: ${source}`);
  const copied = path.join(p.source, path.basename(source));
  await fs.copyFile(source, copied);
  const sourceText = await fs.readFile(source, 'utf8');
  const references = new Set();
  const markdownLinks = [...sourceText.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+['"][^'"]*['"])?\)/g)];
  const htmlImages = [...sourceText.matchAll(/<img[^>]+src=['"]([^'"]+)['"]/gi)];
  for (const match of [...markdownLinks, ...htmlImages]) {
    const ref = match[1].trim();
    if (!ref || /^(?:https?:|data:|#|mailto:)/i.test(ref)) continue;
    references.add(ref.split('#')[0].split('?')[0]);
  }
  const manifestFiles = [{ path: path.basename(source), sha256: hash(sourceText), bytes: Buffer.byteLength(sourceText) }];
  for (const ref of references) {
    const resolved = path.resolve(path.dirname(source), ref);
    if (!(await exists(resolved))) continue;
    const relative = path.relative(path.dirname(source), resolved);
    if (relative.startsWith('..')) continue;
    const destination = path.join(p.source, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(resolved, destination);
    const bytes = await fs.readFile(resolved);
    manifestFiles.push({ path: relative.replaceAll(path.sep, '/'), sha256: hash(bytes), bytes: bytes.byteLength });
  }
  await writeJson(p.sourceManifest, { files: manifestFiles, createdAt: new Date().toISOString() });
  const plan = recompute({ schema: 2, name, mode, modeSelection: { mode, text, at: new Date().toISOString() }, sourceHash: hash(sourceText), sourceFile: path.basename(source), audience: '', pageSize: '16:9', slides: [], design: {}, samples: [], approvals: {}, visualReviews: {}, notesReviews: {}, fingerprints: {} });
  await writeJson(p.plan, plan);
  console.log(`initialized ${p.root}`);
}
async function commandRecordReview(project, name, phase, status, text) {
  if (!['brief', 'outline', 'design', 'samples'].includes(phase) && !phase?.startsWith('slide:')) die('phase must be brief, outline, design, samples, or slide:<id>');
  if (!['approved', 'delegated'].includes(status)) die('status must be approved or delegated');
  if (!text?.trim()) die('review requires --text with the actual user reply or explicit delegation');
  if (phase === 'brief' && status !== 'approved') die('guided brief requires a user reply; use delegated mode for one-click delivery');
  const p = projectPaths(project, name); const plan = await loadPlan(project); recompute(plan);
  ensureSlideShape(plan);
  const expected = phaseFingerprint(plan, phase);
  plan.approvals ||= {};
  plan.approvals[phase] = { status, text: text || '', fingerprint: expected, at: new Date().toISOString() };
  if (phase.startsWith('slide:')) {
    const file = path.join(p.slides, `${phase.slice(6)}.html`);
    if (!(await exists(file))) die(`missing slide HTML: ${file}`);
    plan.approvals[phase].htmlSha256 = await fileHash(file);
  }
  await savePlan(project, plan);
  await writeJson(path.join(p.reviews, `${phase.replace(':', '-')}-${Date.now()}.json`), plan.approvals[phase]);
  console.log(`${phase}: ${status}`);
}
async function requireFreshRender(p, plan, slide) {
  const html = path.join(p.slides, `${slide.id}.html`);
  const image = path.join(p.slides, slide.id, 'render.png');
  if (!(await exists(html))) die(`missing slide HTML: ${html}`);
  if (!(await exists(image))) die(`missing render for ${slide.id}`);
  const record = plan.renders?.[slide.id];
  const htmlSha256 = await fileHash(html);
  const renderSha256 = await fileHash(image);
  if (!record || record.htmlSha256 !== htmlSha256 || record.renderSha256 !== renderSha256 || record.designFingerprint !== plan.fingerprints.design) die(`render missing or stale for ${slide.id}; render again`);
  return { htmlSha256, renderSha256 };
}
async function commandRender(project, name, slideId) {
  const p = projectPaths(project, name); const plan = await loadPlan(project); recompute(plan); ensureSlideShape(plan);
  const slides = slideId ? plan.slides.filter(s => s.id === slideId) : plan.slides;
  if (!slides.length) die(`unknown slide: ${slideId}`);
  // Rendering is an internal preview operation, including before a user reviews a sample.
  // Human interaction is checked at export so it can never deadlock sample creation.
  for (const slide of slides) if (!(await exists(path.join(p.slides, `${slide.id}.html`)))) die(`missing slide HTML: ${slide.id}`);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const rendered = {};
  try {
    for (const slide of slides) {
      const file = path.join(p.slides, `${slide.id}.html`);
      if (!(await exists(file))) die(`missing slide HTML: ${file}`);
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
      await page.goto(pathToFileURL(file).href, { waitUntil: 'networkidle', timeout: 30000 });
      await page.evaluate(async () => { if (document.fonts?.ready) await document.fonts.ready; await Promise.all([...document.images].map(i => i.complete ? Promise.resolve() : new Promise(r => { i.onload = i.onerror = r; }))); });
      await page.waitForFunction(() => window.__PPT_READY__ === true, null, { timeout: 30000 });
      const stage = await page.evaluate(() => {
        const slides = [...document.querySelectorAll('.slide')];
        return { total: slides.length, visible: slides.filter(s => { const style = getComputedStyle(s); const rect = s.getBoundingClientRect(); return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0; }).length };
      });
      if (stage.total && stage.visible !== 1) die(`${slide.id}: expected exactly one visible .slide; found ${stage.visible}; set the active or visible class`);
      const brokenImages = await page.evaluate(() => [...document.images].filter(i => !i.complete || i.naturalWidth === 0).map(i => i.getAttribute('src')));
      if (brokenImages.length) die(`${slide.id}: broken images: ${brokenImages.join(', ')}`);
      const out = path.join(p.slides, slide.id, 'render.png'); await fs.mkdir(path.dirname(out), { recursive: true });
      await page.screenshot({ path: out, type: 'png' });
      rendered[slide.id] = { htmlSha256: await fileHash(file), renderSha256: await fileHash(out), designFingerprint: plan.fingerprints.design, renderedAt: new Date().toISOString(), width: W, height: H };
      await page.close();
    }
  } finally { await browser.close(); }
  plan.renders = { ...plan.renders, ...rendered };
  plan.render = { renderedAt: new Date().toISOString(), width: W, height: H };
  await savePlan(project, plan);
  console.log(`rendered ${slides.length} slides`);
}
async function commandReviewVisual(project, name, slideId, status, notes) {
  if (!slideId || !['pass', 'fail'].includes(status)) die('usage: review-visual <project-dir> <name> --slide <id> --status pass|fail --notes "..."');
  const p = projectPaths(project, name); const plan = recompute(await loadPlan(project)); ensureSlideShape(plan); const slide = plan.slides.find(s => s.id === slideId); if (!slide) die(`unknown slide: ${slideId}`);
  const current = await requireFreshRender(p, plan, slide);
  const review = { status, notes: notes || '', ...current, designFingerprint: plan.fingerprints.design, at: new Date().toISOString() };
  plan.visualReviews ||= {}; plan.visualReviews[slideId] = review; await savePlan(project, plan);
  await writeJson(path.join(p.reviews, `visual-${slideId}-${Date.now()}.json`), review); console.log(`${slideId}: ${status}`);
}
async function noteState(p, plan, slide) {
  const noteFile = path.join(p.notes, `${slide.id}.md`);
  const htmlFile = path.join(p.slides, `${slide.id}.html`);
  if (!(await exists(noteFile))) die(`missing speaker notes for ${slide.id}: ${noteFile}`);
  if (!(await exists(htmlFile))) die(`missing slide HTML: ${htmlFile}`);
  if (!(await fs.readFile(noteFile, 'utf8')).trim()) die(`empty speaker notes for ${slide.id}`);
  return { notesSha256: await fileHash(noteFile), htmlSha256: await fileHash(htmlFile), designFingerprint: plan.fingerprints.design };
}
async function commandReviewNotes(project, name, slideId, status, notes) {
  if (!slideId || !['pass', 'fail'].includes(status)) die('usage: review-notes <project-dir> <name> --slide <id> --status pass|fail --notes "..."');
  if (!notes?.trim()) die('review-notes requires --notes describing the content and slide alignment check');
  const p = projectPaths(project, name); const plan = recompute(await loadPlan(project)); ensureSlideShape(plan);
  const slide = plan.slides.find(s => s.id === slideId); if (!slide) die(`unknown slide: ${slideId}`);
  const review = { status, notes, ...await noteState(p, plan, slide), at: new Date().toISOString() };
  plan.notesReviews ||= {}; plan.notesReviews[slideId] = review;
  await savePlan(project, plan);
  await writeJson(path.join(p.reviews, `notes-${slideId}-${Date.now()}.json`), review);
  console.log(`${slideId} notes: ${status}`);
}
async function requireNotesReviews(p, plan) {
  const entries = [];
  for (const slide of plan.slides) {
    const state = await noteState(p, plan, slide);
    const review = plan.notesReviews?.[slide.id];
    if (!review || review.status !== 'pass' || Object.keys(state).some(k => state[k] !== review[k])) die(`speaker notes review missing or stale for ${slide.id}`);
    entries.push({ id: slide.id, title: slide.title, ...state });
  }
  return hash(entries);
}
async function commandAssembleNotes(project, name, replaceAfterMerge = false) {
  const p = projectPaths(project, name); const plan = recompute(await loadPlan(project)); ensureSlideShape(plan);
  const fingerprint = await requireNotesReviews(p, plan);
  if (await exists(p.speakerNotes)) {
    if (!plan.speakerNotes?.sha256 || await fileHash(p.speakerNotes) !== plan.speakerNotes.sha256) {
      if (!replaceAfterMerge) die('speaker-notes.md has manual edits; preserve them and merge changes into notes/<id>.md before assembling again with --replace-after-merge');
      const backup = path.join(p.reviews, `speaker-notes-manual-${Date.now()}.md`);
      await fs.mkdir(p.reviews, { recursive: true });
      await fs.copyFile(p.speakerNotes, backup);
      console.log(`preserved manual speaker notes: ${backup}`);
    }
  }
  const parts = [`# ${plan.name || name} · 讲稿草稿`, '> 按最终 PPT 的页序与稳定页 ID 对应；可人工修改。正文用于口头讲述，提示用于演示。'];
  for (const [index, slide] of plan.slides.entries()) {
    parts.push(`## ${String(index + 1).padStart(2, '0')} · [${slide.id}] ${slide.title}\n\n${(await fs.readFile(path.join(p.notes, `${slide.id}.md`), 'utf8')).trim()}`);
  }
  await fs.writeFile(p.speakerNotes, `${parts.join('\n\n')}\n`);
  plan.speakerNotes = { fingerprint, sha256: await fileHash(p.speakerNotes), assembledAt: new Date().toISOString(), path: 'speaker-notes.md' };
  await savePlan(project, plan);
  console.log(`assembled ${plan.slides.length} speaker notes: ${p.speakerNotes}`);
}
async function requireSpeakerNotes(p, plan) {
  const fingerprint = await requireNotesReviews(p, plan);
  if (!plan.speakerNotes || plan.speakerNotes.fingerprint !== fingerprint || !(await exists(p.speakerNotes))) die('speaker-notes.md is missing or stale; run assemble-notes');
  if (await fileHash(p.speakerNotes) !== plan.speakerNotes.sha256) die('speaker-notes.md has manual edits; preserve them and merge changes into notes/<id>.md before assembling again');
}
async function requireVisualReviews(p, plan) {
  for (const slide of plan.slides) {
    const current = await requireFreshRender(p, plan, slide);
    const review = plan.visualReviews?.[slide.id];
    if (!review || review.status !== 'pass' || review.renderSha256 !== current.renderSha256 || review.htmlSha256 !== current.htmlSha256 || review.designFingerprint !== plan.fingerprints.design) die(`visual review missing or stale for ${slide.id}`);
  }
}
async function commandExport(project, name) {
  const p = projectPaths(project, name); const plan = await loadPlan(project); recompute(plan); ensureSlideShape(plan);
  await requireInteraction(p, plan);
  await requireSpeakerNotes(p, plan);
  await requireVisualReviews(p, plan);
  const { default: PptxGenJS } = await import('pptxgenjs'); const pptx = new PptxGenJS(); pptx.layout = 'LAYOUT_WIDE'; pptx.author = 'report-to-ppt-images'; pptx.subject = name; pptx.title = name;
  for (const s of plan.slides) { const slide = pptx.addSlide(); slide.addImage({ path: path.join(p.slides, s.id, 'render.png'), x: 0, y: 0, w: 13.333333, h: 7.5 }); }
  await fs.mkdir(p.exports, { recursive: true }); await pptx.writeFile({ fileName: p.output });
  plan.export = { sha256: await fileHash(p.output), designFingerprint: plan.fingerprints.design, notesFingerprint: plan.speakerNotes.fingerprint, exportedAt: new Date().toISOString() };
  await savePlan(project, plan);
  console.log(`exported ${p.output}\nspeaker notes: ${p.speakerNotes}`);
}
async function commandVerify(project, name) {
  const p = projectPaths(project, name); if (!(await exists(p.output))) die(`missing export: ${p.output}`);
  const plan = recompute(await loadPlan(project)); ensureSlideShape(plan); await requireInteraction(p, plan);
  await requireSpeakerNotes(p, plan); await requireVisualReviews(p, plan);
  if (!plan.export || plan.export.sha256 !== await fileHash(p.output) || plan.export.designFingerprint !== plan.fingerprints.design || plan.export.notesFingerprint !== plan.speakerNotes.fingerprint) die('PPTX export is stale; export again');
  const { default: JSZip } = await import('jszip').catch(() => ({ default: null }));
  if (!JSZip) die('verify requires jszip; add it to scripts/package.json');
  const zip = await JSZip.loadAsync(await fs.readFile(p.output)); const slideFiles = Object.keys(zip.files).filter(x => /^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const expectedSlides = plan.slides.length;
  if (slideFiles.length !== expectedSlides) die(`expected ${expectedSlides} slides, found ${slideFiles.length}`);
  const report = []; for (const file of slideFiles) { const xml = await zip.file(file).async('string'); const pics = (xml.match(/<p:pic\b/g) || []).length; const texts = (xml.match(/<a:t>/g) || []).length; const shapes = (xml.match(/<p:sp\b/g) || []).length; if (pics !== 1 || texts !== 0 || shapes !== 0) die(`${file}: expected one picture and no text/shapes`); report.push({ file, pictureObjects: pics, textRuns: texts, shapeObjects: shapes }); }
  await writeJson(path.join(p.root, 'verification.json'), { checkedAt: new Date().toISOString(), slides: report, passed: true }); console.log(JSON.stringify({ passed: true, slides: report.length }, null, 2));
}

const [command, ...args] = process.argv.slice(2);
function option(flag) {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--')) die(`missing value for ${flag}`);
  return args[index + 1];
}
try {
  if (command === 'doctor') await commandDoctor();
  else if (command === 'init') await commandInit(args[0], args[1], args[2], option('--mode'), option('--text'));
  else if (command === 'set-mode') await commandSetMode(args[0], args[1], args[2], option('--text'));
  else if (command === 'record-review') await commandRecordReview(args[0], args[1], args[2], args[3], option('--text'));
  else if (command === 'render') await commandRender(args[0], args[1], option('--slide'));
  else if (command === 'review-visual') await commandReviewVisual(args[0], args[1], option('--slide'), option('--status'), option('--notes'));
  else if (command === 'review-notes') await commandReviewNotes(args[0], args[1], option('--slide'), option('--status'), option('--notes'));
  else if (command === 'assemble-notes') await commandAssembleNotes(args[0], args[1], args.includes('--replace-after-merge'));
  else if (command === 'export') await commandExport(args[0], args[1]);
  else if (command === 'verify') await commandVerify(args[0], args[1]);
  else die('commands: doctor | init | set-mode | record-review | render | review-visual | review-notes | assemble-notes | export | verify');
} catch (error) { if (!process.exitCode) { console.error(error.stack || error); process.exitCode = 1; } }
