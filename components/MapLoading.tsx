import { Spinner } from '@/components/ui/icon'

/**
 * Stands in the map's place until there is a map to look at: while its code is on the
 * way, and then until the first tile lands. On a slow connection that can be most of a
 * minute, which an empty panel does not explain.
 */
export default function MapLoading() {
  return (
    <div role="status" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-2 text-xs font-medium text-ink-2 shadow-raised">
        <Spinner size={14} className="animate-spin motion-reduce:animate-none" />
        Loading map…
      </span>
    </div>
  )
}
