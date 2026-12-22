// Lehe andmete krüpteerimine: ilma paroolita ei näe keegi andmeid, kuigi leht on avalikul aadressil.
// AES-256-GCM, võti PBKDF2-SHA256 (600 000 kordust) paroolist KK_PASSWORD (GitHubi salasõna).
// Faili kuju: [1 versioon][1 lipud: 1 = gzip][12 IV][šifritekst + 16 baiti autentimismärk]; lisaandmeks (AAD) faili tee.
//
// Sool tuleb lehe nimest (KK_SITE, GitHubis hoidla nimi), seega sama parooliga jääb võti samaks ja seadmes
// meelde jäetud parool kehtib ka pärast igapäevast uuendust. Parooli muutmine nõuab uut sisselogimist.
//
//   node pipeline/crypt.mjs encrypt <lehe kaust>
//   node pipeline/crypt.mjs decrypt-prev <eelmise lehe aadress või kaust> <väljundkaust>
import { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

export const ITER = 600000;
const PREV_FILES = ['data/state/cadastre.json.gz', 'data/state/layers.json.gz', 'data/meta.json', 'data/changes.json', 'data/pois.json', 'data/traffic.json'];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

export function password(env = process.env) {
  const pw = (env.KK_PASSWORD || '').trim().normalize('NFC');  // tühikud ja reavahetus algusest ja lõpust ei loe
  if (pw.length < 12) {
    throw new Error('Salasõna KK_PASSWORD puudub või on lühem kui 12 märki. Lisa see: hoidla Settings → Secrets and variables → Actions → New repository secret.');
  }
  return pw;
}
export const deriveKey = (pw, salt, iter = ITER) => pbkdf2Sync(Buffer.from(pw.normalize('NFC'), 'utf8'), salt, iter, 32, 'sha256');

export function seal(key, data, aad, gzip) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const body = gzip ? zlib.gzipSync(data, { level: 9 }) : data;
  return Buffer.concat([Buffer.from([1, gzip ? 1 : 0]), iv, c.update(body), c.final(), c.getAuthTag()]);
}
export function open(key, blob, aad) {
  if (blob.length < 30 || blob[0] !== 1) throw new Error('tundmatu failivorming');
  const d = createDecipheriv('aes-256-gcm', key, blob.subarray(2, 14));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(blob.subarray(blob.length - 16));
  const out = Buffer.concat([d.update(blob.subarray(14, blob.length - 16)), d.final()]);
  return blob[1] & 1 ? zlib.gunzipSync(out) : out;
}
export function keyFromJson(pw, kj) {
  const key = deriveKey(pw, Buffer.from(kj.salt, 'base64'), kj.iter);
  try {
    if (open(key, Buffer.from(kj.check, 'base64'), 'check').toString('utf8') !== 'krundikaart') return null;
  } catch (e) { return null; }
  return key;
}
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

export const saltFor = (site = 'krundikaart') => createHash('sha256').update('krundikaart-v1|' + site).digest().subarray(0, 16);
export function encryptSite(site, pw, siteId = process.env.KK_SITE) {
  const dataDir = path.join(site, 'data'), salt = saltFor(siteId || 'krundikaart');
  const kj = { v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: salt.toString('base64') }, key = deriveKey(pw, salt, ITER);
  kj.check = seal(key, Buffer.from('krundikaart'), 'check', false).toString('base64');
  let n = 0, bytes = 0;
  for (const f of walk(dataDir)) {
    const rel = path.relative(site, f).split(path.sep).join('/');
    if (rel === 'data/key.json' || rel.endsWith('.enc')) continue;
    const blob = seal(key, fs.readFileSync(f), rel, !rel.endsWith('.gz'));
    fs.writeFileSync(f + '.enc', blob);
    fs.unlinkSync(f);
    n++; bytes += blob.length;
  }
  fs.writeFileSync(path.join(dataDir, 'key.json'), JSON.stringify(kj));
  const left = walk(dataDir).filter((f) => !f.endsWith('.enc') && path.basename(f) !== 'key.json');
  if (left.length) throw new Error('krüpteerimata failid alles: ' + left.join(', '));
  log('krüpteeritud', n, 'faili,', (bytes / 1e6).toFixed(1), 'MB');
  return kj;
}

async function readPrev(base, rel) {
  if (/^https?:\/\//.test(base)) {
    const r = await fetch(new URL(rel, base.endsWith('/') ? base : base + '/'), { headers: { 'cache-control': 'no-cache' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + rel);
    return Buffer.from(await r.arrayBuffer());
  }
  const p = path.join(base, rel);
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

export async function decryptPrev(base, out, pw) {
  let raw;
  try { raw = await readPrev(base, 'data/key.json'); } catch (e) { log('eelmist seisu ei saanud lugeda:', e.message); return false; }
  if (!raw) { log('eelmist krüpteeritud seisu pole, laaditakse kõik andmed'); return false; }
  const kj = JSON.parse(raw.toString('utf8')), key = keyFromJson(pw, kj);
  if (!key) { log('parool on muutunud, laaditakse kõik andmed uuesti'); return false; }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'key.json'), raw);
  for (const rel of PREV_FILES) {
    try {
      const blob = await readPrev(base, rel + '.enc');
      if (!blob) continue;
      const dest = path.join(out, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, open(key, blob, rel));
      log('eelmine seis:', rel);
    } catch (e) { log('ei saanud lugeda', rel, e.message); }
  }
  return true;
}

export async function decryptFiles(base, out, pw, files) {
  const raw = await readPrev(base, 'data/key.json');
  if (!raw) throw new Error('key.json puudub');
  const key = keyFromJson(pw, JSON.parse(raw.toString('utf8')));
  if (!key) throw new Error('parool ei sobi lehe andmetega');
  for (const rel of files) {
    const blob = await readPrev(base, rel + '.enc');
    if (!blob) { log('puudub', rel); continue; }
    const dest = path.join(out, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, open(key, blob, rel));
  }
}

const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
const isMain = process.argv[1] && real(process.argv[1]) === real(new URL(import.meta.url).pathname);
if (isMain) {
  const [cmd, a, b] = process.argv.slice(2);
  try {
    const pw = password();
    if (cmd === 'encrypt' && a) encryptSite(a, pw);
    else if (cmd === 'decrypt-prev' && a && b) await decryptPrev(a, b, pw);
    else if (cmd === 'decrypt-files' && a && b) await decryptFiles(a, b, pw, process.argv.slice(5));
    else { console.error('kasutus: encrypt <lehe kaust> | decrypt-prev <aadress|kaust> <väljund>'); process.exit(64); }
  } catch (e) { console.error('VIGA:', e.message); process.exit(1); }
}
