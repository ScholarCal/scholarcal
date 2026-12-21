import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

describe('TC-AST-035: the robot face sits left of the Assistant label and in the chat header', () => {
  it('the collapsed pill keeps its word, its Tron rim, and swaps only the icon', () => {
    const page = readFileSync('app/(app)/dashboard/page.tsx', 'utf8')
    const pill = page.slice(page.indexOf('data-assistant-restore'), page.indexOf('data-assistant-restore') + 600)
    expect(pill).toMatch(/<RobotFace className="h-4 w-5" \/>\s*Assistant/)
    expect(pill).not.toContain('<MessageSquare')
    const css = readFileSync('app/globals.css', 'utf8')
    expect(css).toMatch(/\[data-assistant-restore\]::before \{[^}]*conic-gradient/)
  })
  it('the AI Scheduling Assistant header uses the same face', () => {
    const chat = readFileSync('src/components/chat/AIChat.tsx', 'utf8')
    expect(chat).toMatch(/<RobotFace className="h-5 w-6" \/>\s*<h3[^>]*>AI Scheduling Assistant<\/h3>/)
  })
  it('uses the shared head-only artwork from the iPhone assistant button', () => {
    expect(readFileSync('src/components/robot/RobotFace.tsx', 'utf8')).toContain('<RobotStudio customizable={false} headOnly />')
  })
})
