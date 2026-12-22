import {expect, it, vi} from 'vitest';
import {CallBudget, createProvider} from '../server/providers';
import {mockExtract} from '../src/core/mock';
import {estimate, makeRows} from '../src/core/rules';
import {defaultConditions} from '../src/core/schema';
import {wordingOptions} from '../src/core/wording';

const env = {AI_PROVIDER: 'openai', AI_API_KEY: 'x', AI_MODEL: 'fixture', AI_BASE_URL: 'https://test.invalid/v1'};
const decision = {kind: 'leave' as const, title: '避難', reasons: []};
const text = '母 80歳 同居 杖を使う。';
const family = mockExtract(text);
const rows = makeRows(family, defaultConditions, decision, undefined);
const wording = wordingOptions(rows).map(option => ({id: option.id, text: option.texts[0]}));

function response(content: unknown) {
  return new Response(JSON.stringify({choices: [{message: {content: JSON.stringify(content)}}]}));
}

it('年代・歩き方・住まいは本人の引用に根拠がなければ不明にする', async () => {
  const original = '母は82歳で同居し、車いすを使う。父は42歳で別居し、自力歩行。';
  const fixture = mockExtract(original);
  Object.assign(fixture.people[0], {ageBand: '成人', mobility: '自力歩行', residence: '別居'});
  const provider = createProvider(env, async () => response(fixture));
  const result = await provider.extract(original, new CallBudget());
  expect(result.people[0]).toMatchObject({ageBand: '不明', mobility: '不明', residence: '不明'});
  expect(makeRows(result, defaultConditions, decision, undefined)[1].who).toContain('母');
  expect(estimate(result, 1000, 20)).toEqual([expect.objectContaining({name: '母', minutes: null})]);
});

it('本人の引用に否定がある場合は自力歩行や別居を確定しない', async () => {
  const original = '母は成人で、自力歩行はできない。別居ではない。';
  const [person] = mockExtract(original).people;
  const fixture = {people: [{...person, evidence: original, mobility: '自力歩行', residence: '別居'}], questions: []};
  const provider = createProvider(env, async () => response(fixture));
  expect((await provider.extract(original, new CallBudget())).people[0]).toMatchObject({mobility: '不明', residence: '不明'});
});

it('引用の直後も原文で照合して歩き方を確定する', async () => {
  const original = '母は自力歩行できない。';
  const fixture = mockExtract(original);
  Object.assign(fixture.people[0], {evidence: '母は自力歩行', mobility: '自力歩行'});
  const provider = createProvider(env, async () => response(fixture));
  expect((await provider.extract(original, new CallBudget())).people[0].mobility).toBe('不明');
});

it('本人の引用で確認できる年代・歩き方・住まいは残す', async () => {
  const original = '父 ４２歳 別居 自分で歩ける。母 ６２歳 同居 杖を使う。';
  const fixture = mockExtract(original);
  const provider = createProvider(env, async () => response(fixture));
  expect(await provider.extract(original, new CallBudget())).toEqual(fixture);
});

it('年代が不明な自力歩行の人をレベル3に含めて所要時間を未確定にする', () => {
  const unknownAge = mockExtract('母 同居 自分で歩ける。');
  expect(makeRows(unknownAge, defaultConditions, decision, undefined)[1].who).toContain('母');
  expect(estimate(unknownAge, 1000, 20)[0]).toMatchObject({name: '母', speed: null, minutes: null});
});

it('支援が必要な読み取り値を残す', async () => {
  const original = '祖母は避難に手伝いが必要。';
  const fixture = mockExtract(original);
  Object.assign(fixture.people[0], {ageBand: '高齢', mobility: '車いす'});
  const provider = createProvider(env, async () => response(fixture));
  expect((await provider.extract(original, new CallBudget())).people[0]).toMatchObject({ageBand: '高齢', mobility: '車いす'});
});

it('見本の読み取り結果を保ち外部AIを呼ばない', async () => {
  const fetcher = vi.fn<typeof fetch>();
  const provider = createProvider({AI_PROVIDER: 'mock'}, fetcher);
  const result = await provider.extract('母 ８０歳 同居 杖を使う。父 ４２歳 別居 自力歩行。', new CallBudget());
  expect(result.people).toMatchObject([
    {name: '母', ageBand: '高齢', mobility: '杖・歩行器', residence: '同居'},
    {name: '父', ageBand: '成人', mobility: '自力歩行', residence: '別居'}
  ]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('AIの応答全体を上限以内で読み取ってから解析する', async () => {
  const json = await response(family).text();
  const fetcher = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(json));
      controller.enqueue(encoder.encode(' '.repeat(256_000)));
      controller.close();
    }
  })));
  const provider = createProvider(env, fetcher);
  await expect(provider.extract(text, new CallBudget())).rejects.toThrow('家族の読み取りができませんでした');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('読み取りと言い回しで実体ごとの10分間の有料AI枠を共有する', async () => {
  vi.useFakeTimers({toFake: ['Date']});
  vi.setSystemTime(600_000);
  try {
    const extractFetch = vi.fn(async () => response(family));
    const wordFetch = vi.fn(async () => response({line: wording, print: wording}));
    const reader = createProvider(env, extractFetch);
    const writer = createProvider(env, wordFetch);
    for (let i = 0; i < 119; i++) await reader.extract(text, new CallBudget());
    expect(await writer.word(rows, new CallBudget(1))).not.toBeNull();
    expect(await writer.word(rows, new CallBudget(1))).toBeNull();
    await expect(reader.extract(text, new CallBudget())).rejects.toThrow();
    expect(extractFetch).toHaveBeenCalledTimes(119);
    expect(wordFetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_200_000);
    expect(await writer.word(rows, new CallBudget(1))).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('AIの接続先が転送を返しても転送先へ送らない', async () => {
  const send = vi.fn(async (_url: unknown, _init?: RequestInit) => response(family));
  await createProvider(env, send as typeof fetch).extract(text, new CallBudget());
  expect(send.mock.calls[0][1]?.redirect).toBe('error');
});
