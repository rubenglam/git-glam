import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import claudeIcon from '../assets/claude.svg'
import type { AgentEvent } from '../types.ts'

type WindowUsage = { utilization?: number; resetsAt?: number | string }
type Quotas = Record<string, WindowUsage>
type Providers = { claude: Quotas; codex: Quotas }
let latest: Providers = { claude: {}, codex: {} }
let latestObserved: Record<keyof Providers, Record<string, number>> = { claude: {}, codex: {} }

// Project the current window's average rate from the time of the last reading.
export function estimateUsage(usage: WindowUsage | undefined, windowHours: number, observedAt: number): number | null {
  if (typeof usage?.utilization !== 'number' || !Number.isFinite(usage.utilization) || usage.utilization < 0 || !usage.resetsAt || !observedAt) return null
  const reset = typeof usage.resetsAt === 'number' ? usage.resetsAt * 1000 : Date.parse(usage.resetsAt)
  const duration = windowHours * 60 * 60 * 1000
  const elapsed = duration - (reset - observedAt)
  if (!Number.isFinite(elapsed) || elapsed < duration * 0.01 || elapsed > duration) return null
  return Math.round(usage.utilization * 100 * duration / elapsed)
}

function ProviderIcon({ provider }: { provider: keyof Providers }) {
  return provider === 'claude'
    ? <img className="ai-quota-icon" src={claudeIcon} width={16} height={16} alt=""/>
    : <svg className="ai-quota-icon" viewBox="29 29 122 122" fill="currentColor" aria-hidden="true"><path d="M75.91 73.628V62.232c0-.96.36-1.68 1.199-2.16l22.912-13.194c3.119-1.8 6.838-2.639 10.676-2.639 14.394 0 23.511 11.157 23.511 23.032 0 .839 0 1.799-.12 2.758l-23.752-13.914c-1.439-.84-2.879-.84-4.318 0L75.91 73.627Zm53.499 44.383v-27.23c0-1.68-.72-2.88-2.159-3.719L97.142 69.55l9.836-5.638c.839-.48 1.559-.48 2.399 0l22.912 13.195c6.598 3.839 11.035 11.995 11.035 19.912 0 9.116-5.397 17.513-13.915 20.992v.001Zm-60.577-23.99-9.836-5.758c-.84-.48-1.2-1.2-1.2-2.16v-26.39c0-12.834 9.837-22.55 23.152-22.55 5.039 0 9.716 1.679 13.676 4.678L70.993 55.516c-1.44.84-2.16 2.039-2.16 3.719v34.787-.002Zm21.173 12.234L75.91 98.339V81.546l14.095-7.917 14.094 7.917v16.793l-14.094 7.916Zm9.056 36.467c-5.038 0-9.716-1.68-13.675-4.678l23.631-13.676c1.439-.839 2.159-2.038 2.159-3.718V85.863l9.956 5.757c.84.48 1.2 1.2 1.2 2.16v26.389c0 12.835-9.957 22.552-23.27 22.552v.001Zm-28.43-26.75L47.72 102.778c-6.599-3.84-11.036-11.996-11.036-19.913 0-9.236 5.518-17.513 14.034-20.992v27.35c0 1.68.72 2.879 2.16 3.718l29.989 17.393-9.837 5.638c-.84.48-1.56.48-2.399 0Zm-1.318 19.673c-13.555 0-23.512-10.196-23.512-22.792 0-.959.12-1.919.24-2.879l23.63 13.675c1.44.84 2.88.84 4.32 0l30.108-17.392v11.395c0 .96-.361 1.68-1.2 2.16l-22.912 13.194c-3.119 1.8-6.837 2.639-10.675 2.639Zm29.748 14.274c14.515 0 26.63-10.316 29.39-23.991 13.434-3.479 22.071-16.074 22.071-28.91 0-8.396-3.598-16.553-10.076-22.43.6-2.52.96-5.039.96-7.557 0-17.153-13.915-29.99-29.989-29.99-3.239 0-6.358.48-9.477 1.56-5.398-5.278-12.835-8.637-20.992-8.637-14.515 0-26.63 10.316-29.39 23.991-13.434 3.48-22.07 16.074-22.07 28.91 0 8.396 3.598 16.553 10.075 22.431-.6 2.519-.96 5.038-.96 7.556 0 17.154 13.915 29.989 29.99 29.989 3.238 0 6.357-.479 9.476-1.559 5.397 5.278 12.835 8.637 20.992 8.637Z"/></svg>
}

export function AiQuota() {
  const [quotas, setQuotas] = useState<Providers>(latest)
  const [observed, setObserved] = useState(latestObserved)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    let active = true
    const refresh = () => window.gitGraph.agent?.quotas?.().then(result => {
      if (!active) return
      latest = { claude: result.claude ?? latest.claude, codex: result.codex ?? latest.codex }
      const now = Date.now()
      latestObserved = {
        claude: result.claude ? Object.fromEntries(Object.keys(result.claude).map(key => [key, now])) : latestObserved.claude,
        codex: result.codex ? Object.fromEntries(Object.keys(result.codex).map(key => [key, now])) : latestObserved.codex,
      }
      setQuotas(latest)
      setObserved(latestObserved)
    }).catch(() => {}).finally(() => { if (active) setLoading(false) })
    refresh()
    const timer = window.setInterval(refresh, 5 * 60 * 1000)
    const unsubscribe = window.gitGraph.agent?.onEvent?.((_id, event: AgentEvent) => {
      if (event.type !== 'rateLimit') return
      const { info } = event
      const windows = { ...info.unifiedWindows }
      if (info.rateLimitType && typeof info.utilization === 'number') windows[info.rateLimitType] = { utilization: info.utilization, resetsAt: info.resetsAt }
      latest = { ...latest, claude: { ...latest.claude, ...Object.fromEntries(Object.entries(windows).filter(([, value]) => typeof value?.utilization === 'number')) } }
      latestObserved = { ...latestObserved, claude: { ...latestObserved.claude, ...Object.fromEntries(Object.entries(windows).filter(([, value]) => typeof value?.utilization === 'number').map(([key]) => [key, Date.now()])) } }
      setQuotas(latest)
      setObserved(latestObserved)
    })
    return () => { active = false; window.clearInterval(timer); unsubscribe?.() }
  }, [])
  const rows = [['five_hour', 'Cada 5 horas'], ['seven_day', 'Semanal']] as const
  const providers = [['claude', 'Claude'], ['codex', 'Codex']] as const
  const percent = (usage?: WindowUsage) => typeof usage?.utilization === 'number'
    ? Math.max(0, Math.min(100, Math.round(usage.utilization * 100))) : null
  return <section className="ai-quota" aria-label="Cuotas de IA">
    <button className="ai-quota-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span>Uso de IA</span>
      {expanded ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}
    </button>
    {!expanded ? <div className="ai-quota-summary">
      <div className="ai-quota-summary-head" aria-hidden="true"><span/><span>5 horas</span><span/></div>
      {providers.map(([provider, name]) => <div key={provider} className="ai-quota-summary-row">
        <span className="ai-quota-name"><ProviderIcon provider={provider}/>{name}</span>
        {(['five_hour', 'seven_day'] as const).map((key, index) => {
          const value = percent(quotas[provider][key])
          return <span className="ai-quota-metric" key={key} aria-label={`${name}, ${index === 0 ? '5 horas' : 'semanal'}: ${value === null ? (loading ? 'consultando' : 'no disponible') : `${value}% usado`}`}>
            <span>{value === null ? '—' : `${value}%`}</span>
            {key === 'five_hour' && <span className="ai-quota-meter" aria-hidden="true"><span style={{ width: `${value ?? 0}%` }}/></span>}
          </span>
        })}
      </div>)}
    </div> : <div className="ai-quota-details">
      {providers.map(([provider, name]) => <div key={provider} className="ai-quota-provider">
        <strong><ProviderIcon provider={provider}/>{name}</strong>
        {rows.some(([key]) => percent(quotas[provider][key]) !== null) ? rows.map(([key, label]) => {
          const usage = quotas[provider][key]
          const value = percent(usage)
          if (value === null) return null
          const reset = usage.resetsAt ? new Date(typeof usage.resetsAt === 'number' ? usage.resetsAt * 1000 : usage.resetsAt) : null
          return <div className="ai-quota-row" key={key}>
            <div><span>{label}</span><span>{value}% usado</span></div>
            <progress value={value} max={100} aria-label={`${name}, ${label}: ${value}% usado`}/>
            {reset && !Number.isNaN(reset.getTime()) && <small>Se renueva: {reset.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>}
          </div>
        }) : <small>{loading ? 'Consultando cuotas…' : 'Cuotas no disponibles. Comprueba la sesión y la conexión.'}</small>}
      </div>)}
      <div className="ai-quota-projection">
        <strong>Previsión al renovarse</strong>
        <small>Estimación según la media de uso del periodo actual.</small>
        {providers.map(([provider, name]) => <div className="ai-quota-projection-row" key={provider}>
          <span><ProviderIcon provider={provider}/>{name}</span>
          {rows.map(([key], index) => {
            const estimate = estimateUsage(quotas[provider][key], index === 0 ? 5 : 168, observed[provider][key])
            return <span key={key} title={estimate !== null && estimate > 100 ? 'El ritmo actual superaría el límite antes de la renovación' : undefined}>
              {index === 0 ? '5 h' : 'Sem.'} <b>{estimate === null ? '—' : estimate > 999 ? '>999%' : `${estimate}%`}</b>
            </span>
          })}
        </div>)}
        <small>Más del 100% indica que alcanzarías el límite antes de la renovación. El ritmo puede cambiar.</small>
      </div>
    </div>}
  </section>
}
