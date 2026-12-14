import { constants, createPublicKey, publicEncrypt } from 'node:crypto';

export function encryptCredentials(username, password, {exponent, modulus, prefix}) {
  const base64 = value => Buffer.from(value, 'latin1').toString('base64');
  const message = prefix + '\\' + base64(base64(username) + '\\' + base64(password));
  const key = createPublicKey({
    key: {
      kty:'RSA',
      e:Buffer.from(exponent, 'hex').toString('base64url'),
      n:Buffer.from(modulus, 'hex').toString('base64url')
    },
    format:'jwk'
  });
  const chunkSize = Math.ceil(key.asymmetricKeyDetails.modulusLength / 8) - 11;
  const blocks = [];
  for (let offset = 0; offset < message.length; offset += chunkSize) {
    const encrypted = publicEncrypt({key, padding:constants.RSA_PKCS1_PADDING},
      Buffer.from(message.slice(offset, offset + chunkSize), 'latin1'));
    // The original biToHex emits groups of four hex digits, without leading zero groups.
    blocks.push(encrypted.toString('hex').replace(/^(?:0000)+(?=.)/, ''));
  }
  return blocks.join(' ');
}
