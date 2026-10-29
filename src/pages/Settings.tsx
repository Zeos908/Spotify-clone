import { Eye, EyeOff, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cacheSize, clearMatchCache, testApiKey, YouTubeError } from '../api/youtube'
import { useLocal } from '../store/local'
import { effectiveYoutubeKey, fullSongsEnabled, hasEnvKey, useSettings } from '../store/settings'
import { toast } from '../store/toast'

type TestState = { kind: 'idle' } | { kind: 'testing' } | { kind: 'ok' } | { kind: 'error'; message: string }

export function Settings() {
  const settings = useSettings()
  const [draft, setDraft] = useState(settings.youtubeKey)
  const [show, setShow] = useState(false)
  const [test, setTest] = useState<TestState>({ kind: 'idle' })
  const [matches, setMatches] = useState(cacheSize)
  const [storage, setStorage] = useState<string>('')
  const localCount = useLocal((s) => s.items.length)
  const enabled = fullSongsEnabled(settings)

  useEffect(() => {
    void useLocal.getState().init()
    navigator.storage
      ?.estimate?.()
      .then(({ usage = 0, quota = 0 }) => setStorage(`${(usage / 1e6).toFixed(1)} MB used of ${(quota / 1e9).toFixed(1)} GB available`))
      .catch(() => {})
  }, [])

  const save = async () => {
    const key = draft.trim()
    settings.setYoutubeKey(key)
    if (!key) {
      setTest({ kind: 'idle' })
      toast('API key removed')
      return
    }
    setTest({ kind: 'testing' })
    try {
      await testApiKey(key)
      setTest({ kind: 'ok' })
      toast('Key saved. Songs will now play in full.')
    } catch (e) {
      setTest({ kind: 'error', message: e instanceof YouTubeError ? e.message : 'Could not check the key' })
    }
  }

  return (
    <div className="page settings">
      <h1>Settings</h1>

      <section className="settings-section">
        <h2>Full-length songs</h2>
        <p className="muted">
          Music info comes from Deezer, which only allows 30-second previews. With a free YouTube Data API key the player
          finds each song on YouTube and plays the whole thing in the Now Playing panel. Without a key you'll hear previews.
        </p>

        <div className={`status-pill ${enabled ? 'is-on' : ''}`}>
          {enabled ? 'Full songs on (via YouTube)' : 'Previews only (30 seconds)'}
        </div>

        <label className="field">
          <span>YouTube Data API v3 key</span>
          <div className="key-input">
            <KeyRound size={16} />
            <input
              type={show ? 'text' : 'password'}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setTest({ kind: 'idle' })
              }}
              placeholder={hasEnvKey ? 'Using the key from VITE_YOUTUBE_API_KEY' : 'AIza…'}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="icon-button" type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide key' : 'Show key'}>
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>
        <div className="row">
          <button className="pill-button" onClick={save} disabled={test.kind === 'testing'}>
            {test.kind === 'testing' ? 'Checking…' : 'Save key'}
          </button>
          {test.kind === 'ok' && <span className="ok-text">Key works ✓</span>}
          {test.kind === 'error' && <span className="error-text">{test.message}</span>}
        </div>

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={settings.fullSongs}
            onChange={(e) => settings.setFullSongs(e.target.checked)}
            disabled={!effectiveYoutubeKey(settings)}
          />
          <span>Play full songs from YouTube when possible</span>
        </label>

        <details className="howto">
          <summary>How to get a free key (about 2 minutes)</summary>
          <ol>
            <li>
              Open the{' '}
              <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">
                YouTube Data API v3 page in Google Cloud Console
              </a>{' '}
              and sign in. Create a project if asked.
            </li>
            <li>Click <strong>Enable</strong>.</li>
            <li>
              Go to <strong>APIs &amp; Services → Credentials → Create credentials → API key</strong> and copy it.
            </li>
            <li>
              Recommended: edit the key, restrict it to <em>YouTube Data API v3</em> and to <em>Websites</em> with this site's
              address (for example <code>http://localhost:5173/*</code>).
            </li>
            <li>Paste it above and press Save.</li>
          </ol>
          <p className="muted">
            The free quota is 10,000 units a day. Finding a song costs about 101 units, so roughly 99 new songs a day. Each
            match is remembered, so replays are free.
          </p>
        </details>
      </section>

      <section className="settings-section">
        <h2>YouTube matches</h2>
        <p className="muted">{matches} songs matched and remembered on this device.</p>
        <button
          className="pill-button outline"
          disabled={!matches}
          onClick={() => {
            clearMatchCache()
            setMatches(0)
            toast('Cleared remembered matches')
          }}
        >
          Clear matches
        </button>
      </section>

      <section className="settings-section">
        <h2>Local files</h2>
        <p className="muted">
          {localCount} song{localCount === 1 ? '' : 's'} stored in this browser. {storage}
        </p>
      </section>

      <section className="settings-section">
        <h2>About</h2>
        <p className="muted">
          Oto is a personal music player modeled on Spotify. Catalog data and previews come from the{' '}
          <a href="https://developers.deezer.com/api" target="_blank" rel="noreferrer">Deezer API</a>; full songs play through
          the official YouTube embedded player. Not affiliated with Spotify, Deezer or YouTube.
        </p>
      </section>
    </div>
  )
}
