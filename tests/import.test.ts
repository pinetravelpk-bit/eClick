import http from 'node:http';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeEntities, extractText, htmlToText, splitForSources } from '../src/server/knowledge/extract';
import { isPrivateAddress, resolveSafeTarget, sameSiteLinks } from '../src/server/knowledge/fetch-page';
import { resetRateLimits } from '../src/server/ratelimit';
import { Client, inviteMember, newTenant } from './helpers';

afterEach(() => {
  vi.unstubAllEnvs();
  resetRateLimits();
});

/** A one-page PDF with the given lines of text, written by hand (no PDF library needed to make it). */
function makePdf(lines: string[]): Uint8Array {
  const escape = (text: string) => text.replace(/([\\()])/g, '\\$1');
  const stream = `BT /F1 12 Tf 72 720 Td 16 TL ${lines.map((line) => `(${escape(line)}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

async function makeDocx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

async function makeXlsx(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Price list');
  sheet.addRow(['Service', 'Price (PKR)', 'Updated']);
  sheet.addRow(['Airport pickup', 4500, new Date('2026-03-01T00:00:00Z')]);
  sheet.addRow(['Laundry, per shirt', 250]);
  sheet.getCell('D2').value = { formula: 'B2*2', result: 9000 };
  workbook.addWorksheet('Empty');
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

const form = (name: string, bytes: Uint8Array, fields: Record<string, string> = {}) => {
  const data = new FormData();
  data.set('file', new File([bytes as BlobPart], name));
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe('reading files', () => {
  it('reads a PDF', async () => {
    const result = await extractText('handbook.pdf', makePdf(['Breakfast is served from 7:00 to 10:30 in the garden room.', 'Check-out is by 12:00 noon (late check-out costs PKR 2,000).']));
    expect(result.kind).toBe('pdf');
    expect(result.note).toBe('1 page');
    expect(result.text).toContain('Breakfast is served from 7:00 to 10:30 in the garden room.');
    expect(result.text).toContain('(late check-out costs PKR 2,000)');
  });

  it('says so when a PDF has no text layer or is damaged', async () => {
    await expect(extractText('scan.pdf', makePdf([]))).rejects.toThrow(/scanned pages/);
    await expect(extractText('broken.pdf', new TextEncoder().encode('%PDF-1.4\nthis is not really a pdf'))).rejects.toThrow(/could not be read as a PDF/);
    await expect(extractText('fake.pdf', new TextEncoder().encode('just text'))).rejects.toThrow(/not a PDF/);
  });

  it('reads a Word document', async () => {
    const result = await extractText('policy.docx', await makeDocx(['Refund policy', 'Refunds are paid within 7 working days to the original payment method.']));
    expect(result.kind).toBe('docx');
    expect(result.text).toBe('Refund policy\n\nRefunds are paid within 7 working days to the original payment method.');
  });

  it('reads an Excel workbook row by row, with formula results and dates', async () => {
    const result = await extractText('prices.xlsx', await makeXlsx());
    expect(result.kind).toBe('xlsx');
    expect(result.note).toBe('1 sheet');
    expect(result.text).toContain('Sheet: Price list');
    expect(result.text).toContain('Service | Price (PKR) | Updated');
    expect(result.text).toContain('Airport pickup | 4500 | 2026-03-01 | 9000');
    expect(result.text).toContain('Laundry, per shirt | 250');
    expect(result.text).not.toContain('Empty');
  });

  it('goes by the content, not only the name', async () => {
    expect((await extractText('notes.txt', makePdf(['A PDF that was renamed to a text file by mistake.']))).kind).toBe('pdf');
    await expect(extractText('sheet.xlsx', new TextEncoder().encode('a,b,c'))).rejects.toThrow(/not a Excel workbook|not an Excel workbook/);
    await expect(extractText('photo.jpg', new Uint8Array([0xff, 0xd8, 0xff]))).rejects.toThrow(/cannot be imported/);
    await expect(extractText('binary.txt', new Uint8Array([65, 0, 66, 0, 67]))).rejects.toThrow(/plain text/);
    expect((await extractText('old.txt', new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).text).toBe('Café');
  });

  it('turns a web page into readable text without menus, scripts or styles', () => {
    const page = htmlToText(`<html><head><title>About &amp; contact – Margalla</title><style>.x{color:red}</style></head>
      <body><nav><a href="/">Home</a><a href="/rooms">Rooms</a></nav>
      <main><h1>About us</h1><p>We opened in 2014 &mdash; a family-run guesthouse with 14&nbsp;rooms.</p>
      <ul><li>Free parking</li><li>Wi-Fi in every room</li></ul><script>alert('ignore me')</script></main>
      <footer>Copyright 2026</footer></body></html>`);
    expect(page.title).toBe('About & contact – Margalla');
    expect(page.text).toBe('About us\nWe opened in 2014 — a family-run guesthouse with 14 rooms.\n\n- Free parking\n\n- Wi-Fi in every room');
    expect(decodeEntities('&#8364;5 &lt;b&gt; &#x41; &unknown;')).toBe('€5 <b> A &unknown;');
  });

  it('splits long text between paragraphs', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'x'.repeat(80)}`).join('\n\n');
    const parts = splitForSources(text, 500);
    expect(parts.length).toBeGreaterThan(4);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(500);
    expect(parts.join('\n\n')).toBe(text);
    expect(splitForSources('short', 500)).toEqual(['short']);
    expect(splitForSources('y'.repeat(1200), 500).map((part) => part.length)).toEqual([500, 500, 200]);
  });
});

describe('file import', () => {
  it('a PDF becomes a searchable source', async () => {
    const { client } = await newTenant('Import Org');
    const upload = await client.upload('/knowledge/import/file', form('Guest handbook.pdf', makePdf(['Breakfast is served from 7:00 to 10:30 in the garden room.', 'Pets are not allowed in the guesthouse.']), { visibility: 'public' }));
    expect(upload.status).toBe(201);
    expect(upload.data).toMatchObject({ kind: 'pdf', note: '1 page' });
    expect(upload.data.sources).toHaveLength(1);
    expect(upload.data.sources[0]).toMatchObject({ title: 'Guest handbook', kind: 'file', origin: 'Guest handbook.pdf', visibility: 'public', status: 'ready' });
    const hits = await client.post('/knowledge/search', { query: 'When is breakfast served?' });
    expect(hits.data[0].title).toBe('Guest handbook');
    expect(hits.data[0].excerpt).toContain('7:00 to 10:30');
    // The same file again is recognised.
    const again = await client.upload('/knowledge/import/file', form('copy.pdf', makePdf(['Breakfast is served from 7:00 to 10:30 in the garden room.', 'Pets are not allowed in the guesthouse.'])));
    expect(again.status).toBe(409);
    expect(again.error?.code).toBe('duplicate_source');
  });

  it('Word and Excel files are imported, with a custom title', async () => {
    const { client } = await newTenant('Office Org');
    const word = await client.upload('/knowledge/import/file', form('policy.docx', await makeDocx(['Refunds are paid within 7 working days to the original payment method.']), { title: 'Refund policy' }));
    expect(word.status).toBe(201);
    expect(word.data.sources[0]).toMatchObject({ title: 'Refund policy', visibility: 'internal' });
    const excel = await client.upload('/knowledge/import/file', form('prices.xlsx', await makeXlsx()));
    expect(excel.status).toBe(201);
    const hits = await client.post('/knowledge/search', { query: 'airport pickup price' });
    expect(hits.data[0].excerpt).toContain('4500');
  });

  it('refuses what it cannot read, too-large files and people without permission', async () => {
    const { client } = await newTenant('Refuse Org');
    expect((await client.upload('/knowledge/import/file', form('photo.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0])))).status).toBe(400);
    expect((await client.upload('/knowledge/import/file', form('scan.pdf', makePdf([])))).error?.message).toMatch(/scanned pages/);
    expect((await client.upload('/knowledge/import/file', new FormData())).status).toBe(400);
    expect((await client.upload('/knowledge/import/file', form('empty.txt', new Uint8Array()))).status).toBe(400);
    vi.stubEnv('MAX_UPLOAD_MB', '1');
    const big = await client.upload('/knowledge/import/file', form('big.txt', new TextEncoder().encode('word '.repeat(250_000))));
    expect(big.status).toBe(413);
    expect((await client.get('/knowledge/sources')).data).toHaveLength(0);

    const analyst = await inviteMember(client, 'analyst');
    expect((await analyst.client.upload('/knowledge/import/file', form('a.txt', new TextEncoder().encode('Some approved text for the test.')))).status).toBe(403);
    expect((await new Client().upload('/knowledge/import/file', form('a.txt', new TextEncoder().encode('x')))).status).toBe(401);
  });

  it('a long file becomes several parts', async () => {
    const { client } = await newTenant('Long Org');
    const paragraph = (i: number) => `Rule ${i}: ${'Guests are asked to keep noise down after ten at night. '.repeat(40)}`;
    const text = Array.from({ length: 120 }, (_, i) => paragraph(i)).join('\n\n');
    expect(text.length).toBeGreaterThan(200_000);
    const upload = await client.upload('/knowledge/import/file', form('house-rules.txt', new TextEncoder().encode(text)));
    expect(upload.status).toBe(201);
    expect(upload.data.sources.length).toBe(2);
    expect(upload.data.sources.map((source: { title: string }) => source.title)).toEqual(['house-rules (part 1 of 2)', 'house-rules (part 2 of 2)']);
  });
});

describe('addresses the importer refuses', () => {
  it('recognises private, local and special addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '2001:db8::1', '2002:c0a8:101::1', 'ff02::1', 'not-an-address']) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '100.63.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e', '::ffff:8.8.8.8']) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });

  it('refuses local addresses, odd ports, other schemes and embedded credentials', async () => {
    for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/admin', 'http://0x7f.0.0.1/', 'http://2130706433/']) {
      await expect(resolveSafeTarget(url), url).rejects.toMatchObject({ status: 400 });
    }
    await expect(resolveSafeTarget('ftp://example.com/file')).rejects.toThrow(/http/);
    await expect(resolveSafeTarget('file:///etc/passwd')).rejects.toThrow(/http/);
    await expect(resolveSafeTarget('http://user:pass@8.8.8.8/')).rejects.toThrow(/user name or password/);
    await expect(resolveSafeTarget('http://8.8.8.8:8080/')).rejects.toThrow(/standard web ports/);
    await expect(resolveSafeTarget('not a url')).rejects.toThrow(/full web address/);
    await expect(resolveSafeTarget('http://8.8.8.8/')).resolves.toMatchObject({ address: '8.8.8.8' });
  });

  it('keeps to links on the same site', () => {
    const links = sameSiteLinks(
      `<a href="/rooms">Rooms</a><a href='contact.html#map'>Contact</a><a href="https://other.example/x">Other</a><a href="mailto:a@b.c">Mail</a>
       <a href="/rooms">Again</a><a href="/logo.png">Logo</a><a href="/login">Sign in</a><a href="#top">Top</a><a href=/faq>FAQ</a>`,
      'https://site.example/about/',
      10,
    );
    expect(links).toEqual(['https://site.example/rooms', 'https://site.example/about/contact.html', 'https://site.example/faq']);
  });
});

describe('website import', () => {
  let server: http.Server;
  let base: string;
  const hits: string[] = [];

  beforeAll(async () => {
    const page = (title: string, body: string) => `<html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>`;
    server = http.createServer((req, res) => {
      hits.push(req.url ?? '');
      const send = (status: number, type: string, body: string, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'Content-Type': type, ...headers });
        res.end(body);
      };
      switch (req.url) {
        case '/robots.txt':
          return send(200, 'text/plain', 'User-agent: *\nDisallow: /private/\nAllow: /private/open\n');
        case '/':
          return send(200, 'text/html; charset=utf-8', page('Margalla View Guesthouse', '<h1>Welcome</h1><p>A family-run guesthouse in Islamabad with fourteen rooms and a garden.</p><a href="/rooms">Rooms</a> <a href="/contact">Contact</a> <a href="/private/staff">Staff</a> <a href="/empty">Empty</a> <a href="/missing">Missing</a>'));
        case '/rooms':
          return send(200, 'text/html', page('Rooms and prices', '<p>A deluxe room with a balcony costs PKR 13,000 per night including breakfast.</p>'));
        case '/contact':
          return send(200, 'text/html', page('Contact', '<p>Call the front desk on 051 1234567 between eight in the morning and ten at night.</p>'));
        case '/private/staff':
          return send(200, 'text/html', page('Staff only', '<p>The staff discount code is MARGALLA40 and must never be shared with guests.</p>'));
        case '/empty':
          return send(200, 'text/html', '<html><body><div id="root"></div><script>render()</script></body></html>');
        case '/moved':
          return send(302, 'text/plain', '', { Location: '/rooms' });
        case '/to-metadata':
          return send(302, 'text/plain', '', { Location: 'http://169.254.169.254/latest/meta-data/' });
        case '/image':
          return send(200, 'image/png', 'not really');
        case '/huge':
          return send(200, 'text/html', `<p>${'x'.repeat(4 * 1024 * 1024)}</p>`);
        default:
          return send(404, 'text/html', 'not found');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('is refused for an address on this machine', async () => {
    const { client } = await newTenant('Web Refuse Org');
    const refused = await client.post('/knowledge/import/website', { url: `${base}/` });
    expect(refused.status).toBe(400);
    expect((await client.post('/knowledge/import/website', { url: 'http://169.254.169.254/latest/meta-data/' })).error?.code).toBe('private_address');
    expect((await client.get('/knowledge/sources')).data).toHaveLength(0);
  });

  it('imports one page, following a redirect, and names the source after the page', async () => {
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
    const { client } = await newTenant('Web One Org');
    const result = await client.post('/knowledge/import/website', { url: `${base}/moved`, visibility: 'public' });
    expect(result.status).toBe(201);
    expect(result.data.sources).toHaveLength(1);
    expect(result.data.sources[0]).toMatchObject({ title: 'Rooms and prices', kind: 'web', origin: `${base}/rooms`, visibility: 'public', status: 'ready' });
    const source = await client.get(`/knowledge/sources/${result.data.sources[0].id}`);
    expect(source.data.content).toBe('A deluxe room with a balcony costs PKR 13,000 per night including breakfast.');
    expect((await client.post('/knowledge/import/website', { url: `${base}/rooms` })).status).toBe(409);
  });

  it('follows same-site links, respects robots.txt and reports what it skipped', async () => {
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
    const { client } = await newTenant('Web Crawl Org');
    hits.length = 0;
    const result = await client.post('/knowledge/import/website', { url: `${base}/`, followLinks: true });
    expect(result.status).toBe(201);
    expect(result.data.sources.map((source: { title: string }) => source.title).sort()).toEqual(['Contact', 'Margalla View Guesthouse', 'Rooms and prices']);
    const reasons = Object.fromEntries(result.data.skipped.map((item: { url: string; reason: string }) => [new URL(item.url).pathname, item.reason]));
    expect(reasons['/private/staff']).toMatch(/robots\.txt/);
    expect(reasons['/empty']).toMatch(/Almost no text/);
    expect(reasons['/missing']).toMatch(/not found/);
    // The page robots.txt disallows was never requested.
    expect(hits).not.toContain('/private/staff');
    const text = JSON.stringify((await client.post('/knowledge/search', { query: 'staff discount code' })).data);
    expect(text).not.toContain('MARGALLA40');
  });

  it('a redirecting address on this machine is refused at the first hop', async () => {
    const { client } = await newTenant('Web Redirect Org');
    // With private fetches off (the default), the first hop is refused already.
    expect((await client.post('/knowledge/import/website', { url: `${base}/to-metadata` })).status).toBe(400);
  });

  it('refuses pages that are not text, are too large or do not exist', async () => {
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
    const { client } = await newTenant('Web Bad Org');
    expect((await client.post('/knowledge/import/website', { url: `${base}/image` })).error?.message).toMatch(/not a web page/);
    expect((await client.post('/knowledge/import/website', { url: `${base}/huge` })).error?.message).toMatch(/larger than 3 MB/);
    expect((await client.post('/knowledge/import/website', { url: `${base}/missing` })).error?.message).toMatch(/not found/);
    expect((await client.post('/knowledge/import/website', { url: `${base}/empty` })).error?.message).toMatch(/Almost no text/);
    expect((await client.post('/knowledge/import/website', { url: `${base}/private/staff` })).error?.code).toBe('robots_disallowed');
    expect((await client.get('/knowledge/sources')).data).toHaveLength(0);
  });

  it('a website source can be refreshed; others cannot', async () => {
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
    const { client } = await newTenant('Web Refresh Org');
    const imported = await client.post('/knowledge/import/website', { url: `${base}/contact` });
    const id = imported.data.sources[0].id;
    const refreshed = await client.post(`/knowledge/sources/${id}/refresh`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.data.changed).toBe(false);
    const typed = await client.post('/knowledge/sources', { title: 'Typed', content: 'Typed text that was never on a website.' });
    expect((await client.post(`/knowledge/sources/${typed.data.id}/refresh`)).status).toBe(400);
  });

  it('private fetches cannot be switched on in production', async () => {
    vi.stubEnv('ALLOW_PRIVATE_FETCH', 'true');
    vi.stubEnv('NODE_ENV', 'production');
    await expect(resolveSafeTarget(`${base}/`)).rejects.toMatchObject({ status: 400 });
  });
});
