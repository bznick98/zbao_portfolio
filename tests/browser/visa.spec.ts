import { expect, test } from '@playwright/test';
import { bookmarklet } from '../../lib/visa.mjs';

const details = { location: 'CHINA, BEIJING', caseNumber: 'AA00TEST01', passport: 'E12345678', surname: 'ZHANG' };
const result = (status: string, updated: string) => `NONIMMIGRANT VISA APPLICATION\n${status}\nApplication ID or Case Number: AA00TEST01\nCase Created: 25-Nov-2026\nCase Last Updated: ${updated}\n\nExample message.\n\nVisa Application Type`;

test('saves details on the device, records pasted results and keeps history after a reload', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', request => sent.push(request.url() + (request.postData() ?? '')));
  await page.goto('/#about');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Visa', exact: true }).click();
  await page.getByRole('button', { name: '保存信息' }).click();
  await expect(page.locator('#visa-passport')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('DS-160 申请编号').fill('aa00test01');
  await page.getByLabel('护照号').fill('e12345678');
  await page.getByLabel('姓氏拼音').fill('Zhang');
  await page.getByRole('button', { name: '保存信息' }).click();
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
