// node analysis/seal.mjs SISEND VÄLJUND – fail krüpteeritakse avaliku võtmega analysis/claude_pub.pem (RSA-OAEP + AES-256-GCM).
// Avalikku hoidlasse jõuab ainult šifritekst; avada saab ainult privaatvõtmega.
import fs from 'node:fs';
import { randomBytes, createCipheriv, publicEncrypt, constants } from 'node:crypto';
const pub = fs.readFileSync(new URL('./claude_pub.pem', import.meta.url), 'utf8');
const aes = randomBytes(32), iv = randomBytes(12), ci = createCipheriv('aes-256-gcm', aes, iv);
const ct = Buffer.concat([ci.update(fs.readFileSync(process.argv[2])), ci.final()]);
const ek = publicEncrypt({ key: pub, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, aes);
const head = Buffer.alloc(4); head.writeUInt32BE(ek.length);
fs.writeFileSync(process.argv[3], Buffer.concat([head, ek, iv, ci.getAuthTag(), ct]));
