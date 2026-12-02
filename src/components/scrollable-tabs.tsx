import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export function ScrollableTabs({ children, label, tabListLabel, scrollLabel, activeKey }: {
  children: ReactNode
  label?: string
  tabListLabel?: string
  scrollLabel: string
  activeKey: string
}) {
  const strip = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [scrollbar, setScrollbar] = useState<{ position: number; range: number; width: number } | null>(null)
  const [wheelScrolling, setWheelScrolling] = useState(false)
  const hasOverflow = scrollbar !== null

  useEffect(() => {
    const bar = strip.current!, list = viewport.current!, items = track.current!
    let hideScrollbar: number | undefined
    const update = () => {
      const { clientWidth, scrollWidth, scrollLeft } = list
      const range = scrollWidth - clientWidth
      if (items.scrollWidth <= bar.clientWidth + 1 || range <= 1) {
        setScrollbar(null)
        return
      }
      const width = Math.min(clientWidth, Math.max(12, clientWidth * clientWidth / scrollWidth))
      const position = Math.max(0, Math.min(scrollLeft, range))
      setScrollbar(previous => previous?.position === position && previous.range === range && previous.width === width
        ? previous : { position, range, width })
    }
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX
      if (event.ctrlKey || !delta || list.scrollWidth <= list.clientWidth) return
      event.preventDefault()
      list.scrollLeft += delta
      setWheelScrolling(true)
      window.clearTimeout(hideScrollbar)
      hideScrollbar = window.setTimeout(() => setWheelScrolling(false), 180)
      update()
    }
    update()
    list.addEventListener('scroll', update)
    bar.addEventListener('wheel', onWheel, { passive: false })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(bar)
    observer?.observe(list)
    observer?.observe(items)
    return () => {
      window.clearTimeout(hideScrollbar)
      observer?.disconnect()
      list.removeEventListener('scroll', update)
      bar.removeEventListener('wheel', onWheel)
    }
  }, [])

  useLayoutEffect(() => {
    track.current?.querySelector('[data-active="true"], [aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeKey, hasOverflow])

  function scrollTabs(direction: number) {
    const list = viewport.current
    if (list) list.scrollBy({ left: direction * Math.max(100, list.clientWidth * .6), behavior: 'smooth' })
  }

  return <div className="scrollable-tabs" ref={strip} role={label ? "group" : undefined} aria-label={label}>
    <div className="tab-scroll-area" data-wheel-scrolling={wheelScrolling} onPointerLeave={() => setWheelScrolling(false)}>
      <div className="tab-scroll-viewport" ref={viewport}>
        <div className="tab-scroll-track" ref={track} role={tabListLabel ? 'tablist' : undefined} aria-label={tabListLabel}>
          {children}
        </div>
      </div>
      {scrollbar && <input type="range" className="tab-scrollbar" aria-label={scrollLabel}
        min={0} max={scrollbar.range} value={scrollbar.position} step="any"
        style={{ '--scroll-thumb-width': `${scrollbar.width}px` } as CSSProperties}
        onChange={event => {
          const list = viewport.current!
          list.scrollLeft = event.currentTarget.valueAsNumber
          setScrollbar({ ...scrollbar, position: list.scrollLeft })
        }}/>}
    </div>
    {scrollbar && <div className="tab-scroll-buttons">
      <button type="button" className="tabs-scroll" aria-label={`${scrollLabel} a la izquierda`} disabled={scrollbar.position <= 1} onClick={() => scrollTabs(-1)}><ChevronLeft size={14}/></button>
      <button type="button" className="tabs-scroll" aria-label={`${scrollLabel} a la derecha`} disabled={scrollbar.position >= scrollbar.range - 1} onClick={() => scrollTabs(1)}><ChevronRight size={14}/></button>
    </div>}
  </div>
}
