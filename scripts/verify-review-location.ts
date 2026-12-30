import {chromium, expect as playwrightExpect, type Page} from '@playwright/test';
import {defaultConditions, type Conditions} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const expect = playwrightExpect.configure({timeout: 10000});
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const sample = samplePlans[0];
const second = {...sample.point, lat: sample.point.lat + 0.01, label: '試験用の第二候補'};
const conditions: Conditions = {
  collapseOutside: 'yes', roomAbove: 'yes', supplies: 'yes', otherHazardsChecked: 'yes',
  upperRoom: '３階の寝室', supporter: '同居の娘', readyMinutes: 45,
};
const browser = await chromium.launch();

async function openReview(page: Page) {
  await page.goto(base);
  await page.getByLabel('避難を考える家の住所', {exact: true}).fill(sample.point.label);
  await page.getByLabel('家族の様子', {exact: true}).fill('母 82歳 同居 杖をつく。');
  await readInput(page);
}

async function readInput(page: Page) {
  await page.getByRole('button', {name: '入力を読む（AI は使いません）'}).click();
  await expect(page.getByRole('heading', {name: 'この場所・この家族で合っていますか？'})).toBeVisible();
}

async function editLatitude(page: Page) {
  await page.getByText('位置を数値で直す（緯度・経度）', {exact: true}).click();
  return page.getByLabel('緯度', {exact: true});
}

async function enterConditions(page: Page) {
  await page.getByText('上の階に留まれるか検討する場合', {exact: true}).click();
  for (const select of await page.locator('.home details select').all()) await select.selectOption('yes');
  await page.getByLabel('その部屋の呼び名').fill(conditions.upperRoom);
  await page.getByLabel('近くで一緒に避難を手伝う人').fill(conditions.supporter);
  await page.getByLabel('準備に必要な時間（分・目安）').fill(String(conditions.readyMinutes));
}

async function submit(page: Page) {
  await page.getByLabel('調べる地点を確認しました').check();
  await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
  await page.getByRole('button', {name: '公的な地図で危険と避難先を見る'}).click();
}

const reviewCases = [
  {
    name: '消した経度は空欄のままになり、候補を選び直せる',
    async run(page: Page) {
      await openReview(page);
      const candidates = page.getByLabel('住所の候補');
      await candidates.selectOption('1');
      const coordinates = page.getByText('位置を数値で直す（緯度・経度）', {exact: true});
      await coordinates.click();
      const lon = page.getByLabel('経度', {exact: true});
      await lon.fill('');
      await coordinates.click();
      await coordinates.click();
      await expect(lon).toHaveValue('');
      await expect(page.getByRole('link', {name: /地理院地図でこの位置を見る/})).toHaveCount(0);
      await candidates.selectOption('1');
      await expect(lon).toHaveValue(String(second.lon));
      await expect(page.getByRole('link', {name: /地理院地図でこの位置を見る/})).toBeVisible();
      await submit(page);
      return {point: second, conditions: defaultConditions};
    },
  },
  {
    name: '緯度欄の途中の編集を取り消すと、同じ地点の確認を使える',
    async run(page: Page) {
      await openReview(page);
      await enterConditions(page);
      const lat = await editLatitude(page);
      await lat.fill('');
      await lat.fill(String(sample.point.lat));
      await lat.press('Tab');
      await submit(page);
      return {point: sample.point, conditions};
    },
  },
  {
    name: '範囲外の緯度から元の値へ直しても、同じ地点の確認を使える',
    async run(page: Page) {
      await openReview(page);
      await enterConditions(page);
      const lat = await editLatitude(page);
      await lat.fill('19');
      await lat.press('Tab');
      await lat.fill(String(sample.point.lat));
      await lat.press('Tab');
      await submit(page);
      return {point: sample.point, conditions};
    },
  },
  {
    name: '同じ入力を読み直して第二候補を使うと、その地点の確認を使える',
    async run(page: Page) {
      await openReview(page);
      const candidates = page.getByLabel('住所の候補');
      await candidates.selectOption('1');
      await enterConditions(page);
      await page.getByRole('button', {name: '入力に戻る', exact: true}).click();
      await readInput(page);
      await candidates.selectOption('1');
      await submit(page);
      return {point: second, conditions};
    },
  },
  {
    name: '期限切れ後に同じ手調整地点で作り直すと、その地点の確認を使える',
    failFirstPlan: true,
    async run(page: Page) {
      const point = {...sample.point, lat: sample.point.lat + 0.001};
      await openReview(page);
      const lat = await editLatitude(page);
      await lat.fill(String(point.lat));
      await lat.press('Tab');
      await enterConditions(page);
      await submit(page);
      await expect(page.getByRole('alert')).toContainText('作成の期限切れ');
      await page.getByRole('button', {name: '入力を読み直す（AI は使いません）'}).click();
      const rereadLat = await editLatitude(page);
      await rereadLat.fill(String(point.lat));
      await rereadLat.press('Tab');
      await submit(page);
      return {point, conditions};
    },
  },
  {
    name: '緯度を別の地点に確定したときは、屋内の確認をやり直す',
    async run(page: Page) {
      const point = {...sample.point, lat: sample.point.lat + 0.001};
      await openReview(page);
      await enterConditions(page);
      const lat = await editLatitude(page);
      await lat.fill(String(point.lat));
      await lat.press('Tab');
      await submit(page);
      return {point, conditions: defaultConditions};
    },
  },
];

let failed = 0;
try {
  for (const scenario of reviewCases) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const requests: unknown[] = [];
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (url.pathname !== '/api/timeline') return route.continue();
      if (request.method() === 'GET') return route.fulfill({json: {provider: 'mock'}});
      const data = request.postDataJSON();
      if (data.action === 'geocode') return route.fulfill({json: {points: [sample.point, second]}});
      if (data.action === 'extract') return route.fulfill({json: {family: sample.family, token: 'local', provider: 'mock'}});
      requests.push({point: data.point, conditions: data.conditions});
      if (scenario.failFirstPlan && requests.length === 1) {
        return route.fulfill({status: 409, json: {error: '作成の期限切れか、処理済みです。'}});
      }
      return route.fulfill({json: sample});
    });
    try {
      const expected = await scenario.run(page);
      await expect(page.getByRole('heading', {name: 'この家の危険と避難先', exact: true})).toBeVisible();
      expect(requests).toHaveLength(scenario.failFirstPlan ? 2 : 1);
      expect(requests.at(-1)).toEqual(expected);
      console.log(`合格：${scenario.name}`);
    } catch (error) {
      failed++;
      console.error(`失敗：${scenario.name}`, error);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exitCode = failed ? 1 : 0;
