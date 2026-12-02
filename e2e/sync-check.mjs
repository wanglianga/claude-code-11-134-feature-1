// 同步校准功能真实浏览器验证（Playwright + Chromium headless shell）
// 用法：先 npm run preview（:4173），再在装有 playwright 的目录运行本脚本。
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.WB_URL || 'http://127.0.0.1:4173';
const SHOT = process.env.WB_SHOT_DIR || '/tmp/wb-e2e/shots-sync';
fs.mkdirSync(SHOT, { recursive: true });
const out = [];
const check = (name, cond, extra = '') => {
  out.push({ name, ok: !!cond, extra: String(extra) });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ::  ' + extra : ''}`);
  if (!cond) process.exitCode = 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const launch = { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
if (process.env.CHROME_BIN) launch.executablePath = process.env.CHROME_BIN;
const browser = await chromium.launch(launch);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERROR: ' + e.message));

const state = () => page.evaluate(() => window.__WB__.getState());
const display = () => page.evaluate(() => window.__WB__.getDisplayCues());
const vis = () => page.evaluate(() => window.__WB__.getVisibleCueId());
const seek = (ms) => page.evaluate((m) => window.__WB__.seek(m), ms);
async function seekSettled(ms) {
  await seek(ms);
  await sleep(120);
}

try {
  await page.goto(BASE);
  await page.waitForSelector('[data-testid=welcome-overlay]', { timeout: 8000 });

  // 1) 载入同步示例（3 个候选锚点，未采用）
  await page.evaluate(() => window.__WB__.loadSyncSample());
  await page.waitForFunction(() => window.__WB__.getState().cues.length === 4, { timeout: 20000 });
  await sleep(600);
  let s = await state();
  check('sync sample loaded: 4 cues', s.cues.length === 4, JSON.stringify(s.cues.map((c) => [c.id, c.startMs, c.endMs])));
  check('candidate anchors present & not adopted', s.sync.anchors.length === 3 && s.sync.adopted === false, JSON.stringify(s.sync));
  check('syncStatus=unadopted', s.syncStatus === 'unadopted', s.syncStatus);

  // 未采用：显示轨 == 原轨
  let disp = await display();
  check('unadopted → display cues are original', JSON.stringify(disp.map((c) => [c.startMs, c.endMs])) === JSON.stringify(s.cues.map((c) => [c.startMs, c.endMs])));

  // 2) 逐句对比表（锚 0→100、1000→1300、2000→2100）
  // S1=[0,400)→[100,580) S2=[400,900)→[580,1180) S3=[900,1600)→[1180,1780) S4=[1600,2000)→[1780,2100)
  const rowText = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid=sync-compare-row]'));
    return rows.map((r) => r.getAttribute('data-cue-id') + ':' + r.querySelector('[data-testid^=sync-new-]')?.textContent?.trim());
  });
  check('compare table renders per-cue calibrated times', rowText.length === 4, rowText.join(' | '));
  check(
    'S2 calibrated 580–1180',
    rowText.find((t) => t.startsWith('cue-S2')) === 'cue-S2:580–1180',
    rowText.find((t) => t.startsWith('cue-S2')),
  );
  check(
    'S3 calibrated 1180–1780',
    rowText.find((t) => t.startsWith('cue-S3')) === 'cue-S3:1180–1780',
    rowText.find((t) => t.startsWith('cue-S3')),
  );

  // 3) 双向试算（题目数值）：源 500→媒体 700；媒体 1700→源 1500
  await page.fill('[data-testid=probe-source]', '500');
  await page.fill('[data-testid=probe-target]', '1700');
  await sleep(120);
  const probe = await page.evaluate(() => ({
    sres: document.querySelector('[data-testid=probe-source-result]')?.textContent,
    tres: document.querySelector('[data-testid=probe-target-result]')?.textContent,
  }));
  check('probe source 500 → 媒体 700', probe.sres.includes('700'), probe.sres);
  check('probe target 1700 → 源 1500', probe.tres.includes('源 1500'), probe.tres);

  // 4) 采用整套映射
  await page.evaluate(() => window.__WB__.adoptSync());
  await sleep(200);
  s = await state();
  disp = await display();
  check('adopted → syncStatus=ok', s.syncStatus === 'ok', s.syncStatus);
  check('adopted appliedAnchors frozen (3)', s.sync.appliedAnchors.length === 3);
  const dispTimes = disp.map((c) => `${c.id}:${c.startMs}-${c.endMs}`);
  check('display cues now calibrated', dispTimes.includes('cue-S2:580-1180'), dispTimes.join(' | '));

  // 5) 高亮基于校准轨
  await seekSettled(579);
  check('t=579 → S1 (S2 starts 580)', (await vis()) === 'cue-S1', await vis());
  await seekSettled(580);
  check('t=580 → S2 (calibrated start)', (await vis()) === 'cue-S2', await vis());
  await seekSettled(1180);
  check('t=1180 → S3 (S2 ends at 1180)', (await vis()) === 'cue-S3', await vis());

  // 6) 校准轨显示在时间轴（只读）：核对块 data-start-ms
  const blockTimes = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid=cue-block]')).map((b) => `${b.getAttribute('data-cue-id')}:${b.getAttribute('data-start-ms')}-${b.getAttribute('data-end-ms')}`));
  check('timeline blocks show calibrated times', blockTimes.includes('cue-S2:580-1180'), blockTimes.join(' | '));

  // 7) 导出基于同一映射版本 + sync 块
  const pkg = await page.evaluate(() => window.__WB__.exportPackage());
  check('export active sync', pkg.sync.active === true, JSON.stringify({ active: pkg.sync.active, adopted: pkg.sync.adopted }));
  check('export cues calibrated', pkg.cues.find((c) => c.id === 'cue-S2').startMs === 580, pkg.cues.find((c) => c.id === 'cue-S2').startMs);
  check('export per-cue sync block present', !!pkg.cues.find((c) => c.id === 'cue-S2').sync, JSON.stringify(pkg.cues.find((c) => c.id === 'cue-S2').sync));
  check('export publishable', pkg.validation.publishable === true, JSON.stringify(pkg.validation));
  check('export anchors = applied', pkg.sync.anchors.length === 3 && pkg.sync.mappingRevision === pkg.revision);

  // 8) 撤销采用 → 回原轨（整套映射撤销）
  await page.evaluate(() => window.__WB__.revertSync());
  await sleep(200);
  s = await state();
  disp = await display();
  check('revert → unadopted', s.syncStatus === 'unadopted', s.syncStatus);
  check('revert → original times', disp.find((c) => c.id === 'cue-S2').startMs === 400, disp.find((c) => c.id === 'cue-S2').startMs);

  // 9) 改中间锚（候选）不影响已采用的旧结果（先重新采用再看）
  await page.evaluate(() => window.__WB__.adoptSync());
  await sleep(150);
  const beforeDisp = await display();
  // 改中间锚 a1 target 1500（仅候选，不采用）
  await page.evaluate(() => window.__WB__.setSyncAnchors([
    { id: 'anchor-a', sourceMs: 0, targetMs: 100 },
    { id: 'anchor-b', sourceMs: 1000, targetMs: 1500 },
    { id: 'anchor-c', sourceMs: 2000, targetMs: 2100 },
  ]));
  await sleep(150);
  const afterDisp = await display();
  check('editing candidate anchor does not change adopted result', JSON.stringify(beforeDisp) === JSON.stringify(afterDisp), 'candidate anchors edited but adopted unchanged');

  // 10) 候选锚点编辑进入撤销栈，可撤销回到原候选
  await page.evaluate(() => window.__WB__.undo());
  await sleep(150);
  s = await state();
  check('undo restores previous candidate anchors', s.sync.anchors.find((a) => a.id === 'anchor-b').targetMs === 1300, s.sync.anchors.find((a) => a.id === 'anchor-b').targetMs);

  // 11) 锚范围之外（待校准）阻止发布
  await page.evaluate(() => window.__WB__.setSyncAnchors([{ id: 'x', sourceMs: 0, targetMs: 0 }, { id: 'y', sourceMs: 1000, targetMs: 1300 }]));
  await sleep(120);
  await page.evaluate(() => window.__WB__.revertSync());
  await sleep(120);
  await page.evaluate(() => window.__WB__.adoptSync([{ id: 'x', sourceMs: 0, targetMs: 0 }, { id: 'y', sourceMs: 1000, targetMs: 1300 }]));
  await sleep(150);
  const pkg2 = await page.evaluate(() => window.__WB__.exportPackage());
  check('out-of-range cues block publish', pkg2.validation.publishable === false && pkg2.validation.uncalibratedCueIds.length > 0, JSON.stringify({ pub: pkg2.validation.publishable, uncal: pkg2.validation.uncalibratedCueIds }));

  check('no unexpected console errors', errs.length === 0, errs.join(' | '));

  await page.screenshot({ path: SHOT + '/sync-final.png', fullPage: false });
} catch (e) {
  check('script completed without exception', false, e.message);
} finally {
  await browser.close();
  fs.writeFileSync(SHOT + '/results.json', JSON.stringify(out, null, 2));
  const pass = out.filter((o) => o.ok).length;
  console.log(`\n${pass}/${out.length} PASS`);
}
