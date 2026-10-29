import type { ReactNode } from 'react'
import { useDominantColor } from '../lib/hooks'
import { Cover } from './Cover'

interface Props {
  kind: string
  title: string
  image?: string
  round?: boolean
  /** Rendered instead of the image (e.g. the Liked Songs heart). */
  art?: ReactNode
  color?: string
  description?: ReactNode
  meta?: ReactNode
  onTitleClick?: () => void
}

/** The big gradient header at the top of album / artist / playlist pages. */
export function PageHeader({ kind, title, image, round, art, color, description, meta, onTitleClick }: Props) {
  const sampled = useDominantColor(color ? undefined : image)
  const bg = color ?? sampled
  const size = title.length > 40 ? 'is-long' : title.length > 18 ? 'is-medium' : ''
  return (
    <header className="page-header" style={{ ['--header-color' as string]: bg }}>
      <div className="page-header-art">{art ?? <Cover src={image} round={round} alt="" />}</div>
      <div className="page-header-text">
        <span className="page-kind">{kind}</span>
        <h1 className={`page-title ${size} ${onTitleClick ? 'is-editable' : ''}`} onClick={onTitleClick}>
          {title}
        </h1>
        {description && <div className="page-description">{description}</div>}
        {meta && <div className="page-meta">{meta}</div>}
      </div>
    </header>
  )
}

/** Wraps the page body that continues the header gradient. */
export function PageBody({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <div className="page-body" style={color ? { ['--header-color' as string]: color } : undefined}>
      {children}
    </div>
  )
}

export function LoadingPage() {
  return (
    <div className="page-loading" aria-busy>
      <div className="spinner" />
    </div>
  )
}

export function ErrorPage({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="page-error">
      <h2>Something went wrong</h2>
      <p>{message ?? "Couldn't load this page. Check your connection and try again."}</p>
      {onRetry && (
        <button className="pill-button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}
