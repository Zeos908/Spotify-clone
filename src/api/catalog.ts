/**
 * Hand-picked J-pop content from Deezer's Japan and soundtrack editors.
 * IDs were looked up through the Deezer API; anything that disappears from
 * Deezer is skipped at load time.
 */

export interface Shelf {
  title: string
  playlists: number[]
}

export const HOME_SHELVES: Shelf[] = [
  {
    title: 'J-pop charts',
    playlists: [6049895724, 9016959882, 6050091524, 3884441062, 6055749804, 10796660582],
  },
  {
    title: 'Anime hits',
    playlists: [5206929684, 9016993522, 11269504004, 11225268324, 11225266244, 11249440584],
  },
  {
    title: 'Japan through the decades',
    playlists: [3881057902, 5206933664, 3884384422, 3884381442, 11225265584],
  },
  {
    title: 'Chill & focus',
    playlists: [3884439882, 10586960562, 8317937782, 3881046582, 5206943524, 3884249382],
  },
]

/** "Top J-Pop" by Deezer Japan Editor, used for the trending track list. */
export const TRENDING_PLAYLIST = 6049895724

export const FEATURED_ARTISTS: number[] = [
  108153772, // YOASOBI
  121146382, // Ado
  5289039, // Kenshi Yonezu
  8152202, // Mrs. GREEN APPLE
  12944623, // King Gnu
  7579730, // Official HIGE DANdism
  78505502, // Vaundy
  11446160, // LiSA
  8623006, // Aimer
  78489662, // Fujii Kaze
  13046819, // Creepy Nuts
  211087, // RADWIMPS
  69128312, // Eve
  67898492, // Yorushika
  52778562, // ZUTOMAYO
  211217, // Hikaru Utada
]

export interface BrowseTile {
  title: string
  color: string
  /** Either a Deezer playlist to open or a search to run. */
  playlist?: number
  search?: string
}

export const BROWSE_TILES: BrowseTile[] = [
  { title: 'J-Pop', color: '#e13300', playlist: 6049895724 },
  { title: 'Anime', color: '#8d67ab', playlist: 5206929684 },
  { title: 'J-Rock', color: '#1e3264', playlist: 6055749804 },
  { title: 'City Pop', color: '#e8115b', playlist: 3884384422 },
  { title: 'New releases', color: '#608108', playlist: 6050091524 },
  { title: 'Vocaloid', color: '#148a08', search: 'vocaloid' },
  { title: 'Japanese hip hop', color: '#bc5900', playlist: 3884286762 },
  { title: 'Studio Ghibli', color: '#477d95', playlist: 6595233144 },
  { title: 'Lofi Japan', color: '#503750', playlist: 3884439882 },
  { title: 'Idol', color: '#d84000', search: 'japanese idol' },
  { title: "'80s Japan", color: '#af2896', playlist: 5206933664 },
  { title: 'Anime chill', color: '#27856a', playlist: 10586960562 },
  { title: 'Japanese jazz', color: '#777777', playlist: 3884249382 },
  { title: 'Video game', color: '#0d73ec', playlist: 5206913924 },
  { title: 'Onsen', color: '#2d46b9', playlist: 5206919424 },
  { title: 'Cherry blossom', color: '#f037a5', playlist: 3884437122 },
]
