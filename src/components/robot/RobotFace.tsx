'use client'

import { RobotStudio } from './RobotStudio'

/**
 * AST-035: the companion robot's head as an inline icon, the same artwork the
 * iPhone's assistant button uses (RobotStudio headOnly), sized like a text icon.
 * Decorative: the button or heading next to it carries the name.
 */
export function RobotFace({ className = 'h-4 w-5' }: { className?: string }) {
  return <span aria-hidden="true" className={'robot-face inline-flex shrink-0 items-center ' + className}>
    <RobotStudio customizable={false} headOnly />
  </span>
}
