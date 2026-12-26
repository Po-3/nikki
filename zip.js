// 控え用の ZIP。写真は圧縮済みなので、そのまま詰める（パソコンでも普通に開ける）
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** files: [{ name, blob }] */
export async function makeZip(files) {
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0, centralSize = 0;
  for (const { name, blob } of files) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    // ローカルヘッダーと一覧で共通の26バイト
    const common = new DataView(new ArrayBuffer(26));
    [20, 0x0800, 0, time, date].forEach((v, i) => common.setUint16(i * 2, v, true));
    [crc, blob.size, blob.size].forEach((v, i) => common.setUint32(10 + i * 4, v, true));
    common.setUint16(22, nameBytes.length, true);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    parts.push(new Uint8Array([0x50, 0x4b, 3, 4]), common, nameBytes, blob);
    central.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), common, tail, nameBytes);
    offset += 30 + nameBytes.length + blob.size;
    centralSize += 46 + nameBytes.length;
  }
  if (offset + centralSize > 0xffffffff || files.length > 0xffff) throw new Error("backup too large");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

/** 名前 → 中身（Uint8Array）を読む関数、の Map を返す */
export async function readZip(file) {
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await view(tailStart, file.size);
  let p = tail.byteLength - 22;
  while (p >= 0 && tail.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw new Error("not a zip");
  const count = tail.getUint16(p + 10, true);
  const start = tail.getUint32(p + 16, true);
  const dir = await view(start, start + tail.getUint32(p + 12, true));
  const out = new Map();
  for (let i = 0, at = 0; i < count; i++) {
    if (dir.getUint32(at, true) !== 0x02014b50) throw new Error("broken zip");
    const method = dir.getUint16(at + 10, true);
    const crc = dir.getUint32(at + 16, true);
    const size = dir.getUint32(at + 20, true);
    const nameLength = dir.getUint16(at + 28, true);
    const local = dir.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, at + 46, nameLength));
    at += 46 + nameLength + dir.getUint16(at + 30, true) + dir.getUint16(at + 32, true);
    out.set(name, async () => {
      const head = await view(local, local + 30);
      const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      let data = file.slice(from, from + size);
      if (method === 8) data = data.stream().pipeThrough(new DecompressionStream("deflate-raw"));
      else if (method !== 0) throw new Error("unsupported zip");
      const bytes = new Uint8Array(await new Response(data).arrayBuffer());
      if (crc32(bytes) !== crc) throw new Error("broken file: " + name);
      return bytes;
    });
  }
  return out;
}
