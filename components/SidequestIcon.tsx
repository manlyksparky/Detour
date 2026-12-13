import { Flame, Landmark, Theatre, Trees, type IconProps } from '@/components/ui/icon'
import type { SidequestIcon as IconKey } from '@/types'

const ICONS = { flame: Flame, landmark: Landmark, drama: Theatre, trees: Trees } as const

export default function SidequestIcon({ icon, ...props }: { icon: IconKey } & IconProps) {
  const Icon = ICONS[icon]
  return <Icon {...props} />
}
