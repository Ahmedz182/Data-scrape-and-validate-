import { describe, expect, it } from 'vitest';
import { draftRules, fieldName, readRuleDocument, readXlsx, splitForAi } from './rule-import.js';
import { rulesWorkbook, zip } from './rule-import-fixture.js';

const workbook = (options?: { store?: boolean; lie?: string }) => zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Locations" sheetId="1" r:id="rId1"/><sheet name="Pricing &amp; Fees" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Field</t></si><si><t>Rule</t></si><si><r><t>Street </t></r><r><t xml:space="preserve">address</t></r></si><si><t>Required &lt;always&gt;</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row><row r="3"></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Base price</t></is></c><c r="B1"><v>125.5</v></c><c r="C1" t="b"><v>1</v></c></row></sheetData></worksheet>'
}, options);

describe('reading rule files', () => {
  it('reads every sheet of an Excel workbook with shared, inline, numeric and sparse cells', async () => {
    expect(readXlsx(workbook())).toEqual([
      { name: 'Locations', rows: [['Field', 'Rule'], ['Street address', '', 'Required <always>']] },
      { name: 'Pricing & Fees', rows: [['Base price', '125.5', 'TRUE']] }
    ]);
    const document = await readRuleDocument('rules.xlsx', workbook({ store: true }));
    expect(document.kind).toBe('spreadsheet');
    expect(document.text).toBe('## Sheet: Locations\nField | Rule\nStreet address |  | Required <always>\n\n## Sheet: Pricing & Fees\nBase price | 125.5 | TRUE');
    expect((await readRuleDocument('no-extension', workbook())).kind).toBe('spreadsheet');
  });

  it('reads Word, Markdown, text and CSV files', async () => {
    const docx = zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Age range</w:t></w:r></w:p><w:p><w:r><w:t>Use months</w:t><w:tab/><w:t>always</w:t></w:r></w:p></w:body></w:document>' });
    expect(await readRuleDocument('rules.docx', docx)).toMatchObject({ kind: 'word', text: 'Age range\nUse months\talways' });
    expect((await readRuleDocument('rules.md', Buffer.from('\uFEFF# Rules\r\n\r\n\r\n\r\n- Price in USD  \r\n'))).text).toBe('# Rules\n\n- Price in USD');
    expect((await readRuleDocument('rules.csv', Buffer.from('field,rule\nname,required'))).text).toBe('field,rule\nname,required');
  });

  it('reads PDFs through the document reader and explains when it is off', async () => {
    const pdf = Buffer.from('%PDF-1.7 fake');
    await expect(readRuleDocument('rules.pdf', pdf)).rejects.toThrow('Turn on the document reader in Settings to read PDFs');
    const runtime = {
      policy: { runtimeIdentity: 'test', timeoutMs: 1000 },
      reader: { read: async () => ({ pages: [{ page: 1, text: 'Page one rules', method: 'pdf-text' as const, confidence: null }, { page: 2, text: 'Page two', method: 'pdf-text' as const, confidence: null }], warnings: [], needsReview: false }) }
    };
    expect(await readRuleDocument('rules.pdf', pdf, runtime)).toMatchObject({ kind: 'pdf', text: 'Page one rules\n\nPage two' });
  });

  it('refuses unreadable, old-format, empty, oversized and inflated files with plain messages', async () => {
    await expect(readRuleDocument('rules.bin', Buffer.from([1, 0, 2, 3]))).rejects.toThrow('not readable text');
    await expect(readRuleDocument('rules.xls', Buffer.from('legacy binary'))).rejects.toThrow('Save it as .xlsx');
    await expect(readRuleDocument('rules.md', Buffer.alloc(0))).rejects.toThrow('This file is empty.');
    await expect(readRuleDocument('rules.md', Buffer.alloc(8 * 1024 * 1024 + 1, 97))).rejects.toThrow('smaller than 8 MB');
    await expect(readRuleDocument('rules.xlsx', workbook({ lie: 'xl/sharedStrings.xml' }))).rejects.toThrow('too large');
    await expect(readRuleDocument('rules.xlsx', Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(40)]))).rejects.toThrow('damaged');
    await expect(readRuleDocument('archive.zip', zip({ 'a.txt': 'x' }))).rejects.toThrow('cannot be read');
  });
});

describe('drafting rules with AI', () => {
  const fact = (value: unknown) => [{ recordKey: 'rule-import', fieldPath: 'template', status: 'inferred', value, evidence: [] }];
  const adapter = (responses: unknown[]) => {
    const requests: any[] = [];
    return { requests, adapter: { id: 'fake', extract: async (request: unknown) => { requests.push(request); return responses.shift(); } } };
  };

  it('turns the AI answer into a template draft with clean, unique field names', async () => {
    const fake = adapter([fact({ name: 'Camp rules', fields: [
      { name: 'Registration Deadline', type: 'string', required: true, instruction: ' Find the  last day to register. ', allowGuess: false },
      { name: 'registration-deadline', type: 'string', required: false, instruction: 'Late registration date if listed.', allowGuess: false },
      { name: 'Price', type: 'decimal', required: false, instruction: 'Lowest price in USD.', allowGuess: true },
      { name: '2nd sibling discount', type: 'boolean', required: false, instruction: 'Is there a sibling discount?' },
      { name: '', instruction: 'ignored' },
      { name: 'empty', instruction: '  ' }
    ] })]);
    const document = await readRuleDocument('rules.md', Buffer.from('# Camp rules'));
    const result = await draftRules('rules.md', document, fake.adapter, { maxCalls: 1 });
    expect(result).toMatchObject({ calls: 1, complete: true });
    expect(result.draft).toEqual({
      name: 'Camp rules',
      schema: { type: 'object', additionalProperties: false, required: ['registration_deadline'], properties: {
        registration_deadline: { type: ['string', 'null'] }, registration_deadline_2: { type: ['string', 'null'] },
        price: { type: ['string', 'null'] }, field_2nd_sibling_discount: { type: ['boolean', 'null'] } } },
      rules: [
        { id: 'rule-registration_deadline', fieldPath: 'registration_deadline', instruction: 'Find the last day to register.', mandatory: true, allowInference: false },
        { id: 'rule-registration_deadline_2', fieldPath: 'registration_deadline_2', instruction: 'Late registration date if listed.', mandatory: true, allowInference: false },
        { id: 'rule-price', fieldPath: 'price', instruction: 'Lowest price in USD.', mandatory: true, allowInference: true },
        { id: 'rule-field_2nd_sibling_discount', fieldPath: 'field_2nd_sibling_discount', instruction: 'Is there a sibling discount?', mandatory: true, allowInference: false }
      ],
      context: { maxCharacters: 4000, entries: [] }
    });
    const request = fake.requests[0];
    expect(request.sources[0]).toMatchObject({ sourceUrl: 'https://rules.local.invalid/rules.md', text: '# Camp rules' });
    expect(request.rules[0]).toMatchObject({ fieldPath: 'template', allowInference: true });
  });

  it('sends long documents in parts within the connection call limit and merges the results', async () => {
    const sheet = (n: number) => '## Sheet: S' + n + '\n' + ('row text\n').repeat(4000);
    const text = [1, 2, 3].map(sheet).join('\n\n');
    expect(splitForAi(text).chunks.map((c) => c.slice(0, 12))).toEqual(['## Sheet: S1', '## Sheet: S2', '## Sheet: S3']);
    const fake = adapter([fact({ fields: [{ name: 'a', instruction: 'A' }] }), fact({ fields: [{ name: 'a', instruction: 'A' }, { name: 'b', instruction: 'B' }] })]);
    const result = await draftRules('big.xlsx', { kind: 'spreadsheet', text, sheets: [], truncated: false }, fake.adapter, { maxCalls: 2 });
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1].rules[0].instruction).toContain('part 2 of 2');
    expect(Object.keys(result.draft.schema.properties)).toEqual(['a', 'b']);
    expect(result).toMatchObject({ calls: 2, complete: false });
    expect(result.draft.name).toBe('big');
  });

  it('explains when the AI returns nothing usable or fails', async () => {
    const document = await readRuleDocument('rules.txt', Buffer.from('nothing here'));
    await expect(draftRules('rules.txt', document, adapter([{ wrong: true }]).adapter, { maxCalls: 1 })).rejects.toThrow('The AI found no rules in this file.');
    const failing = { id: 'x', extract: async () => { throw Object.assign(new Error('boom'), { code: 'network_unavailable' }); } };
    await expect(draftRules('rules.txt', document, failing, { maxCalls: 1 })).rejects.toThrow('could not be reached');
  });

  it('makes safe field names', () => {
    expect(fieldName('Ages (in months)')).toBe('ages_in_months');
    expect(fieldName('CamelCaseName')).toBe('camel_case_name');
    expect(fieldName('Café hours')).toBe('cafe_hours');
    expect(fieldName('123')).toBe('field_123');
    expect(fieldName('***')).toBe('');
  });
});

describe('rule import endpoint', () => {
  it('drafts a template from an uploaded workbook through the chosen AI connection without saving it', async () => {
    const { workspaceFixture } = await import('./workspace-fixture.js');
    const env = await workspaceFixture();
    try {
      env.db.saveProviderProfile({ id: 'fixture-api', kind: 'api', provider: 'openai', model: 'fixture-model', enabled: true, credentialEnv: 'TEST_KEY' }, null);
      const file = rulesWorkbook();
      const body = { fileName: 'rules.xlsx', data: file.toString('base64'), profileId: 'fixture-api', consent: true };
      expect((await env.call('rules/import', 'POST', { ...body, consent: false })).status).toBe(400);
      expect((await env.call('rules/import', 'POST', { ...body, profileId: 'missing' })).data).toMatchObject({ message: 'Choose an AI connection that is turned on in Settings.' });
      expect(env.calls()).toBe(0);
      const result = await env.call('rules/import', 'POST', body);
      expect(result.status).toBe(200);
      expect(result.data).toMatchObject({ fileName: 'rules.xlsx', kind: 'spreadsheet', calls: 1, complete: true, sheets: [{ name: 'Rules', rows: 2 }],
        draft: { name: 'Imported rules', schema: { required: ['parking'], properties: { parking: { type: ['string', 'null'] } } },
          rules: [{ fieldPath: 'parking', instruction: 'Say where parents can park.', mandatory: true, allowInference: false }] } });
      expect(env.calls()).toBe(1);
      expect((await env.call('state')).data.recipes).toEqual([]);
      const pdf = await env.call('rules/import', 'POST', { ...body, fileName: 'rules.pdf', data: Buffer.from('%PDF-1.4').toString('base64') });
      expect(pdf.data.message).toMatch(/^Turn on the document reader in Settings/);
    } finally {
      await env.close();
    }
  });
});
