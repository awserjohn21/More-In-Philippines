import { createContext, useContext, type ReactNode } from 'react'
import type { Any, Kind } from '../lib/kinds'

export type DialogSpec = {
  title: string
  body: (ctx: Record<string, Any>) => ReactNode
  go?: string
  danger?: boolean
  // Signed actions get the signer choice; run returns the toast text.
  run?: (ctx: Record<string, Any>) => Promise<string>
}
export type AppCtx = {
  state: Any
  canAct: boolean
  announce: (kind: Kind, text: string) => void
  open: (d: DialogSpec) => void
  patch: (fn: (s: Any) => Any) => void
}
export const Ctx = createContext<AppCtx>(null as unknown as AppCtx)
export const useApp = () => useContext(Ctx)
