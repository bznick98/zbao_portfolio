import { expect, test, type Page } from '@playwright/test';
import { bookmarklet } from '../../lib/visa.mjs';
import { handleVisa } from '../../server/visa-store.mjs';
import { fakeRedis } from '../fake-redis.mjs';

const details = { location: 'CHINA, BEIJING', caseNumber: 'AA00TEST01', passport: 'E12345678', surname: 'ZHANG' };
const result = (status: string, updated: string) => `NONIMMIGRANT VISA APPLICATION\n${status}\nApplication ID or Case Number: AA00TEST01\nCase Created: 25-Nov-2026\nCase Last Updated: ${updated}\n\nExample message.\n\nVisa Application Type`;

test('saves details on the device, records pasted results and keeps history after a reload', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', request => sent.push(request.url() + (request.postData() ?? '')));
  await page.goto('/#about');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Visa', exact: true }).click();
  await page.getByRole('button', { name: '保存并开始查询' }).click();
  await expect(page.locator('#visa-passport')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('DS-160 申请编号').fill('aa00test01');
  await page.getByLabel('护照号').fill('e12345678');
  await page.getByLabel('姓氏拼音').fill('Zhang');
  await page.getByRole('button', { name: '保存并开始查询' }).click();
  await expect(page.getByRole('heading', { name: '第一次查询' })).toBeFocused();
  const paste = page.getByLabel('看到状态后');
  await paste.fill('not a result');
  await page.getByRole('button', { name: '记录结果' }).click();
  await expect(page.getByRole('status')).toContainText('没有找到查询结果');
  await paste.fill(result('Refused', '30-Nov-2026'));
  await page.getByRole('button', { name: '记录结果' }).click();
  await expect(page.locator('.visa-current')).toHaveText('Refused');
  await expect(page.locator('.visa-check-state')).toContainText('今天已查');
  await page.evaluate(text => { location.hash = '#visa/result/' + encodeURIComponent(text); }, result('Issued', '20-Dec-2026'));
  await expect(page.locator('.visa-current')).toHaveText('Issued');
  await expect(page).toHaveURL(/#visa$/);
  await page.reload();
  await expect(page.locator('.visa-history li')).toHaveCount(2);
  expect(sent.join('\n')).not.toMatch(/AA00TEST01|E12345678/i);
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
});

// A stand-in for CEAC with the element names its page uses. The real site is never contacted.
test('the bookmark fills the form without submitting, then returns the result', async ({ page, baseURL }) => {
  await page.goto('/#visa');
  await page.evaluate(value => localStorage.setItem('zbao-visa-v1', JSON.stringify({ details: value, history: [] })), details);
  await page.route('https://ceac.state.gov/**', route => route.fulfill({ contentType: 'text/html', body: `
    <form><select id="Location_Dropdown"><option value=""></option><option value="BEJ">CHINA, BEIJING</option></select>
    <input id="Visa_Case_Number"><input id="Passport_Number"><input id="Surname"><input name="ctl00$ContentPlaceHolder1$Captcha"></form>` }));
  await page.goto('https://ceac.state.gov/CEACStatTracker/Status.aspx?App=NIV');
  const code = decodeURIComponent(bookmarklet(details, baseURL!).slice('javascript:'.length));
  await page.evaluate(code);
  await expect(page.locator('#Location_Dropdown')).toHaveValue('BEJ');
  await expect(page.locator('#Passport_Number')).toHaveValue('E12345678');
  await expect(page.locator('[name$="$Captcha"]')).toBeFocused();
  await expect(page.locator('[name$="$Captcha"]')).toHaveValue('');
  await page.evaluate(text => { document.body.innerHTML = `<pre></pre><span id="ctl00_ContentPlaceHolder1_ucApplicationStatusView_lblStatus">Issued</span>`; document.querySelector('pre')!.textContent = text; }, result('Issued', '20-Dec-2026'));
  await page.evaluate(code);
  await expect(page.locator('.visa-current')).toHaveText('Issued');
});

test('four words open the status record on another device without its case details', async ({ page, browser, baseURL }) => {
  const redis = fakeRedis();
  const bodies: string[] = [];
  const serve = (target: Page) => target.route('**/api/visa', async route => {
    const request = route.request();
    bodies.push(request.postData() ?? '');
    let status = 200;
    const res = { setHeader() {}, status(code: number) { status = code; return res; }, json(data: unknown) { return route.fulfill({ status, json: data }); } };
    await handleVisa({ method: request.method(), headers: request.headers(), body: request.postData() ?? undefined }, res, redis);
  });
  await serve(page);
  await page.goto('/#visa');
  await page.evaluate(value => localStorage.setItem('zbao-visa-v1', JSON.stringify({ details: value, history: [] })), details);
  await page.reload();
  const paste = async (status: string, updated: string) => {
    await page.getByLabel('看到状态后').fill(result(status, updated));
    await page.getByRole('button', { name: '记录结果' }).click();
  };
  await paste('Refused', '30-Nov-2026');
  const words = await page.locator('.visa-words').innerText();
  await expect(page.getByText('服务器不会替你查').first()).toBeVisible();
  const written = bodies.length;
  await paste('Issued', '20-Dec-2026');
  await expect(page.getByRole('heading', { name: '追踪已结束' })).toBeVisible();
  await expect.poll(() => bodies.slice(written).some(body => body.includes('"write"'))).toBe(true);

  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await serve(other);
  await other.goto('/#visa');
  await other.getByLabel('四个词').fill('wrong words right here');
  await other.getByRole('button', { name: '打开记录' }).click();
  await expect(other.getByRole('status')).toContainText('没有找到记录');
  await other.getByLabel('四个词').fill(words.toUpperCase());
  await other.getByRole('button', { name: '打开记录' }).click();
  await expect(other.locator('.visa-current')).toHaveText('Issued');
  await expect(other.locator('.visa-history li')).toHaveCount(2);
  expect(await other.evaluate(() => localStorage.getItem('zbao-visa-v1'))).not.toContain('E12345678');
  expect(bodies.join('\n')).not.toMatch(new RegExp(`AA00TEST01|E12345678|Issued|${words}`, 'i'));

  // A third device enters the same application. It learns nothing until it has the words.
  const thirdContext = await browser.newContext({ baseURL });
  const third = await thirdContext.newPage();
  await serve(third);
  await third.goto('/#visa');
  await third.evaluate(value => localStorage.setItem('zbao-visa-v1', JSON.stringify({ details: value, history: [] })), details);
  await third.reload();
  await third.getByLabel('看到状态后').fill(result('Issued', '20-Dec-2026'));
  await third.getByRole('button', { name: '记录结果' }).click();
  await expect(third.getByRole('heading', { name: '这个申请已有云端记录' })).toBeVisible();
  await expect(third.locator('.visa-history li')).toHaveCount(1);
  await expect(third.locator('.visa-words')).toHaveCount(0);
  await third.getByLabel('四个词').fill(words);
  await third.getByRole('button', { name: '打开记录' }).click();
  await expect(third.locator('.visa-history li')).toHaveCount(2);
  await thirdContext.close();
  await context.close();
});
