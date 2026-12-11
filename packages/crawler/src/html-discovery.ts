import { load } from 'cheerio';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { DiscoveryCandidate } from './structured-discovery.js';
const selector = z.string().trim().min(1).max(200).refine(s => !/[;{}:]/.test(s), 'Use simple CSS selectors without pseudo-functions');
export const htmlDiscoverySchema = z.strictObject({ kind: z.enum(['location', 'offering', 'session']), container: selector, name: selector, description: selector.optional(), link: selector.optional() });
export function discoverHtmlRecords(html: string, sourceUrl: string, input: unknown) {
    const config = htmlDiscoverySchema.parse(input);
    if (Buffer.byteLength(html) > 5000000)
        throw new Error('Discovery HTML budget exceeded');
    const $ = load(html);
    $('script,style,noscript,template').remove();
    const elements = $(config.container).toArray(), candidates: DiscoveryCandidate[] = [];
    for (const [index, element] of elements.slice(0, 50).entries()) {
        const root = $(element), name = root.find(config.name).first().text().replace(/\s+/g, ' ').trim();
        if (!name || name.length > 255)
            continue;
        const fields: Record<string, unknown> = { name }, observations: Record<string, unknown> = { selectors: config };
        const description = config.description ? root.find(config.description).first().text().replace(/\s+/g, ' ').trim() : '';
        if (description && description.length <= 10000) {
            if (config.kind === 'offering')
                fields.description = { overview: description };
            else
                fields[config.kind === 'location' ? 'notes' : 'description'] = description;
        }
        if (config.link) {
            const href = root.find(config.link).first().attr('href');
            if (href)
                try {
                    const u = new URL(href, sourceUrl);
                    if (u.protocol === 'https:' && !u.username && !u.password)
                        observations.url = u.href;
                }
                catch { }
        }
        candidates.push({ key: createHash('sha256').update(JSON.stringify(['html-v1', sourceUrl, config, index, root.html()])).digest('hex'), kind: config.kind, name, types: ['HTML selectors'], block: 0, pointer: config.container + ' [' + index + ']', identityUri: null, fields, observations, warnings: ['Selector-based candidate: verify the captured text and parents. No stable source identity or schedule is inferred.'], method: 'html' });
    }
    return { candidates, warnings: elements.length > 50 ? ['Only the first 50 matching HTML containers were inspected.'] : [] };
}
