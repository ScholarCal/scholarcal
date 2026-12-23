import React, { useState } from 'react'
import {
  CURRENCIES,
  FAILED_PRINTS,
  allowanceFor,
  cents,
  encodeOrder,
  money,
  total,
  type PrintOrder,
  type Quote,
} from '../../../lib/contracts/quote'

export function QuoteDetails({ quote }: { quote: Quote }) {
  const show = (value: number) => money(value, quote.currency)
  return (
    <div>
      <p>
        <strong>Quote · {show(total(quote))}</strong>
        <br />
        Print {show(quote.print)} · Labor {show(quote.labor)} · Shipping {show(quote.shipping)} · Failure
        allowance {show(quote.allowance)}
        <br />
        Ready in {quote.days} business {quote.days === 1 ? 'day' : 'days'}
      </p>
      <p>
        Failed prints · <bdi>{quote.failed}</bdi>
      </p>
      <p className="text-sm">
        Accepting agrees to this price. You pay each other directly. ScholarCal does not take payment.
      </p>
    </div>
  )
}

const plain = (value: number) => (value / 100).toFixed(2)

export function QuoteForm({
  order,
  send,
  back,
}: {
  order: PrintOrder
  send: (deliverable: string) => void
  back: () => void
}) {
  const q = order.quote
  const [currency, setCurrency] = useState<Quote['currency']>(q?.currency ?? 'USD')
  const [amounts, setAmounts] = useState({
    print: q ? plain(q.print) : '',
    labor: q ? plain(q.labor) : '',
    shipping: q ? plain(q.shipping) : '',
  })
  const [percent, setPercent] = useState(
    q && q.print + q.labor ? String(Math.round((q.allowance / (q.print + q.labor)) * 100)) : '10'
  )
  const [days, setDays] = useState(String(q?.days ?? 3))
  const [failed, setFailed] = useState(q?.failed ?? FAILED_PRINTS)
  const [problem, setProblem] = useState('')
  const print = cents(amounts.print),
    labor = cents(amounts.labor),
    shipping = cents(amounts.shipping)
  const rate = /^\d{1,3}$/.test(percent) && Number(percent) <= 100 ? Number(percent) : null
  const quote: Quote | null =
    print === null || labor === null || shipping === null || rate === null
      ? null
      : {
          currency,
          print,
          labor,
          shipping,
          allowance: allowanceFor(print, labor, rate),
          days: Number(days),
          failed: failed.replace(/\s+/g, ' ').trim(),
        }
  const fields = [
    ['print', 'Print cost (filament and power from Bambu Studio’s estimate)'],
    ['labor', 'Labor'],
    ['shipping', 'Shipping'],
  ] as const
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!quote || !total(quote)) return setProblem('Enter amounts like 12 or 12.50.')
        try {
          send(encodeOrder(order.spec, quote))
        } catch (error) {
          setProblem((error as Error).message)
        }
      }}
    >
      <label>
        Currency
        <select value={currency} onChange={(e) => setCurrency(e.target.value as Quote['currency'])}>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      {fields.map(([key, label]) => (
        <label key={key}>
          {label}
          <input
            inputMode="decimal"
            required={key === 'print'}
            maxLength={9}
            placeholder="0.00"
            value={amounts[key]}
            onChange={(e) => {
              setAmounts({ ...amounts, [key]: e.target.value })
              setProblem('')
            }}
          />
        </label>
      ))}
      <label>
        Failure allowance % (added to print and labor)
        <input
          type="number"
          required
          min={0}
          max={100}
          step={1}
          value={percent}
          onChange={(e) => setPercent(e.target.value)}
        />
      </label>
      <label>
        Ready in business days
        <input
          type="number"
          required
          min={1}
          max={60}
          step={1}
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </label>
      <label>
        If a print fails
        <textarea
          required
          maxLength={300}
          rows={3}
          value={failed}
          onChange={(e) => setFailed(e.target.value)}
        />
      </label>
      {quote && total(quote) > 0 && <p role="status">Total {money(total(quote), currency)}</p>}
      {problem && <p role="alert">{problem}</p>}
      <button type="button" onClick={back}>
        Back
      </button>
      <button className="primary">Send quote</button>
    </form>
  )
}
