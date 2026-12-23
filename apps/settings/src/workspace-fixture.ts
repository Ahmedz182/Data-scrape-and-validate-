import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  openStorage,
  openSnapshots
} from '../../../packages/storage/src/index.js';
import type { GuardedTransport } from '../../../packages/crawler/src/http.js';
import type { CollectionBrowserRuntime } from './browser-runtime.js';
import { createSettingsServer } from './server.js';
// Deterministic test transport. Never contacts a website or a model provider.
export async function workspaceFixture(
  transport?: GuardedTransport,
  browserRuntime?: CollectionBrowserRuntime,
  documentRuntime?: Parameters<typeof createSettingsServer>[0]['documentRuntime'],
  geocodingFetch?: Parameters<typeof createSettingsServer>[0]['geocodingFetch'],
  firecrawlFetch?: Parameters<typeof createSettingsServer>[0]['firecrawlFetch']
) {
  const directory = await mkdtemp(join(tmpdir(), 'scraper-workspace-')),
    db = openStorage(join(directory, 'settings.sqlite'));
  const extractionTargets: unknown[] = [];
  let calls = 0,
    crawls = 0;
  const app = createSettingsServer({
    storage: db,
    database: { active: 'local', chosen: 'local', host: null, fromEnvironment: false, error: null, configPath: join(directory, 'database.json') },
    documentRuntime,
    geocodingFetch,
    ...(firecrawlFetch ? { firecrawlFetch } : {}),
    ...(browserRuntime ? { browserRuntime } : {}),
    snapshots: openSnapshots(join(directory, 'snapshots')),
    staticDirectory: resolve('apps/settings/public'),
    environment: { PATH: '', TEST_KEY: 'fixture-key' },
    verificationDependencies: {
      fetch: async (_url, init) => {
        calls++;
        const data = JSON.parse(JSON.parse(String(init?.body)).input).data;
        extractionTargets.push(structuredClone(data.target ?? null));
        // Rule imports ask for a template; answer from the rows that were sent.
        const facts = data.recordKey === 'rule-import' ? { facts: [{
          recordKey: 'rule-import', fieldPath: 'template', status: 'inferred', confidence: null, evidence: [],
          value: { name: 'Imported rules', fields: String(data.sources[0].text).split('\n').filter((line: string) => line.includes(' | ') && !line.startsWith('Field')).map((line: string) => {
            const [name, instruction, required] = line.split(' | ');
            return { name, type: 'string', required: required === 'Yes', instruction, allowGuess: false };
          }) }
        }] } : {
          facts: [
            {
              recordKey: data.recordKey,
              fieldPath: 'name',
              status: 'observed',
              value: 'Cedar Camp',
              confidence: null,
              evidence: [
                {
                  sourceUrl: data.sources[0].sourceUrl,
                  pageVersionId: data.sources[0].pageVersionId,
                  snippet: 'Cedar Camp'
                }
              ]
            }
          ]
        };
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: JSON.stringify(facts) }]
            }
          ]
        });
      }
    },
    crawlTransport: async (url, init) => {
      crawls++;
      if (transport) return transport(url, init);
      return url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nAllow: /')
        : new Response('<h1>Cedar Camp</h1>', {
            headers: { 'content-type': 'text/html' }
          });
    }
  });
  let address;
  try {
    address = await app.listen();
  } catch (error) {
    db.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  const connection = await fetch(address.connectUrl, { redirect: 'manual' });
  const cookie = connection.headers.get('set-cookie')!.split(';')[0]!;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(address.origin + '/api/workspace/' + path, {
      method,
      headers: {
        cookie,
        origin: address.origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json() };
  };
  return {
    db,
    directory,
    app,
    address,
    cookie,
    call,
    calls: () => calls,
    targets: () => structuredClone(extractionTargets),
    crawls: () => crawls,
    close: async () => {
      await app.close();
      db.close();
      await rm(directory, { recursive: true, force: true });
    }
  };
}
