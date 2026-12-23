import React, { useState } from 'react'
import { BUILD_MM, fits, matches, readModel, type PrintSpec } from '../../../lib/contracts/print'

/** The agreed print, with a check that a downloaded file is the one in the signed terms. */
export function PrintDetails({ spec }: { spec: PrintSpec }) {
  const [result, setResult] = useState('')
  return (
    <div>
      <p>
        3D print · {spec.quantity} {spec.quantity === 1 ? 'copy' : 'copies'} · {spec.material} ·{' '}
        <bdi>{spec.color}</bdi>
        <br />
        {spec.size.join(' × ')} mm each at {spec.scale}% scale ·{' '}
        {fits(spec.size) ? `fits a ${BUILD_MM} mm printer` : `larger than a ${BUILD_MM} mm printer`}
      </p>
      <p>
        <a href={spec.link} target="_blank" rel="noopener noreferrer nofollow">
          Open the model link
        </a>{' '}
        on <bdi>{new URL(spec.link).hostname}</bdi>. Your contact added this link, so open it only if you
        trust it.
      </p>
      <label>
        Check the downloaded STL
        <input
          type="file"
          accept=".stl"
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0]
            if (!file) return setResult('')
            setResult('Checking…')
            try {
              setResult(
                matches(spec, await readModel(file))
                  ? '✓ This is the agreed file, and its size matches.'
                  : '✗ This is not the agreed file. Ask your contact before printing.'
              )
            } catch (error) {
              setResult('✗ ' + (error as Error).message)
            }
          }}
        />
      </label>
      {result && <p role="status">{result}</p>}
    </div>
  )
}
