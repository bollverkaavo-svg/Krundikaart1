// node pipeline/tests/crypt.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { encryptSite, decryptPrev, keyFromJson, open, password } from '../crypt.mjs';

const PW = 'proovi-parool-õüäö-42', tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kkc-'));
const site = path.join(tmp, 'site'), w = (rel, data) => { const p = path.join(site, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
const parcels = JSON.stringify({ cols: ['tunnus'], rows: [['66201:001:0582']] }), gz = zlib.gzipSync(Buffer.from('{"version":1,"features":{}}'));
w('index.html', '<!doctype html>'); w('data/parcels.json', parcels); w('data/geom/0.json', '{"i":[0],"g":[]}'); w('data/state/cadastre.json.gz', gz); w('data/meta.json', '{"generated":"x"}');

assert.throws(() => password({ KK_PASSWORD: 'lühike' }), /12 märki/);
assert.equal(password({ KK_PASSWORD: PW }), PW);
assert.equal(password({ KK_PASSWORD: '  ' + PW + '\n' }), PW, 'kleebitud parooli tühikud ja reavahetus ei loe');
const kj = encryptSite(site, PW, 'omanik/krundikaart');
const files = fs.readdirSync(path.join(site, 'data'), { recursive: true }).map(String).sort();
assert.deepEqual(files.filter((f) => /\.(json|gz)$/.test(f)), ['key.json'], 'krüpteerimata andmefaile ei tohi jääda');
assert.ok(fs.existsSync(path.join(site, 'index.html')), 'leht ise jääb loetavaks');
const key = keyFromJson(PW, kj);
assert.ok(key, 'õige parool sobib');
assert.equal(keyFromJson('vale-parool-123456', kj), null, 'vale parool ei sobi');
assert.equal(open(key, fs.readFileSync(path.join(site, 'data/parcels.json.enc')), 'data/parcels.json').toString(), parcels);
assert.throws(() => open(key, fs.readFileSync(path.join(site, 'data/parcels.json.enc')), 'data/meta.json'), 'faili ei saa teise nime all kasutada');
const enc = fs.readFileSync(path.join(site, 'data/parcels.json.enc'));
assert.ok(!enc.includes(Buffer.from('66201')), 'šifritekstis pole avateksti');

const prev = path.join(tmp, 'prev');
assert.equal(await decryptPrev(site, prev, 'vale-parool-123456'), false);
assert.ok(!fs.existsSync(prev), 'vale parooliga ei kirjutata midagi');
assert.equal(await decryptPrev(site, prev, PW), true);
assert.deepEqual(fs.readFileSync(path.join(prev, 'data/state/cadastre.json.gz')), gz, 'eelmine seis taastub baithaaval');
assert.equal(fs.readFileSync(path.join(prev, 'data/meta.json'), 'utf8'), '{"generated":"x"}');

w('data/parcels.json', parcels);
const kj2 = encryptSite(site, PW, 'omanik/krundikaart');
assert.equal(kj2.salt, kj.salt, 'sama parooliga jääb võti samaks, meelde jäetud parool kehtib edasi');
assert.notEqual(encryptSite(site, PW, 'teine/leht').salt, kj.salt, 'igal lehel oma sool');
w('data/parcels.json', parcels);
encryptSite(site, 'uus-parool-on-pikem-1', 'omanik/krundikaart');
assert.equal(await decryptPrev(site, path.join(tmp, 'p2'), PW), false, 'vana parool ei ava uut seisu');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('crypt: kõik kontrollid läbitud');
