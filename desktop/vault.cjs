'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const VAULT_MAGIC = Buffer.from('WAKUV1\x00\x01', 'binary'); // 8 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const KEY_LEN = 32;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };

function deriveKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length < 8) {
    throw new Error('Master Passphrase minimal 8 karakter.');
  }
  return crypto.scryptSync(passphrase, salt, KEY_LEN, SCRYPT_OPTIONS);
}

function encryptBuffer(plainBuf, passphrase) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);
  return Buffer.concat([VAULT_MAGIC, salt, iv, tag, ciphertext]);
}

function decryptBuffer(encBuf, passphrase) {
  const minLen = VAULT_MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
  if (!Buffer.isBuffer(encBuf) || encBuf.length < minLen) {
    throw new Error('Format file vault tidak valid atau rusak.');
  }
  const magic = encBuf.subarray(0, VAULT_MAGIC.length);
  if (!magic.equals(VAULT_MAGIC)) {
    throw new Error('Header file vault tidak dikenali.');
  }
  let offset = VAULT_MAGIC.length;
  const salt = encBuf.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = encBuf.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = encBuf.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = encBuf.subarray(offset);

  const key = deriveKey(passphrase, salt);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Master Passphrase salah atau file vault telah dimodifikasi.');
  } finally {
    key.fill(0);
  }
}

function atomicWriteFile(targetPath, dataBuffer) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, dataBuffer, { mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);
}

function encryptFileToVault(sourcePlainPath, targetVaultPath, passphrase) {
  const plainBuf = fs.readFileSync(sourcePlainPath);
  const encBuf = encryptBuffer(plainBuf, passphrase);
  atomicWriteFile(targetVaultPath, encBuf);
}

function decryptVaultToFile(sourceVaultPath, targetPlainPath, passphrase) {
  const encBuf = fs.readFileSync(sourceVaultPath);
  const plainBuf = decryptBuffer(encBuf, passphrase);
  fs.mkdirSync(path.dirname(targetPlainPath), { recursive: true });
  fs.writeFileSync(targetPlainPath, plainBuf, { mode: 0o600 });
}

function encryptJsonToVault(obj, targetVaultPath, passphrase) {
  const plainBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const encBuf = encryptBuffer(plainBuf, passphrase);
  atomicWriteFile(targetVaultPath, encBuf);
}

function decryptJsonFromVault(sourceVaultPath, passphrase) {
  const encBuf = fs.readFileSync(sourceVaultPath);
  const plainBuf = decryptBuffer(encBuf, passphrase);
  return JSON.parse(plainBuf.toString('utf8'));
}

module.exports = {
  encryptBuffer,
  decryptBuffer,
  encryptFileToVault,
  decryptVaultToFile,
  encryptJsonToVault,
  decryptJsonFromVault,
};
