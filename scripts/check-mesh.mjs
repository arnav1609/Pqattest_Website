import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

// An element can be "visible" in Playwright while a growing canvas pushes it
// thousands of pixels below the visible screen. Check actual on-screen tiles.
const file = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL('../dist-single/pq-attest-explorer.html', import.meta.url);
const browser = await chromium.launch({channel:process.env.PQ_CHROME_CHANNEL || undefined, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
async function visibleTiles(page) {
  return page.locator('.mesh-map button').evaluateAll(buttons => buttons.every(b => {
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
}
try {
  for (const phone of [false, true]) {
    const context = await browser.newContext({viewport:phone?{width:390,height:844}:{width:1920,height:1080},offline:true,hasTouch:phone,isMobile:phone});
    const page = await context.newPage(), errors = [];
    page.on('pageerror',e => errors.push(e.message));
    await page.goto(file.href);
    await page.locator('.room-chip').click();
    const toggle = page.locator('#mesh-switch');
    const activate = button => phone ? button.tap() : button.click();
    await activate(toggle);
    assert.equal(await page.locator('.mesh-map button').count(),6);
    assert.equal(await page.locator('.mesh-map svg line').count(),7);
    assert.ok(await visibleTiles(page),'All six tiles must be on screen and hit-testable on entry');
    const height = await page.locator('#stage').evaluate(el=>el.clientHeight);
    // Wait through the cleanroom handoff and multiple renderer resize callbacks.
    await page.waitForTimeout(2800);
    assert.ok(await visibleTiles(page),'The map must remain on screen after the chip handoff');
    assert.equal(await page.locator('#stage').evaluate(el=>el.clientHeight),height);
    const play = page.locator('#mesh-play');
    await activate(play);
    await page.waitForFunction(()=>!document.querySelector('.mesh-packet').hidden);
    await page.waitForFunction(()=>document.querySelector('.mesh-location').textContent.includes('Router'));
    await activate(play);
    const paused = await page.evaluate(()=>window.__pq.st.storyTime);
    for (let i=0;i<2;i++) {
      await activate(toggle);
      assert.equal(await page.locator('#stage canvas').isVisible(),true);
      await activate(toggle);
      assert.equal(await page.evaluate(()=>window.__pq.st.storyTime),paused);
      assert.ok(await visibleTiles(page));
    }
    await activate(play);
    await activate(toggle); await activate(toggle);
    await page.waitForFunction(t=>window.__pq.st.playing && window.__pq.st.storyTime>t,paused);
    await activate(play);
    if (process.env.PQ_SCREENSHOTS) await page.screenshot({path:join(process.env.PQ_SCREENSHOTS,phone?'2D-phone.png':'2D-desktop.png')});
    await activate(page.locator('.mesh-map [data-tile="4"]'));
    await page.waitForFunction(()=>document.activeElement.id==='insp' && document.querySelector('#insp .stats').getBoundingClientRect().bottom<innerHeight);
    assert.match(await page.locator('#insp > .stats').innerText(),/5,802/);
    assert.deepEqual(errors,[]);
    console.log('PASS',phone?'touch':'desktop','offline cleanroom, stable visible tiles, playback, pause, four paused toggles, live switch and inspection');
    await context.close();
  }
  const context = await browser.newContext({offline:true,reducedMotion:'reduce'});
  const page = await context.newPage();
  await page.addInitScript(()=>{
    window.webglAttempts=0;
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...rest){
      if(type.includes('webgl')) window.webglAttempts++;
      return original.call(this,type,...rest);
    };
  });
  const direct = new URL(file);
  direct.searchParams.set('view','2d'); direct.hash='explore';
  await page.goto(process.argv[3] ? pathToFileURL(resolve(process.argv[3])).href : direct.href);
  await page.locator('.mesh-map').waitFor();
  assert.equal(await page.evaluate(()=>window.webglAttempts),0);
  await page.locator('#mesh-play').focus(); await page.keyboard.press('Enter');
  assert.match(await page.locator('#cap').innerText(),/Memory stores/);
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.locator('.fallback-route [data-sel^="r"]').evaluateAll(items=>items.map(b=>b.dataset.sel)),['r2','r1','r0','r3']);
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#cap').innerText(),/No packet entered/);
  await page.locator('#mesh-switch').click();
  await page.locator('#stage canvas').waitFor();
  assert.ok(await page.evaluate(()=>window.webglAttempts>0));
  await page.evaluate(()=>document.querySelector('#stage canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('.mesh-map').waitFor();
  assert.match(await page.locator('#cap').innerText(),/No packet entered/);
  console.log('PASS direct 2D, zero WebGL requests before opt-in, reduced motion, keyboard, ordered ACK and fallback after context loss');
  await context.close();
} finally { await browser.close(); }
