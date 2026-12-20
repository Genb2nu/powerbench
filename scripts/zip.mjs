// Packs dist/ into powerbench-<version>.zip, the file people download and load unpacked.
//
// Written here rather than shelled out: both Windows PowerShell's Compress-Archive and
// .NET Framework's ZipFile write backslash separators, which the ZIP spec doesn't allow
// and which some extractors on macOS and Linux turn into files literally called
// "editor\page.js" — an extension that then won't load. This always writes "/".
import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { deflateRawSync, crc32 as zlibCrc32 } from "node:zlib";

const crc32 =
  zlibCrc32 ??
  (() => {
    const table = Uint32Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    return (buf) => {
      let c = 0xffffffff;
      for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
  })();

const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;

async function filesIn(dir, base = "") {
  const out = [];
  for (const e of (await readdir(join(dir, base), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? posix.join(base, e.name) : e.name;
    if (e.isDirectory()) out.push(...(await filesIn(dir, rel)));
    else out.push(rel);
  }
  return out;
}

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const manifest = JSON.parse(await readFile("dist/manifest.json", "utf8"));
if (pkg.version !== manifest.version)
  throw new Error(`package.json is ${pkg.version} but the manifest is ${manifest.version}; make them match before packing.`);

const out = `powerbench-${pkg.version}.zip`;
await rm(out, { force: true });

const names = await filesIn("dist");
const locals = [];
const central = [];
let offset = 0;

for (const name of names) {
  const data = await readFile(join("dist", name));
  const when = (await stat(join("dist", name))).mtime;
  const deflated = deflateRawSync(data, { level: 9 });
  const store = deflated.length >= data.length;
  const body = store ? data : deflated;
  const method = store ? 0 : 8;
  const crc = crc32(data);
  const nameBuf = Buffer.from(name, "utf8"); // already posix: filesIn joins with "/"

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(dosTime(when), 10);
  local.writeUInt16LE(dosDate(when), 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  locals.push(local, nameBuf, body);

  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt16LE(20, 4);
  dir.writeUInt16LE(20, 6);
  dir.writeUInt16LE(0, 8);
  dir.writeUInt16LE(method, 10);
  dir.writeUInt16LE(dosTime(when), 12);
  dir.writeUInt16LE(dosDate(when), 14);
  dir.writeUInt32LE(crc, 16);
  dir.writeUInt32LE(body.length, 20);
  dir.writeUInt32LE(data.length, 24);
  dir.writeUInt16LE(nameBuf.length, 28);
  dir.writeUInt32LE(0, 30); // extra + comment lengths
  dir.writeUInt16LE(0, 34); // disk number start
  dir.writeUInt16LE(0, 36); // internal attributes
  dir.writeUInt32LE(0, 38); // external attributes
  dir.writeUInt32LE(offset, 42);
  central.push(dir, nameBuf);

  offset += local.length + nameBuf.length + body.length;
}

const centralBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(names.length, 8);
end.writeUInt16LE(names.length, 10);
end.writeUInt32LE(centralBuf.length, 12);
end.writeUInt32LE(offset, 16);

await writeFile(out, Buffer.concat([...locals, centralBuf, end]));
console.log(`${out}  ${names.length} files, ${((await stat(out)).size / 1024 / 1024).toFixed(2)} MiB`);
