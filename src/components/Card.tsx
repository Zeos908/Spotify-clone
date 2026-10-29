import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { contextPath, playContext } from '../lib/playContext'
import { useContextPlaying } from '../store/player'
import type { RecentContext } from '../types'
import { PlayButton } from './buttons'
import { Cover } from './Cover'

export function Card({ ctx, round, description }: { ctx: RecentContext; round?: boolean; description?: string }) {
  const playing = useContextPlaying(ctx.kind, ctx.id)
  return (
    <Link to={contextPath(ctx)} className="card">
      <div className="card-art">
        {ctx.kind === 'liked' ? (
          <div className={`cover liked-cover ${round ? 'cover--round' : ''}`}>♥</div>
        ) : (
          <Cover src={ctx.cover} round={round} alt="" />
        )}
        <PlayButton
          className={`card-play ${playing ? 'is-visible' : ''}`}
          size={48}
          playing={playing}
          label={playing ? `Pause ${ctx.title}` : `Play ${ctx.title}`}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            void playContext(ctx)
          }}
        />
      </div>
      <div className="card-title" title={ctx.title}>
        {ctx.title}
      </div>
      <div className="card-sub">{description ?? ctx.subtitle}</div>
    </Link>
  )
}

/** A titled, horizontally scrolling row of cards. */
export function Shelf({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const scroll = (dir: number) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2>{to ? <Link to={to}>{title}</Link> : title}</h2>
        <div className="shelf-nav">
          <button className="icon-button" aria-label="Scroll left" onClick={() => scroll(-1)}>
            <ChevronLeft size={18} />
          </button>
          <button className="icon-button" aria-label="Scroll right" onClick={() => scroll(1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="shelf-row" ref={row}>
        {children}
      </div>
    </section>
  )
}

export function ShelfSkeleton({ title, round }: { title: string; round?: boolean }) {
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2>{title}</h2>
      </div>
      <div className="shelf-row">
        {Array.from({ length: 6 }, (_, i) => (
          <div className="card card--skeleton" key={i}>
            <div className={`card-art skeleton ${round ? 'cover--round' : ''}`} />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line short" />
          </div>
        ))}
      </div>
    </section>
  )
}
