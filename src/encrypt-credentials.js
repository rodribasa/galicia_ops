/**
 * Encode login credentials using the observed bank form format.
 * - Build the existing credential message with its source encoding.
 * - Encrypt each block with Node's RSA PKCS#1 v1.5 implementation.
 * - Return the hexadecimal block format expected by /Users/Login.
 *
 * Use the fresh public parameters supplied by login. This module makes no requests.
 * Do not print credentials, message contents, or ciphertext.
 */
import { constants, createPublicKey, publicEncrypt } from 'node:crypto';

/**
 * Build and encrypt the credential message used by the existing login form.
 *
 * Keep the original Latin-1 and nested Base64 encoding.
 * Use the source prefix and separators without changes.
 * Split the message at the block size accepted by the existing RSA padding format.
 * Return hexadecimal blocks separated by spaces.
 * This function does not read credentials, save keys, or execute the browser bundle.
 *
 * @param {string} username Login user name.
 * @param {string} password Login password. Never supply the transaction password.
 * @param {object} options Public values from the current login page.
 * @param {string} options.exponent RSA public exponent as hexadecimal text.
 * @param {string} options.modulus RSA public modulus as hexadecimal text.
 * @param {string} options.prefix Source prefix for the credential message.
 * @returns {string} Encrypted message for the EncriptedPassword form field.
 * @throws {Error} If Node cannot construct the public key or encrypt a block.
 */
export function encryptCredentials(username, password, {exponent, modulus, prefix}) {
  // Match the source's byte encoding before Base64 conversion.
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
    // Remove complete leading groups of four zero hex digits.
    // The lookahead keeps at least one character. Match the original biToHex output.
    blocks.push(encrypted.toString('hex').replace(/^(?:0000)+(?=.)/, ''));
  }
  return blocks.join(' ');
}
