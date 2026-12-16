import {registrationOpening} from './catalog-enrichment.js';
import {load} from 'cheerio';
import {expect,it} from 'vitest';
import {campRates,formDeposits} from './camp-rates.js';

it('reads deposits only from simple formulas with verified quantities',()=>{
 const form=(factor:string,formula='{checkbox-1}*{radio-3}')=>load('<form>Deposit Amount'+
   '<input type="checkbox" name="checkbox-1[]" data-calculation="'+factor+'">'+
   '<label>Full day<input type="radio" name="radio-3" data-calculation="100"></label>'+
   '<input data-formula="'+formula+'"></form>');
 expect(formDeposits(form('1')).get('Full day')?.amount).toBe(100);
 expect(formDeposits(form('-13')).size).toBe(0);
 expect(formDeposits(form('1','{checkbox-1}*{radio-3}+50')).size).toBe(0);
});
it('does not treat multi-day totals or ambiguous rates as day prices',()=>{
 expect(campRates('Full Day 2-day week – $180').size).toBe(0);
 expect(campRates('Half Day 1-day week – $85 1-day week – $90').size).toBe(0);
 expect(campRates('Half Day 1-day week – $85 2-day week – $160').get('half')?.[0]?.rates).toHaveLength(2);
});

it('only accepts unambiguous public registration opening dates',()=>{
 expect(registrationOpening('Registration opens on November 16, 2026 at 2:30 pm.')).toMatchObject({date:'2026-11-16T14:30:00'});
 for(const input of ['Member registration opens November 16, 2026','Registration opens November 16, 2026 for members.',
  'Registration opens November 16','Registration opens 2026-02-30','Register now! 2026 Registration is Here!',
  'Registration opens 2026-11-16. Registration opens 2026-12-22.'])expect(registrationOpening(input)).toBeUndefined();
});
