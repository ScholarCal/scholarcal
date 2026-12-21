import type { PluginListenerHandle } from '@capacitor/core'

export type NativeTab = {
  /** Matches the app's own TabId, or 'more'. */
  id: string
  title: string
  /** An SF Symbol name, e.g. "calendar" or "ellipsis". */
  systemIcon: string
  /** Badge text, omitted for none. */
  badge?: string
}

export interface ScholarCalTabBarPlugin {
  /** Whether a native bar can be shown; false on the web. */
  isSupported(): Promise<{ supported: boolean }>
  /** Builds the bar. Returns its height so the web layout can clear it. */
  configure(options: { tabs: NativeTab[]; selectedId?: string }): Promise<{ height: number }>
  setSelected(options: { id: string }): Promise<void>
  /** Passing no value clears the badge. */
  setBadge(options: { id: string; value?: string }): Promise<void>
  setVisible(options: { visible: boolean }): Promise<void>
  addListener(
    eventName: 'tabSelected',
    listener: (event: { id: string }) => void,
  ): Promise<PluginListenerHandle>
}
