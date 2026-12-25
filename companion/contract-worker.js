// Sign the exact public-v1 request that the hosted tool will construct.
// The public route authenticates its bearer key independently of this proof.
const { signRequest } = require('./device')
const { canonical } = require('./contract-terms')

function workerRequest(name, args, state) {
  if (!['list_contracts', 'get_contract', 'report_contract'].includes(name)) throw new Error('Invalid worker call')
  const { device_proof: ignored, id, ...input } = args
  let path = '/api/public/v1/contracts'
  let method = 'GET'
  let body = ''
  if (name === 'list_contracts') {
    const q = new URLSearchParams()
    if (input.role) q.set('role', input.role)
    if (input.state) q.set('state', input.state)
    if (q.size) path += '?' + q
  } else {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid contract id')
    path += '/' + id
    if (name === 'report_contract') {
      path += '/report'
      method = 'POST'
      body = canonical(input)
    } else if (name === 'get_contract' && input.claim) {
      path +=
        '?' +
        new URLSearchParams({
          claim: 'true',
          revision: String(input.revision),
          contract_request_id: input.contract_request_id,
        })
    }
  }
  const headers = signRequest({
    keypair: state.keypair,
    deviceId: state.deviceId,
    url: 'https://scholarcal.com' + path,
    method,
    body,
  })
  delete headers.Authorization
  return { method, path, body, headers }
}

function signWorker(name, args, state) {
  return { ...args, device_proof: workerRequest(name, args, state).headers }
}

// Same signed bytes and bearer credentials as the MCP bridge. No local listener needed.
async function requestContract(membership, name, args, deviceId) {
  const state = membership.state
  if (!state.mcpKey || !deviceId || state.deviceId !== deviceId) throw Error('Device unavailable')
  const { method, path, body, headers } = workerRequest(name, args, state)
  const response = await membership.fetch(membership.origin + path, {
    method, headers: { ...headers, Authorization: 'Bearer ' + state.mcpKey, 'Content-Type': 'application/json' },
    body: body || undefined, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
  })
  if (membership.state.deviceId !== deviceId) throw Error('Device changed')
  if (response.status === 401) await membership.refreshMcpKey()
  if (!response.ok) throw Object.assign(Error('Contract request refused'), { status: response.status })
  return response.json()
}
module.exports = { signWorker, requestContract }
