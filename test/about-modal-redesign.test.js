const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const appJs = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'CyberViewer.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const uiI18n = JSON.parse(fs.readFileSync(path.join(root, 'i18n', 'ui.json'), 'utf8'));
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

const SUITE_SLUGS = [
  'cyberclock', 'cyberlauncher', 'cybermanager', 'cybernotes',
  'cyberpaste', 'cybersnap', 'cybertray', 'cyberwall'
];

describe('About modal redesign (CyberFeeds pattern)', () => {
  it('renders the close-only header with glass decor (no title bar)', () => {
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    assert.ok(start >= 0 && end > start);
    const tpl = appJs.slice(start, end);
    // CyberFeeds header: spacer + close button only, no modal-title
    assert.match(tpl, /class="about-header-spacer"/);
    assert.match(tpl, /id="about-close-btn"/);
    assert.doesNotMatch(tpl, /modal-title/);
    // Glass decor behind the content: hairline only (corner glows removed —
    // their brightest core sat on the top edge and read as a hard cut)
    assert.match(tpl, /class="about-glass"/);
    assert.match(tpl, /about-hairline/);
    assert.doesNotMatch(tpl, /about-glow-accent/);
    assert.doesNotMatch(tpl, /about-glow-violet/);
    // close button carries a courtesy tooltip
    assert.match(tpl, /id="about-close-btn" data-tooltip="\$\{t\.close \|\| 'Close'\}"/);
    assert.match(tpl, /class="win-btn modal-close-btn cyber-tooltip"/);
  });

  it('shows the brand, uppercase version label and tagline', () => {
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    const tpl = appJs.slice(start, end);
    assert.match(tpl, /class="about-brand"/);
    assert.match(tpl, /about-brand-viewer">Viewer</);
    assert.match(tpl, /class="about-version-label">\$\{versionLabel\}/);
    assert.match(tpl, /\$\{t\.about_tagline \|\| ''\}/);
    // version label comes from i18n with {version} substitution
    assert.match(appJs, /const versionLabel = \(t\.about_version_label \|\| 'VERSION \{version\}'\)/);
    assert.match(appJs, /\.replace\('\{version\}', version \|\|/);
  });

  it('sections updates and the suite with divider-lined titles', () => {
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    const tpl = appJs.slice(start, end);
    assert.match(tpl, /class="about-section-title">\s*<span class="about-section-rule"><\/span>/);
    assert.match(tpl, /about_updates_heading \|\| t\.menu_updates \|\| 'Updates'/);
    assert.match(tpl, /about_suite_title \|\| 'More from CyberGems'/);
    assert.match(tpl, /class="about-maintenance"/);
  });

  it('keeps the startup check preference in Configuration', () => {
    assert.match(html, /id="cfg-update-notifications" role="switch"/);
    assert.match(appJs, /checkUpdatesOnStartup: \$\('cfg-update-notifications'\)\.checked/);
    assert.doesNotMatch(appJs, /about-auto-update-toggle|about-startup-update-toggle/);
  });

  it('picks 4 random sibling apps from local suite icons (offline-safe)', () => {
    // pool lists every sibling app but never CyberViewer itself
    const suiteStart = appJs.indexOf('const suitePool');
    const suiteEnd = appJs.indexOf('overlay.innerHTML', suiteStart);
    assert.ok(suiteStart >= 0 && suiteEnd > suiteStart);
    const suiteCode = appJs.slice(suiteStart, suiteEnd);
    for (const slug of SUITE_SLUGS) {
      assert.match(suiteCode, new RegExp(`slug: '${slug}', key: 'about_suite_`));
    }
    assert.doesNotMatch(suiteCode, /slug: 'cyberviewer'/);
    // The strip is gated behind the "CyberGems Suggestions" toggle, which also
    // hides the suite view in the tray menu.
    assert.match(appJs, /while \(showSuiteRecommendations && suitePicks\.length < 4 && pool\.length > 0\)/);
    assert.match(appJs, /showSuiteRecommendations !== false/);
    // each strip item links to the app page with a localized pitch tooltip
    assert.match(suiteCode, /assets\/suite\/\$\{app\.slug\}\.png/);
    assert.match(suiteCode, /cybergems\.org\/apps\/\$\{app\.slug\}\//);
    assert.match(suiteCode, /data-tooltip="\$\{pitch\}"/);
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    const tpl = appJs.slice(start, end);
    assert.match(tpl, /\$\{suiteHtml\}/);
    assert.match(tpl, /about_suite_more \|\| 'View all →'/);
    assert.match(tpl, /cybergems\.org\/#apps/);
  });

  it('ships the suite icon assets', () => {
    for (const slug of SUITE_SLUGS) {
      const p = path.join(root, 'assets', 'suite', `${slug}.png`);
      assert.ok(fs.existsSync(p), `missing asset: ${p}`);
      assert.ok(fs.statSync(p).size > 0);
    }
  });

  it('footer keeps the CyberGems brand and the link row', () => {
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    const tpl = appJs.slice(start, end);
    assert.match(tpl, /class="about-footer-brand"[\s\S]*?>&#169; CyberGems &#8226; 2026</);
    assert.match(tpl, /class="about-footer-links"/);
    // CyberFeeds icon set: gem (website), book-open (docs), github, bug (issues), tag, heart
    assert.match(tpl, /\$\{iconHtml\('gem'\)\}/);
    assert.match(tpl, /\$\{iconHtml\('book-open'\)\}/);
    assert.match(tpl, /\$\{iconHtml\('github'\)\}/);
    assert.match(tpl, /\$\{iconHtml\('bug'\)\}/);
    assert.match(tpl, /\$\{iconHtml\('tag'\)\}/);
    assert.match(tpl, /\$\{iconHtml\('heart'\)\}/);
    // old off-pattern footer icons are gone
    assert.doesNotMatch(tpl, /\$\{iconHtml\('globe'\)\}/);
    assert.doesNotMatch(tpl, /\$\{iconHtml\('circle-dot'\)\}/);
    // gem + bug exist in the icon catalog (exact lucide paths, same as CyberFeeds)
    assert.match(appJs, /'gem': '<path d="M6 3h12l4 6-10 13L2 9Z"\/><path d="M11 3 8 9l4 13 4-13-3-6"\/><path d="M2 9h20"\/>'/);
    assert.match(appJs, /'bug': '<path d="m8 2 1\.88 1\.88"\/>/);
    // github uses the lucide path too (was a hand-made approximation)
    assert.match(appJs, /'github': '<path d="M15 22v-4a4\.8 4\.8 0 0 0-1-3\.5c3 0 6-2 6-5\.5/);
    assert.doesNotMatch(appJs, /'github': '<path d="M15 22v-4a4\.8 4\.8 0 0 0-1-3\.5c3 0 6-1\.5 6-6/);
  });

  it('styles the modal like CyberFeeds: transparent overlay and gradient card', () => {
    // lighter, theme-aware backdrop so the app shows through
    assert.match(css, /#about-overlay\s*\{\s*background: rgba\(var\(--cyber-shell-deep-rgb\), var\(--cyber-modal-soft-opacity\)\);\s*backdrop-filter: blur\(4px\);/);
    // 440px gradient card with accent-tinted border
    assert.match(css, /\.about-modal\s*\{\s*max-width: 440px;/);
    assert.match(css, /\.about-modal\s*\{[\s\S]*?background: linear-gradient\(160deg, var\(--cyber-panel\), var\(--cyber-panel-dark\)\);/);
    assert.match(css, /\.about-modal\s*\{[\s\S]*?border: 1px solid rgba\(var\(--cyber-accent-rgb\), 0\.28\);/);
    assert.match(css, /\.about-modal\s*\{[\s\S]*?border-radius: 14px;/);
    // glass decor pieces (hairline only; corner glows removed by request)
    assert.match(css, /\.about-hairline\s*\{[\s\S]*?linear-gradient\(90deg, transparent, rgba\(var\(--cyber-tint-rgb\), 0\.28\), transparent\)/);
    assert.doesNotMatch(css, /\.about-glow/);
    // close-only header: transparent so the gradient flows (no tonal seam)
    assert.match(css, /\.about-modal \.modal-header\s*\{[\s\S]*?background: transparent;/);
    // close hover: subtle ghost background, no clipped pink glow
    assert.match(css, /\.about-modal \.modal-close-btn:hover\s*\{\s*color: var\(--cyber-text\) !important;\s*background: rgba\(var\(--cyber-tint-rgb\), 0\.07\) !important;\s*box-shadow: none !important;/);
    // close tooltip renders below + right-aligned (inside the modal)
    assert.match(css, /\.about-modal \.modal-close-btn\.cyber-tooltip::after\s*\{\s*bottom: auto !important;\s*top: calc\(100% \+ 8px\) !important;/);
    // every About tooltip keeps its full localized label on one line
    assert.match(css, /\.about-modal \.cyber-tooltip::after\s*\{\s*width: max-content;\s*max-width: none !important;\s*white-space: nowrap !important;/);
    // slim visible scrollbar so overflow is discoverable
    assert.match(css, /\.about-modal \.modal-body::-webkit-scrollbar\s*\{\s*width: 6px;\s*display: block;/);
    assert.doesNotMatch(css, /scrollbar-width: none/);
    // tight gap between tagline and formats box (flex margins don't collapse);
    // the box is a flex column so the badge rows keep an even gap
    assert.match(css, /\.about-desc\s*\{[\s\S]*?margin: 0 0 8px;/);
    assert.match(css, /\.about-formats\s*\{[^}]*flex-direction: column;\s*gap: 7px;/);
    assert.match(css, /\.about-formats\s*\{[^}]*margin: 8px 0 0;/);
    // uppercase version label
    assert.match(css, /\.about-version-label\s*\{[\s\S]*?text-transform: uppercase;\s*letter-spacing: 0\.1em;/);
    // section rules + bordered maintenance box + full-width shared modal buttons
    assert.match(css, /\.about-section-rule\s*\{\s*height: 1px;\s*flex: 1;/);
    assert.match(css, /\.about-maintenance\s*\{[\s\S]*?border: 1px solid var\(--cyber-border\);\s*border-radius: var\(--radius-lg\);/);
    assert.match(css, /\.about-action-btn\s*\{[\s\S]*?min-height: 40px;/);
    // custom switch (44x24, accent when active)
    // suite strip items
    assert.match(css, /\.about-suite-app\s*\{[\s\S]*?width: 40px;\s*height: 40px;\s*border-radius: var\(--radius-lg\);/);
  });

  it('localizes the version label and suite strings in English and Spanish', () => {
    assert.equal(uiI18n.en.about_version_label, 'VERSION {version}');
    assert.equal(uiI18n.es.about_version_label, 'VERSIÓN {version}');
    assert.equal(uiI18n.en.about_suite_title, 'More from CyberGems');
    assert.equal(uiI18n.es.about_suite_title, 'Más de CyberGems');
    assert.equal(uiI18n.en.about_suite_more, 'View all →');
    assert.equal(uiI18n.es.about_suite_more, 'Ver todas →');
    for (const key of ['clock', 'launcher', 'manager', 'notes', 'paste', 'snap', 'tray', 'wall']) {
      assert.ok(uiI18n.en[`about_suite_${key}`], `missing EN about_suite_${key}`);
      assert.ok(uiI18n.es[`about_suite_${key}`], `missing ES about_suite_${key}`);
    }
  });

  it('keeps About to a single check action and an accessible result', () => {
    const start = appJs.indexOf('class="about-maintenance"');
    const maintenance = appJs.slice(start, appJs.indexOf('</div>', start));
    assert.ok(start > 0);
    assert.match(maintenance, /id="about-btn-update" class="top-btn btn-cancel about-action-btn about-action-ghost"/);
    assert.match(maintenance, /iconHtml\('rotate-cw'\)/);
    assert.match(maintenance, /id="about-update-status" class="about-update-status" role="status"/);
    assert.doesNotMatch(maintenance, /id="about-btn-(download|install|release)"/);
    assert.doesNotMatch(maintenance, /about-release-notes|about-update-progress/);
  });

  it('spins the refresh icon while the update check runs', () => {
    assert.match(appJs, /classList\.toggle\('spin-icon', checking\)/);
    assert.match(css, /\.about-action-btn \.spin-icon\s*\{\s*animation: about-spin 0\.8s linear infinite;/);
    assert.match(css, /@keyframes about-spin\s*\{/);
  });

  it('explains the update check preference in Configuration in both languages', () => {
    assert.match(html, /id="cfg-update-notifications-desc" data-i18n="about_auto_updates_hint"/);
    assert.match(html, /aria-describedby="cfg-update-notifications-desc"/);
    assert.ok(uiI18n.en.about_auto_updates_hint);
    assert.ok(uiI18n.es.about_auto_updates_hint);
  });

  it('shows installed and latest badges with a muted arrow in the update notice', () => {
    const start = appJs.indexOf('updatePopupEl.innerHTML = `');
    const end = appJs.indexOf('renderedKey = key', start);
    assert.ok(start >= 0 && end > start);
    const tpl = appJs.slice(start, end);
    assert.match(tpl, /class="update-popup-version-tags"/);
    assert.match(tpl, /class="update-popup-badge update-popup-badge-current" aria-label="\$\{\(t\.update_installed_version/);
    assert.match(tpl, /class="update-popup-version-arrow" aria-hidden="true">&#8594;</);
    assert.match(tpl, /class="update-popup-badge update-popup-badge-latest" aria-label="\$\{\(t\.update_available_version/);
    // The installed version is read once from the native bridge and kept for the renderer.
    assert.match(appJs, /let installedVersion = '';/);
    assert.match(appJs, /installedVersion = String\(version \|\| ''\)\.replace\(\/\^v\/i, ''\)/);
    assert.match(css, /\.update-popup-version-tags\s*\{/);
    assert.match(css, /\.update-popup-badge-current\s*\{/);
    assert.match(css, /\.update-popup-badge-latest\s*\{/);
    assert.equal(uiI18n.en.update_installed_version, 'Installed version {version}');
    assert.equal(uiI18n.es.update_installed_version, 'Versión instalada {version}');
    assert.equal(uiI18n.en.update_available_version, 'Available version {version}');
    assert.equal(uiI18n.es.update_available_version, 'Versión disponible {version}');
  });

  it('keeps About actions sentence-case with shared CyberLauncher button styling', () => {
    // .top-btn is uppercase app-wide; About uses sentence-case shared modal buttons.
    assert.match(css, /\.about-action-btn\s*\{[\s\S]*?text-transform: none;/);
    assert.match(css, /\.top-btn\.btn-primary,\s*\.top-btn\.btn-cancel,\s*\.top-btn\.btn-danger\s*\{[\s\S]*?min-height: 40px;[\s\S]*?padding: 9px 16px;[\s\S]*?border-radius: var\(--radius-xl\);[\s\S]*?font-size: 14px;[\s\S]*?font-weight: 500;[\s\S]*?text-transform: none;/);
    assert.match(css, /\.top-btn\.btn-cancel\s*\{\s*border-color: rgba\(var\(--cyber-tint-rgb\), 0\.14\);\s*color: var\(--cyber-text-soft-2\);\s*background: rgba\(var\(--cyber-tint-rgb\), 0\.025\);/);
    assert.match(css, /\.top-btn\.btn-primary\s*\{\s*border-color: rgba\(var\(--cyber-accent-rgb\), 0\.4\);\s*color: var\(--cyber-accent-ink\);\s*background: rgba\(var\(--cyber-accent-rgb\), 0\.2\);\s*font-weight: 700;/);
  });

  it('renders the logo plain: no halo, no pulsing glow (CyberFeeds style)', () => {
    // halo ::before + pulse animations were removed: the glow read as a hard
    // cut against the card top. CyberFeeds shows a plain <img>.
    assert.doesNotMatch(css, /\.about-logo-wrap::before/);
    assert.doesNotMatch(css, /about-logo-halo/);
    assert.doesNotMatch(css, /about-logo-glow/);
    assert.doesNotMatch(css, /\.about-logo\s*\{[\s\S]*?filter: drop-shadow/);
    assert.match(css, /\.about-logo\s*\{[\s\S]*?width: 76px;\s*height: 76px;/);
  });

  it('uses aligned sentence-case labels in both languages', () => {
    assert.equal(uiI18n.en.about_check_updates, 'Check for updates');
    assert.equal(uiI18n.es.about_check_updates, 'Buscar actualizaciones');
    assert.equal(uiI18n.en.about_install_btn, 'Restart to update');
    assert.equal(uiI18n.es.about_install_btn, 'Reiniciar para actualizar');
    assert.equal(uiI18n.en.update_now, 'Update now');
    assert.equal(uiI18n.es.update_now, 'Actualizar ahora');
  });

  it('offers the diagnostics copy button between issues and releases', () => {
    const start = appJs.indexOf('overlay.innerHTML = `');
    const end = appJs.indexOf('overlay.querySelector(\'#about-close-btn\')', start);
    const tpl = appJs.slice(start, end);
    // button right of the bug icon, electron-only (browser preview omits it)
    assert.match(tpl, /\$\{iconHtml\('bug'\)\}<\/a>\s*\$\{isElectron \? `<button\s*type="button"\s*class="about-footer-icon about-diagnostics-btn cyber-tooltip"\s*id="about-btn-diagnostics"/);
    assert.match(tpl, /data-tooltip="\$\{t\.about_copy_diagnostics\}"/);
    assert.match(tpl, /\$\{iconHtml\('clipboard-copy'\)\}<\/button>` : ''\}/);
    // click handler builds the diagnostic snapshot and flashes a check
    assert.match(appJs, /const diagBtn = overlay\.querySelector\('#about-btn-diagnostics'\);/);
    assert.match(appJs, /`CyberViewer \$\{d\.app\}\$\{d\.portable \? ' \(Portable\)' : ''\}`/);
    assert.match(appJs, /navigator\.clipboard\.writeText\(lines\.join\('\\n'\)\)/);
    assert.match(appJs, /diagBtn\.innerHTML = iconHtml\('check'\);/);
    assert.match(appJs, /1800\);/);
    // icons + i18n keys
    assert.match(appJs, /'clipboard-copy': '<path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"\/>/);
    assert.match(appJs, /'check': '<path d="M20 6 9 17l-5-5"\/>'/);
    assert.equal(uiI18n.en.about_copy_diagnostics, 'Copy diagnostic info');
    assert.equal(uiI18n.es.about_copy_diagnostics, 'Copiar info de diagnóstico');
    assert.equal(uiI18n.en.about_diagnostics_copied, 'Diagnostic info copied');
    assert.equal(uiI18n.es.about_diagnostics_copied, 'Info de diagnóstico copiada');
    // main-process handler + preload bridge
    assert.match(mainJs, /function getDiagnosticsSnapshot\(\) \{\s*return \{\s*app: app\.getVersion\(\),/);
    assert.match(mainJs, /ipcMain\.handle\('get-diagnostics', \(\) => getDiagnosticsSnapshot\(\)\)/);
    assert.match(mainJs, /electron: process\.versions\.electron,/);
    assert.match(mainJs, /osRelease: os\.release\(\),/);
    assert.match(mainJs, /portable: isPortableBuild\(\)/);
    assert.match(mainJs, /const os = require\('os'\);/);
    assert.match(preloadJs, /getDiagnostics: \(\) => ipcRenderer\.invoke\('get-diagnostics'\),/);
    // green flash while copied
    assert.match(css, /\.about-diagnostics-btn\.about-diagnostics-copied\s*\{\s*color: var\(--cyber-accent3-ink\);/);
  });
});
