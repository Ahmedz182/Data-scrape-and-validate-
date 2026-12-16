import {expect,it} from 'vitest';
import {workbookFindings, workbook, classify, tagsFor, agesFromGrades, gradeCode, prepareCatalog, normalizePrice, eventSlots, eligibility, normalizeRegistration} from './workbook-rules.js';
import type {CatalogProposal} from './catalog-autoplan.js';

it('loads the full workbook and keeps classification scoped to each activity',()=>{
 expect(workbook.sheets).toHaveLength(8);
 expect(workbook.fields.filter(f=>!f.note)).toHaveLength(343);
 expect(workbook.fields.filter(f=>f.note)).toHaveLength(49);
 expect(workbook.categories).toHaveLength(33);
 expect(workbook.subcategories).toHaveLength(150);
 expect(workbook.tags).toHaveLength(36);
 expect(workbook.grades).toHaveLength(16);
 expect(classify('camps','Chess and dance camp')).toMatchObject({category:'camp_stem_and_academic',subcategory:'Games'});
 expect(classify('camps','Soccer, basketball and golf')).toMatchObject({subcategory:'Other'});
 expect(classify('parties','Bounce House Rental')).toMatchObject({subcategory:'Bounce House'});
 expect(tagsFor('camps','No lunch available. After care offered.',[])).toEqual(['After Care','All']);
});
it('uses rising grades, booking precedence, party minimums and calendar defaults',()=>{
 expect(gradeCode('Pre-K',true)).toBe('K');
 expect(agesFromGrades({min:'2nd',max:'3'})).toEqual({minMonths:72,maxMonths:108});
 expect(eligibility([{source:'website',minMonths:48,maxMonths:120},{source:'booking',minMonths:60}])).toEqual({minMonths:60,maxMonths:120});
 expect(normalizePrice({unit:'PER_CHILD',baseCost:15,depositPercent:20,fees:[{title:'Late fee'}]},10)).toMatchObject({baseCost:150,registrationDeposit:30,fees:[]});
 expect(normalizeRegistration({status:'open'},'camps',['2027-06-01'],'2027-01-01')).toMatchObject({openDateTime:'2027-01-01T00:01:00'});
});
it('excludes date-only drafts, keeps published local hours and uses the lowest comparable session price',()=>{
 const common={sources:[],evidence:[],gaps:[]};
 const offer:CatalogProposal={...common,kind:'offering',key:'o',fields:{activity:'camps',name:'Soccer'}};
 const session:CatalogProposal={...common,kind:'session',parentOffering:'o',key:'s',fields:{start_date:'2027-06-21',end_date:'2027-06-21',name:'Monday'}};
 const run=(...rows:CatalogProposal[])=>prepareCatalog({method:'fixture',proposals:[structuredClone(offer),...rows],warnings:[]},'2027-01-01');
 expect(run(session).proposals).toHaveLength(0);
 session.fields.timeslots=eventSlots('2027-06-21T09:00-04:00','2027-06-21T15:00-04:00');
 session.fields.pricing={baseCost:200};
 const second={...session,key:'s2',fields:{...session.fields,name:'Second group',pricing:{baseCost:150}}};
 const result=run(session,second);
 expect(result.proposals[0]?.fields).toMatchObject({pricing:{baseCost:150},duration_minutes:360,tag_names:['All','Full Day']});
 expect(result.proposals[1]?.fields.timeslots).toMatchObject({slots:[{dayOfWeek:'MONDAY',startTime:'09:00:00'}]});
});

it('reviews required and N/A fields without rewriting local records',()=>{
 expect(workbookFindings('location',{type:'PRIMARY',kind:{kind:'MOBILE'}})).toEqual([]);
 expect(workbookFindings('location',{type:'PRIMARY',kind:{kind:'PHYSICAL',address:{line1:'Main',city:'DC',state:'DC',zip:'20001'}}})).toEqual([]);
 expect(workbookFindings('provider',{editorial:{ourTake:'note'}}).map(f=>f.field)).toEqual(expect.arrayContaining(['logo_url','activities','editorial.ourTake']));
});
