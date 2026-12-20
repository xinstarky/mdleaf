import { describe, expect, it } from 'vitest';
import { crc32, createZip } from '../../src/shared/zip.js';

interface ParsedEntry {
  name: string;
  data: Uint8Array;
  method: number;
  flags: number;
  crc: number;
}

function parseZip(bytes: Uint8Array): ParsedEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: ParsedEntry[] = [];
  let cursor = 0;
  while (cursor + 30 <= bytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const flags = view.getUint16(cursor + 6, true);
    const method = view.getUint16(cursor + 8, true);
    const crc = view.getUint32(cursor + 14, true);
    const compressed = view.getUint32(cursor + 18, true);
    const uncompressed = view.getUint32(cursor + 22, true);
    const nameLength = view.getUint16(cursor + 26, true);
    const extraLength = view.getUint16(cursor + 28, true);
    expect(compressed).toBe(uncompressed);
    const name = decoder.decode(bytes.subarray(cursor + 30, cursor + 30 + nameLength));
    const dataStart = cursor + 30 + nameLength + extraLength;
    const data = bytes.slice(dataStart, dataStart + compressed);
    entries.push({ name, data, method, flags, crc });
    cursor = dataStart + compressed;
  }
  return entries;
}

describe('createZip', () => {
  it('计算标准 CRC32', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('拒绝超出 ZIP 格式上限的条目数与名称长度', () => {
    expect(() =>
      createZip([
        {
          name: 'a'.repeat(65536),
          data: new Uint8Array(0),
        },
      ]),
    ).toThrow();
    expect(() => createZip([{ name: '', data: new Uint8Array(0) }])).toThrow();
    const tooMany = Array.from({ length: 65536 }, (_, index) => ({
      name: `f${String(index)}`,
      data: new Uint8Array(0),
    }));
    expect(() => createZip(tooMany)).toThrow();
  });

  it('写入本地头、中央目录与 EOCD 签名，条目顺序与内容保持不变', () => {
    const entries = [
      { name: 'mimetype', data: new TextEncoder().encode('application/epub+zip') },
      { name: 'OEBPS/内容.txt', data: new TextEncoder().encode('hello zip') },
      { name: 'empty.bin', data: new Uint8Array(0) },
    ];
    const zip = createZip(entries);
    expect([...zip.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(new TextDecoder().decode(zip.subarray(zip.length - 22, zip.length - 18))).toBe(
      'PK\u0005\u0006',
    );

    const parsed = parseZip(zip);
    expect(parsed.map((entry) => entry.name)).toEqual(entries.map((entry) => entry.name));
    for (const [index, entry] of parsed.entries()) {
      expect(entry.method).toBe(0);
      expect(entry.flags & 0x0800).toBe(0x0800);
      const expected = entries[index]?.data ?? new Uint8Array(0);
      expect([...entry.data]).toEqual([...expected]);
      expect(entry.crc).toBe(crc32(expected));
    }

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    let centralOffset = -1;
    for (let offset = 0; offset + 4 <= zip.length; offset += 1) {
      if (view.getUint32(offset, true) === 0x02014b50) {
        centralOffset = offset;
        break;
      }
    }
    expect(centralOffset).toBeGreaterThan(0);
    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 10, true)).toBe(entries.length);
    expect(view.getUint32(eocd + 16, true)).toBe(centralOffset);
  });
});
