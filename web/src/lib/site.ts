import { useEffect } from 'react'
import { create } from 'zustand'
import { defaultSettings, type PublicSettings } from '@shared/settings'
import { api } from './api'

type Brand = PublicSettings['brand']

/** Black or white, whichever reads better on a color. */
export function inkOn(hex: string): '#000' | '#fff' {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (c) => c + c) : hex
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#000' : '#fff'
}

const CORNERS = { sharp: ['0px', '0px', '0px', '0px'], soft: ['14px', '10px', '9px', '6px'], round: ['26px', '18px', '99px', '9px'] } as const

/** Puts the administrator's choices into the page's own style variables. */
function apply(brand: Brand) {
  const { style } = document.documentElement
  const [panel, box, control, small] = CORNERS[brand.corners]
  const values = {
    '--accent': brand.accent, '--on-accent': inkOn(brand.accent), '--blur': `${brand.blur}px`, '--tint': String(brand.tint / 100),
    '--r-panel': panel, '--r-box': box, '--r-ctl': control, '--r-small': small,
  }
  for (const [name, value] of Object.entries(values)) style.setProperty(name, value)
}

const embedded = document.getElementById('settings')?.textContent
const starting: PublicSettings = embedded
  ? JSON.parse(embedded)
  : { ...defaultSettings, address: location.origin, polling: false, brand: { ...defaultSettings.brand, logoUrl: null }, minPasswordLength: defaultSettings.security.minPasswordLength, passwordResetByEmail: false, googleConnected: false }
apply(starting.brand)

export const useSite = create<PublicSettings>(() => starting)
useSite.subscribe((settings, before) => settings.brand !== before.brand && apply(settings.brand))
export const site = () => useSite.getState()

export async function loadSite() {
  useSite.setState(await api.get<PublicSettings>('/public/settings'))
}
// While developing, Vite serves the page itself, so the settings arrive a moment later.
if (!embedded && !document.getElementById('setup')) void loadSite().catch(() => {})

export function useTitle(title: string | null | undefined) {
  const name = useSite((s) => s.brand.name)
  useEffect(() => {
    document.title = title ? `${title} | ${name}` : name
  }, [title, name])
}
