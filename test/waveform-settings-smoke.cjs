'use strict';

const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');

if(!process.versions.electron) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cyberviewer-waveform-settings-'));
  const frame=Buffer.alloc(417); frame.set([0xff,0xfb,0x90,0]);
  fs.writeFileSync(path.join(dir,'Track.mp3'),Buffer.concat(Array(2300).fill(frame)));
  const env={...process.env,CV_WAVEFORM_SETTINGS_DIR:dir}; delete env.ELECTRON_RUN_AS_NODE;
  for(const phase of ['clear','reopen']) {
    const result=require('node:child_process').spawnSync(require('electron'),[__filename],{
      env:{...env,CV_WAVEFORM_SETTINGS_PHASE:phase},encoding:'utf8',windowsHide:true,timeout:70000
    });
    process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
    if(result.error || result.status!==0) { console.error(result.error || 'Settings smoke exited '+result.status); process.exit(1); }
    if(phase==='clear') assert.equal(fs.readdirSync(path.join(dir,'waveform_cache')).filter(name=>name.endsWith('.json')).length,0);
  }
  console.log('Waveform settings profile/screenshots: '+dir); process.exit(0);
} else {
  const {app,BrowserWindow}=require('electron');
  const dir=process.env.CV_WAVEFORM_SETTINGS_DIR,phase=process.env.CV_WAVEFORM_SETTINGS_PHASE;
  if(!dir || !path.basename(dir).startsWith('cyberviewer-waveform-settings-')) throw Error('Isolated profile required');
  app.disableHardwareAcceleration(); app.setPath('userData',dir); process.argv.push('--startup');
  if(phase==='clear') fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({app:{language:'es',restoreSession:false,
    closeChoiceMade:true,closeToTray:false,checkUpdatesOnStartup:false,toggleHotkey:'disabled',videoAutoplay:false,
    autoBackup:{enabled:false}},window:{width:1100,height:800,maximized:false}}));
  require('../main');
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function until(check,label,timeout=15000) {
    const start=Date.now(); while(Date.now()-start<timeout) {if(await check()) return; await delay(50);}
    throw Error('Timed out: '+label);
  }
  const watchdog=setTimeout(()=>{console.error('Waveform settings timeout');app.exit(1);},60000);
  app.whenReady().then(async()=>{
    let win;
    await until(()=>(win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('CyberViewer.html'))),'window');
    win.webContents.setBackgroundThrottling(false);
    win.show();
    const evaluate=body=>win.webContents.executeJavaScript('(async()=>{'+body+'})()',true);
    await until(()=>evaluate('return window.CVWorkspace?.ready;'),'workspace');
    const source=path.join(dir,'Track.mp3');
    await evaluate('await openImagePath('+JSON.stringify(source)+');');
    await until(()=>evaluate('return state.images[state.current]?.loaded && !state.transitioning;'),'audio loaded');
    await until(()=>evaluate('const e=window.CVVideo.element; return window.CVAudioWaveform.diagnostics().known>0 && !window.CVAudioWaveform.diagnostics().queued && e.buffered.length && e.buffered.end(e.buffered.length-1)>30.5;'),'initial waveform and stable playback window');
    if(phase==='reopen') {
      await evaluate('openConfig();');
      assert.equal(await evaluate('return $("cfg-thumbnail-cache-limit").value;'),'1');
      assert.equal(await evaluate('return $("cfg-waveform-cache-limit").value;'),'1');
      assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().restored;'),false);
      assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().skipped;'),0);
      console.log('PASS cleared waveform and damage do not return after process restart');
    } else {
      await evaluate('window.CVAudioWaveform.markSkipped(state.images[state.current],45,window.CVVideo.element.duration);');
      const sessionStore=new (require('../lib/session-store').SessionStore)(dir);
      sessionStore.write({version:1,activeId:'tab-1',tabs:[{id:'tab-1',path:source,name:'Track.mp3',view:{videoTime:12}}]});
      const sessionBefore=fs.readFileSync(sessionStore.file);
      const sourceHash=()=>crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
      const beforeHash=sourceHash();
      const thumbnailDir=path.join(dir,'thumb_cache');
      fs.writeFileSync(path.join(thumbnailDir,'size-one.jpg'),Buffer.alloc(12));
      fs.writeFileSync(path.join(thumbnailDir,'size-two.jpg'),Buffer.alloc(8));
      const before=await evaluate('const e=window.CVVideo.element; return {time:e.currentTime,url:window.CVVideo.sourceUrl(),file:state.images[state.current].file.path};');
      await evaluate('openConfig(); setActiveConfigTab("backup"); $("cfg-waveform-cache-row").scrollIntoView({block:"center"});');
      await until(()=>evaluate('return Number($("cfg-waveform-cache-size").dataset.bytes)>0;'),'size displayed');
      await until(()=>evaluate('return $("cfg-thumbnail-cache-size").dataset.bytes==="20";'),'thumbnail size displayed');
      for(const code of await evaluate('return CVI18n.languages.CODES;')) {
        await evaluate('state.settings.app.language='+JSON.stringify(code)+'; CVI18n.setLanguage('+JSON.stringify(code)+'); updateLanguage();');
        assert.ok(await evaluate('return ["thumbnail","waveform"].every(kind=>{const output=$("cfg-"+kind+"-cache-size"),limit=$("cfg-"+kind+"-cache-limit"),bar=$("cfg-"+kind+"-cache-usage"),percent=Number(output.dataset.bytes)/(Number(limit.value)*1048576)*100;return output.textContent===CVI18n.t("cfg_cache_usage",{used:formatBytes(Number(output.dataset.bytes)),limit:limit.selectedOptions[0].textContent,percent:CVI18n.formatNumber(percent,{maximumFractionDigits:1})}) && !bar.hidden && Math.abs(bar.value-Math.min(100,percent))<.001;});'),'Localized cache usage '+code);
      }
      await evaluate('state.settings.app.language="es"; CVI18n.setLanguage("es"); updateLanguage();');
      for(const theme of await evaluate('return CV_THEMES;')) {
        await evaluate('applyAppearanceTheme('+JSON.stringify(theme)+'); $("cfg-waveform-cache-row").scrollIntoView({block:"center"});');
        await evaluate('await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));');
        await delay(650);
        const colors=await evaluate('const b=$("cfg-clear-waveform-cache"), sample=document.createElement("span"); sample.style.color="var(--cyber-accent2-ink)"; document.body.append(sample); const expected=getComputedStyle(sample).color; sample.remove(); return {theme:document.documentElement.dataset.theme,color:getComputedStyle(b).color,expected,disabled:b.disabled};');
        assert.equal(colors.color,colors.expected,JSON.stringify(colors));
        console.log('PASS theme cache action color '+JSON.stringify(colors));
        assert.ok(await evaluate('const e=$("cfg-waveform-cache-row"); return e.scrollWidth<=e.clientWidth;'),'No horizontal overflow in '+theme);
        fs.writeFileSync(path.join(dir,'waveform-settings-'+theme+'.png'),(await win.webContents.capturePage()).toPNG());
      }
      fs.writeFileSync(path.join(thumbnailDir,'size-three.jpg'),Buffer.alloc(10));
      await until(()=>evaluate('return $("cfg-thumbnail-cache-size").dataset.bytes==="30";'),'thumbnail size updates while settings stay open');
      await evaluate('$("cfg-clear-thumbnail-cache").click(); $("btn-confirm-cancel").click();');
      assert.equal((await evaluate('return window.electronAPI.thumbnailCacheStats();')).bytes,30);
      await evaluate('$("cfg-clear-thumbnail-cache").click(); $("btn-confirm-ok").click();');
      await until(()=>evaluate('return !$("cfg-clear-thumbnail-cache").disabled && $("cfg-thumbnail-cache-size").dataset.bytes==="0";'),'thumbnail size after clear');
      assert.ok((await evaluate('return window.electronAPI.waveformCacheStats();')).bytes>0,'Thumbnail clearing preserves waveform cache');
      assert.deepEqual(fs.readFileSync(sessionStore.file),sessionBefore,'Thumbnail clearing preserves saved session');
      assert.equal(sourceHash(),beforeHash,'Thumbnail clearing preserves source audio');
      fs.writeFileSync(path.join(thumbnailDir,'size-again.jpg'),Buffer.alloc(20));
      await until(()=>evaluate('return $("cfg-thumbnail-cache-size").dataset.bytes==="20";'),'new thumbnail data is counted');
      await evaluate('$("cfg-clear-waveform-cache").click();');
      assert.ok(await evaluate('return $("modal-cyber-confirm").classList.contains("active") && $("confirm-detail").textContent===CVI18n.t("cfg_waveform_cache_confirm_detail");'));
      await evaluate('$("btn-confirm-cancel").click();');
      assert.ok((await evaluate('return window.electronAPI.waveformCacheStats();')).bytes>0);
      assert.ok(await evaluate('return window.CVAudioWaveform.diagnostics().skipped>0;'),'Cancel retains damage');
      await evaluate('$("cfg-clear-waveform-cache").click(); $("btn-confirm-ok").click();');
      await until(()=>evaluate('return !$("cfg-clear-waveform-cache").disabled && $("cfg-waveform-cache-size").dataset.bytes==="0";'),'cache cleared');
      assert.deepEqual(fs.readFileSync(sessionStore.file),sessionBefore,'Saved session stays byte-identical');
      assert.equal(sourceHash(),beforeHash,'Audio file stays byte-identical');
      const after=await evaluate('const e=window.CVVideo.element; return {time:e.currentTime,url:window.CVVideo.sourceUrl(),file:state.images[state.current].file.path};');
      assert.deepEqual(after,before,'Clearing does not reload or seek media');
      assert.equal(await evaluate('return window.CVAudioWaveform.diagnostics().skipped;'),0);
      assert.equal((await evaluate('return window.electronAPI.thumbnailCacheStats();')).bytes,20,'Waveform clearing preserves thumbnails');
      await evaluate('closeModal("modal-config"); window.CVVideo.element.muted=true; await window.CVVideo.toggle();');
      await until(()=>evaluate('return window.CVVideo.element.currentTime>.15;'),'playback after clear');
      await evaluate('window.CVVideo.element.pause();');
      assert.equal(await evaluate('return !!window.CVVideo.element.error || document.body.classList.contains("image-error");'),false);
      assert.equal((await evaluate('return window.electronAPI.waveformCacheStats();')).bytes,0);
      console.log('PASS both cache sizes, live updates, six locales, three themes and independent clearing preserve source audio and session');
      fs.writeFileSync(path.join(thumbnailDir,'limit-old.jpg'),Buffer.alloc(700000));
      fs.utimesSync(path.join(thumbnailDir,'limit-old.jpg'),new Date(1000),new Date(1000));
      fs.writeFileSync(path.join(thumbnailDir,'limit-new.jpg'),Buffer.alloc(700000));
      await evaluate('openConfig(); setActiveConfigTab("backup"); for(const id of ["cfg-thumbnail-cache-limit","cfg-waveform-cache-limit"]) { $(id).value="1"; $(id).dispatchEvent(new Event("change",{bubbles:true})); }');
      await until(()=>{const s=JSON.parse(fs.readFileSync(path.join(dir,'settings.json'),'utf8')); return s.app.thumbnailCacheLimitMiB===1 && s.app.waveformCacheLimitMiB===1;},'cache limits saved');
      await until(()=>!fs.existsSync(path.join(thumbnailDir,'limit-old.jpg')),'old thumbnails pruned');
      assert.ok(fs.existsSync(path.join(thumbnailDir,'limit-new.jpg')));
      await evaluate('await refreshThumbnailCacheStats();');
      assert.ok(await evaluate('const bar=$("cfg-thumbnail-cache-usage");return bar.value>60 && bar.value<70;'),'Usage bar reflects real data relative to the new limit');
      await evaluate('$("cfg-thumbnail-cache-limit").value="4"; $("cfg-thumbnail-cache-limit").dispatchEvent(new Event("change",{bubbles:true}));');
      assert.ok(await evaluate('return $("cfg-thumbnail-cache-usage").value<20;'),'Changing the limit immediately rescales the bar');
      await evaluate('$("cfg-thumbnail-cache-limit").value="1"; $("cfg-thumbnail-cache-limit").dispatchEvent(new Event("change",{bubbles:true}));');
      await evaluate('await window.electronAPI.clearThumbnailCache();');
      const usageFile=path.join(thumbnailDir,'usage.jpg');
      for(const [percent,level] of [[79.9,'normal'],[80,'warning'],[94.9,'warning'],[95,'critical'],[100,'critical'],[0,'normal']]) {
        fs.writeFileSync(usageFile,Buffer.alloc(Math.ceil(percent/100*1048576)));
        await evaluate('await refreshThumbnailCacheStats();');
        assert.equal(await evaluate('return $("cfg-thumbnail-cache-usage").dataset.usageLevel;'),level,'Threshold '+percent);
      }
      for(const theme of await evaluate('return CV_THEMES;')) {
        await evaluate('applyAppearanceTheme('+JSON.stringify(theme)+');');
        for(const [percent,token] of [[80,'--cyber-cache-warning'],[95,'--cyber-danger-ink']]) {
          fs.writeFileSync(usageFile,Buffer.alloc(Math.ceil(percent/100*1048576)));
          await evaluate('await refreshThumbnailCacheStats();');
          await evaluate('$("cfg-thumbnail-cache-size").scrollIntoView({block:"center"}); await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));');
          await delay(650);
          const point=await evaluate('const b=$("cfg-thumbnail-cache-usage"),r=b.getBoundingClientRect(),s=document.createElement("span");s.style.color="var('+token+')";document.body.append(s);const color=getComputedStyle(s).color.match(/\\d+/g).map(Number);s.remove();return {x:r.left+r.width*.4,y:r.top+r.height*.5,width:innerWidth,height:innerHeight,color};');
          const shot=await win.webContents.capturePage(),size=shot.getSize(),bitmap=shot.toBitmap();
          const offset=(Math.floor(point.y*size.height/point.height)*size.width+Math.floor(point.x*size.width/point.width))*4;
          const actual=[bitmap[offset+2],bitmap[offset+1],bitmap[offset]];
          const [r,g,b]=actual;
          const matches=theme==='gray' ? Math.max(r,g,b)-Math.min(r,g,b)<=3
            : percent===80 ? r>100 && g>r*.65 && b<g*.65 : r>g*1.4 && r>b*1.1;
          assert.ok(matches,'Rendered warning hue '+JSON.stringify({theme,percent,actual,expected:point.color}));
          fs.writeFileSync(path.join(dir,'cache-warning-'+theme+'-'+percent+'.png'),shot.toPNG());
        }
      }
    }
    clearTimeout(watchdog); app.quit();
  }).catch(error=>{console.error(error);app.exit(1);});
}
