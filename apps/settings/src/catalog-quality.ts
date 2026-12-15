import {localCalendarDate,sessionExpiry} from '../../../packages/contracts/src/catalog-lifecycle.js';
import {validCoordinates} from './geocoding.js';
import { resolveCatalogValues, catalogValue, checkStructuredValue } from '../../../packages/contracts/src/index.js';
import type { InheritanceRecord } from '../../../packages/contracts/src/index.js';
export interface CatalogRecord extends InheritanceRecord {
    onHold: boolean;
    discarded: boolean;
    effectiveHold?: boolean;
    effectiveDiscarded?: boolean;
    satelliteIds: string[];
    expired?:boolean;
    googlePlaces?:{latitude:number;longitude:number;expiresAt:number}|null;
}
export const categoryGroups: Record<string, string[]> = { sports: 'aquatics_swimming baseball_softball basketball football gymnastics_cheer lacrosse martial_arts outdoor_adventure racket_sports soccer other'.split(' '), classes: 'culinary_arts dance literary_arts music performing_arts visual_arts other'.split(' '), parties: ['party_venue', 'party_entertainer', 'party_rental'], camps: 'camp_traditional camp_arts camp_leadership_and_service camp_sports camp_stem_and_academic camp_outdoor_adventure'.split(' ') };
export function auditCatalog(records: readonly CatalogRecord[],asOfDate=localCalendarDate()) {
    const issues: {
        recordId: string;
        field: string;
        severity: 'error' | 'review';
        code: string;
        message: string;
    }[] = [];
    const add = (r: CatalogRecord, field: string, code: string, message: string, severity: 'error' | 'review' = 'error') => issues.push({ recordId: r.id, field, severity, code, message });
    for (const r of records) {
        const f = structuredClone(r.fields);
        const raw = r.fields.raw_extraction;
        if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            const gaps=(raw as {gaps?:unknown}).gaps;
            if(Array.isArray(gaps))for(const message of [...new Set(gaps.filter((item):item is string=>typeof item==='string' && item.trim().length>0))].slice(0,30))
                add(r,'source_review','confirmation_required',message.slice(0,2000),'review');
        }

        try {
            const resolved = resolveCatalogValues(records, r.id);
            for (const entry of resolved.fields)
                if (entry.effective.present)
                    f[entry.path] = entry.effective.value;
        }
        catch {
            add(r, 'relationships', 'invalid_hierarchy', 'Missing, wrong-kind or cross-provider ancestry');
        }
        if (typeof f.name !== 'string' || !f.name.trim())
            add(r, 'name', 'name_required', 'A published name is required');
        if (r.kind === 'provider')
            try {
                const url = new URL(String(f.website_url));
                if (url.protocol !== 'https:' || url.username || url.password)
                    throw Error();
            }
            catch {
                add(r, 'website_url', 'invalid_website', 'Credential-free HTTPS website required');
            }
        for (const field of ['pricing.fees', 'pricing.discounts', 'timeslots', 'tag_names', 'subcategories']) {
            const value = catalogValue(f, field);
            if (value.present && value.value !== null)
                try {
                    checkStructuredValue(field, value.value);
                }
                catch {
                    add(r, field, 'invalid_structure', 'Value does not satisfy the supported domain shape');
                }
        }
        if (r.kind === 'provider' && !records.some(child => child.kind === 'location' && child.providerId === r.id && !child.discarded))
            add(r, 'locations', 'investigate_locations', 'No locations recorded; investigate saved sources', 'review');
        const age = f.age_range as {
            minMonths?: unknown;
            maxMonths?: unknown;
        } | null;
        if (age) {
            for (const key of ['minMonths', 'maxMonths'] as const) {
                const n = age[key];
                if (n != null && (!Number.isSafeInteger(n) || Number(n) < 0))
                    add(r, 'age_range.' + key, 'invalid_age', 'Ages must be nonnegative integer months');
            }
            if (typeof age.minMonths === 'number' && typeof age.maxMonths === 'number' && age.minMonths > age.maxMonths)
                add(r, 'age_range', 'reversed_age', 'Minimum age exceeds maximum');
        }
        if(r.kind==='location'){
            const kind=f.kind as {kind?:unknown;coordinates?:{latitude?:unknown;longitude?:unknown}}|undefined;
            const cached=r.googlePlaces&&r.googlePlaces.expiresAt>Date.now()?r.googlePlaces:null;
            const lat=f.latitude??kind?.coordinates?.latitude??cached?.latitude,lng=f.longitude??kind?.coordinates?.longitude??cached?.longitude;
            if(lat!=null||lng!=null){if(!validCoordinates(lat,lng))add(r,'latitude','invalid_coordinates','Latitude and longitude must be a complete pair in valid ranges');}
            else if(kind?.kind==='PHYSICAL')add(r,'latitude','investigate_coordinates','Coordinates are missing; investigate the published address or geocoding match','review');
            if(f.geocode_precision!=null&&!['building','published','ROOFTOP'].includes(String(f.geocode_precision)))add(r,'geocode_precision','coordinate_precision','Location precision needs review','review');
            const geo=(r.fields.raw_extraction as {geocoding?:{status?:string}}|undefined)?.geocoding;
            if(geo&&geo.status!=='matched')add(r,'latitude','geocoding_review','The geocoding service did not return a unique matching building','review');
        }
        if (r.kind === 'offering') {
            if (!Object.hasOwn(categoryGroups, String(f.activity)))
                add(r, 'activity', 'unknown_activity', 'Unknown activity');
            if (f.category == null)
                add(r, 'category', 'investigate_category', 'Category needs investigation', 'review');
            else if (!categoryGroups[String(f.activity)]?.includes(String(f.category)))
                add(r, 'category', 'category_activity_mismatch', 'Category does not belong to the selected activity');
            if (f.activity !== 'parties' && !records.some(s => s.kind === 'session' && s.offeringId === r.id && !s.discarded))
                add(r, 'sessions', 'investigate_sessions', 'No sessions recorded; investigate publication, access restrictions or missed data', 'review');
        }
        if(r.kind==='session'&&sessionExpiry(r.fields,asOfDate).expired)add(r,'end_date','session_expired','Published session has ended; excluded from current offers and default catalog exports','review');
        if (r.kind === 'session') {
            for (const key of ['start_date', 'end_date']) {
                const value = f[key];
                if (value != null && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value))
                    add(r, key, 'invalid_date', 'Use a real YYYY-MM-DD calendar date');
            }
            if (f.is_perpetual === true && (f.start_date != null || f.end_date != null))
                add(r, 'is_perpetual', 'perpetual_dates', 'Ongoing sessions cannot have fixed dates');
            if (typeof f.start_date === 'string' && typeof f.end_date === 'string' && f.end_date < f.start_date)
                add(r, 'end_date', 'reversed_dates', 'End precedes start');
            if (f.is_perpetual !== true && (f.start_date == null || f.end_date == null))
                add(r, 'dates', 'investigate_dates', 'Fixed-date session needs date investigation', 'review');
            if (f.timeslots == null)
                add(r, 'timeslots', 'investigate_schedule', 'Schedule is missing; do not infer times', 'review');
        }
        const p = f.pricing as {
            baseCost?: unknown;
        } | null;
        if (p?.baseCost != null && (typeof p.baseCost !== 'number' || !Number.isFinite(p.baseCost) || p.baseCost < 0))
            add(r, 'pricing.baseCost', 'invalid_price', 'Price must be nonnegative dollars');
        for (const field of ['duration_minutes', 'class_size_max'])
            if (f[field] != null && (!Number.isSafeInteger(f[field]) || Number(f[field]) < 0))
                add(r, field, 'invalid_integer', 'Nonnegative integer required');
        const registration = f.registration as {
            type?: string;
            openDateTime?: string | null;
            closeDateTime?: string | null;
        } | null;
        if (registration) {
            if (!['fixed', 'rolling', 'open'].includes(registration.type ?? ''))
                add(r, 'registration.type', 'unknown_registration', 'Registration type requires review', 'review');
            if (registration.type === 'fixed' && !registration.openDateTime)
                add(r, 'registration', 'fixed_window_missing', 'Fixed registration needs an opening timestamp', 'review');
            if (registration.openDateTime && registration.closeDateTime && Date.parse(registration.closeDateTime) < Date.parse(registration.openDateTime))
                add(r, 'registration', 'reversed_window', 'Registration closes before opening');
        }
    }
    return { policy: 'supplied-domain-constraints-v1', completeConformance: false, records: records.length, errors: issues.filter(i => i.severity === 'error').length, reviewItems: issues.filter(i => i.severity === 'review').length, issues, limits: ['Latest authoritative crawl schema and complete taxonomy/subcategory-parent rules are not supplied.', 'Missing values require investigation; they are not automatically completeness defects.'] };
}
