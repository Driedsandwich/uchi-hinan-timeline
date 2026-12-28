import {chromium, expect as playwrightExpect} from '@playwright/test';
import type {Family} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const expect = playwrightExpect.configure({timeout: 30000});
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const sample = samplePlans[0];
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(90000);
  let familySent: Family | undefined;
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
    familySent = data.family;
    return route.fulfill({json: sample});
  });

  await page.goto(base);
  await page.getByLabel('避難を考える家の住所', {exact: true}).fill(sample.point.label);
  await page.getByLabel('家族の様子', {exact: true}).fill('母 82歳 同居 杖をつく。');
  await page.getByRole('button', {name: '入力を読む（AI は使いません）'}).click();
  const medicines = page.getByLabel('必要な薬・機器（「、」で区切る）', {exact: true}).first();
  const nine = '甲、乙、丙、丁、戊、己、庚、辛、体温計';
  await medicines.fill('');
  await medicines.pressSequentially(nine);
  await page.getByLabel('調べる地点を確認しました').check();
  await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
  await page.getByRole('button', {name: '公的な地図で危険と避難先を見る'}).click();
  await expect(page.getByRole('alert')).toContainText('1人8個まで');
  await expect(medicines).toHaveValue(nine);
  expect(familySent).toBeUndefined();
  console.log('合格：9個目を入力しても名前が欠けず、8個以内に直すまで送信しない');

  await medicines.fill('');
  await medicines.pressSequentially('薬、補聴器,杖');
  await page.getByLabel('調べる地点を確認しました').check();
  await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
  await page.getByRole('button', {name: '公的な地図で危険と避難先を見る'}).click();
  await expect(page.getByRole('heading', {name: 'この家の危険と避難先', exact: true})).toBeVisible();
  expect(familySent?.people[0].needs).toEqual(['薬', '補聴器', '杖']);
  console.log('合格：手入力した「、」とカンマで薬・機器を分けて計画に渡す');
} finally {
  await browser.close();
}
