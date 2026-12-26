// Shared with mobile. Keep decimal amounts out of JS floating-point arithmetic.
export type Reward = {
  chain_id: 84532
  token: string
  board: string
  request_id: string
  amount: string
}
export type TestnetOffers = Pick<Reward, 'board' | 'token'> & { peers: string[] }

export function validAmount(value: string) {
  return /^[1-9][0-9]{0,28}$/.test(value) && BigInt(value) < 2n ** 96n
}

export function units(value: string) {
  if (!/^(0|[1-9][0-9]{0,22})(\.[0-9]{1,6})?$/.test(value)) return null
  const [integer, fraction = ''] = value.split('.')
  const amount = (integer + fraction.padEnd(6, '0')).replace(/^0+/, '')
  return validAmount(amount) ? amount : null
}

export function displayAmount(amount: string) {
  const padded = amount.padStart(7, '0')
  const fraction = padded.slice(-6).replace(/0+$/, '')
  return padded.slice(0, -6) + (fraction ? '.' + fraction : '')
}
