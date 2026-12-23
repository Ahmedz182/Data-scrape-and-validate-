import {expect,it} from 'vitest';
import {applyRecipe,programName,recipeCatalog,sameVenue,unreadProgramPages,type LayoutRecipe} from './catalog-recipe.js';
import type {CatalogCapture} from './catalog-autoplan.js';

const page=(path:string,html:string):CatalogCapture=>({pageVersionId:path,sourceUrl:'https://www.commanderscamp.com'+path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body><nav>SUMMER CAMPS</nav>'+html+'<footer>© 2026 Commanders</footer></body></html>'});
const alexandria=page('/alexandria','<h1>ALEXANDRIA</h1><h3>Quick Hitters</h3><p><strong>Where</strong>: St. Stephen’s &amp; St. Agnes Upper School (1000 St. Stephens Road, Alexandria, VA 22304)</p><p><strong>Who</strong>: Rising 2nd - 7th Graders, Boys &amp; Girls</p><p><strong>Cost</strong>: $485 / Session</p><p><strong>Time</strong>: 9 AM - 3 PM (After-camp care is available until 4:30 PM for $80/session)</p><p><strong>Dates</strong>:</p><p>June 28 - July 2 | 2nd - 7th Graders</p><p>July 6 - 9 | 2nd - 5th Graders &amp; Old Dawgs (6th - 9th Graders)</p><p>Registration for this camp is run through the school.</p><a href="https://example.org/register/form/1">Register</a>');
const burke=page('/burke','<h1>burke</h1><p>Where: Lake Braddock Secondary School (9200 Burke Lake Rd, Burke, VA 22015)</p><p>Who: Rising 2nd - 7th Graders</p><p>Cost: $365 / Session</p><p>Time: 9 AM - 3 PM</p><p>Dates*:</p><p>July 19 - 23</p><p>August 2 - 6</p><p>*Pending final permit approval.</p>');
const oldDawgs=page('/olddawgs','<h1>OLD DAWGS</h1><p>Who: Rising 6th - 9th Graders, Boys &amp; Girls</p><p>Cost: $495 / Session</p><p>Time: 9 AM - 3 PM</p><p>Locations &amp; Dates:</p><p>July 6 - 9 @ St. Stephens St. Agnes (Alexandria, VA) - SEPARATE REGISTRATION HERE</p><p>June 28 - July 2 @ Bishop O\'Connell High School (Arlington, VA)</p><p>July 12 - 16 @ (TBD)</p>');
const about=page('/about','<h1>About</h1><p>We coach flag football across the DMV.</p>');
const recipe:LayoutRecipe={activity:'camps',offeringName:'Summer Camp',groups:[{match:'Old Dawgs',offeringName:'Old Dawgs Camp',pagePath:'/olddawgs'}],requiredLabels:['Cost:','Who:'],stopAt:['Registration for this camp','Notify Me'],fields:{name:{label:null,selector:'h1'},venue:{label:'Where:',selector:null},price:{label:'Cost:',selector:null},time:{label:'Time:',selector:null},audience:{label:'Who:',selector:null},dates:{label:'Dates:',selector:null},description:{label:null,selector:null}}};
const asOf='2026-12-23';
const named=(plan:ReturnType<typeof applyRecipe>,name:string,venue:string)=>plan.proposals.find(p=>p.kind==='offering'&&p.fields.name===name&&p.parentLocation===plan.proposals.find(l=>l.kind==='location'&&String(l.fields.name).startsWith(venue))?.key);
const weeks=(plan:ReturnType<typeof applyRecipe>,offering:{key:string}|undefined)=>plan.proposals.filter(p=>p.kind==='session'&&p.parentOffering===offering?.key).map(s=>s.fields.start_date);

it('names offerings after the program, not the venue, and splits shared weeks into each program',()=>{
 const plan=applyRecipe([alexandria,about],recipe,asOf);
 expect(plan.proposals.find(p=>p.kind==='location')!.fields).toMatchObject({name:'St. Stephen’s & St. Agnes Upper School',kind:{kind:'PHYSICAL',address:{line1:'1000 St. Stephens Road',city:'Alexandria',state:'VA',zip:'22304'}}});
 const summer=named(plan,'Summer Camp','St. Stephen'),dawgs=named(plan,'Old Dawgs Camp','St. Stephen');
 expect(summer!.fields).toMatchObject({activity:'camps',pricing:{baseCost:485,unit:'PER_SESSION'},grades:{min:'2',max:'7'},booking_url:'https://example.org/register/form/1'});
 expect(weeks(plan,summer)).toEqual(['2027-06-28','2027-07-06']);
 expect(weeks(plan,dawgs)).toEqual(['2027-07-06']);
 const split=plan.proposals.find(p=>p.kind==='session'&&p.parentOffering===summer!.key&&p.fields.start_date==='2027-07-06')!;
 expect(split.fields).toMatchObject({name:'July 6 - 9 · 2nd - 5th Graders',grades:{min:'2',max:'5'}});
 expect((split.fields.timeslots as any).slots.map((s:any)=>s.dayOfWeek)).toEqual(['TUESDAY','WEDNESDAY','THURSDAY','FRIDAY']);
 expect((split.fields.timeslots as any).slots[0]).toMatchObject({startTime:'09:00:00',endTime:'15:00:00'});
 for(const p of plan.proposals)for(const e of p.evidence)expect(e.source.html.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/\s+/g,' ')).toContain(e.snippet);
});

it('adds program-page sessions at venues the venue pages leave out, without duplicating shared weeks',()=>{
 const plan=applyRecipe([alexandria,oldDawgs],recipe,asOf);
 const here=named(plan,'Old Dawgs Camp','St. Stephen'),bishop=named(plan,'Old Dawgs Camp','Bishop');
 expect(weeks(plan,here)).toEqual(['2027-07-06']);
 expect(here!.fields.pricing).toMatchObject({baseCost:495});
 expect(weeks(plan,bishop)).toEqual(['2027-06-28']);
 expect(plan.proposals.find(p=>p.key===bishop!.parentLocation)!.gaps[0]).toContain('Arlington, VA');
 expect(plan.proposals.filter(p=>p.kind==='location')).toHaveLength(2);
});

it('reads footnoted date labels and carries the footnote as a review gap',()=>{
 const plan=applyRecipe([burke],recipe,asOf);
 const sessions=plan.proposals.filter(p=>p.kind==='session');
 expect(sessions.map(s=>s.fields.start_date)).toEqual(['2027-07-19','2027-08-02']);
 expect(sessions[0]!.gaps.join(' ')).toContain('Pending final permit approval');
});

it('stops a labelled value at the end of its element instead of running into the next paragraph',()=>{
 const vienna=page('/vienna','<h2>COMMANDERS CAMP: VIENNA</h2><p>Commanders Camps are all about that ball!</p><p>Where: Waters Field (301 Center St S, Vienna, VA 22180)</p><p>Who: Rising 2nd - 7th Graders</p><p>Cost: $465 for Vienna Residents</p><p>Dates:</p><p>June 28 - July 2</p><p>July 6 - 9</p><a>Notify Me</a>');
 const plan=applyRecipe([vienna],{...recipe,offeringName:null,fields:{...recipe.fields,name:{label:'COMMANDERS CAMP:',selector:null}}},asOf);
 expect(plan.proposals.find(p=>p.kind==='offering')?.fields.name).toBe('VIENNA');
 expect(plan.proposals.filter(p=>p.kind==='session').map(s=>s.fields.name)).toEqual(['June 28 - July 2','July 6 - 9']);
});

it('matches venue names written differently but keeps different schools apart',()=>{
 expect(sameVenue('Deal Middle School','Alice Deal Middle School')).toBe(true);
 expect(sameVenue('St. Stephens St. Agnes','St. Stephen’s & St. Agnes Upper School')).toBe(true);
 expect(sameVenue('Landon School','Landon School')).toBe(true);
 expect(sameVenue('McLean School','McLean High School')).toBe(false);
 expect(sameVenue('Cooper Middle School','Cooper High School')).toBe(false);
 expect(sameVenue('Lake Braddock Secondary School','Bowie High School')).toBe(false);
});

it('replaces a brand used as the program name with the camp kind the site names most',()=>{
 const pages=[page('/','<p>2027 SUMMER CAMPS</p><p>Our summer camps run all over the DMV.</p><p>Spring camp is coming.</p>')];
 expect(programName('Commanders Camp','commanderscamp.com',pages)).toBe('Summer Camp');
 expect(programName('Girls Camp','commanderscamp.com',pages)).toBe('Girls Camp');
 expect(programName(null,'commanderscamp.com',pages)).toBeNull();
});

it('names provider pages with prices and dates that no record was built from',()=>{
 const plan=applyRecipe([alexandria],recipe,asOf);
 const camp=page('/winter','<h1>Winter camp</h1><p>December 28 - 31</p><p>$300 / week</p>');
 const offsite={...camp,sourceUrl:'https://other.example/winter'};
 expect(unreadProgramPages([alexandria,about,camp,offsite],'commanderscamp.com',plan)).toEqual(['https://www.commanderscamp.com/winter']);
});

it('asks the AI once, saves a recipe that reads real values, then reuses it without calling the AI',async()=>{
 const saved:{json:string}[]=[];let calls=0;
 const store={latestConfiguration:()=>saved.at(-1),saveRecipe:(r:LayoutRecipe)=>{saved.push({json:JSON.stringify({recipe:r})});}};
 const adapter={id:'fake',extract:async()=>{calls++;return [{recordKey:'layout-recipe',fieldPath:'recipe',value:recipe,status:'inferred',evidence:[]}];}};
 const first=await recipeCatalog([alexandria,about],'commanderscamp.com',asOf,store,adapter,new AbortController().signal);
 expect(first.plan?.proposals.some(p=>p.kind==='session')).toBe(true);expect(saved).toHaveLength(1);expect(calls).toBe(1);
 const second=await recipeCatalog([alexandria,about],'commanderscamp.com',asOf,store,adapter,new AbortController().signal);
 expect(second.plan?.warnings[0]).toContain('saved layout recipe');expect(calls).toBe(1);
 const useless=await recipeCatalog([about],'other.example',asOf,{latestConfiguration:()=>undefined,saveRecipe:()=>{throw Error('must not save');}},adapter,new AbortController().signal);
 expect(useless.plan).toBeUndefined();
});
