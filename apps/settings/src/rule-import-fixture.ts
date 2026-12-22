import { deflateRawSync } from 'node:zlib';
// Minimal ZIP writer so tests build real .xlsx/.docx files without dependencies.
export function zip(files: Record<string, string>, options: { store?: boolean; lie?: string } = {}) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, 'utf8');
    const data = options.store ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const size = options.lie === name ? 0xfffffff0 : raw.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(options.store ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(options.store ? 0 : 8, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}


// One-sheet workbook whose rows the workspace fixture's fake AI turns into rules.
export const rulesWorkbook = () => zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="Rules" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>Field</t></is></c><c t="inlineStr"><is><t>Rule</t></is></c></row>' +
    '<row><c t="inlineStr"><is><t>Parking</t></is></c><c t="inlineStr"><is><t>Say where parents can park.</t></is></c><c t="inlineStr"><is><t>Yes</t></is></c></row></sheetData></worksheet>'
});
