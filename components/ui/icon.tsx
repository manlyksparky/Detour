import type { SVGProps } from 'react'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowLeft02Icon,
  ArrowRight01Icon,
  BankIcon,
  Building03Icon,
  Cancel01Icon,
  Compass01Icon,
  DiceIcon,
  FavouriteIcon,
  FireIcon,
  Flag02Icon,
  Globe02Icon,
  Gps01Icon,
  Link01Icon,
  LinkSquare02Icon,
  Loading03Icon,
  Location01Icon,
  MapsIcon,
  MaskTheater01Icon,
  MinusSignIcon,
  Navigation03Icon,
  PlayIcon,
  PlusSignIcon,
  RotateClockwiseIcon,
  Route01Icon,
  Search01Icon,
  StopIcon,
  Telescope01Icon,
  Tick02Icon,
  Tree02Icon,
  WalkingIcon,
} from '@hugeicons/core-free-icons'

/**
 * Detour's icons: Hugeicons, drawn to DESIGN.md's rule of a 1.2px stroke on a
 * 16px base. Every icon in the interface comes from this file, so the rule
 * lives in one place; a component names what the icon means (`Close`,
 * `Stop`), not which drawing it is.
 */

export const ICON_SIZE = 16
export const ICON_STROKE = 1.2

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref' | 'strokeWidth'> {
  size?: number
  /** Solid instead of outlined, for a state that is on (a saved place) */
  filled?: boolean
}

function icon(drawing: IconSvgElement, name: string) {
  function Icon({ size = ICON_SIZE, filled = false, ...props }: IconProps) {
    return (
      <HugeiconsIcon
        icon={drawing}
        size={size}
        // the stroke stays 1.2px on screen whatever size the icon is drawn at
        strokeWidth={ICON_STROKE}
        absoluteStrokeWidth
        aria-hidden="true"
        {...(filled ? { fill: 'currentColor' } : {})}
        {...props}
      />
    )
  }
  Icon.displayName = `${name}Icon`
  return Icon
}

export const Alert = icon(AlertCircleIcon, 'Alert')
export const ArrowLeft = icon(ArrowLeft02Icon, 'ArrowLeft')
export const Buildings = icon(Building03Icon, 'Buildings')
export const Check = icon(Tick02Icon, 'Check')
export const ChevronDown = icon(ArrowDown01Icon, 'ChevronDown')
export const ChevronRight = icon(ArrowRight01Icon, 'ChevronRight')
export const Close = icon(Cancel01Icon, 'Close')
export const Compass = icon(Compass01Icon, 'Compass')
export const Dice = icon(DiceIcon, 'Dice')
export const ExternalLink = icon(LinkSquare02Icon, 'ExternalLink')
export const Flag = icon(Flag02Icon, 'Flag')
export const Flame = icon(FireIcon, 'Flame')
export const Globe = icon(Globe02Icon, 'Globe')
export const Heart = icon(FavouriteIcon, 'Heart')
export const Landmark = icon(BankIcon, 'Landmark')
export const Link = icon(Link01Icon, 'Link')
export const Locate = icon(Gps01Icon, 'Locate')
export const MapIcon = icon(MapsIcon, 'Map')
export const MapPin = icon(Location01Icon, 'MapPin')
export const Minus = icon(MinusSignIcon, 'Minus')
export const Navigation = icon(Navigation03Icon, 'Navigation')
export const Play = icon(PlayIcon, 'Play')
export const Plus = icon(PlusSignIcon, 'Plus')
export const Retry = icon(RotateClockwiseIcon, 'Retry')
export const Route = icon(Route01Icon, 'Route')
export const Search = icon(Search01Icon, 'Search')
export const Spinner = icon(Loading03Icon, 'Spinner')
export const Stop = icon(StopIcon, 'Stop')
export const Telescope = icon(Telescope01Icon, 'Telescope')
export const Theatre = icon(MaskTheater01Icon, 'Theatre')
export const Trees = icon(Tree02Icon, 'Trees')
export const Walking = icon(WalkingIcon, 'Walking')
