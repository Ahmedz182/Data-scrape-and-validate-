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
