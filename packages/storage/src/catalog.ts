import {creationDateBlock,localCalendarDate,sessionExpiry} from '../../contracts/src/catalog-lifecycle.js';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
const text = z.string().trim().min(1).max(255);
const uuid = z.uuid();
export const catalogInput = z.strictObject({
    id: uuid.optional(), kind: z.enum(['provider', 'location', 'offering', 'session']), providerId: uuid.optional(),
    locationId: uuid.nullable().default(null), offeringId: uuid.nullable().default(null),
    satelliteIds: z.array(uuid).max(100).default([]), fields: z.record(z.string(), z.json()),
    onHold: z.boolean().default(true), discarded: z.boolean().default(false), expectedVersion: z.number().int().min(1).nullable(),
    reason: text.default('Edited in local workspace')
});
const common = 'source_url scraped_at raw_extraction';
const allowed: Record<string, Set<string>> = Object.fromEntries(Object.entries({
    provider: 'name website_url description logo_url contact editorial activities platform platform_slug parent_company_name parent_company_url accreditation founded_year',
    location: 'name type kind msa contact_override accessibility notes latitude longitude place_id geocode_precision source_identity',
    offering: 'name activity category subcategories theme_name theme_description staffing pricing location_pricing age_range grades level_as_described level_normalized duration_minutes offering_url program_url booking_url location_urls program_identity description policies_url editorial contact_override camp_logistics party_details required_equipment prerequisites prerequisites_requirements class_size_max accessibility registration tag_names source_identity',
    session: 'name description is_perpetual start_date end_date timeslots availability instructor pricing grades age_range level_as_described level_normalized accessibility duration_minutes tag_names class_size_max staff_child_ratio choose_m_number enrollment_deadline registration program_identity source_identity'
}).map(([kind, fields]) => [kind, new Set((common + ' ' + fields).split(' '))]));
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function validateFields(kind: string, fields: Record<string, unknown>) {
    if (Object.keys(fields).some(key => !allowed[kind]!.has(key)))
        throw new Error('Unknown or system-owned catalog field');
    text.parse(fields.name);
    if (kind === 'provider') {
        const url = new URL(z.string().parse(fields.website_url));
        if (url.protocol !== 'https:' || url.username || url.password)
            throw new Error('Provider website must be credential-free HTTPS');
        if (fields.activities !== undefined && (!Array.isArray(fields.activities) || fields.activities.some(item => !['sports', 'classes', 'parties', 'camps', 'photographers'].includes(String(item)))))
            throw new Error('Invalid activities');
    }
    if (kind === 'location' && fields.type !== undefined && !['PRIMARY', 'SECONDARY', 'DROP_OFF', 'PARKING'].includes(String(fields.type)))
        throw new Error('Invalid location type');
    if (kind === 'offering' && !['sports', 'classes', 'parties', 'camps', 'photographers'].includes(String(fields.activity)))
        throw new Error('Offering activity required');
    if (fields.level_normalized != null && !['BEGINNER', 'INTERMEDIATE', 'ADVANCED', 'ALL_LEVELS'].includes(String(fields.level_normalized)))
        throw new Error('Invalid level');
    for (const key of ['duration_minutes', 'class_size_max', 'choose_m_number'])
        if (fields[key] != null && (!Number.isSafeInteger(fields[key]) || Number(fields[key]) < 0))
            throw new Error('Invalid numeric catalog field');
    for (const key of ['tag_names', 'subcategories'])
        if (fields[key] != null && (!Array.isArray(fields[key]) || fields[key].some(item => typeof item !== 'string') || new Set(fields[key]).size !== fields[key].length))
            throw new Error('Invalid catalog list');
    if (fields.source_identity != null && (typeof fields.source_identity !== 'string' || !fields.source_identity.trim() || fields.source_identity.length > 255))
        throw new Error('Invalid source identity');
    if (isObject(fields.pricing) && fields.pricing.baseCost != null && (typeof fields.pricing.baseCost !== 'number' || fields.pricing.baseCost < 0))
        throw new Error('Invalid base price');
    if (kind === 'session') {
        const dates = ['start_date', 'end_date'].map(key => fields[key]);
        for (const date of dates)
            if (date != null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))
                throw new Error('Invalid session date');
        if (fields.is_perpetual === true && dates.some(date => date != null))
            throw new Error('Perpetual sessions cannot have dates');
        if (dates[0] && dates[1] && String(dates[1]) < String(dates[0]))
            throw new Error('Session end precedes start');
    }
}
export function catalogStorage(db: DatabaseSync) {
    const read = (row: Record<string, unknown>) => ({ id: String(row.id), kind: String(row.kind), providerId: String(row.provider_id),
        locationId: row.location_id === null ? null : String(row.location_id), offeringId: row.offering_id === null ? null : String(row.offering_id),
        satelliteIds: JSON.parse(String(row.satellite_ids)) as string[], fields: JSON.parse(String(row.fields)) as Record<string, unknown>,
        onHold: row.on_hold === 1, discarded: row.discarded_at !== null, discardedAt: row.discarded_at === null ? null : Number(row.discarded_at),
        version: Number(row.version), updatedAt: Number(row.updated_at) });
    const write = (raw: unknown, now: number) => {
        const input = catalogInput.parse(raw);
        validateFields(input.kind, input.fields);
        if (!Number.isSafeInteger(now) || now < 0 || new Set(input.satelliteIds).size !== input.satelliteIds.length)
            throw new Error('Invalid catalog metadata');
        const id = input.id ?? randomUUID();
        const providerId = input.kind === 'provider' ? id : uuid.parse(input.providerId);
        const existing = db.prepare('SELECT * FROM catalog_records WHERE id=?').get(id);
        if ((existing ? Number(existing.version) : null) !== input.expectedVersion)
            throw new Error('Catalog record changed; refresh before saving');
        if (!existing && (input.kind === 'offering' || input.kind === 'session')) {
            const raw = input.fields.raw_extraction;
            const observations = isObject(raw) && isObject(raw.observations) ? raw.observations : {};
            const block = creationDateBlock(input.fields, localCalendarDate(new Date(now)), observations);
            if (block === 'unconfirmed') throw Error('past_start_unconfirmed');
            if (block) throw Error(input.kind + '_expired');
        }
        if (existing && (existing.kind !== input.kind || existing.provider_id !== providerId))
            throw new Error('Catalog identity cannot change');
        const parent = (target: string, kind: string) => {
            const row = db.prepare('SELECT * FROM catalog_records WHERE id=? AND provider_id=? AND kind=?').get(target, providerId, kind);
            if (!row)
                throw new Error('Missing or cross-provider catalog parent');
            return row;
        };
        if (input.kind !== 'provider')
            parent(providerId, 'provider');
        if (['offering', 'session'].includes(input.kind))
            parent(uuid.parse(input.locationId), 'location');
        else if (input.locationId !== null)
            throw new Error('Unexpected catalog location');
        if (input.kind === 'session')
            parent(uuid.parse(input.offeringId), 'offering');
        else if (input.offeringId !== null)
            throw new Error('Unexpected catalog offering');
        for (const satellite of input.satelliteIds)
            parent(satellite, 'location');
        if (!['offering', 'session'].includes(input.kind) && input.satelliteIds.length)
            throw new Error('Unexpected satellite locations');
        if (input.kind === 'provider') {
            db.prepare(`INSERT INTO providers(id,name,website) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,website=excluded.website`)
                .run(id, String(input.fields.name), String(input.fields.website_url));
        }
        const scope = input.kind === 'session' ? input.offeringId : providerId;
        const version = (existing ? Number(existing.version) : 0) + 1;
        const discardedAt = input.discarded ? existing?.discarded_at ?? now : null;
        db.prepare(`INSERT INTO catalog_records(id,kind,provider_id,location_id,offering_id,satellite_ids,fields,on_hold,discarded_at,version,updated_at,identity_scope,source_identity)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET location_id=excluded.location_id,offering_id=excluded.offering_id,
      satellite_ids=excluded.satellite_ids,fields=excluded.fields,on_hold=excluded.on_hold,discarded_at=excluded.discarded_at,
      version=excluded.version,updated_at=excluded.updated_at,identity_scope=excluded.identity_scope,source_identity=excluded.source_identity`)
            .run(id, input.kind, providerId, input.locationId, input.offeringId, JSON.stringify(input.satelliteIds), JSON.stringify(input.fields), Number(input.onHold), discardedAt as number | null, version, now, scope!, typeof input.fields.source_identity === 'string' ? input.fields.source_identity : null);
        const record = read(db.prepare('SELECT * FROM catalog_records WHERE id=?').get(id)!);
        db.prepare('INSERT INTO catalog_history(record_id,version,json,reason,changed_at) VALUES (?,?,?,?,?)').run(id, version, JSON.stringify(record), input.reason, now);
        return record;
    };
    const purgeGooglePlaceCache=(now=Date.now())=>db.prepare('DELETE FROM google_place_cache WHERE expires_at<=? OR record_version != (SELECT version FROM catalog_records WHERE id=record_id)').run(now);
    const api = {
        purgeGooglePlaceCache,
        saveGooglePlaceCache(input:{recordId:string;recordVersion:number;placeId:string;latitude:number;longitude:number;attributions:{provider:string;providerUri:string|null}[]},now=Date.now()){
            const value=z.strictObject({recordId:uuid,recordVersion:z.number().int().positive(),placeId:z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),attributions:z.array(z.strictObject({provider:z.string().max(200),providerUri:z.string().url().refine(v=>{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;}).nullable()})).max(10)}).parse(input);
            const record=db.prepare("SELECT version,fields FROM catalog_records WHERE id=? AND kind='location'").get(value.recordId);
            if(!record||record.version!==value.recordVersion||JSON.parse(String(record.fields)).place_id!==value.placeId)throw Error('Catalog record changed; refresh before saving coordinates');
            purgeGooglePlaceCache(now);
            db.prepare('INSERT INTO google_place_cache(record_id,record_version,place_id,latitude,longitude,checked_at,expires_at,attributions_json) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(record_id) DO UPDATE SET record_version=excluded.record_version,place_id=excluded.place_id,latitude=excluded.latitude,longitude=excluded.longitude,checked_at=excluded.checked_at,expires_at=excluded.expires_at,attributions_json=excluded.attributions_json').run(value.recordId,value.recordVersion,value.placeId,value.latitude,value.longitude,now,now+29*86400000,JSON.stringify(value.attributions));
        },
        saveCatalogRecord(input: unknown, now = Date.now()) {
            db.exec('BEGIN IMMEDIATE');
            try {
                const result = write(input, now);
                db.exec('COMMIT');
                return result;
            }
            catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
        },
        createDiscoveredRecord(input: { providerId:string; candidateKey:string; kind:'location'|'offering'|'session'; identityUri:string|null; fields:Record<string,unknown>; locationId:string|null; offeringId:string|null; reason:string }, now=Date.now()) {
            if(!/^[a-f0-9]{64}$/.test(input.candidateKey)) throw new Error('Invalid discovery candidate identity');
            const scope=input.kind==='session'?uuid.parse(input.offeringId):uuid.parse(input.providerId);
            const identity=input.identityUri ?? input.candidateKey;
            const hash=createHash('sha256').update(JSON.stringify(['jsonld-v1',input.providerId,input.kind,scope,identity])).digest('hex');
            const id=hash.slice(0,8)+'-'+hash.slice(8,12)+'-8'+hash.slice(13,16)+'-'+((parseInt(hash[16]!,16)&3)|8).toString(16)+hash.slice(17,20)+'-'+hash.slice(20,32);
            const sourceIdentity=input.identityUri ? (input.identityUri.length<=255?input.identityUri:'jsonld:'+createHash('sha256').update(input.identityUri).digest('hex')) : null;
            db.exec('BEGIN IMMEDIATE');
            try {
                const records=api.listCatalogRecords(input.providerId);
                const owner=records.find(r=>r.id===input.providerId&&r.kind==='provider');
                if(!owner || owner.effectiveDiscarded)throw new Error('Restore the provider before adding discovered records');
                for(const [parentId,kind]of [[input.locationId,'location'],[input.offeringId,'offering']] as const){
                    if(!parentId)continue;const parent=records.find(r=>r.id===parentId&&r.kind===kind);
                    if(!parent||parent.effectiveDiscarded)throw new Error('Missing, archived or cross-provider discovery parent');
                }
                const existing=db.prepare('SELECT * FROM catalog_records WHERE id=? OR (provider_id=? AND kind=? AND identity_scope=? AND source_identity=?) LIMIT 1').get(id,input.providerId,input.kind,scope,sourceIdentity);
                if(existing){const record=read(existing);if(record.providerId!==input.providerId||record.kind!==input.kind)throw new Error('Discovery identity conflict');db.exec('COMMIT');return {record,created:false};}
                const record=write({id,kind:input.kind,providerId:input.providerId,locationId:input.locationId,offeringId:input.offeringId,fields:{...input.fields,...(sourceIdentity?{source_identity:sourceIdentity}:{})},onHold:true,discarded:false,expectedVersion:null,reason:input.reason},now);
                db.exec('COMMIT');return {record,created:true};
            }catch(error){db.exec('ROLLBACK');throw error;}
        },
        listCatalogRecords(providerId?: string,asOfDate=localCalendarDate()) {
            purgeGooglePlaceCache();
            const googleCache=new Map(db.prepare('SELECT * FROM google_place_cache WHERE expires_at>?').all(Date.now()).map(row=>[String(row.record_id),{provider:'google_places' as const,latitude:Number(row.latitude),longitude:Number(row.longitude),placeId:String(row.place_id),checkedAt:Number(row.checked_at),expiresAt:Number(row.expires_at),attributions:JSON.parse(String(row.attributions_json)) as {provider:string;providerUri:string|null}[]}]));
            const records = db.prepare('SELECT * FROM catalog_records WHERE (? IS NULL OR provider_id=?) ORDER BY kind,updated_at DESC,id').all(providerId ?? null, providerId ?? null).map(read);
            const all = new Map(db.prepare('SELECT * FROM catalog_records').all().map(row => [String(row.id), read(row)]));
            const lifecycle=new Map(records.filter(r=>r.kind==='session').map(r=>[r.id,sessionExpiry(r.fields,asOfDate)]));
            return records.map(record => {
                const ancestors = [record, all.get(record.providerId), record.locationId ? all.get(record.locationId) : null, record.offeringId ? all.get(record.offeringId) : null];
                const offering = record.offeringId ? all.get(record.offeringId) : null;
                if (offering?.locationId)
                    ancestors.push(all.get(offering.locationId));
                const dates=record.kind==='session'?lifecycle.get(record.id)!:{expired:false,expiryDate:null as string|null,asOfDate};
                if(record.kind==='offering'){
                    const children=records.filter(r=>r.kind==='session'&&r.offeringId===record.id&&!r.discarded);
                    if(children.length&&children.every(r=>lifecycle.get(r.id)!.expired)){dates.expired=true;dates.expiryDate=children.map(r=>lifecycle.get(r.id)!.expiryDate!).sort().at(-1)!;}
                }
                return { ...record, ...dates,googlePlaces:googleCache.get(record.id)??null, effectiveHold: ancestors.some(item => item?.onHold || item?.discarded), effectiveDiscarded: ancestors.some(item => item?.discarded) };
            });
        },
        catalogHistory(id: string) {
            return db.prepare('SELECT version,json,reason,changed_at AS changedAt FROM catalog_history WHERE record_id=? ORDER BY version DESC').all(id)
                .map(row => ({ version: Number(row.version), record: JSON.parse(String(row.json)) as unknown, reason: String(row.reason), changedAt: Number(row.changedAt) }));
        },
        importCatalogHierarchy(document: unknown) {
            if (!isObject(document) || !isObject(document.provider))
                throw new Error('A nested provider document is required');
            const root = document.provider;
            const providerId = uuid.parse(root.id);
            const locations = Array.isArray(root.locations) ? root.locations : [];
            const nodes: {
                raw: Record<string, unknown>;
                kind: string;
                locationId?: string;
                offeringId?: string;
            }[] = [{ raw: root, kind: 'provider' }];
            for (const location of locations) {
                if (!isObject(location))
                    throw new Error('Invalid location');
                nodes.push({ raw: location, kind: 'location' });
            }
            for (const location of locations)
                for (const offering of (isObject(location) && Array.isArray(location.offerings) ? location.offerings : [])) {
                    if (!isObject(offering) || !isObject(location))
                        throw new Error('Invalid offering');
                    nodes.push({ raw: offering, kind: 'offering', locationId: uuid.parse(location.id) });
                }
            for (const node of [...nodes])
                if (node.kind === 'offering')
                    for (const session of (Array.isArray(node.raw.sessions) ? node.raw.sessions : [])) {
                        if (!isObject(session))
                            throw new Error('Invalid session');
                        nodes.push({ raw: session, kind: 'session', locationId: uuid.parse(session.location_id ?? node.locationId), offeringId: uuid.parse(node.raw.id) });
                    }
            if (nodes.length > 1000)
                throw new Error('Catalog import record limit exceeded');
            db.exec('BEGIN IMMEDIATE');
            try {
                for (const node of nodes) {
                    const fields = Object.fromEntries(Object.entries(node.raw).filter(([key]) => allowed[node.kind]!.has(key)));
                    write({ id: uuid.parse(node.raw.id), kind: node.kind, providerId, locationId: node.locationId ?? null, offeringId: node.offeringId ?? null,
                        satelliteIds: node.raw.satellite_locations ?? [], fields, onHold: true, expectedVersion: null, reason: 'Imported hierarchy; all records kept on hold' }, Date.now());
                }
                db.exec('COMMIT');
                return { providerId, imported: nodes.length };
            }
            catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
        }
    };
    return api;
}
