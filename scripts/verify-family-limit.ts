import {chromium, expect} from '@playwright/test';
import {mkdir} from 'node:fs/promises';
import {mockExtract} from '../src/core/mock';
import samplePlans from '../src/data/sample-plans.json';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:5174';
const out = process.env.FAMILY_LIMIT_OUTPUT;
if (out) await mkdir(out, {recursive: true});
const names = ['祖母', '祖父', '母', '父', '娘', '息子', '兄', '姉', '弟', '妹'];
const browser = await chromium.launch();
try {
  for (const width of [390, 1280]) for (const provider of ['mock', 'openai']) {
    const page = await browser.newPage({viewport: {width, height: 844}});
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (url.pathname !== '/api/timeline') return route.continue();
      if (request.method() === 'GET') return route.fulfill({json: {provider}});
      const data = request.postDataJSON();
      if (data.action === 'geocode') return route.fulfill({json: {points: [samplePlans[0].point]}});
      if (data.action === 'extract') return route.fulfill({json: {family: mockExtract(data.text), token: 'local', provider}});
      return route.fulfill({json: {...samplePlans[0], family: data.family}});
    });
    const read = async (count: number) => {
      await page.goto(base);
      await page.getByLabel('避難を考える家の住所', {exact: true}).fill(samplePlans[0].point.label);
      await page.getByLabel('家族の様子', {exact: true}).fill(names.slice(0, count).map(name => `${name} 40歳 同居。`).join(''));
      await page.getByRole('button', {name: /^(入力を読む|AI で読む)/}).click();
      await expect(page.locator('.person')).toHaveCount(Math.min(count, 8));
    };
    await read(7);
    await expect(page.locator('.reading-limit')).toHaveCount(0);
    await read(10);
    const notice = page.getByRole('alert').filter({hasText: '一度に読み取れる家族は8人までです'});
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('listitem')).toHaveText(['弟 40歳 同居', '妹 40歳 同居']);
    // 一覧から1人を消しても、読み取らなかった人の知らせは残る。
    await page.getByRole('button', {name: 'この人を削除'}).last().click();
    await expect(notice).toBeVisible();
    await page.getByRole('button', {name: '元に戻す'}).click();
    if (out) await notice.screenshot({path: `${out}/review-${provider}-${width}.png`});
    await page.getByLabel('調べる地点を確認しました').check();
    await page.getByLabel('家族の読み取りを確認しました', {exact: false}).check();
    await page.getByRole('button', {name: /危険と避難先を見る/}).click();
    await page.getByRole('button', {name: /家族の約束の1枚を受け取る/}).click();
    const sheet = page.getByRole('article', {name: '避難の1枚'});
    await expect(sheet).toContainText('この1枚に入る家族は8人までです');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (out) await page.screenshot({path: `${out}/sheet-${provider}-${width}.png`});
    await page.emulateMedia({media: 'print'});
    await expect(sheet.getByText('この1枚に入る家族は8人までです', {exact: false})).toBeVisible();
    await page.close();
  }
  console.log('PASS family limit');
} finally {
  await browser.close();
}
