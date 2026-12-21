// Sign the exact public-v1 request that the hosted tool will construct.
// The public route authenticates its bearer key independently of this proof.
const { signRequest } = require('./device')
const { canonical } = require('./contract-terms')

function signWorker(name, args, state) {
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
  return { ...args, device_proof: headers }
}
module.exports = { signWorker }
