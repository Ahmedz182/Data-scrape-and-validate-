import {expect,it} from 'vitest';
import {aiCatalog,buildPlan,type AiAnswer} from './catalog-ai.js';
import type {CatalogCapture} from './catalog-autoplan.js';

const page=(path:string,body:string):CatalogCapture=>({pageVersionId:path,sourceUrl:'https://camp.example'+path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+body+'</body></html>'});
const home=page('/','<p>Our campus: 4400 Burgundy Road, Alexandria, VA 22310</p><p>Camp day: 9:00 am - 3:30 pm</p>');
const lower=page('/lower','<h1>Lower Division</h1><p>Ages 4 - 7</p><p>Session 1 – June 21-July 2</p><p>$1,150 per session</p><p>Session 2 – July 6-16</p>');
const q=(quote:string|null,url='https://camp.example/lower')=>({quote,url});
const answer:AiAnswer={
  locations:[{id:'L',name:q('4400 Burgundy Road','https://camp.example/'),address:q('4400 Burgundy Road, Alexandria, VA 22310','https://camp.example/')}],
  offerings:[{id:'O',locationId:null,activity:'camps',name:q('Lower Division'),description:null,price:q('$1,150 per session'),audience:q('Ages 4 - 7'),hours:q('Camp day: 9:00 am - 3:30 pm','https://camp.example/')},
    {id:'X',locationId:'L',activity:'camps',name:q('Upper Division'),description:null,price:null,audience:null,hours:null}],
  sessions:[{offeringId:'O',name:q('Session 1 – June 21-July 2'),dates:q('Session 1 – June 21-July 2'),price:q('$1,150 per session'),hours:null,days:null},
    {offeringId:'O',name:null,dates:q('Session 2 – July 6-16'),price:null,hours:null,days:null},
    {offeringId:'O',name:null,dates:q('Session 9 – August 30-31'),price:null,hours:null,days:null}]
};

it('keeps only details quoted from the page they name and parses values from the quotes',()=>{
  const warnings:string[]=[];
  const plan=buildPlan([{answer,part:0}],[home,lower],'2026-12-23',warnings);
  const offer=plan.proposals.find(p=>p.kind==='offering')!;
  expect(plan.proposals.filter(p=>p.kind==='offering')).toHaveLength(1);
  expect(offer.fields).toMatchObject({name:'Lower Division',pricing:{baseCost:1150,unit:'PER_SESSION'},age_range:{minMonths:48,maxMonths:84}});
  expect(plan.proposals.find(p=>p.kind==='location')!.fields).toMatchObject({kind:{kind:'PHYSICAL',address:{line1:'4400 Burgundy Road',city:'Alexandria',state:'VA',zip:'22310'}}});
  const sessions=plan.proposals.filter(p=>p.kind==='session');
  expect(sessions.map(s=>[s.fields.start_date,s.fields.end_date])).toEqual([['2027-06-21','2027-07-02'],['2027-07-06','2027-07-16']]);
  expect((sessions[0]!.fields.timeslots as any).slots[0]).toEqual({dayOfWeek:'MONDAY',startTime:'09:00:00',endTime:'15:30:00'});
  expect(warnings[0]).toContain('2 detail(s)');
  for(const p of plan.proposals)for(const e of p.evidence)expect(e.source.html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')).toContain(e.snippet);
});

it('stays within the connection call limit and reports pages it could not read',async()=>{
  let calls=0;
  const adapter={id:'fake',usage:()=>({calls,maxCalls:0}),extract:async()=>{calls++;return [];}};
  const result=await aiCatalog([home,lower],'camp.example','2026-12-23',adapter,new AbortController().signal);
  expect(calls).toBe(0);
  expect(result.plan).toBeUndefined();
  expect(result.warnings.join(' ')).toContain('allows 0 more call(s)');
});
