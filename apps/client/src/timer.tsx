import { useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { KeepAwake } from '@capacitor-community/keep-awake'
import { formatSeconds, tickSets, timerSteps, type StepKind, type TimerConfig } from '@cruxplan/shared'
import { Scale } from '@cruxplan/ui'
import { SetHead, SetRow, type SetsProps } from './sets.tsx'

const LABEL: Record<StepKind, string> = { prepare: 'Prépare-toi', work: 'Effort', rest: 'Repos', restSet: 'Récupération' }

let audio: AudioContext | undefined
function beep(freq: number, ms: number) {
  if (!audio) return
  const o = audio.createOscillator()
  const g = audio.createGain()
  o.frequency.value = freq
  o.connect(g).connect(audio.destination)
  g.gain.setValueAtTime(0.35, audio.currentTime)
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + ms / 1000)
  o.start()
  o.stop(audio.currentTime + ms / 1000)
}

interface State { index: number; endsAt: number | null; left: number | null }

/**
 * Le temps restant se calcule sur l'horloge et non en comptant les tics : le chrono reste juste
 * même si le téléphone met l'appli en veille, et enchaîne alors les étapes écoulées.
 */
export function TimerScreen({ name, config, sets, onClose, onFinish }: { name: string; config: TimerConfig; sets?: SetsProps | undefined; onClose: () => void; onFinish: () => void }) {
  const steps = useMemo(() => timerSteps(config), [config])
  const enter = (index: number, at: number): State => {
    const s = steps[index]?.seconds ?? null
    return { index, endsAt: s === null ? null : at + s * 1000, left: s }
  }
  const [state, setState] = useState<State>(() => enter(0, Date.now()))
  const [paused, setPaused] = useState(false)
  const [, tick] = useState(0)
  const lastBeep = useRef('')
  const ref = useRef<HTMLDialogElement>(null)
  const step = steps[state.index]
  const finished = !step

  useEffect(() => {
    ref.current?.showModal()
    audio ??= new AudioContext()
    void audio.resume()
    void KeepAwake.keepAwake().catch(() => {})
    return () => { void KeepAwake.allowSleep().catch(() => {}) }
  }, [])

  useEffect(() => {
    if (paused || finished) return
    const t = setInterval(() => {
      const now = Date.now()
      setState(s => {
        let cur = s
        while (cur.endsAt !== null && cur.endsAt <= now && cur.index < steps.length) cur = enter(cur.index + 1, cur.endsAt)
        return cur
      })
      tick(n => n + 1)
    }, 100)
    return () => clearInterval(t)
  }, [paused, finished, steps])

  const left = state.endsAt === null ? null : paused ? state.left! : Math.max(0, (state.endsAt - Date.now()) / 1000)
  const shown = left === null ? null : Math.ceil(left)

  useEffect(() => {
    const key = `${state.index}:${shown}`
    if (lastBeep.current === key) return
    const changed = lastBeep.current.split(':')[0] !== String(state.index)
    lastBeep.current = key
    if (finished) { beep(880, 700); navigator.vibrate?.([200, 100, 200]) }
    else if (changed && state.index > 0) { beep(step.kind === 'work' ? 1040 : 520, 350); navigator.vibrate?.(step.kind === 'work' ? 300 : 120) }
    else if (shown !== null && shown > 0 && shown <= 3 && !changed) beep(700, 90)
  }, [state.index, shown, finished, step])

  // Série terminée : elle est cochée, et l'athlète note sa charge pendant la récupération.
  const ended = finished ? config.sets : step.kind === 'restSet' ? step.set : 0
  const ticked = useRef(0)
  useEffect(() => {
    if (!sets || ended <= ticked.current) return
    sets.onChange(tickSets(sets.log, ticked.current + 1, ended))
    ticked.current = ended
  }, [ended, sets])
  const entry = sets && ended > 0 && sets.log[ended - 1] && <div className="timer-set"><b>Série {ended} : ce que tu as fait</b><SetHead unit={sets.unit} /><SetRow key={ended} {...sets} index={ended - 1} />
    <Scale label="RPE de la série" low="Aucun effort" high="Maximum" value={sets.log[ended - 1]!.rpe ?? null} onChange={rpe => sets.onChange(sets.log.map((s, i) => (i === ended - 1 ? { ...s, rpe } : s)))} /></div>

  const jump = (index: number) => { setState(enter(Math.max(0, index), Date.now())); setPaused(false) }
  const toggle = () => {
    if (paused) setState(s => ({ ...s, endsAt: s.left === null ? null : Date.now() + s.left * 1000 }))
    else setState(s => ({ ...s, left }))
    setPaused(!paused)
  }
  const next = steps.slice(state.index + 1).find(s => s.kind === 'work')

  return (
    <dialog ref={ref} className={`timer ${finished ? 'done' : step.kind} ${entry ? 'noting' : ''}`} aria-label={`Chrono ${name}`} onCancel={e => { e.preventDefault(); onClose() }}>
      <header className="row"><h2 className="grow">{name}</h2><button className="icon" onClick={onClose} aria-label="Fermer le chrono"><X /></button></header>
      {finished ? <><div className="timer-main"><p className="timer-kind">Terminé</p><p>{config.sets} série{config.sets > 1 ? 's' : ''} enchaînée{config.sets > 1 ? 's' : ''}</p>{entry}</div>
        <footer><button className="timer-btn wide" onClick={onFinish}>Noter mon exercice</button></footer></>
        : <><div className="timer-main">
          <p className="timer-kind" role="status">{LABEL[step.kind]}</p>
          {shown !== null ? <p className="timer-time num">{shown >= 60 ? formatSeconds(shown) : shown}</p> : <button className="timer-btn wide" onClick={() => jump(state.index + 1)}>{step.kind === 'work' ? 'Série terminée' : 'Je repars'}</button>}
          <p className="timer-count num">Série {step.set} sur {config.sets}{config.reps > 1 && `, effort ${step.rep} sur ${config.reps}`}</p>
          {step.kind === 'restSet' && next && <p>Ensuite : série {next.set}</p>}
          {entry}
        </div>
          <footer><button className="timer-btn" aria-label="Étape précédente" disabled={state.index === 0} onClick={() => jump(state.index - 1)}><SkipBack /></button>
            <button className="timer-btn wide" disabled={shown === null} onClick={toggle}>{paused ? <><Play />Reprendre</> : <><Pause />Pause</>}</button>
            <button className="timer-btn" aria-label="Étape suivante" onClick={() => jump(state.index + 1)}><SkipForward /></button></footer></>}
    </dialog>
  )
}
