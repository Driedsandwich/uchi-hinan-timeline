import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect, it, vi} from 'vitest';
import App from '../src/App';
import {mockExtract} from '../src/core/mock';

const review = vi.hoisted(() => ({provider: 'openai', family: null as unknown, familyRendered: false}));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      if (initial === '確認中') return react.useState(review.provider as T);
      if (initial === null && !review.familyRendered) {
        review.familyRendered = true;
        return react.useState(review.family as T);
      }
      return react.useState(initial);
    }
  };
});

function renderReview(provider: string) {
  review.provider = provider;
  review.family = mockExtract('母 80歳 同居。');
  review.familyRendered = false;
  return renderToStaticMarkup(createElement(App));
}

it('計画の送信前にAIへ渡る候補文の内容を表示する', () => {
  const html = renderReview('openai');
  const notice = html.match(/修正後の内容から作った候補文[^<]+/);
  expect(notice?.[0] ?? '').toMatch(/家族の呼び名.*支援.*薬.*避難所の名前・利用条件.*居室/);
  expect(html.indexOf('AI で文章を整え、危険と避難先を見る')).toBeGreaterThan(notice!.index!);
});

it('AIを使わない確認画面は公的な地図へ進める', () => {
  const html = renderReview('mock');
  expect(html).toContain('公的な地図で危険と避難先を見る');
  expect(html).not.toContain('修正後の内容から作った候補文');
});
