// Isiklik link Krundikaardile: aadress, mille lõpus #v=<võti> avab kaardi ilma paroolita.
// Võti tuletatakse salasõnast KK_PASSWORD ja kontrollitakse avaldatud lehe key.json vastu.
// Tulemus krüpteeritakse avaliku võtmega analysis/claude_pub.pem, nii et avalikus logis on ainult šifritekst.
//   node analysis/keylink.mjs <lehe aadress>
import fs from 'node:fs';
import zlib from 'node:zlib';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
import { password, keyFromJson } from '../pipeline/crypt.mjs';

const site = (process.argv[2] || '').replace(/\/?$/, '/');
if (!/^https:\/\//.test(site)) { console.error('kasutus: node analysis/keylink.mjs <lehe aadress>'); process.exit(64); }
try {
  const r = await fetch(new URL('data/key.json', site), { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('key.json: HTTP ' + r.status);
  const key = keyFromJson(password(), await r.json());
  if (!key) throw new Error('salasõna ei sobi avaldatud lehe andmetega (leht pole veel uue parooliga uuendatud?)');
  const json = Buffer.from(JSON.stringify({ link: site + '#v=' + key.toString('base64url'), at: new Date().toISOString() }));
  const pub = fs.readFileSync(new URL('./claude_pub.pem', import.meta.url), 'utf8');
  const aes = randomBytes(32), iv = randomBytes(12), ci = createCipheriv('aes-256-gcm', aes, iv);
  const ct = Buffer.concat([ci.update(zlib.gzipSync(json, { level: 9 })), ci.final()]);
  const blob = JSON.stringify({ ek: publicEncrypt({ key: pub, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, aes).toString('base64'),
    iv: iv.toString('base64'), tag: ci.getAuthTag().toString('base64'), ct: ct.toString('base64') });
  const b64 = Buffer.from(blob).toString('base64');
  console.log('ISIKLIK LINK: krüpteeritud tulemus', b64.length, 'märki');
  for (let i = 0; i < b64.length; i += 3000) console.log('KKA' + String(i / 3000).padStart(3, '0') + ':' + b64.slice(i, i + 3000));
  console.log('KKA-LÕPP');
} catch (e) { console.error('VIGA:', e.message); process.exit(1); }
