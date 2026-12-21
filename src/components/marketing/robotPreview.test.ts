import { expect, it } from 'vitest'
import { chooseRobotPart, defaults, readRobotPreview } from './robotPreview'

it('changes independently selectable robot parts and restores them after a reload', () => {
  let preview = chooseRobotPart(defaults, 'shell', 'Lilac')
  preview = chooseRobotPart(preview, 'head', 'Boxy')
  preview = chooseRobotPart(preview, 'accessory', 'Antenna')
  preview = chooseRobotPart(preview, 'face', 'Cheerful')
  expect(readRobotPreview(JSON.stringify(preview))).toEqual({
    shell: 'Lilac', head: 'Boxy', accessory: 'Antenna', face: 'Cheerful',
  })
  expect(chooseRobotPart(preview, 'head', 'unknown')).toBe(preview)
  expect(readRobotPreview('{"shell":"Lilac","head":false}')).toEqual({ ...defaults, shell: 'Lilac' })
  expect(readRobotPreview('invalid')).toEqual(defaults)
})
