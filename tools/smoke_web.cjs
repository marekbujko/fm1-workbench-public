// Public-site/local browser smoke check. Requires Node + Playwright; never opens MIDI or capture devices.
const assert = require('assert');
const { chromium } = require(process.env.FM1_PLAYWRIGHT_MODULE || 'playwright');
const url = process.argv[2] || 'https://fm1-workbench.web.app';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'requestMIDIAccess', { value: () => Promise.reject(new Error('Smoke test: hardware disabled')) });
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    });
    const headers = JSON.parse(process.env.FM1_SMOKE_HEADERS || '{}');
    if (new URL(url).hostname === 'localhost' || new URL(url).hostname === '127.0.0.1') {
      await context.route('**/*', async route => {
        try {
          const response = await route.fetch();
          await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
        } catch (_) { await route.abort(); }
      });
    }
    const page = await context.newPage(), errors = [], failed = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => {
      if (r.status() >= 400 && !/\/library\/(index|kits)\.json(?:\?|$)/.test(r.url())) failed.push(r.status() + ' ' + r.url());
    });
    const response = await page.goto(url, { waitUntil: 'networkidle' });
    assert.strictEqual(response.status(), 200);
    assert.ok((await response.allHeaders())['content-security-policy'], 'production CSP is present');
    await page.waitForFunction(() => typeof Engine !== 'undefined' && Engine.out && Engine.out.isSoft);
    assert.strictEqual(await page.locator('#outSel').inputValue(), 'soft-fm1');
    const initialLibrary = await page.locator('#libCount').innerText();
    const voice = await page.evaluate(() => Array.from(DX7.vcedSysex(DX7.initVoice('SMOKE'))));
    await page.locator('#importInput').setInputFiles({ name: 'smoke.syx', mimeType: 'application/octet-stream', buffer: Buffer.from(voice) });
    await page.waitForFunction(() => S.lib.length > 0);
    for (const tab of ['editor', 'drums', 'player', 'speech', 'tuning']) await page.locator(`button[data-tab="${tab}"]`).click();
    await page.locator('button[data-tab="drums"]').click();
    await page.locator('#seqPlay').click(); await page.waitForTimeout(300); await page.locator('#seqPlay').click();
    await page.locator('#outSel').selectOption('soft-fmx');
    await page.waitForFunction(() => Engine.out.isFMX);
    for (const mode of ['unison', 'layer', 'split', 'rotate']) await page.locator('#fmxMode').selectOption(mode);
    await page.locator('.key').first().click();
    await page.locator('#outSel').selectOption('soft-fm1');
    await page.evaluate(async () => {
      const b = await (await fetch('samples/demo.mid')).arrayBuffer();
      await Player.openFile(new File([b], 'demo.mid'));
    });
    assert.strictEqual(await page.locator('#midName').innerText(), 'demo.mid');
    assert.match(await page.locator('#midInfo').innerText(), /[1-9]\d* notes/, 'demo MIDI parses');
    await page.locator('button[data-tab="drums"]').click();
    const pattern = await page.evaluate(() => JSON.stringify(Seq.pattern));
    await page.locator('#patImport').setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"tracks":[]}') });
    await page.waitForFunction(() => document.getElementById('log').textContent.includes('no tracks'));
    assert.strictEqual(await page.evaluate(() => JSON.stringify(Seq.pattern)), pattern, 'a rejected import preserves the current pattern');
    await page.locator('#panicBtn').click();
    assert.deepStrictEqual(await page.evaluate(() => window.__csp), [], 'no CSP violations');
    assert.deepStrictEqual(errors, [], 'no browser exceptions');
    assert.deepStrictEqual(failed, [], 'required assets load');
    console.log(JSON.stringify({ url, initialLibrary, importedSyntheticVoice: true, tabs: 5,
      softwareOutputs: ['FM-1', 'FMX'], demoMidi: true, malformedPatternHandled: true, csp: 'passed' }));
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
