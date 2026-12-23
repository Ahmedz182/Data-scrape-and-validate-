import {expect,it} from 'vitest';
import {ticPlan} from './catalog-tic.js';
import type {CatalogCapture} from './catalog-autoplan.js';

const page=(path:string,body:string):CatalogCapture=>({pageVersionId:path,sourceUrl:'https://ticcamp.com/'+path,snapshotHash:'a'.repeat(64),observedAt:1,html:'<html><body>'+body+'</body></html>'});
const p=(...lines:string[])=>lines.map(l=>'<p>'+l+'</p>').join('');
const campus=(path:string,region:string,venue:string,first:string,second:string)=>page(path,p('Register for Summer 2027!',venue,'Who: Juniors are rising 2nd-5th graders; Seniors are 6th-10th graders.',
  'When: Dropoff: 8-8:30am; Pick up: 3pm; Extended Day (optional add-on): 3-5:30pm.','2027 TIC-'+region+' Dates, Rates & MORE!','Session 1','June 21 - July 2',first,'Session 2','July 6 - July 16',second,'Tech Options'));
const pages=[
  campus('northwest-dc','DC','Georgetown Day High School, 4200 Davenport Street, NW, Washington, DC  20016','$1,460','$1,420'),
  campus('bethesda-md','MD','Sidwell Friends Lower School, 5100 Edgemoor Lane, Bethesda, MD 20814','$1,400','$1,360'),
  page('technology-options',p('Technology options','Drones: Sky Coders (NEW!)','*For campers entering 4th grade and up.* Ready for takeoff? Campers pilot their own drones. More information.',
    'Roblox: Think Outside the BLOX','*DC and VA only* Campers code their own games in Lua. More information.')),
  page('ltp',p('Register as a camper for our brand-new Camp Support Internship (CSI). CS Interns attend camp full-time.','CSI Tuition (per session):','DC: $1,200','MD: $1,000')),
  page('after-care',p('Full Session: $350 per camper, per session')),
  page('athletics',p('*Available in DC and VA only* Specials are optional, extra-cost activities.','The fee for adding Chess is $60/session.')),
  page('register',p('A $200 nonrefundable deposit (per camper/per session) is due at the time of registration for all programs.','Sibling Discount: $40 after the first child in the same family'))
];

it('makes one offering per course per campus with each session at its own published price',()=>{
  const plan=ticPlan(pages);
  const offer=(region:string,name:string)=>plan.proposals.find(x=>x.kind==='offering'&&x.parentLocation==='tic:'+region&&x.fields.name===name);
  expect(plan.proposals.filter(x=>x.kind==='offering').map(x=>x.key).sort()).toEqual(['tic:DC:csi','tic:DC:drones: sky coders','tic:DC:roblox: think outside the blox','tic:MD:csi','tic:MD:drones: sky coders']);
  const drones=offer('DC','Drones: Sky Coders')!;
  expect(drones.fields).toMatchObject({category:'camp_stem_and_academic',grades:{min:'4',max:'10'},pricing:{baseCost:1420,unit:'PER_SESSION',registrationDeposit:200}});
  const sessions=plan.proposals.filter(x=>x.parentOffering===drones.key);
  expect(sessions.map(s=>[s.fields.start_date,(s.fields.pricing as any).baseCost])).toEqual([['2027-06-21',1460],['2027-07-06',1420]]);
  expect((sessions[0]!.fields.timeslots as any).slots[0]).toEqual({dayOfWeek:'MONDAY',startTime:'08:30:00',endTime:'15:00:00'});
  expect(offer('MD','Camp Support Internship')!.fields).toMatchObject({category:'camp_leadership_and_service',grades:{min:'10',max:'10'},pricing:{baseCost:1000}});
});

it('adds the DC and VA only specials to DC offerings and not to MD ones',()=>{
  const plan=ticPlan(pages);
  const fees=(key:string)=>((plan.proposals.find(x=>x.key===key)!.fields.pricing as any).fees as {title:string}[]).map(f=>f.title);
  expect(fees('tic:DC:drones: sky coders')).toEqual(['Extended Day','Chess']);
  expect(fees('tic:MD:drones: sky coders')).toEqual(['Extended Day']);
  // Same rule as the app's evidence check: whitespace-normalised substring of the page text.
  const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
  for(const x of plan.proposals)for(const e of x.evidence)expect(norm(e.source.html.replace(/<[^>]+>/g,''))).toContain(norm(e.snippet));
});
