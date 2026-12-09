'use strict';

// Audits every !important declaration of the rendered app: it drops the
// priority of one declaration at a time and compares the computed value of that
// property on every affected element and descendant, in all three themes.
// A declaration whose removal changes nothing is reported as redundant, and a
// full computed-style signature can be snapshotted before and after a cleanup
// to prove that nothing visible changed.
//
// Usage:
//   node scripts/audit-css-important.cjs --check --snapshot before.json
//   node scripts/audit-css-important.cjs --snapshot after.json
//
// Only plain style rules are checked. Rules under @media, and selectors with
// dynamic pseudo-classes or pseudo-elements, are skipped: their effect depends
// on state the audit does not reproduce.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.versions.electron) {
  const args = process.argv.slice(2);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-css-audit-'));
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...args], {
    env: { ...process.env, CV_CSS_AUDIT_DIR: dir },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 600000
  });
  console.log(result.stdout || '');
  if (result.stderr) console.error(result.stderr);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(result.status === 0 ? 0 : 1);
}

const { app, BrowserWindow } = require('electron');
const dataDir = process.env.CV_CSS_AUDIT_DIR;
if (!dataDir || !path.basename(dataDir).startsWith('cyberviewer-css-audit-')) throw new Error('Isolated profile required');
app.setPath('userData', dataDir);
app.setName('CyberViewer CSS Audit');
process.argv.push('--startup');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  app: {
    language: 'en', onboardingDone: true, checkUpdatesOnStartup: false, toggleHotkey: 'disabled',
    contextMenuEnabled: false, closeChoiceMade: true, closeToTray: false, autoBackup: { enabled: false }
  },
  window: { width: 1400, height: 900, maximized: false }
}));
require('../main');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback, label) {
  const start = Date.now();
  while (Date.now() - start < 20000) { if (await callback()) return; await delay(100); }
  throw Error('Timed out: ' + label);
}

app.whenReady().then(async () => {
  let win;
  await waitFor(() => (win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('CyberViewer.html'))), 'window');
  const evaluate = body => win.webContents.executeJavaScript('(async()=>{' + body + '})()', true);
  await waitFor(() => evaluate('return !!(window.CVWorkspace && window.CVWorkspace.ready);'), 'workspace');

  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const snapshotOnly = args.includes('--snapshot-only');
  const snapshotIndex = args.indexOf('--snapshot');
  const snapshotPath = snapshotIndex >= 0 ? args[snapshotIndex + 1] : null;
  const themes = ['cyberviewer', 'gray', 'light'];
  const snapshots = {};
  const redundant = {};

  for (const theme of themes) {
    await evaluate(`applyAppearanceTheme('${theme}', '#00d4ff');`);
    await delay(400);
    const result = await evaluate(`
      const skip = /:(hover|focus|focus-visible|active|checked|disabled|open|target|visited|indeterminate|invalid|valid|placeholder-shown|user-invalid)\\b|::/;
      const sheets = [...document.styleSheets];
      const candidates = [];
      sheets.forEach((sheet, si) => {
        let rules; try { rules = sheet.cssRules; } catch (_) { return; }
        [...rules].forEach((rule, ri) => {
          if (!rule.style || rule.type !== 1) return;
          const selector = rule.selectorText || '';
          if (!selector || skip.test(selector)) return;
          let matches; try { matches = [...document.querySelectorAll(selector)]; } catch (_) { return; }
          if (!matches.length) return;
          for (let p = 0; p < rule.style.length; p++) {
            const name = rule.style[p];
            if (rule.style.getPropertyPriority(name) !== 'important') continue;
            candidates.push({ si, ri, selector, name, value: rule.style.getPropertyValue(name) });
          }
        });
      });
      const affectedFor = matches => {
        const set = new Set();
        for (const root of matches) { set.add(root); root.querySelectorAll('*').forEach(el => set.add(el)); }
        return [...set];
      };
      const found = [];
      const analyze = ${!snapshotOnly};
      if (analyze) for (const candidate of candidates) {
        const rule = sheets[candidate.si].cssRules[candidate.ri];
        const matches = [...document.querySelectorAll(candidate.selector)];
        const affected = affectedFor(matches);
        const read = () => affected.map(el => getComputedStyle(el).getPropertyValue(candidate.name));
        const before = read();
        rule.style.setProperty(candidate.name, candidate.value);
        const after = read();
        rule.style.setProperty(candidate.name, candidate.value, 'important');
        if (before.every((value, i) => value === after[i])) {
          found.push({ selector: candidate.selector, prop: candidate.name, value: candidate.value });
        }
      }
      const signature = [...document.querySelectorAll('*')].map(el => {
        const style = getComputedStyle(el);
        // Sorted entries: the hash must not depend on property order.
        const entries = [];
        for (let i = 0; i < style.length; i++) entries.push(style[i] + ':' + style.getPropertyValue(style[i]));
        entries.sort();
        let hash = 2166136261;
        for (const entry of entries) {
          for (let c = 0; c < entry.length; c++) { hash ^= entry.charCodeAt(c); hash = Math.imul(hash, 16777619); }
        }
        return el.tagName + '#' + (el.id || '') + '.' + (el.className || '') + '=' + (hash >>> 0);
      });
      return { found, candidates: candidates.length, signature };
    `);
    redundant[theme] = result.found;
    snapshots[theme] = result.signature;
    console.log(`THEME ${theme}: ${result.candidates} checked, ${result.found.length} redundant`);
  }

  if (snapshotPath) fs.writeFileSync(snapshotPath, JSON.stringify(snapshots, null, 2));
  if (check) {
    const key = entry => entry.selector + '|' + entry.prop;
    const intersection = redundant.cyberviewer
      .filter(entry => ['gray', 'light'].every(theme => redundant[theme].some(other => key(other) === key(entry))));
    console.log('REDUNDANT ' + JSON.stringify(intersection, null, 2));
    console.log('REDUNDANT-COUNT ' + intersection.length);
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
