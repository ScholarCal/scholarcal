import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/**
 * Encrypts the agent grant's Google tokens at rest (SEC-002), the same way
 * Zoom tokens are stored: AES-256-GCM under GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY.
 * Changing the key makes stored grants unreadable, and owners grant again.
 */
const TOKEN_PREFIX = 'gat1'

function encryptionKey(env: Record<string, string | undefined>): Buffer {
  const secret = env.GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY?.trim()
  if (!secret) throw new Error('GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY is not configured')
  // Hashing accepts any secret-manager string and always yields an AES-256 key.
  return createHash('sha256').update(secret, 'utf8').digest()
}

export function hasGoogleAgentTokenKey(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.GOOGLE_AGENT_TOKEN_ENCRYPTION_KEY?.trim())
}

export function encryptGoogleAgentToken(value: string, env: Record<string, string | undefined> = process.env): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [TOKEN_PREFIX, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function decryptGoogleAgentToken(value: string, env: Record<string, string | undefined> = process.env): string {
  const [prefix, iv, tag, ciphertext] = value.split('.')
  if (prefix !== TOKEN_PREFIX || !iv || !tag || !ciphertext) throw new Error('Invalid encrypted Google agent token')
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8')
}
