// Shared by the machine bridge and the server. Pure JSON only (no locale,
// object insertion order, or database timestamp formatting in the digest).
const crypto = require('node:crypto')

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(value)
}

function termsHash(terms) {
  return crypto.createHash('sha256').update(canonical(terms)).digest('hex')
}

function signingBytes(requestId, sender, recipient, version, hash) {
  return Buffer.from(['SCHOLARCAL-CONTRACT-V1', requestId, sender, recipient, version, hash].join('\n'))
}

// A draft carries a detached device proof. No agent ever receives the key.
// The server rejects any noncanonical fields or altered proof.
function signDraft(input, keypair, sender, now = Date.now()) {
  const t = input.terms
  const terms = {
    ...t, // Preserve unexpected fields so the strict server schema rejects them.
    limits: {
      no_spending: true,
      no_sending_mail: true,
      no_deleting: true,
      ask_before_out_of_scope: true,
      ...t.limits,
    },
    deadline: t.deadline == null ? null : new Date(t.deadline).toISOString(),
    expiry: new Date(t.expiry ?? now + 72 * 3600000).toISOString(),
    reply: t.reply ?? null,
    reward_credits: t.reward_credits ?? null,
  }
  const key = crypto.createPrivateKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: keypair.publicKey, d: keypair.privateKey },
    format: 'jwk',
  })
  const bytes = signingBytes(input.contract_request_id, sender, input.recipient_user_id, 1, termsHash(terms))
  return { ...input, terms, device_signature: crypto.sign(null, bytes, key).toString('base64url') }
}

module.exports = { canonical, termsHash, signingBytes, signDraft }
