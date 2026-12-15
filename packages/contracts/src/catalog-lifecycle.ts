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
