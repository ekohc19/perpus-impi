import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { parseEpub } from '../src/lib/epubParser.js';

// Helper untuk membuat berkas ZIP valid (mendukung Stored dan Deflate)
function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const method = file.deflate ? 8 : 0;
    const compBuf = file.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compBuf);
    centralParts.push(central);
    offset += local.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function run() {
  const sampleEpub = createZip([
    { name: 'mimetype', data: 'application/epub+zip', deflate: false },
    {
      name: 'META-INF/container.xml',
      deflate: true,
      data: `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    {
      name: 'OEBPS/content.opf',
      deflate: true,
      data: `<?xml version="1.0" encoding="utf-8"?>
        <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Senja di Ruang Baca</dc:title>
            <dc:creator>Penulis Nusantara</dc:creator>
            <dc:language>id</dc:language>
            <dc:description>Contoh berkas EPUB terkompresi.</dc:description>
          </metadata>
          <manifest>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
            <item id="ch1" href="text/bab1.xhtml" media-type="application/xhtml+xml"/>
            <item id="ch2" href="text/bab2.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine>
            <itemref idref="ch1"/>
            <itemref idref="ch2"/>
          </spine>
        </package>`,
    },
    {
      name: 'OEBPS/nav.xhtml',
      deflate: true,
      data: `<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><ol><li><a href="text/bab1.xhtml">Bab Satu: Lentera</a></li><li><a href="text/bab2.xhtml">Bab Dua: Halaman Baru</a></li></ol></nav></body></html>`,
    },
    {
      name: 'OEBPS/text/bab1.xhtml',
      deflate: true,
      data: `<html><body><h1>Bab Satu</h1><p>Hujan tipis turun sore itu di beranda Perpus Impi.</p><script>alert(1)</script></body></html>`,
    },
    {
      name: 'OEBPS/text/bab2.xhtml',
      deflate: true,
      data: `<html><body><h1>Bab Dua</h1><p>Secangkir teh hangat menemani halaman berikutnya.</p></body></html>`,
    },
  ]);

  const arrayBuffer = sampleEpub.buffer.slice(sampleEpub.byteOffset, sampleEpub.byteOffset + sampleEpub.byteLength);
  const parsed = await parseEpub(arrayBuffer, 'fallback.epub');

  assert.equal(parsed.title, 'Senja di Ruang Baca');
  assert.equal(parsed.author, 'Penulis Nusantara');
  assert.equal(parsed.language, 'id');
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[0].title, 'Bab Satu: Lentera');
  assert.equal(parsed.chapters[1].title, 'Bab Dua: Halaman Baru');
  assert.ok(parsed.chapters[0].html.includes('Hujan tipis turun sore itu'));
  assert.ok(!parsed.chapters[0].html.includes('<script>'), 'Skrip harus disanitasi');

  console.log('✓ epubParser test lulus: metadata, TOC, 2 bab terkompresi deflate, dan sanitasi aman.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
