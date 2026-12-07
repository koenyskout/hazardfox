/** User preferences that outlive a session (not part of the project file). One place for the storage, so nothing else touches `localStorage`. */
export interface SettingsStorage {
  get(key: string): string | null
  set(key: string, value: string): void
}

const browser: SettingsStorage = {
  get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch { /* storage unavailable */ } },
}
let storage: SettingsStorage = browser
/** Replaces the browser storage (tests, other hosts); null restores it. */
export const setSettingsStorage = (s: SettingsStorage | null) => void (storage = s ?? browser)

const PREFIX = 'hazardfox.'
export const getSetting = (name: string): string | null => storage.get(PREFIX + name)
export const setSetting = (name: string, value: string) => storage.set(PREFIX + name, value)

/** A yes/no preference (stored as "1"/"0"); `fallback` while unset. */
export const getFlag = (name: string, fallback: boolean): boolean => { const v = getSetting(name); return v === null ? fallback : v !== '0' }
export const setFlag = (name: string, on: boolean) => setSetting(name, on ? '1' : '0')

/** A JSON preference merged over `defaults`; the defaults when unset or unreadable. */
export function getJson<T extends object>(name: string, defaults: T): T {
  try { return { ...defaults, ...JSON.parse(getSetting(name) ?? '{}') } } catch { return defaults }
}
export const setJson = (name: string, value: object) => setSetting(name, JSON.stringify(value))
