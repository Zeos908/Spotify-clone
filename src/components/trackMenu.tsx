import { Disc3, Heart, ListEnd, ListPlus, Plus, Trash, User, ListMusic } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'
import { useLibrary } from '../store/library'
import type { MenuItem } from '../store/menu'
import { usePlayer } from '../store/player'
import { toast } from '../store/toast'
import type { Track } from '../types'

/** "Add to playlist" submenu, shared by track rows and the player bar. */
export function addToPlaylistItems(tracks: Track[], navigate?: NavigateFunction): MenuItem[] {
  const lib = useLibrary.getState()
  return [
    {
      label: 'New playlist',
      icon: <Plus size={16} />,
      onSelect: () => {
        const id = lib.createPlaylist(undefined, tracks)
        toast('Added to new playlist')
        navigate?.(`/my-playlist/${id}`)
      },
    },
    ...lib.playlists.map((p) => ({
      label: p.name,
      icon: <ListMusic size={16} />,
      onSelect: () => {
        const added = useLibrary.getState().addToPlaylist(p.id, tracks)
        toast(added ? `Added to ${p.name}` : `Already in ${p.name}`)
      },
    })),
  ]
}

export function trackMenuItems(
  track: Track,
  navigate: NavigateFunction,
  extra: MenuItem[] = [],
): MenuItem[] {
  const liked = useLibrary.getState().liked.some((t) => t.id === track.id)
  const items: MenuItem[] = [
    { label: 'Add to queue', icon: <ListEnd size={16} />, onSelect: () => usePlayer.getState().addToQueue([track]) },
    { label: 'Play next', icon: <ListPlus size={16} />, onSelect: () => usePlayer.getState().playNext([track]) },
    { label: 'Add to playlist', icon: <Plus size={16} />, submenu: addToPlaylistItems([track], navigate) },
    {
      label: liked ? 'Remove from Liked Songs' : 'Save to Liked Songs',
      icon: <Heart size={16} fill={liked ? 'currentColor' : 'none'} />,
      onSelect: () => {
        useLibrary.getState().toggleLike(track)
        toast(liked ? 'Removed from Liked Songs' : 'Added to Liked Songs')
      },
    },
  ]
  if (track.artistId)
    items.push({ label: 'Go to artist', icon: <User size={16} />, onSelect: () => navigate(`/artist/${track.artistId}`) })
  if (track.albumId)
    items.push({ label: 'Go to album', icon: <Disc3 size={16} />, onSelect: () => navigate(`/album/${track.albumId}`) })
  return [...items, ...extra]
}

export const removeItem = (label: string, onSelect: () => void): MenuItem => ({
  label,
  icon: <Trash size={16} />,
  danger: true,
  onSelect,
})
