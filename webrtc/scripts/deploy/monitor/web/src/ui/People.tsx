import { shortNpub } from '../lib/format'

// Authors are often a bare npub; the short form keeps columns readable and the title keeps it findable.
export function People({ who }: { who: string | null | undefined }) {
  if (!who) return null
  const short = shortNpub(who)
  return short === who ? <>{who}</> : <span title={who}>{short}</span>
}
export const By = ({ who }: { who: string | null | undefined }) => (who ? <> by <People who={who} /></> : null)
