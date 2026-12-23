import {expect,it} from 'vitest';
import {applyRecipe,recipeCatalog,type LayoutRecipe} from './catalog-recipe.js';
import type {CatalogCapture} from './catalog-autoplan.js';

const page=(path:string,html:string):CatalogCapture=>({pageVersionId:path,sourceUrl:'https://www.commanderscamp.com'+path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body><nav>SUMMER CAMPS</nav>'+html+'<footer>© 2026 Commanders</footer></body></html>'});
const alexandria=page('/alexandria','<h1>ALEXANDRIA</h1><h3>Quick Hitters</h3><p><strong>Where</strong>: St. Stephen’s School (1000 St. Stephens Road, Alexandria, VA 22304)</p><p><strong>Who</strong>: Rising 2nd - 7th Graders, Boys &amp; Girls</p><p><strong>Cost</strong>: $485 / Session</p><p><strong>Time</strong>: 9 AM - 3 PM (After-camp care is available until 4:30 PM for $80/session)</p><p><strong>Dates</strong>:</p><p>June 28 - July 2 | 2nd - 7th Graders</p><p>July 6 - 9 | Old Dawgs (6th - 9th Graders)</p><p>Registration for this camp is run through the school.</p><a>Notify Me</a>');
const about=page('/about','<h1>About</h1><p>We coach flag football across the DMV.</p>');
const recipe:LayoutRecipe={activity:'camps',requiredLabels:['Cost:','Dates:'],stopAt:['Registration for this camp','Notify Me'],fields:{name:{label:null,selector:'h1'},venue:{label:'Where:',selector:null},price:{label:'Cost:',selector:null},time:{label:'Time:',selector:null},audience:{label:'Who:',selector:null},dates:{label:'Dates:',selector:null},description:{label:null,selector:null}}};

it('reads label-based pages into quoted venue, camp and dated sessions, and skips pages without the labels',()=>{
 const plan=applyRecipe([alexandria,about],recipe,'2026-12-23');
 const venue=plan.proposals.find(p=>p.kind==='location')!,camp=plan.proposals.find(p=>p.kind==='offering')!,weeks=plan.proposals.filter(p=>p.kind==='session');
 expect(venue.fields).toMatchObject({name:'St. Stephen’s School',kind:{kind:'PHYSICAL',address:{line1:'1000 St. Stephens Road',city:'Alexandria',state:'VA',zip:'22304'}}});
 expect(camp.fields).toMatchObject({name:'ALEXANDRIA',activity:'camps',pricing:{baseCost:485,unit:'PER_SESSION'},grades:{min:'2',max:'7'}});
 expect(weeks.map(w=>[w.fields.start_date,w.fields.end_date])).toEqual([['2027-06-28','2027-07-02'],['2027-07-06','2027-07-09']]);
 expect(weeks[1]!.fields.description).toBe('Old Dawgs (6th - 9th Graders)');
 expect((weeks[0]!.fields.timeslots as any).slots).toHaveLength(5);
 expect((weeks[0]!.fields.timeslots as any).slots[0]).toMatchObject({dayOfWeek:'MONDAY',startTime:'09:00:00',endTime:'15:00:00'});
 for(const p of plan.proposals)for(const e of p.evidence)expect(e.source.html.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ')).toContain(e.snippet);
});

it('stops a labelled value at the end of its element instead of running into the next paragraph',()=>{
 const vienna=page('/vienna','<h2>COMMANDERS CAMP: VIENNA</h2><p>Commanders Camps are all about that ball!</p><p>Where: Waters Field (301 Center St S, Vienna, VA 22180)</p><p>Cost: $465 for Vienna Residents</p><p>Dates:</p><p>June 28 - July 2</p><p>July 6 - 9</p><a>Notify Me</a>');
 const plan=applyRecipe([vienna],{...recipe,fields:{...recipe.fields,name:{label:'COMMANDERS CAMP:',selector:null}}},'2026-12-23');
 expect(plan.proposals.find(p=>p.kind==='offering')?.fields.name).toBe('VIENNA');
 expect(plan.proposals.filter(p=>p.kind==='session').map(s=>s.fields.name)).toEqual(['June 28 - July 2','July 6 - 9']);
});

it('asks the AI once, saves a recipe that reads real values, then reuses it without calling the AI',async()=>{
 const saved:{json:string}[]=[];let calls=0;
 const store={latestConfiguration:()=>saved.at(-1),saveRecipe:(r:LayoutRecipe)=>{saved.push({json:JSON.stringify({recipe:r})});}};
 const adapter={id:'fake',extract:async()=>{calls++;return [{recordKey:'layout-recipe',fieldPath:'recipe',value:recipe,status:'inferred',evidence:[]}];}};
 const first=await recipeCatalog([alexandria,about],'commanderscamp.com','2026-12-23',store,adapter,new AbortController().signal);
 expect(first.plan?.proposals.some(p=>p.kind==='session')).toBe(true);expect(saved).toHaveLength(1);expect(calls).toBe(1);
 const second=await recipeCatalog([alexandria,about],'commanderscamp.com','2026-12-23',store,adapter,new AbortController().signal);
 expect(second.plan?.warnings[0]).toContain('saved layout recipe');expect(calls).toBe(1);
 const useless=await recipeCatalog([about],'other.example','2026-12-23',{latestConfiguration:()=>undefined,saveRecipe:()=>{throw Error('must not save');}},adapter,new AbortController().signal);
 expect(useless.plan).toBeUndefined();
});
