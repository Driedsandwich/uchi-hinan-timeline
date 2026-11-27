import type {Person} from '../src/core/schema';

const sentenceEnd = /[。！？!?\r\n;；]+/;
const uncertain = /な[いくけ]|ません|できぬ|できず|困難|難し|不能|不可|かもしれ|か不明|以前|昔は|だった|ていた|らしい|予定|つもり/;
const selfWalking = /自力歩行|(?:自分で|普通に|一人で)歩ける/;
const walkingAid = /杖|歩行器/;
const extraSupport = /車[いイ]す|車椅子|歩行困難|寝たきり|介助|支え|手すり/;
const sameHome = /同居|一緒に(?:住[むん]|暮ら[すし])/;
const separateHome = /別居|離れて住[むん]/;

function supportsAdult(quote: string, context: string) {
  if (/(?:高齢|子ども|子供|未成年)/.test(context)) return false;
  const ages = [...context.matchAll(/(\d+)\s*[歳才]/g)];
  if (ages.length === 0) return /(?:^|[はが、,\s])成人(?:$|[、,\s]|です|であり|で、|だ[。、])/.test(quote);
  const age = Number(ages[0][1]);
  return ages.length === 1 && age >= 18 && age < 65 && quote.includes(ages[0][0]);
}

export function groundFamilyAttributes(person: Person, people: Person[], text: string) {
  const rawQuote = person.evidence.trim().split(sentenceEnd).filter(Boolean);
  const matches = rawQuote.length === 1 ? text.split(sentenceEnd).filter(sentence => sentence.includes(rawQuote[0])) : [];
  const name = person.name.normalize('NFKC');
  const quote = rawQuote.join('').normalize('NFKC').trim().replace(/^名前:\s*/, '');
  const context = matches.length === 1 ? matches[0].normalize('NFKC').trim().replace(/^名前:\s*/, '') : '';
  // 名前を含む引用と前後の文を照合し、曖昧な根拠は不明に寄せる。
  const supported = quote.startsWith(name) && context.startsWith(name) && !uncertain.test(context) &&
    !people.some(other => other !== person && context.includes(other.name.normalize('NFKC')));

  if (person.ageBand === '成人' && (!supported || !supportsAdult(quote, context))) person.ageBand = '不明';
  if (person.mobility === '自力歩行' && (!supported || !selfWalking.test(quote) || walkingAid.test(context) || extraSupport.test(context))) {
    person.mobility = '不明';
  }
  if (person.mobility === '杖・歩行器' && (!supported || !walkingAid.test(quote) || extraSupport.test(context))) {
    person.mobility = '不明';
  }
  if (person.residence === '同居' && (!supported || !sameHome.test(quote) || separateHome.test(context))) person.residence = '不明';
  if (person.residence === '別居' && (!supported || !separateHome.test(quote) || sameHome.test(context))) person.residence = '不明';
}
