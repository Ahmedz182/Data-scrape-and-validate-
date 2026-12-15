// Dates in the provider model are calendar dates, not UTC timestamps.
export function localCalendarDate(date=new Date()){
 return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function validCalendarDate(value:unknown):value is string{
 return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
export function sessionExpiry(fields:Record<string,unknown>,asOfDate=localCalendarDate()){
 if(!validCalendarDate(asOfDate))throw Error('A valid current calendar date is required');
 const end=fields.end_date;
 // Do not infer an end date from a past start or an unknown/ongoing schedule.
 const verifiedEnd=fields.is_perpetual!==true&&validCalendarDate(end)&&!(validCalendarDate(fields.start_date)&&fields.start_date>end)?end:null;
 return {expired:verifiedEnd!==null&&verifiedEnd<asOfDate,expiryDate:verifiedEnd,asOfDate};
}
export function publishedCalendarDate(value:unknown):string|null{
 if(validCalendarDate(value))return value;
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)&&Number.isFinite(Date.parse(value))&&validCalendarDate(value.slice(0,10)))return value.slice(0,10);
 return null;
}

// Creation is stricter than historical expiry. A past start alone is not an end date.
export function creationDateBlock(
  fields: Record<string, unknown>,
  asOfDate: string,
  observations: Record<string, unknown> = {}
): 'past' | 'unconfirmed' | null {
  if (fields.is_perpetual === true) return null;
  const end = publishedCalendarDate(fields.end_date ?? observations.endDate);
  const start = publishedCalendarDate(fields.start_date ?? observations.startDate);
  if (end) return end < asOfDate ? 'past' : null;
  if (start) return start < asOfDate ? 'unconfirmed' : null;

  // Only explicit season labels are evidence. Ignore unrelated years and cross-year ranges.
  const name = String(fields.name ?? '');
  const years = name.match(/\b20\d{2}\b/g);
  if (years?.length !== 1 || /\b20\d{2}\s*[-–—/]\s*\d{2}\b/.test(name)) return null;
  const season = /\b(?:spring|summer|fall|autumn|winter|camp|camps)(?:\s+camps?)?\s+20\d{2}\b|\b20\d{2}\s+(?:spring|summer|fall|autumn|winter|camps?)\b/i;
  return season.test(name) && years[0]! < asOfDate.slice(0,4) ? 'past' : null;
}
