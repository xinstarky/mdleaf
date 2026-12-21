export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const VERSION = 20;
const UTF8_FLAG = 0x0800;
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

const encoder = new TextEncoder();

function writeU16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value & 0xffff, true);
}

function writeU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

const MAX_ZIP_ENTRIES = 0xffff;
const MAX_ZIP_BYTES = 0xfffffffe;

/** 用 STORE（不压缩）写入标准 ZIP，条目顺序与传入顺序一致。 */
export function createZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP 条目数超过上限 ${MAX_ZIP_ENTRIES}`);
  }
  const prepared = entries.map((entry) => {
    const name = encoder.encode(entry.name);
    if (name.length === 0 || name.length > 0xffff) {
      throw new Error('ZIP 条目名称长度无效');
    }
    const data = entry.data;
    if (data.length > MAX_ZIP_BYTES) {
      throw new Error('ZIP 条目内容超过 4GB 上限');
    }
    return { name, data, crc: crc32(data), offset: 0 };
  });

  let localSize = 0;
  for (const entry of prepared) {
    localSize += 30 + entry.name.length + entry.data.length;
  }

  let centralSize = 0;
  for (const entry of prepared) {
    centralSize += 46 + entry.name.length;
  }

  const total = localSize + centralSize + 22;
  if (total > MAX_ZIP_BYTES) {
    throw new Error('ZIP 文件超过 4GB 上限');
  }
  const output = new Uint8Array(total);
  const view = new DataView(output.buffer);

  let cursor = 0;
  for (const entry of prepared) {
    entry.offset = cursor;
    writeU32(view, cursor, LOCAL_HEADER_SIGNATURE);
    writeU16(view, cursor + 4, VERSION);
    writeU16(view, cursor + 6, UTF8_FLAG);
    writeU16(view, cursor + 8, 0);
    writeU16(view, cursor + 10, DOS_TIME);
    writeU16(view, cursor + 12, DOS_DATE);
    writeU32(view, cursor + 14, entry.crc);
    writeU32(view, cursor + 18, entry.data.length);
    writeU32(view, cursor + 22, entry.data.length);
    writeU16(view, cursor + 26, entry.name.length);
    writeU16(view, cursor + 28, 0);
    output.set(entry.name, cursor + 30);
    output.set(entry.data, cursor + 30 + entry.name.length);
    cursor += 30 + entry.name.length + entry.data.length;
  }

  const centralOffset = cursor;
  for (const entry of prepared) {
    writeU32(view, cursor, CENTRAL_HEADER_SIGNATURE);
    writeU16(view, cursor + 4, VERSION);
    writeU16(view, cursor + 6, VERSION);
    writeU16(view, cursor + 8, UTF8_FLAG);
    writeU16(view, cursor + 10, 0);
    writeU16(view, cursor + 12, DOS_TIME);
    writeU16(view, cursor + 14, DOS_DATE);
    writeU32(view, cursor + 16, entry.crc);
    writeU32(view, cursor + 20, entry.data.length);
    writeU32(view, cursor + 24, entry.data.length);
    writeU16(view, cursor + 28, entry.name.length);
    writeU16(view, cursor + 30, 0);
    writeU16(view, cursor + 32, 0);
    writeU16(view, cursor + 34, 0);
    writeU16(view, cursor + 36, 0);
    writeU32(view, cursor + 38, 0);
    writeU32(view, cursor + 42, entry.offset);
    output.set(entry.name, cursor + 46);
    cursor += 46 + entry.name.length;
  }

  writeU32(view, cursor, END_OF_CENTRAL_DIRECTORY_SIGNATURE);
  writeU16(view, cursor + 4, 0);
  writeU16(view, cursor + 6, 0);
  writeU16(view, cursor + 8, prepared.length);
  writeU16(view, cursor + 10, prepared.length);
  writeU32(view, cursor + 12, centralSize);
  writeU32(view, cursor + 16, centralOffset);
  writeU16(view, cursor + 20, 0);

  return output;
}
