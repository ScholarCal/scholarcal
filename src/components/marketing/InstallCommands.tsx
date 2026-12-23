import React from 'react'
import Link from 'next/link'
import { INSTALL_COMMANDS } from '../../lib/installCommands'
import { CopyCommand } from './CopyCommand'

/** The npx and API commands, shared by /download, /agents, /docs and home. */
export function InstallCommands() {
  return (
    <ul className="space-y-6 text-left">
      {INSTALL_COMMANDS.map((item) => (
        <li key={item.id} className="min-w-0 space-y-2">
          <h3 className="font-semibold text-foreground">{item.title}</h3>
          <p className="text-sm leading-6 text-muted-foreground">{item.description}</p>
          <CopyCommand command={item.command} label={item.title} />
          <Link href={item.href} className="inline-block text-sm underline underline-offset-4">
            {item.linkLabel}
          </Link>
        </li>
      ))}
    </ul>
  )
}
