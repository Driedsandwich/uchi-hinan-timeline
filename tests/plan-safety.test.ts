import {PNG} from 'pngjs';
import {expect, it, vi} from 'vitest';
import {buildPlan} from '../server/pipeline';
import {boundedFetch, sheltersAt} from '../server/public-data';
import {layers, tilePixel} from '../src/core/hazards';
import {mockExtract} from '../src/core/mock';
import {defaultConditions} from '../src/core/schema';
import {wordingOptions} from '../src/core/wording';

const point = {lat: 35.7, lon: 139.8, label: '試験点'};
const {px, py} = tilePixel(point.lon, point.lat);
const family = mockExtract('母 80歳 同居 杖を使う。');
const mockEnv = {AI_PROVIDER: 'mock'};

function tile(rgba: number[]) {
  const png = new PNG({width: 256, height: 256});
  png.data.fill(0);
  png.data.set(rgba, (py * png.width + px) * 4);
  return new Response(new Uint8Array(PNG.sync.write(png)));
}

function shelter(name: string, lat: number, disasters: number[]) {
  return {
    geometry: {type: 'Point', coordinates: [point.lon, lat]},
    properties: {name, ...Object.fromEntries(disasters.map(number => [`disaster${number}`, 1]))}
  };
}

function collection(features: ReturnType<typeof shelter>[] = [], bytes = 0) {
  return new Response(JSON.stringify({type: 'FeatureCollection', features}).padEnd(bytes));
}

it('未取得の層を含む全災害に対応した避難所を行動の行に出す', async () => {
  const plan = await buildPlan(point, family, defaultConditions, 0, mockEnv, async input => {
    const url = String(input);
    if (url.includes(layers.flood.path)) return tile([255, 255, 179, 255]);
    if (url.includes(layers.debris.path)) return new Response(null, {status: 503});
    if (url.endsWith('.geojson')) return collection([
      shelter('洪水の避難先', point.lat + 0.001, [1]),
      shelter('洪水と土砂の避難先', point.lat + 0.002, [1, 2])
    ]);
    return new Response(null, {status: 404});
  });
  expect(plan.shelters.required).toEqual([1, 2]);
  expect(plan.rows.slice(1, 3).every(row => row.where.includes('洪水と土砂の避難先'))).toBe(true);
  expect(plan.warnings.some(warning => warning.includes('未取得・判定不能'))).toBe(true);
});

it('判定不能の層にも対応する避難所がなければ行動の行で自治体確認を案内する', async () => {
  const plan = await buildPlan(point, family, defaultConditions, 0, mockEnv, async input => {
    const url = String(input);
    if (url.includes(layers.flood.path)) return tile([255, 255, 179, 255]);
    if (url.includes(layers.surge.path)) return tile([1, 2, 3, 255]);
    if (url.includes(layers.tsunami.path)) return tile([255, 255, 179, 255]);
    if (url.includes('/skhb05/')) return collection([shelter('津波の避難先', point.lat, [5])]);
    if (url.endsWith('.geojson')) return collection([shelter('洪水の避難先', point.lat, [1])]);
    return new Response(null, {status: 404});
  });
  expect(plan.rows.slice(1, 3).map(row => row.where)).toEqual(Array(2).fill('自治体に避難先を確認（未確定）'));
  expect(plan.warnings.some(warning => warning.includes('条件に合う避難先'))).toBe(true);
  expect(plan.tsunamiShelters?.candidates.map(candidate => candidate.name)).toEqual(['津波の避難先']);
});

it('避難場所の各タイルを75万バイトまで読み取る', async () => {
  let tiles = 0;
  const result = await sheltersAt(point, [1], async () => collection([], ++tiles === 1 ? 750_001 : 0));
  expect(result).toMatchObject({failed: 1, total: 9});
});

it('雨と津波の避難場所を合わせて300万バイトまで読み取る', async () => {
  const plan = await buildPlan(point, family, defaultConditions, 0, mockEnv, async input => {
    const url = String(input);
    if (url.includes(layers.tsunami.path)) return tile([255, 255, 179, 255]);
    if (url.endsWith('.geojson')) return collection([], 500_000);
    return new Response(null, {status: 404});
  });
  expect(plan.shelters.total + plan.tsunamiShelters!.total).toBe(18);
  expect(plan.shelters.failed + plan.tsunamiShelters!.failed).toBeGreaterThanOrEqual(12);
});

it('避難場所の探索全体で6秒の締め切りを共有する', async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  const signals = new Set<AbortSignal>();
  try {
    const plan = buildPlan(point, family, defaultConditions, 0, mockEnv, async (input, init) => {
      const url = String(input);
      if (url.includes(layers.tsunami.path)) return tile([255, 255, 179, 255]);
      if (!url.endsWith('.geojson')) return new Response(null, {status: 404});
      const signal = init!.signal!;
      signals.add(signal);
      return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once: true}));
    });
    await vi.advanceTimersByTimeAsync(0);
    expect([...signals].every(signal => !signal.aborted)).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(signals.size).toBe(1);
    expect([...signals][0].aborted).toBe(true);
    expect((await plan).shelters.failed).toBe(9);
  } finally {
    await vi.runAllTimersAsync();
    timeout.mockRestore();
    vi.useRealTimers();
  }
});

it('公的データの取得先が転送を返したら取得失敗にする', async () => {
  const fetcher = vi.fn(async (_input: Parameters<typeof fetch>[0], _init?: RequestInit) => new Response(null, {status: 302}));
  await expect(boundedFetch('https://msearch.gsi.go.jp/test', fetcher)).rejects.toThrow();
  expect(fetcher.mock.calls[0][1]?.redirect).toBe('error');
});

it('文章を整えるAIには修正を反映した候補文だけを渡す', async () => {
  const editedFamily = {people: [{...family.people[0], name: '修正した呼び名', needs: ['試験薬']}], questions: []};
  const conditions = {...defaultConditions, supporter: '試験の支援者'};
  const env = {AI_PROVIDER: 'openai', AI_API_KEY: 'fixture', AI_MODEL: 'fixture', AI_BASE_URL: 'https://test.invalid'};
  let options: ReturnType<typeof wordingOptions> = [];
  const plan = await buildPlan(point, editedFamily, conditions, 1, env, async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://test.invalid/')) {
      options = JSON.parse(JSON.parse(String(init?.body)).messages[1].content);
      const selection = options.map(option => ({id: option.id, text: option.texts[1]}));
      const content = JSON.stringify({line: selection, print: selection});
      return Response.json({choices: [{message: {content}}]});
    }
    if (url.endsWith('.geojson')) {
      const feature = shelter('試験の避難所', point.lat, [1]);
      return collection([{...feature, properties: {...feature.properties, remarks: '試験の利用条件'}} as typeof feature]);
    }
    return new Response(null, {status: 404});
  });
  expect(plan.wording).toBe('verified-ai');
  expect(plan.aiCalls).toBe(2);
  expect(options).toEqual(wordingOptions(plan.rows));
  expect(options[1].texts[0]).toContain('修正した呼び名・試験の支援者');
  expect(options[1].texts[0]).toContain('試験薬');
  expect(options[1].texts[0]).toContain('試験の避難所');
  expect(options[1].texts[0]).toContain('試験の利用条件');
  expect(plan.lineText).toContain(options[1].texts[1]);
});
