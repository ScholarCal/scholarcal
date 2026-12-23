import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ContractNavContext, ContractsNav, type ContractNav, type ContractRow } from './ContractsNav'

const row = (id: string, extra: Partial<ContractRow> = {}): ContractRow => ({
  id, revision: 1, state: 'in_progress', waiting: false, task: 'Task ' + id, peer: 'Sam', sent: true, ...extra,
})
const render = (nav: Partial<ContractNav> | null) =>
  renderToStaticMarkup(
    <ContractNavContext.Provider
      value={{ nav: nav && { contracts: [], status: 'ready', open: () => {}, ...nav }, setNav: () => {} }}
    >
      <ContractsNav />
    </ContractNavContext.Provider>
  )

it('TCT-023 is hidden signed out and offers the website request and permissions when empty', () => {
  expect(render(null)).toBe('')
  const html = render({})
  for (const text of ['Contracts', 'Ask for a website', 'Ask for a 3D print', 'Contact permissions', 'No contracts yet.', 'All contracts'])
    expect(html).toContain(text)
  expect(html).not.toContain('waiting')
  expect(render({ status: 'loading' })).not.toContain('No contracts yet.')
  expect(render({ status: 'failed' })).toContain('Could not refresh contracts.')
})

it('TCT-023 puts a waiting decision first even when it is older than the visible rows', () => {
  const contracts = [...'abcdef'].map((id) => row(id))
  const html = render({
    contracts: [...contracts, row('z', { waiting: true, sent: false, task: 'Needs an answer' })],
  })
  expect(html).toContain('1 waiting')
  expect(html).toContain('From Sam')
  expect(html).toContain('All contracts (7)')
  expect(html.indexOf('Needs an answer')).toBeLessThan(html.indexOf('Task a'))
  expect(html).not.toContain('Task f')
})

it('TCT-023 sits under Chat History and leaves a way in when the sidebar is closed', () => {
  const sidebar = readFileSync('src/components/Sidebar.tsx', 'utf8')
  expect(sidebar.indexOf('<ContractsNav />')).toBeGreaterThan(sidebar.indexOf('data-tour="chat-history"'))
  expect(readFileSync('src/components/contracts/ContractInbox.tsx', 'utf8')).toContain(
    '!sidebarOpen && waiting.length > 0'
  )
})
