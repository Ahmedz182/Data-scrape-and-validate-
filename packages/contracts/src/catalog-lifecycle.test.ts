import {expect,it} from 'vitest';
import {localCalendarDate,publishedCalendarDate,sessionExpiry} from './catalog-lifecycle.js';
it('expires only verified end dates before the local current day',()=>{
 expect(sessionExpiry({end_date:'2026-12-14'},'2026-12-15').expired).toBe(true);
 expect(sessionExpiry({end_date:'2026-12-15'},'2026-12-15').expired).toBe(false);
 expect(sessionExpiry({end_date:'2026-12-16'},'2026-12-15').expired).toBe(false);
 expect(localCalendarDate(new Date(2026,11,15,0,1))).toBe('2026-12-15');
 for(const fields of [{start_date:'2026-01-01'},{end_date:'2026-02-30'},{is_perpetual:true,end_date:'2026-01-01'},{start_date:'2027-01-01',end_date:'2026-01-01'},{}])expect(sessionExpiry(fields,'2026-12-15').expired).toBe(false);
 expect(publishedCalendarDate('2026-12-12T23:30:00-05:00')).toBe('2026-12-12');expect(publishedCalendarDate('2026-02-30T12:00:00Z')).toBeNull();expect(publishedCalendarDate('last summer')).toBeNull();
});
