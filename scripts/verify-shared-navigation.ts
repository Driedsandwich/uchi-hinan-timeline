import {chromium, expect as playwrightExpect} from '@playwright/test';
import {encodePlan} from '../src/core/share';
import type {Plan} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const expect = playwrightExpect.configure({timeout: 20000});
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const [first, second] = (samplePlans as Plan[]).slice(0, 2);
const [firstURL, secondURL] = await Promise.all(
  [first, second].map(async plan => new URL(await encodePlan(plan), base).href)
);
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(90000);
  const apiRequests: string[] = [];
  await page.route('**/*', route => {
    const requestURL = new URL(route.request().url());
    if (requestURL.origin !== new URL(base).origin) return route.abort();
    if (requestURL.pathname !== '/api/timeline') return route.continue();
    apiRequests.push(route.request().method());
    return route.fulfill({json: {provider: 'mock'}});
  });
  const sheet = page.getByRole('article', {name: '避難の1枚'});

  await page.goto(firstURL);
  await expect(sheet).toContainText(first.point.label);
  await page.goto(secondURL);
  await expect(page).toHaveURL(secondURL);
  await expect(sheet).toContainText(second.point.label);
  await expect(sheet).not.toContainText(first.point.label);
  expect(apiRequests).toEqual([]);
  console.log('合格：同じタブで別の共有リンクを開いたときに新しい避難計画を表示する');

  await page.goBack();
  await expect(sheet).toContainText(first.point.label);
  await page.goForward();
  await expect(sheet).toContainText(second.point.label);
  expect(apiRequests).toEqual([]);
  console.log('合格：履歴で戻る・進むとURLに対応する計画を表示する');

  await page.goto(new URL('#plan=broken', base).href);
  await expect(page.getByRole('alert')).toContainText('共有リンクを開けませんでした');
  await expect(sheet).toHaveCount(0);
  expect(apiRequests).toEqual([]);
  console.log('合格：壊れた共有リンクに切り替えたとき以前の計画を表示しない');

  await page.goto(firstURL);
  const screenNotice = page.getByText('公的データの再取得はしていません。');
  const printNotice = sheet.locator('.sheet-head .print-subtitle').getByText('共有計画／公的データ再取得なし', {exact: true});
  await expect(screenNotice).toBeVisible();
  await expect(printNotice).toBeHidden();
  await page.emulateMedia({media: 'print'});
  await expect(printNotice).toBeVisible();
  await expect(screenNotice).toBeHidden();
  expect(apiRequests).toEqual([]);
  console.log('合格：共有計画を印刷すると題の行に公的データを再取得していないと表示する');
} finally {
  await browser.close();
}
