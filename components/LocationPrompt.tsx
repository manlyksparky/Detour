'use client'

import { Button } from '@/components/ui/button'
import { Locate } from '@/components/ui/icon'

interface LocationPromptProps {
  /** The browser has location switched off for this site, so asking again cannot bring up its dialog */
  blocked: boolean
  busy: boolean
  onAllow: () => void
  onDismiss: () => void
}

/**
 * Shown over the map on every visit where Detour cannot see where the visitor
 * is. It does not block the map: they can explore the default city instead.
 */
export default function LocationPrompt({ blocked, busy, onAllow, onDismiss }: LocationPromptProps) {
  return (
    <section
      aria-label="Your location"
      className="absolute left-1/2 top-[4.75rem] z-20 md:top-4 w-[min(26rem,calc(100%-2rem))] -translate-x-1/2 rounded-2xl border border-line bg-surface p-4 shadow-float"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
          <Locate size={16} />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-ink">See what is around you</h2>
          <p className="mt-1 text-sm text-ink-2" role={blocked ? 'status' : undefined}>
            {blocked
              ? 'Location is switched off for Detour in this browser. Allow it in the site settings next to the address bar, then try again.'
              : 'Detour starts the map where you are and finds the places near you. Until then it shows central London.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="md" isLoading={busy} onClick={onAllow}>
              {blocked ? 'Try again' : 'Use my location'}
            </Button>
            <Button size="md" variant="ghost" onClick={onDismiss}>
              Not now
            </Button>
          </div>
        </div>
      </div>
    </section>
  )
}
