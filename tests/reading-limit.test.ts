import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it} from 'vitest';
import {FamilyReview} from '../src/components/FamilyReview';
import {PlanView} from '../src/components/PlanView';
import {mockExtract} from '../src/core/mock';
import {unreadSentences} from '../src/core/reading-limit';
import {defaultConditions, type Family, type Plan} from '../src/core/schema';
import samplePlans from '../src/data/sample-plans.json';

const names = ['祖母', '祖父', '母', '父', '娘', '息子', '兄', '姉', '弟', '妹'];
const textFor = (count: number) => names.slice(0, count).map((name, i) => `${name} ${80 - i * 5}歳 同居。`).join('');
const review = (text: string, family: Family) => renderToStaticMarkup(createElement(FamilyReview, {
  text, family, onChange: () => {}, conditions: defaultConditions, onConditions: () => {}
}));

it('10人を書いたとき、読み取らなかった2人の文を確認画面に出す', () => {
  const text = textFor(10), family = mockExtract(text);
  expect(family.people).toHaveLength(8);
  const html = review(text, family);
  expect(html).toContain('一度に読み取れる家族は8人までです');
  expect(html).toContain('<li>弟 40歳 同居</li><li>妹 35歳 同居</li>');
});

it('AIが8人で止めたときも、残りの人の文を出す', () => {
  const text = names.map(name => `${name}は同居。`).join('');
  const base = mockExtract('母 80歳').people[0];
  const people = names.slice(0, 8).map(name => ({...base, name, evidence: `${name}は同居`}));
  expect(unreadSentences(text, {people, questions: []})).toEqual(['弟は同居', '妹は同居']);
});

it('1つの文に全員を書いたときも、上限に届いたことを知らせる', () => {
  const text = `${names.join('、')}が同居。`;
  const base = mockExtract('母 80歳').people[0];
  const people = names.slice(0, 8).map(name => ({...base, name, evidence: text.replace('。', '')}));
  const html = review(text, {people, questions: []});
  expect(html).toContain('下にいない人はこの計画に入りません');
  expect(html).not.toContain('<li>');
});

it('7人までの家族には出さない', () => {
  const text = textFor(7);
  expect(review(text, mockExtract(text))).not.toContain('読み取れる家族は');
});

it('8人の計画の1枚に、入る人数の上限を書く', () => {
  const sample = samplePlans[0] as unknown as Plan;
  const html = (count: number) => renderToStaticMarkup(createElement(PlanView, {
    plan: {...sample, family: mockExtract(textFor(count))}, sample: false, shared: false, onReset: () => {}, onOwnInput: () => {}
  }));
  expect(html(8)).toContain('この1枚に入る家族は8人までです');
  expect(html(7)).not.toContain('この1枚に入る家族は');
});
