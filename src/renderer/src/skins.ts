import type { SkinId } from '../../shared/types'

export type SkinDefinition = {
  id: SkinId
  name: string
  accent: string
}

export const SKINS: SkinDefinition[] = [
  {
    id: 'myth-purple',
    name: '炫紫神话',
    accent: '#a985ff'
  },
  {
    id: 'xp-silver',
    name: 'XP 银翼',
    accent: '#3775d6'
  },
  {
    id: 'wood-ttplayer',
    name: '木纹经典',
    accent: '#e7ad58'
  }
]
