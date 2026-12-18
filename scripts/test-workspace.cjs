'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cyberviewer-workspace-test-'));
const electron = require('electron');
const runner = path.join(__dirname, '..', 'test', 'workspace-smoke.cjs');
for (const phase of ['history', 'initial', 'sidebar-manual', 'restore', 'overflow', 'session-close', 'no-restore-setup', 'no-restore', 'welcome', 'welcome-session', 'welcome-restore']) {
  if (phase === 'restore') fs.renameSync(path.join(dataDir, 'three #ñ %.png'), path.join(dataDir, 'three-moved.png'));
  let originalSession = null;
  if (phase === 'sidebar-manual') {
    const sessionPath = path.join(dataDir, 'session.json');
    originalSession = fs.readFileSync(sessionPath);
    const session = JSON.parse(originalSession);
    session.activeId = session.tabs.find(tab => tab.sidebarOpen === true).id;
    fs.writeFileSync(sessionPath, JSON.stringify(session));
  }
  if (phase === 'welcome-session') {
    const settingsFile = path.join(dataDir, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    settings.app.restoreSession = true;
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
    for (const suffix of ['', '.bak', '.tmp']) fs.rmSync(path.join(dataDir, 'session.json' + suffix), { force: true });
  }
  if (phase === 'overflow') {
    const settingsFile = path.join(dataDir, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    settings.app.restoreSession = true;
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
    const tabs = Array.from({ length: 40 }, (_, index) => {
      const file = path.join(dataDir, `overflow-${index === 38 ? 1 : index + 1}.png`);
      if (index !== 38) fs.copyFileSync(path.join(dataDir, 'one.png'), file);
      return { id: `tab-${index + 1}`, path: file, name: path.basename(file), view: {} };
    });
    fs.writeFileSync(path.join(dataDir, 'session.json'), JSON.stringify({
      version: 1, tabs, activeId: tabs[tabs.length - 1].id
    }));
  }
  const environment = { ...process.env, CV_WORKSPACE_TEST_DIR: dataDir, CV_WORKSPACE_TEST_PHASE: phase };
  delete environment.ELECTRON_RUN_AS_NODE;
  const outputPath = path.join(dataDir, phase + '.log');
  const outputFd = fs.openSync(outputPath, 'w');
  let result;
  try {
    result = spawnSync(electron, [runner], {
      env: environment, windowsHide: true, timeout: 90000, stdio: ['ignore', outputFd, outputFd]
    });
  } finally {
    fs.closeSync(outputFd);
    if (originalSession) fs.writeFileSync(path.join(dataDir, 'session.json'), originalSession);
  }
  console.log(fs.readFileSync(outputPath, 'utf8'));
  if (result.error || result.status !== 0) {
    console.error(result.error || 'Electron smoke test exited with ' + result.status);
    console.error('Isolated test data: ' + dataDir);
    process.exit(1);
  }
}
console.log('Isolated test data and screenshots: ' + dataDir);
