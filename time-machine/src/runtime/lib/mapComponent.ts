/**
 * Map helpers that go through the Experience Builder map component
 * (<arcgis-map>, jimuMapView.mapComponent) first and fall back to the MapView
 * only when there is no component. Maps SDK 5.x deprecates view.openPopup(),
 * view.closePopup(), view.popup and view.ui (DefaultUI) in favor of the
 * component's openPopup(), closePopup() and slots.
 *
 * No Esri imports, so the helpers can be tested on their own (handoff Section 22).
 */

export type Corner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'

/** The map component behind a JimuMapView, or null on releases without one. */
export function mapComponentOf (jimuMapView: any): any {
  try { return (jimuMapView && jimuMapView.mapComponent) || null } catch (e) { return null }
}

/**
 * Puts an element in a corner of the map: in the map component's slot when there
 * is a component, in view.ui only when there is not. Returns a function that takes
 * it out again.
 */
export function addToMapCorner (jimuMapView: any, el: HTMLElement, position: Corner): () => void {
  const mc = mapComponentOf(jimuMapView)
  if (mc && typeof mc.appendChild === 'function') {
    el.setAttribute('slot', position)
    mc.appendChild(el)
    return () => { try { el.remove() } catch (e) { /* ignore */ } }
  }
  const view = jimuMapView && jimuMapView.view
  view.ui.add(el, position)
  return () => {
    try { view.ui.remove(el) } catch (e) { /* ignore */ }
    try { el.remove() } catch (e) { /* ignore */ }
  }
}

/**
 * Puts an element over the whole map, positioned by its own CSS: the map component's
 * default slot when there is a component, view.ui 'manual' only when there is not.
 * When the element is a map component (arcgis-swipe), its referenceElement is set to
 * the map component so it binds to that map.
 */
export function addToMapManual (jimuMapView: any, el: any): () => void {
  const mc = mapComponentOf(jimuMapView)
  if (mc && typeof mc.appendChild === 'function') {
    try { if (String(el.tagName || '').toLowerCase().indexOf('arcgis-') === 0) el.referenceElement = mc } catch (e) { /* ignore */ }
    mc.appendChild(el)
    return () => { try { el.remove() } catch (e) { /* ignore */ } }
  }
  const view = jimuMapView && jimuMapView.view
  view.ui.add(el, 'manual')
  return () => {
    try { view.ui.remove(el) } catch (e) { /* ignore */ }
    try { el.remove() } catch (e) { /* ignore */ }
  }
}

/** Opens the map popup through the component when there is one. Never throws. */
export async function openMapPopup (jimuMapView: any, options: any): Promise<void> {
  const mc = mapComponentOf(jimuMapView)
  try {
    if (mc && typeof mc.openPopup === 'function') { await mc.openPopup(options); return }
    const view = jimuMapView && jimuMapView.view
    if (view && typeof view.openPopup === 'function') await view.openPopup(options)
  } catch (e) { /* popup is best-effort */ }
}

/** Closes the map popup through the component when there is one. Never throws. */
export function closeMapPopup (jimuMapView: any): void {
  const mc = mapComponentOf(jimuMapView)
  try {
    if (mc && typeof mc.closePopup === 'function') { void Promise.resolve(mc.closePopup()).catch(() => undefined); return }
    const view = jimuMapView && jimuMapView.view
    if (view && typeof view.closePopup === 'function') view.closePopup()
  } catch (e) { /* ignore */ }
}

const CORNER_SLOTS = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-start', 'top-end', 'bottom-start', 'bottom-end']

/**
 * A clean stage for presenting: the map's own corner buttons leave, the attribution
 * stays. With a map component the slotted corner children (other than `keep`) are
 * hidden; without one, view.ui.components is narrowed to the attribution. Returns a
 * function that puts everything back exactly as it was.
 */
export function cleanStage (jimuMapView: any, keep: Element[] = []): () => void {
  const mc = mapComponentOf(jimuMapView)
  if (mc && mc.children) {
    const hidden: Array<{ el: HTMLElement, was: string }> = []
    for (const el of Array.from(mc.children as ArrayLike<HTMLElement>)) {
      const slot = el.getAttribute ? el.getAttribute('slot') : null
      if (!slot || CORNER_SLOTS.indexOf(slot) < 0 || keep.indexOf(el) >= 0) continue
      hidden.push({ el, was: el.style.visibility })
      el.style.visibility = 'hidden'
    }
    return () => { for (const h of hidden) { try { h.el.style.visibility = h.was } catch (e) { /* ignore */ } } }
  }
  const view = jimuMapView && jimuMapView.view
  let prev: any = null
  try { prev = view.ui.components; view.ui.components = ['attribution'] } catch (e) { prev = null }
  return () => { if (prev) { try { view.ui.components = prev } catch (e) { /* ignore */ } } }
}

// How many callers share each named entry, per highlights collection, so the last one out removes it.
const highlightUsers: WeakMap<object, Map<string, number>> = new WeakMap()

/**
 * Makes sure a named entry exists in view.highlights (Maps SDK 4.32+) and returns the
 * name to pass to layerView.highlight(target, { name }). Returns null on older views,
 * where the default highlight is used. Callers sharing a name are counted: remove()
 * takes the entry out only when the last of them lets go, and never removes an entry
 * someone else added.
 */
export function ensureHighlight (view: any, name: string, color: string): { name: string | null, remove: () => void } {
  const hl = view && view.highlights
  if (!hl || typeof hl.find !== 'function' || typeof hl.add !== 'function') return { name: null, remove: () => {} }
  let users = highlightUsers.get(hl)
  if (!users) { users = new Map(); highlightUsers.set(hl, users) }
  const have = hl.find((h: any) => h && h.name === name)
  if (have && !users.has(name)) return { name, remove: () => {} } // not ours: use it, never remove it
  if (!have) {
    try { hl.add({ name, color, haloOpacity: 0.9, fillOpacity: 0.3 }) } catch (e) { return { name: null, remove: () => {} } }
    users.set(name, 0)
  }
  users.set(name, (users.get(name) || 0) + 1)
  let done = false
  return {
    name,
    remove: () => {
      if (done) return
      done = true
      const left = (users!.get(name) || 1) - 1
      if (left > 0) { users!.set(name, left); return }
      users!.delete(name)
      try { const e = hl.find((h: any) => h && h.name === name); if (e) hl.remove(e) } catch (e) { /* ignore */ }
    }
  }
}

/** True for the error a cancelled request rejects with. */
export function isAbortError (e: any): boolean {
  return !!e && (e.name === 'AbortError' || e.message === 'AbortError')
}
