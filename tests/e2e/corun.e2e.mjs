// Co-run orders, end to end on the demo backend: one die making two parts,
// each with its own order (Batt1's Viva pair, DIE-3597). Confirming one order
// starts the other; Count Start / End follow from the order planned first;
// Sign off lists the co-run order — the forgotten one too — and signs both.
//   node tests/e2e/corun.e2e.mjs
import { startApp, openPage, checker } from './harness.mjs';
const check = checker();
const app = await startApp();
const log = (...a) => { if (process.env.E2E_VERBOSE) console.log(...a); };
async function sheet(page) {
  return page.evaluate(() => {
    const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
    const t = document.getElementById('toast');
    const open = document.getElementById('modal').classList.contains('open');
    return {
      job: document.querySelector('[data-meta="job"]')?.value,
      corun: [...document.querySelectorAll('[data-corun-jump]')].map((b) => b.dataset.corunJump),
      status: [...document.querySelectorAll('[data-row="status"]')].map((b) => text(b)).join(''),
      cs: document.querySelector('[data-meta="cstart"]')?.value, ce: document.querySelector('[data-meta="cend"]')?.value,
      toast: t.className.includes('show') ? t.textContent : null,
      modal: open ? text(document.getElementById('mc')) : null,
      locked: !!document.querySelector('.lock-banner'),
    };
  });
}
// ---- 1. Day shift 10:05: Batt1 runs G08770044; its co-run G08770030 was never started
{
  const { browser, page, errors } = await openPage(app.url, '#/op/Batt1');
  await page.waitForSelector('.op-sheet'); await page.waitForTimeout(500);
  let s = await sheet(page); log('open', JSON.stringify(s));
  const a = s.job;
  check.ok(s.corun.length > 0, 'the co-run order is linked');
  await page.selectOption('[data-meta="supervisor"]', { index: 1 }); await page.waitForTimeout(300);
  await page.click('[data-saveclear]'); await page.waitForTimeout(600);
  s = await sheet(page); log('signoff modal', s.modal);
  const b = await page.$eval('[data-corun-row]', (e) => e.dataset.corunRow);
  log('partner offered', b);
  check.equal(b, 'SFM506894', "the partner is the other part's order planned beside it (same day)");
  check.ok(/Co-run on this die/.test(s.modal ?? ''), 'sign-off lists the co-run order');
  check.ok((s.modal ?? '').includes(b) && /not started on this sheet/.test(s.modal), 'the forgotten order is offered, ticked');
  const pre = await page.$eval(`[data-corun-row="${b}"] [data-corun-ce]`, (i) => i.value);
  check.equal(pre, s.ce, 'its Count End defaults to this order\'s');
  await page.fill(`[data-corun-row="${b}"] [data-corun-ce]`, String(Number(pre) - 10));
  await page.waitForTimeout(200);
  log('good after edit', await page.$eval(`[data-corun-row="${b}"] [data-corun-good]`, (e) => e.textContent));
  await page.click('#mc [data-confirm-save]'); await page.waitForTimeout(1500);
  s = await sheet(page); log('after sign-off', JSON.stringify(s));
  check.ok(new RegExp(`${a} \\+ ${b}`).test(s.toast ?? ''), 'both are signed off');
  await page.click(`[data-corun-jump="${b}"]`); await page.waitForTimeout(1200);
  s = await sheet(page); log('partner', JSON.stringify(s));
  check.ok(s.locked, 'the co-run order is signed off');
  check.equal(s.ce, String(Number(pre) - 10), 'with the count typed for it');
  check.equal(s.status.slice(0, 7).includes('·'), false, "and holds the first order's machine status");
  check.equal(errors, [], 'no page errors');
  await browser.close();
}
// ---- 2. Night shift 23:05: neither order started; confirming one starts both
{
  const { browser, page, errors } = await openPage(app.url, '#/');
  await page.clock.setFixedTime(new Date(2026, 10, 16, 23, 5, 0));
  await page.goto(app.url + '#/op/Batt1'); await page.waitForSelector('.op-sheet'); await page.waitForTimeout(600);
  let s = await sheet(page); log('night open', JSON.stringify(s));
  const opts = await page.$$eval('[data-meta="job"] option', (o) => o.map((x) => x.value));
  log('jobs', opts.join(','));
  if (!s.corun.length) {
    for (const j of opts) { if (!j) continue; await page.selectOption('[data-meta="job"]', j); await page.waitForTimeout(500); s = await sheet(page); if (s.corun.length) break; }
  }
  const a = s.job;
  check.ok(s.corun.length > 0, 'night: co-run linked');
  await page.selectOption('[data-meta="operator"]', { index: 1 }); await page.waitForTimeout(300);
  await page.selectOption('[data-meta="supervisor"]', { index: 1 }); await page.waitForTimeout(300);
  await page.click('[data-confirm-tuple]'); await page.waitForTimeout(1500);
  s = await sheet(page); log('confirmed', JSON.stringify(s));
  const b = /co-run (\S+) on/.exec(s.toast ?? '')?.[1];
  check.ok(!!b, 'confirming one starts the co-run order');
  await page.click('[data-row="status"][data-slot="0"]'); await page.waitForTimeout(400);
  await page.click('#mc [data-pick="R"]'); await page.waitForTimeout(600);
  await page.fill('[data-meta="cstart"]', '1000'); await page.dispatchEvent('[data-meta="cstart"]', 'change'); await page.waitForTimeout(600);
  await page.fill('[data-meta="cend"]', '1200'); await page.dispatchEvent('[data-meta="cend"]', 'change'); await page.waitForTimeout(600);
  await page.click(`[data-corun-jump="${b}"]`); await page.waitForTimeout(1200);
  s = await sheet(page); log('night partner', JSON.stringify(s));
  check.equal([s.cs, s.ce], ['1000', '1200'], 'the counts followed onto the co-run order');
  check.equal(s.status[0], 'R', 'and its machine status');
  check.ok(!/Confirm/.test(s.toast ?? '') , 'no second Confirm needed');
  // a correction on the lead still carries while the partner holds the old number
  await page.click(`[data-corun-jump="${a}"]`); await page.waitForTimeout(1200);
  await page.fill('[data-meta="cend"]', '1250'); await page.dispatchEvent('[data-meta="cend"]', 'change'); await page.waitForTimeout(600);
  await page.click(`[data-corun-jump="${b}"]`); await page.waitForTimeout(1200);
  s = await sheet(page);
  check.equal(s.ce, '1250', 'a correction on the first order carries over');
  // a count typed on the partner stays its own
  await page.fill('[data-meta="cend"]', '1190'); await page.dispatchEvent('[data-meta="cend"]', 'change'); await page.waitForTimeout(600);
  await page.click(`[data-corun-jump="${a}"]`); await page.waitForTimeout(1200);
  await page.fill('[data-meta="cend"]', '1300'); await page.dispatchEvent('[data-meta="cend"]', 'change'); await page.waitForTimeout(600);
  await page.click(`[data-corun-jump="${b}"]`); await page.waitForTimeout(1200);
  s = await sheet(page); log('night partner after', JSON.stringify(s));
  check.equal(s.ce, '1190', 'a number typed on the co-run order is kept');
  await page.click(`[data-corun-jump="${a}"]`); await page.waitForTimeout(1200);
  s = await sheet(page);
  check.equal(s.ce, '1300', 'and does not pull the first order along');
  check.equal(errors, [], 'no page errors');
  await browser.close();
}
app.stop();
console.log(`\n${check.count - check.failures.length}/${check.count} checks pass`);
for (const f of check.failures) console.log('FAIL', f);
process.exit(check.failures.length ? 1 : 0);
