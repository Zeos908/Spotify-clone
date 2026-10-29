import { FolderOpen, Upload } from 'lucide-react'
import { useEffect, useRef, type ChangeEvent } from 'react'
import { ActionBar } from '../components/ActionBar'
import { PageBody, PageHeader } from '../components/PageHeader'
import { TrackList } from '../components/TrackList'
import { removeItem } from '../components/trackMenu'
import { formatTotal, plural } from '../lib/format'
import { AUDIO_ACCEPT } from '../lib/localFiles'
import { LOCAL_CONTEXT } from '../lib/playContext'
import { useLocal } from '../store/local'

const COLOR = '#1f6f5c'

export function LocalFiles() {
  const items = useLocal((s) => s.items)
  const ready = useLocal((s) => s.ready)
  const importing = useLocal((s) => s.importing)
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void useLocal.getState().init()
  }, [])

  const tracks = items.map((i) => i.track)
  const total = tracks.reduce((s, t) => s + t.duration, 0)
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (list.length) void useLocal.getState().add(list)
  }

  const pickers = (
    <div className="local-actions">
      <button className="pill-button outline" onClick={() => files.current?.click()} disabled={!!importing}>
        <Upload size={16} /> Add files
      </button>
      <button className="pill-button outline" onClick={() => folder.current?.click()} disabled={!!importing}>
        <FolderOpen size={16} /> Add folder
      </button>
      <input ref={files} type="file" accept={AUDIO_ACCEPT} multiple hidden onChange={onPick} />
      <input
        ref={folder}
        type="file"
        multiple
        hidden
        onChange={onPick}
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      />
      {importing && (
        <span className="muted">
          Importing {importing.done}/{importing.total}…
        </span>
      )}
    </div>
  )

  return (
    <div className="page page--flush">
      <PageHeader
        kind="Playlist"
        title="Local Files"
        color={COLOR}
        art={<div className="cover local-cover local-cover--big">♪</div>}
        description="Songs stored on this device. They play in full, offline, and never leave your browser."
        meta={tracks.length > 0 && <span>{plural(tracks.length, 'song')}, <span className="muted">{formatTotal(total)}</span></span>}
      />
      <PageBody color={COLOR}>
        {tracks.length > 0 ? (
          <>
            <ActionBar ctx={LOCAL_CONTEXT} tracks={tracks}>
              {pickers}
            </ActionBar>
            <TrackList
              tracks={tracks}
              context={LOCAL_CONTEXT}
              extraMenu={(t) => [removeItem('Delete from Local Files', () => void useLocal.getState().remove(t.id))]}
            />
          </>
        ) : ready ? (
          <div className="dropzone">
            <Upload size={40} />
            <h2>Add your own music</h2>
            <p>Drop MP3, M4A, FLAC, OGG or WAV files anywhere on this window, or pick them below. Tags and cover art are read automatically.</p>
            {pickers}
          </div>
        ) : (
          <div className="spinner" />
        )}
      </PageBody>
    </div>
  )
}
