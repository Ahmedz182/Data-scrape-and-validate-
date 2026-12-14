import {expect,it} from 'vitest';
import {lowestSessionPrices} from '../public/catalog-pricing.js';
const offering={id:'off',kind:'offering',providerId:'p',fields:{pricing:{baseCost:500,unit:'PER_WEEK'}}};
const session=(id,pricing,extra={})=>({id,kind:'session',providerId:'p',offeringId:'off',fields:{name:id,...(pricing===undefined?{}:{pricing})},...extra});
it('shows the lowest session amount, preserves zero, and excludes archived or unrelated records',()=>{
 const records=[session('first',{baseCost:300,unit:'PER_WEEK'}),session('second',{baseCost:200,unit:'PER_WEEK'}),session('archived',{baseCost:0,unit:'PER_WEEK'},{effectiveDiscarded:true}),session('other',{baseCost:1,unit:'PER_WEEK'},{providerId:'other'})];
 expect(lowestSessionPrices(offering,records).prices[0].pricing.baseCost).toBe(200);
 expect(lowestSessionPrices(offering,[...records,session('free',{baseCost:0,unit:'PER_WEEK'})]).prices[0].pricing.baseCost).toBe(0);
 expect(offering.fields.pricing.baseCost).toBe(500);
});
it('keeps currencies and billing units separate and reports unknown prices',()=>{
 const result=lowestSessionPrices(offering,[session('weekly',{baseCost:200,unit:'PER_WEEK'}),session('single',{baseCost:10,unit:'PER_SESSION'}),session('euro',{baseCost:5,unit:'PER_WEEK',currency:'EUR'}),session('unknown',{}),session('invalid',{baseCost:'1'})]);
 expect(result.prices).toHaveLength(3);expect(result.unpriced).toBe(2);
});
it('uses inherited prices only when the whole session pricing object is absent',()=>{
 expect(lowestSessionPrices(offering,[session('inherits',undefined)]).prices[0]).toMatchObject({pricing:{baseCost:500},inherited:true});
 expect(lowestSessionPrices(offering,[session('missing',{baseCost:null})])).toEqual({prices:[],unpriced:1});
});
