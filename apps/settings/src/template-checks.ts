// Check scan results against AI templates (including rules imported from a file).
// A template field is checked when the template maps it to a catalog field, or
// when its name clearly matches one (booking_url, "Ages"). Fields that match
// nothing are listed as not checked automatically, never silently passed.
import { catalogMappingTargets, type CatalogKind } from '../../../packages/contracts/src/catalog-mapping.js';
import type { openStorage } from '../../../packages/storage/src/index.js';
import { workspaceSettings } from './workspace-settings.js';

type Storage = ReturnType<typeof openStorage>;
type Records = ReturnType<Storage['listCatalogRecords']>;
type Recipe = ReturnType<Storage['listRecipes']>[number];
export type TemplateIssue = { recordId: string; field: string; severity: 'review'; code: 'template_rule'; message: string; templateId: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Everyday words people use in rule sheets for catalog fields.
const ALIASES: Record<string, string> = {
  ages: 'age_range', age: 'age_range', 'age range': 'age_range', price: 'pricing.baseCost', cost: 'pricing.baseCost', fee: 'pricing.baseCost',
  'start date': 'start_date', 'end date': 'end_date', dates: 'start_date', times: 'timeslots', schedule: 'timeslots',
  'booking link': 'booking_url', 'registration link': 'booking_url', 'sign up link': 'booking_url', website: 'website_url',
  'program name': 'name', title: 'name', description: 'description', grades: 'grades', duration: 'duration_minutes', email: 'contact.email', phone: 'contact.phone'
};
const KINDS: CatalogKind[] = ['offering', 'session', 'location', 'provider'];
const kindLabel: Record<CatalogKind, string> = { provider: 'provider', location: 'location', offering: 'program', session: 'session' };

export type TemplatePlan = { id: string; name: string; enabled: boolean; checks: { field: string; kind: CatalogKind; path: string; label: string; instruction: string }[]; unchecked: string[] };

export function planTemplate(recipe: Recipe, enabled: boolean): TemplatePlan {
  const schemaRequired = (recipe.schema as { required?: unknown } | undefined)?.required;
  const required = new Set<string>([...(Array.isArray(schemaRequired) ? schemaRequired.map(String) : []), ...(recipe.rules ?? []).filter((r: { mandatory?: boolean }) => r.mandatory).map((r: { fieldPath: string }) => r.fieldPath)]);
  const instruction = (field: string) => String((recipe.rules ?? []).find((r: { fieldPath: string }) => r.fieldPath === field)?.instruction ?? '').replace(/\s+/g, ' ').slice(0, 160);
  const checks: TemplatePlan['checks'] = [], unchecked: string[] = [];
  const mapped = new Map<string, string>((recipe.catalogMapping?.fields ?? []).map((f: { sourceField: string; targetPath: string }) => [f.sourceField, f.targetPath]));
  for (const field of required) {
    let found: TemplatePlan['checks'][number] | undefined;
    const kinds = recipe.catalogMapping ? [recipe.catalogMapping.targetKind as CatalogKind] : KINDS;
    const wanted = mapped.get(field) ?? ALIASES[norm(field)] ?? null;
    for (const kind of kinds) {
      // A name can also mean a group of catalog fields (age_range covers its minimum and maximum).
      const parent = (path: string, name: string) => path.startsWith(name + '.');
      const target = catalogMappingTargets[kind].find((t) => wanted ? t.path === wanted || parent(t.path, wanted) :
        norm(t.path) === norm(field) || norm(t.label) === norm(field) || parent(t.path, field));
      if (target) {
        const whole = target.path !== (wanted ?? field) && !(wanted && target.path === wanted) && norm(target.path) !== norm(field) && norm(target.label) !== norm(field);
        const path = whole ? wanted ?? field : target.path;
        found = { field, kind, path, label: whole ? field.replace(/_/g, ' ') : target.label.split(' · ').pop()!, instruction: instruction(field) };
        break;
      }
    }
    if (found) checks.push(found); else unchecked.push(field);
  }
  return { id: recipe.id, name: recipe.name, enabled, checks, unchecked };
}

const valueAt = (fields: Record<string, unknown>, path: string) => path.split('.').reduce<unknown>((v, key) => v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined, fields);
const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);

export function createTemplateChecks(db: Storage) {
  const settings = workspaceSettings(db, 'workspace-rule-checks-v1', { enabled: [] as string[] });
  const plans = () => {
    const on = new Set(settings.read().enabled);
    return db.listRecipes().map((r) => planTemplate(r, on.has(r.id)));
  };
  return {
    plans,
    setEnabled(recipeId: string, enabled: boolean) {
      if (!db.listRecipes().some((r) => r.id === recipeId)) throw new Error('That template no longer exists. Refresh and try again.');
      const current = new Set(settings.read().enabled);
      if (enabled) current.add(recipeId); else current.delete(recipeId);
      settings.write({ enabled: [...current] });
    },
    check(records: Records) {
      const issues: TemplateIssue[] = [];
      const active = plans().filter((p) => p.enabled && p.checks.length);
      for (const record of records) {
        if (record.effectiveDiscarded || record.expired) continue;
        for (const plan of active) for (const c of plan.checks) {
          if (c.kind !== record.kind || !empty(valueAt(record.fields, c.path))) continue;
          issues.push({ recordId: record.id, field: c.path, severity: 'review', code: 'template_rule', templateId: plan.id,
            message: '“' + plan.name + '” needs ' + c.label.toLowerCase() + ' for each ' + kindLabel[c.kind] + (c.instruction ? ': ' + c.instruction : '.') });
        }
      }
      return issues.slice(0, 2000);
    }
  };
}
