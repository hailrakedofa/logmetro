// Exercise the shipped file:// entry point, never a dev server or a wallet.
const { chromium } = require('playwright');
const axe = require('axe-core');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const sample = require('../examples/interchange.json');
const artifact = path.resolve(process.argv[2] || 'Logmetro.html');
const example = () => structuredClone(sample.result);
const url = pathToFileURL(artifact).href;
const issues = [], requests = [];
let checks = 0, accessibility = 0, layouts = 0;
const equal = (actual, expected, label) => {
  assert.deepEqual(actual, expected, label);
  checks++;
};
const one = (log, index) => ({ ...structuredClone(log), logIndex:'0x' + index.toString(16) });
const word = n => '0x' + BigInt(n).toString(16).padStart(64,'0');
const hash = '0x' + 'ac'.repeat(32);

async function attach(browser, options = {}) {
  const page = await browser.newPage({
    viewport:{ width:1440, height:1014 }, offline:true, reducedMotion:'reduce', ...options
  });
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => issues.push(error.message));
  page.on('console', message => { if (message.type() === 'error') issues.push(message.text()); });
  page.on('request', request => {
    if (!request.url().startsWith('blob:') && request.url() !== url) requests.push(request.url());
  });
  await page.goto(url);
  await page.evaluate(axe.source);
  return page;
}

async function audit(page, name) {
  const failures = await page.evaluate(async () => (await axe.run(document)).violations.map(v => ({
    rule:v.id, nodes:v.nodes.slice(0,2).map(n => [n.target, n.failureSummary])
  })));
  equal(failures, [], 'axe: ' + name + ' ' + JSON.stringify(failures));
  accessibility++;
}

async function layout(page, width, name) {
  await page.setViewportSize({ width, height:880 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const errors = await page.evaluate(() => {
    const bad = [];
    const visible = e => e && e.getBoundingClientRect().width > 0;
    if (document.documentElement.scrollWidth > window.innerWidth) bad.push('document width');
    for (const selector of ['dialog[open]', '.amount', '.tools', '.ticketTop', '.addressText', '.netRow', '.mast', '.stations', '.problem']) {
      for (const e of document.querySelectorAll(selector)) {
        if (visible(e) && e.scrollWidth > e.clientWidth + 1) bad.push(selector + ' overflow');
      }
    }
    const rows = [...document.querySelectorAll('.route')];
    for (const row of rows) {
      const outer = row.getBoundingClientRect();
      for (const el of row.querySelectorAll('.mapnum,.compact,.amount,.rail,.rail svg')) {
        if (!visible(el)) continue;
        const box = el.getBoundingClientRect();
        if (box.y + 1 < outer.y || box.bottom > outer.bottom + 1) bad.push('row overlap ' + el.tagName);
      }
      const rail = row.querySelector('.rail');
      if (visible(rail)) {
        const stations = [...document.querySelectorAll('.stations button')];
        const dots = [...rail.querySelectorAll('circle')];
        if (dots.length !== 2) bad.push('station dots');
        for (const [i, name] of ['from','to'].entries()) {
          const control = stations[Number(rail.dataset[name])].getBoundingClientRect();
          const dot = dots[i].getBoundingClientRect();
          if (Math.abs(control.x + control.width / 2 - dot.x - dot.width / 2) > 1) bad.push('misaligned ' + name);
        }
      }
    }
    return [...new Set(bad)];
  });
  equal(errors, [], name + ' at ' + width + 'px: ' + errors.join(', '));
  layouts++;
}

async function download(page, selector, scope, name) {
  await page.click('#export');
  if (scope === 'full') await page.locator('#exportFull').check();
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  if (name) equal(file.suggestedFilename(), name);
  const text = fs.readFileSync(await file.path(), 'utf8');
  await file.delete();
  return text;
}

async function run(browser) {
  const page = await attach(browser);
  const $ = s => page.locator(s);
  const text = s => $(s).innerText();
  const click = s => $(s).click();
  const enter = async json => {
    await click('#open');
    await $('#input').fill(typeof json === 'string' ? json : JSON.stringify(json));
    await click('#mapBtn');
  };
  const escape = () => page.keyboard.press('Escape');
  const widths = [320,345,360,390,412,470,471,510,600,680,681,768,820,960,961,1024,1180,1280,1440,1920];

  equal(await text('#count'), '8 movements from 7 logs');
  equal(await $('.route').count(), 8);
  equal(await text('.route[aria-pressed=true] .mapnum'),'#29');
  equal(await text('#detail .big'), '2,400');
  equal(await text('#issues'), '1 skipped');
  equal(await $('.stations button').count(), 5);
  equal(await $('.route .rail svg').count(), 8);
  equal(await page.evaluate(() => document.querySelectorAll('script[src],link[rel=stylesheet],iframe').length), 0);
  await audit(page,'initial');
  if (process.env.SCREENSHOT_PATH) await page.screenshot({ path:process.env.SCREENSHOT_PATH, fullPage:true });
  for (const width of widths) await layout(page,width,'example');
  await layout(page,1440,'desktop');
  await click('#tryTrace');
  equal(await text('#net .netRow strong'), '+50');
  equal(await text('#net .netRow p'), '2,400 in − 2,350 out');
  equal(await $('.route').count(), 2);
  equal(await text('#visible'), '2 of 8');
  await audit(page,'address delta');
  await click('#export');
  equal(await $('#exportFiltered').isChecked(),true);
  equal(await text('#filteredCount'),'2 movements');
  equal(await text('#fullCount'),'8 movements');
  equal((await text('#scope')).includes('all matching pages'),true);
  equal((await text('#jsonScope')).includes('Omits transaction and block hashes'),true);
  await $('#exportFiltered').focus();
  await page.keyboard.press('ArrowRight');
  equal(await $('#exportFull').isChecked(),true);
  equal((await text('#scope')).includes('8 movements'),true);
  await audit(page,'filtered export dialog');
  await layout(page,320,'export scope');
  await layout(page,1440,'export scope');
  await escape();
  const routeNotes = await download(page,'#downloadNotes',undefined,'logmetro-filtered-notes.txt');
  equal(routeNotes.includes('Filtered map'),true);
  equal(routeNotes.split('\n').filter(l => l.startsWith('#')).map(l => l.split(' ')[0]),['#29','#30']);
  equal(/0x/.test(routeNotes),false);
  const stationReport = JSON.parse(await download(page,'#downloadJson',undefined,'logmetro-filtered-report.json'));
  equal(stationReport.schema,'logmetro/filtered-1');
  equal(stationReport.decodedLogs,2);
  equal(stationReport.movements.map(m => m.quantity),['2400','2350']);
  equal(Object.values(stationReport.stations),['A','B','C']);
  equal(Object.values(stationReport.contracts),['T1']);
  equal(Object.hasOwn(stationReport,'skipped'),false);
  await click('#clear');

  await click('#next');
  equal(await text('#detail .big'), '2,350');
  await click('#prev');
  equal(await text('#detail .big'), '2,400');
  await click('#play');
  equal(await $('#play').getAttribute('aria-label'), 'Pause transfers');
  await page.waitForFunction(() => document.querySelector('#pos').textContent.includes('02 /'));
  await click('#play');
  equal(await $('#play').getAttribute('aria-label'), 'Play transfers');
  await $('.route').nth(7).click();
  await click('#play');
  equal(await text('#detail .big'), '2,400');
  await click('#issues');
  equal(await $('#play').getAttribute('aria-label'), 'Play transfers');
  equal(await text('.problem code'), '#32');
  await audit(page,'skipped logs');
  await escape();

  await $('.route').nth(5).click();
  equal(await text('#detail .footnote'), 'Batch item 1 of 2');
  equal(await text('#detail .big'), '3');
  await click('.follow');
  equal(await $('.route').count(), 2);
  equal(await $('.mapnum').allInnerTexts(), ['#35.1','#36']);
  equal(await text('#idFilter'), 'ID 7');
  await $('.stations button').first().click();
  equal(await text('#net .netRow strong'), '+2');
  equal(await text('#net .netRow p'), '3 in − 1 out');
  await audit(page,'traced token');
  const tokenSlice = JSON.parse(await download(page,'#downloadJson'));
  equal(tokenSlice.movements.map(m => [m.logIndex,m.item ?? null,m.batchSize ?? null,m.tokenId]),
    [['35',1,2,'7'],['36',null,null,'7']]);
  equal(tokenSlice.movements.every(m => m.operator !== null),true);
  equal(Object.values(tokenSlice.contracts),['T3']);
  await click('#idFilter');
  equal(await $('.route').count(), 3);
  equal(await $('#net .netRow').count(), 2);
  await click('#clear');
  await $('#asset').selectOption({ label:'T2 · ERC-721' });
  equal(await $('.route').count(), 1);
  equal(await $('#play').isDisabled(), true);
  equal(await text('#detail .big'), '1');
  equal(await $('.ticketMeta code').allInnerTexts(), [sample.result.logs[5].address, '42','1']);
  const nftSlice = JSON.parse(await download(page,'#downloadJson'));
  equal(nftSlice.movements.map(m => [m.layout,m.tokenId]),[['ERC-721','42']]);
  const notes = await download(page,'#downloadNotes','full','logmetro-notes.txt');
  equal(/0x/.test(notes), false);
  equal(notes.includes('#35.2'), true);
  const decoded = JSON.parse(await download(page,'#downloadJson','full','logmetro-report.json'));
  equal(decoded.schema,'logmetro/1');
  equal(decoded.movements.length, 8);
  equal(decoded.syntheticExample, true);
  equal(decoded.movements[5].tokenId, '7');
  equal(decoded.skipped.length, 1);
  equal(JSON.parse(await download(page,'#downloadExample')),sample);
  await click('#find');
  await $('#query').fill('0xno-such-address');
  equal(await $('.searchResult').count(),0);
  await $('#query').fill('41D79133');
  equal(await $('.searchResult').count(),1);
  await audit(page,'search');
  await click('.searchResult');
  equal(await text('#net .netRow strong'), '+50');
  await click('#clear');
  await $('.ticketBody button.roundel').first().click();
  equal(await $('#net .netRow').count(),4);
  await click('#clear');
  for (const selector of ['#help','#export','#open','#meta']) {
    await click(selector);
    await audit(page,selector);
    await escape();
  }

  await enter('{bad');
  equal(await $('#error').isVisible(),true);
  equal(await $('.route').count(),8);
  await audit(page,'invalid paste');
  await $('#input').fill('{"logs":[]}');
  await page.keyboard.press('Control+Enter');
  equal(await text('.empty h2'),'No events in this receipt');
  equal(await $('#find').isDisabled(),true);
  await audit(page,'empty receipt');
  await enter({ logs:[null, { address:'<img src=x onerror=alert(1)>', topics:[] }] });
  equal(await text('.empty h2'),'No supported transfers');
  equal(await $('img').count(),0);
  await click('#issues');
  equal(await $('.problem').count(),2);
  await escape();
  await click('#reset');
  equal(await $('.route').count(),8);

  await click('#open');
  await $('#file').setInputFiles({ name:'large.json', mimeType:'application/json', buffer:Buffer.alloc(2097153) });
  await page.waitForFunction(() => document.querySelector('#error').textContent.includes('2 MiB'));
  await $('#file').setInputFiles({ name:'invalid.json', mimeType:'application/json', buffer:Buffer.from([0xff,0xfe]) });
  await page.waitForFunction(() => document.querySelector('#error').textContent.includes('UTF-8'));
  await $('#file').setInputFiles(path.resolve('examples/interchange.json'));
  // The native dialog closes before its asynchronous close handler clears the controls.
  await page.waitForFunction(() => !document.querySelector('#importDialog').open &&
    !document.querySelector('#input').value && !document.querySelector('#file').value);
  equal(await text('#sourceLabel'),'LOCAL RECEIPT');
  equal(await $('#input').inputValue(),'');
  equal(await $('#file').inputValue(),'');
  equal(await $('.route').count(),8);
  await click('#reset');

  const dragData = await page.evaluateHandle(data => {
    const d = new DataTransfer();
    d.items.add(new File([JSON.stringify(data)], 'page.json', { type:'application/json' }));
    return d;
  }, { logs:Array.from({ length:17 }, (_, i) => one(sample.result.logs[0],i)) });
  await page.dispatchEvent('body','drop',{ dataTransfer:dragData });
  await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('17'));
  equal(await text('#pageCount'),'1 / 3');
  await click('#pageForward');
  equal(await text('#pageCount'),'2 / 3');
  equal(await text('.route[aria-pressed=true] .mapnum'),'#8');
  await click('#prev');
  equal(await text('#pageCount'),'1 / 3');
  await click('#next');
  equal(await text('#pageCount'),'2 / 3');
  await click('#pageForward');
  equal(await text('#pageCount'),'3 / 3');
  equal(await $('.route').count(),1);
  await click('#pageBack');
  equal(await text('#pageCount'),'2 / 3');
  await audit(page,'pagination');
  await $('.stations button').first().click();
  await click('#pageForward');
  equal(await text('#pageCount'),'2 / 3');
  const allPages = JSON.parse(await download(page,'#downloadJson'));
  equal(allPages.movements.map(m => m.logIndex),Array.from({length:17},(_,i) => String(i)));
  equal(await text('#pageCount'),'2 / 3');

  const big = 2n ** 256n - 1n;
  const log = one(example().logs[0],big);
  log.data = word(big);
  log.topics[2] = log.topics[1];
  const block = '0x' + 'de'.repeat(32);
  await enter({ logs:[log], transactionHash:hash, blockHash:block, extra:'not-for-export' });
  await $('.stations button').first().click();
  equal(await text('#net .netRow strong'), '0');
  equal(await text('#detail .big'), big.toLocaleString('en-US'));
  equal(await $('.ticketMeta code').last().innerText(), String(big));
  await audit(page,'self-transfer with large integers');
  for (const width of widths) await layout(page,width,'uint256 and self-transfer');
  await layout(page,1440,'desktop');
  await click('#meta');
  equal(await $('#infoBody code').first().innerText(), hash);
  await escape();
  const finiteSlice = JSON.parse(await download(page,'#downloadJson'));
  equal(finiteSlice.movements[0].quantity,String(big));
  equal(Object.hasOwn(finiteSlice,'transactionHash'),false);
  equal(Object.hasOwn(finiteSlice,'blockHash'),false);
  equal(Object.hasOwn(finiteSlice,'statusReported'),false);
  const report = await download(page,'#downloadJson','full');
  equal(report.includes('not-for-export'),false);
  equal(JSON.parse(report).transactionHash,hash);
  equal(JSON.parse(report).blockHash,block);
  equal(JSON.parse(report).syntheticExample,false);
  equal((await download(page,'#downloadNotes')).includes(hash),false);

  const busy = { logs:Array.from({ length:2000 }, (_, i) => {
    const e = one(sample.result.logs[5],i);
    e.address = '0x' + word(i+9001).slice(-40);
    e.topics = [e.topics[0],word(i*2+1),word(i*2+2),word(big)];
    return e;
  }) };
  await enter(busy);
  equal(await text('#pageCount'),'1 / 667');
  await click('#find');
  equal(await $('.searchResult').count(),60);
  await $('#query').fill('AAA');
  equal(await $('.searchResult .roundel').first().innerText(),'AAA');
  await $('.searchResult').first().click();
  equal(await $('.route').count(),1);
  for (const width of widths) await layout(page,width,'many addresses');
  await click('#clear');
  await click('#reset');
  equal(await $('#infoBody').innerText(),'');
  equal(await $('.searchResult').count(),0);
  equal(await text('#count'),'8 movements from 7 logs');
  await page.close();

  const phone = await attach(browser,{ hasTouch:true, isMobile:true, viewport:{ width:360, height:780 } });
  await audit(phone,'touch example');
  await phone.tap('#tryTrace');
  equal(await phone.locator('#net .netRow strong').innerText(),'+50');
  await phone.tap('#clear');
  await phone.locator('.route').nth(5).tap();
  await phone.tap('.follow');
  equal(await phone.locator('.route').count(),2);
  await audit(phone,'touch filtered');
  await phone.tap('#export');
  equal(await phone.locator('#exportFiltered').isChecked(),true);
  await phone.locator('label').filter({has:phone.locator('#exportFull')}).tap();
  equal(await phone.locator('#exportFull').isChecked(),true);
  await audit(phone,'touch export scope');
  await phone.tap('[aria-label="Close export"]');
  await phone.tap('#open');
  await audit(phone,'touch import');
  await phone.tap('#demo');
  equal(await phone.locator('.route').count(),8);
  await phone.close();
  equal(requests,[],'unexpected requests');
  equal(issues,[],'browser errors: ' + JSON.stringify(issues));
  console.log(`${browser.version()}: ${checks} assertions including ${layouts} layout checks and ${accessibility} axe scans. No external requests.`);
}

(async () => {
  const browser = await chromium.launch({
    executablePath:process.env.BROWSER_PATH || undefined, headless:true, args:['--disable-gpu']
  });
  try { await run(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
