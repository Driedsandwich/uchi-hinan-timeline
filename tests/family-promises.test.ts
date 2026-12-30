import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {FamilyPromises} from '../src/components/FamilyPromise';
import {mockExtract} from '../src/core/mock';
import {makeRows} from '../src/core/rules';
import type {Plan} from '../src/core/schema';
import {decodePlan,encodePlan,planSchema} from '../src/core/share';
import {templateWording} from '../src/core/wording';
import samples from '../src/data/sample-plans.json';

function levels(plan:Plan){
 const html=renderToStaticMarkup(createElement(FamilyPromises,{plan}));
 return [...html.matchAll(/class="family-promise l([34])"/g)].map(match=>Number(match[1]));
}

it('付き添う人と「・」を含む呼び名を共有後も本人のカードに対応させる',async()=>{
 const sample=planSchema.parse(samples[0]) as Plan;
 const family=mockExtract('姉 31歳 同居 自力歩行。叔母 36歳 同居 自力歩行。母 71歳 同居 自力歩行。');
 family.people[2].name='姉・叔母';
 const conditions={...sample.conditions,supporter:'同居の姉'};
 const rows=makeRows(family,conditions,sample.decision,sample.shelters.candidates[0]);
 const plan={...sample,family,conditions,rows,...templateWording(rows)};
 expect(levels(await decodePlan(await encodePlan(plan)))).toEqual([3,4,3]);
 delete rows[1].personIndexes;
 expect(levels(await decodePlan(await encodePlan(plan)))).toEqual([3,3,3]);
});

it('土砂の見本で祖母に付き添う娘をレベル3のカードと家族に送る文に含める',()=>{
 const plan=planSchema.parse(samples[1]) as Plan;
 const rows=makeRows(plan.family,plan.conditions,plan.decision,plan.shelters.candidates[0]);
 expect(plan.rows[1]).toEqual(rows[1]);
 expect(plan).toMatchObject(templateWording(rows));
 expect(levels(plan)).toEqual([3,3]);
});
