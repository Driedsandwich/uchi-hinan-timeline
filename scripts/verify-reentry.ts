import {chromium, expect} from '@playwright/test';
import {decide} from '../src/core/rules';
import {defaultConditions, type Conditions, type Plan} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const sample = samplePlans[0] as Plan;
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  let conditionsSent: Conditions | undefined;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== new URL(base).origin) return route.abort();
    if (url.pathname !== '/api/timeline') return route.continue();
    if (request.method() === 'GET') return route.fulfill({json: {provider: 'mock'}});
    const data = request.postDataJSON();
    if (data.action === 'geocode') {
      const point = {...sample.point, label: data.address};
      return route.fulfill({json: {points: [point, {...point, lat: point.lat + 0.01}]}});
    }
    if (data.action === 'extract') {
      return route.fulfill({json: {family: sample.family, token: 'local', provider: 'mock'}});
    }
    conditionsSent = data.conditions;
    return route.fulfill({json: sample});
  });

  await page.goto(base);
  const address = page.getByLabel('避難を考える家の住所', {exact: true});
  const family = page.getByLabel('家族の様子', {exact: true});
  const read = page.getByRole('button', {name: '入力を読む（AI は使いません）'});
  const back = page.getByRole('button', {name: '入力に戻る', exact: true});
  const room = page.getByLabel('その部屋の呼び名');
  const supporter = page.getByLabel('近くで一緒に避難を手伝う人');
  const ready = page.getByLabel('準備に必要な時間（分・目安）');
  const indoor = page.getByText('上の階に留まれるか検討する場合', {exact: true});
  const checks = page.locator('.home details select');

  async function confirmIndoorConditions() {
    await indoor.click();
    for (const select of await checks.all()) await select.selectOption('yes');
    await room.fill('旧住所の寝室');
  }

  await address.fill('東京都の試験用住所 一丁目');
  await family.fill('母 82歳 同居 杖をつく。');
  await read.click();
  await confirmIndoorConditions();
  await supporter.fill('旧住所の支援者');
  await ready.fill('45');
  await back.click();

  // 同じ入力を読み直すと、同じ家で確認した条件を保つ。
  await read.click();
  await indoor.click();
  await expect(room).toHaveValue('旧住所の寝室');
  await back.click();

  await address.fill('東京都の試験用住所 二丁目');
  await read.click();
  await page.getByLabel('調べる地点を確認しました').check();
  await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
  await page.getByRole('button', {name: '公的な地図で危険と避難先を見る'}).click();
  await expect(page.getByRole('heading', {name: 'この家の危険と避難先', exact: true})).toBeVisible();
  expect(conditionsSent).toEqual(defaultConditions);
  expect(decide(sample.hazards, conditionsSent!).kind).toBe('leave');
  console.log('合格：別の住所を読み直した計画に以前の確認・支援者・準備時間を引き継がない');

  await page.getByRole('button', {name: '入力からやり直す'}).click();
  await read.click();
  await confirmIndoorConditions();
  await page.getByLabel('住所の候補').selectOption('1');
  await expect(room).toHaveValue('');
  for (const select of await checks.all()) await expect(select).toHaveValue('unknown');
  console.log('合格：同じ検索で別の地点を選んだときも屋内の確認をやり直す');
} finally {
  await browser.close();
}
