// The 3D scene behind the whole page. It loads after the data so the monitor paints first. Clicking
// the figure makes him laugh and shows a speech bubble with the current headline, which links to it.
// When he carols (click the parol) or Miku sings (click her mic), the lyrics run karaoke-style beside
// them; with the speaker on, the song plays too. If the figure never appears, WebGL is off.
import { useEffect, useRef, useState } from 'react'
import { REACT_EVENT, gate, toReaction, type Reaction } from './reaction'
import { SONGS, plain, schedule, words, type SongId } from './songs'
import { playSong, sfx } from '../lib/chime'

export type Say = { text: string; href: string } | null
type Sung = { id: SongId; start: number; x: number; y: number }
const TITLE: Record<SongId, string> = { carol: 'JMC · Christmas in Our Builds', miku: 'Miku · Merry Christmas, Main' }

function Lyrics({ song }: { song: Sung }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => { const i = setInterval(() => setNow(performance.now()), 80); return () => clearInterval(i) }, [])
  const at = (now - song.start) / 1000
  const ev = schedule(song.id), cur = [...ev].reverse().find((e) => e.at <= at) || ev[0]
  const lines = SONGS[song.id].lines, next = lines[cur.line + 1]
  const slab = document.querySelector('.app')?.getBoundingClientRect().right ?? 0
  const width = Math.min(340, Math.max(220, innerWidth - slab - 24))
  const left = Math.max(Math.min(song.x + 40, innerWidth - width - 12), Math.min(slab + 12, innerWidth - width - 12))
  return <div className="lyrics" aria-hidden="true" style={{ left, top: Math.max(12, song.y - 190), width }}>
    <span className="lyrics-h">{TITLE[song.id]}</span>
    <p>{words(lines[cur.line].text).map((wd, i) =>
      <span key={i} className={i < cur.idx ? 'sung' : i === cur.idx ? 'now' : undefined}>{wd.syl}{wd.end ? ' ' : ''}</span>)}</p>
    {next && <small>{plain(next.text)}</small>}
  </div>
}

export function Stage({ theme, say, sound }: { theme: string; say: Say; sound: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const soundOn = useRef(sound)
  soundOn.current = sound
  const [bubble, setBubble] = useState<{ x: number; y: number } | null>(null)
  const [song, setSong] = useState<Sung | null>(null)
  const stopAudio = useRef<() => void>(() => {})
  useEffect(() => {
    if (!bubble) return
    const t = setTimeout(() => setBubble(null), 6000)
    return () => clearTimeout(t)
  }, [bubble])
  useEffect(() => {
    if (!song) return
    const ev = schedule(song.id), last = ev[ev.length - 1]
    const t = setTimeout(() => setSong(null), (last.at + last.dur) * 1000 + 600)
    return () => clearTimeout(t)
  }, [song])
  useEffect(() => {
    if (!ref.current) return
    const canvas = ref.current
    let world: { react(r: Reaction): void; dispose(): void } | undefined, dead = false
    let last: { t: number; r: Reaction } | null = null
    const hooks = {
      onPoke: (x: number, y: number) => setBubble({ x, y }),
      onSfx: (n: Parameters<typeof sfx>[0]) => { if (soundOn.current) sfx(n) },
      onSong: (act: 'carol' | 'perform', x: number, y: number) => {
        const id: SongId = act === 'carol' ? 'carol' : 'miku'
        stopAudio.current()
        stopAudio.current = soundOn.current ? playSong(id) : () => {}
        setBubble(null)
        setSong({ id, start: performance.now(), x, y })
      },
      onSongStop: () => { stopAudio.current(); stopAudio.current = () => {}; setSong(null) },
    }
    import('./world').then((m) => { if (!dead) world = m.startWorld(canvas, theme, hooks) })
      .catch(() => { /* no WebGL: the page works without the scene */ })
    const react = (e: Event) => {
      const r = toReaction(String((e as CustomEvent).detail))
      if (!r || !gate(Date.now(), last, r)) return
      last = { t: Date.now(), r }
      world?.react(r)
    }
    addEventListener(REACT_EVENT, react)
    return () => { dead = true; removeEventListener(REACT_EVENT, react); hooks.onSongStop(); world?.dispose() }
  }, [theme])
  // Turning the speaker off mid-song silences it; the lyrics carry on.
  useEffect(() => { if (!sound) { stopAudio.current(); stopAudio.current = () => {} } }, [sound])
  return <>
    <canvas key={theme} ref={ref} className="stage" aria-hidden="true" />
    {song && <Lyrics song={song} />}
    {bubble && say && <a className="bubble" href={say.href} onClick={() => setBubble(null)}
      style={{ left: Math.min(bubble.x - 40, innerWidth - 300), top: Math.max(12, bubble.y - 150) }}>{say.text}<span>Open →</span></a>}
  </>
}