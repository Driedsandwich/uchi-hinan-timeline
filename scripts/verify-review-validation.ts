import {chromium, expect as playwrightExpect} from '@playwright/test';
import type {Conditions, Family} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const expect = playwrightExpect.configure({timeout: 30000});
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const sample = samplePlans[0];
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(90000);
  const planRequests: {conditions: Conditions; family: Family}[] = [];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(base).origin) return route.abort();
    if (url.pathname !== '/api/timeline') return route.continue();
    if (request.method() === 'GET') return route.fulfill({json: {provider: 'mock'}});
    const data = request.postDataJSON();
    if (data.action === 'geocode') return route.fulfill({json: {points: [sample.point]}});
    if (data.action === 'extract') {
      return route.fulfill({json: {family: sample.family, token: 'local', provider: 'mock'}});
    }
    planRequests.push(data);
    return route.fulfill({json: sample});
  });

  await page.goto(base);
  await page.getByLabel('避難を考える家の住所', {exact: true}).fill(sample.point.label);
  await page.getByLabel('家族の様子', {exact: true}).fill('母 82歳 同居 杖をつく。');
  await page.getByRole('button', {name: '入力を読む（AI は使いません）'}).click();
  const name = page.getByLabel('呼び名', {exact: true}).first();
  await name.fill('修正した呼び名');
  await page.getByLabel('調べる地点を確認しました').check();
  await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
  const ready = page.getByLabel('準備に必要な時間（分・目安）');
  const make = page.getByRole('button', {name: '公的な地図で危険と避難先を見る'});
  const alert = page.getByRole('alert');
  const reread = page.getByRole('button', {name: '入力を読み直す（AI は使いません）'});

  for (const invalid of ['-1', '1.5', '']) {
    await ready.fill(invalid);
    await make.click();
    await expect(alert).toBeVisible();
    expect({planRequests: planRequests.length, rereadButtons: await reread.count()})
      .toEqual({planRequests: 0, rereadButtons: 0});
    await expect(alert).toContainText('準備に必要な時間は0〜180分の整数');
    await expect(name).toHaveValue('修正した呼び名');
  }
  await ready.fill('0');
  await make.click();
  await expect(page.getByRole('heading', {name: 'この家の危険と避難先', exact: true})).toBeVisible();
  expect(planRequests).toHaveLength(1);
  expect(planRequests[0].conditions.readyMinutes).toBe(0);
  expect(planRequests[0].family.people[0].name).toBe('修正した呼び名');
  console.log('合格：準備時間の負数・小数・空欄は送信せず、修正後の0分と家族の入力を使う');
} finally {
  await browser.close();
}
