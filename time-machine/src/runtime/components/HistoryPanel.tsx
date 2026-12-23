/** @jsx jsx */
/**
 * Time Machine - History panel (off unless the builder turns it on).
 *
 * Reads what a layer held on two dates from the layer's own record of edits
 * (geodatabase archiving, the historicMoment of a query) and lists what was added,
 * removed and changed in between. It can also draw the layer as it was on the
 * first date. Only layers whose service says it can answer "as of a date" are
 * offered. The comparison itself is lib/history.ts (pure, unit tested).
 *
 * Esri guidance followed here: queries start from layer.createQuery() so the
 * layer's own filter is kept, every request and map move carries an AbortSignal,
 * a newer run cancels the one before it, closing the panel cancels what is left,
 * a cancelled request is never shown as an error, and the layer's own
 * historicMoment is put back exactly as it was found.
 */
import { React, jsx } from 'jimu-core'
import { Button, Select, Option, TextInput, Checkbox, Loading, LoadingType } from 'jimu-ui'
import { CalciteIcon } from 'calcite-components'
import {
  supportsHistory, ignoredFields, keyField, diffSnapshots, historyWindow, shortValue, keyWhere,
  HISTORY_MAX_RECORDS, HISTORY_PAGE, HISTORY_LIST_MAX, type HistoryDiff
} from '../lib/history'
import { isAbortError } from '../lib/mapComponent'

const { useState, useEffect, useRef, useMemo, useCallback } = React

interface Props {
  /** The active map view (jimuMapView.view). */
  view: any
  /** Slider date in milliseconds, used as the first date when the panel opens. */
  sliderMs: number
  t: (id: string, values?: Record<string, string>) => string
  locale?: string
  widgetId: string
  onAction?: (name: string) => void
  onError?: (err: any, where: string) => void
}

interface Result {
  layerId: string
  from: number
  to: number
  diff: HistoryDiff
  /** False when either date held more records than the widget reads. */
  complete: boolean
  /** Attribute rows by key, for labels and field values. */
  before: Map<string, any>
  after: Map<string, any>
}

const isoDay = (ms: number): string => { const d = new Date(ms); return isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : '' }
const parseDay = (s: string): number => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN }
const reduceMotion = (): boolean => { try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) } catch (e) { return false } }

/** Every record the layer held at a moment inside the extent, attributes only, in pages. */
async function snapshot (layer: any, momentMs: number, extent: any, signal: AbortSignal): Promise<{ rows: any[], complete: boolean }> {
  const rows: any[] = []
  let start = 0
  let complete = true
  for (;;) {
    const q = layer.createQuery()
    q.historicMoment = new Date(momentMs)
    q.outFields = ['*']
    q.returnGeometry = false
    if (extent) { q.geometry = extent; q.spatialRelationship = 'intersects' }
    q.orderByFields = [layer.objectIdField || 'OBJECTID']
    q.start = start
    q.num = HISTORY_PAGE
    const fs = await layer.queryFeatures(q, { signal })
    const got: any[] = fs?.features || []
    for (const f of got) rows.push(f.attributes || {})
    if (!fs?.exceededTransferLimit || got.length === 0) break
    start += got.length
    if (rows.length >= HISTORY_MAX_RECORDS) { complete = false; break }
  }
  return { rows, complete }
}

const HistoryPanel: React.FC<Props> = (props) => {
  const { view, t } = props
  const [open, setOpen] = useState(false)
  const [layerId, setLayerId] = useState('')
  const [fromText, setFromText] = useState(isoDay(props.sliderMs))
  const [toText, setToText] = useState(isoDay(Date.now()))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [tab, setTab] = useState<'added' | 'removed' | 'changed'>('changed')
  const [asOf, setAsOf] = useState(false)
  const [tick, setTick] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const zoomAbortRef = useRef<AbortController | null>(null)
  // The layer drawn "as of" a date, and the historicMoment it had before, so it is put back as found.
  const asOfRef = useRef<{ layer: any, prior: any } | null>(null)
  const mounted = useRef(true)

  // Layers that can answer "as of a date". Capabilities are known once a layer has loaded,
  // so the list is read again when layers are added and when a layer finishes loading.
  const layers = useMemo(() => {
    const out: any[] = []
    try { view?.map?.allLayers?.forEach((l: any) => { if (supportsHistory(l)) out.push(l) }) } catch (e) { /* map not ready */ }
    return out
  }, [view, tick, open])

  useEffect(() => {
    if (!open || !view?.map?.allLayers) return
    let alive = true
    const pending: any[] = []
    view.map.allLayers.forEach((l: any) => { if (l?.type === 'feature' && !l.loaded && typeof l.when === 'function') pending.push(l) })
    for (const l of pending) l.when(() => { if (alive) setTick(n => n + 1) }, () => { /* a layer that fails to load is simply not offered */ })
    const handle = view.map.allLayers.on?.('change', () => { if (alive) setTick(n => n + 1) })
    return () => { alive = false; try { handle?.remove() } catch (e) { /* gone */ } }
  }, [open, view])

  const layer = layers.find(l => l.id === layerId) || null
  useEffect(() => { if (open && !layer && layers.length > 0) setLayerId(layers[0].id) }, [open, layer, layers])

  const restoreAsOf = useCallback((): void => {
    const held = asOfRef.current
    if (!held) return
    try { held.layer.historicMoment = held.prior ?? null } catch (e) { /* layer removed */ }
    asOfRef.current = null
  }, [])

  // Closing the widget: stop what is running and put the layer back.
  useEffect(() => () => {
    mounted.current = false
    abortRef.current?.abort()
    zoomAbortRef.current?.abort()
    restoreAsOf()
  }, [restoreAsOf])

  // Draw the chosen layer as of the first date while the box is ticked.
  useEffect(() => {
    restoreAsOf()
    if (!open || !asOf || !layer) return
    const from = parseDay(fromText)
    if (!isFinite(from)) return
    asOfRef.current = { layer, prior: layer.historicMoment }
    try { layer.historicMoment = new Date(from + 86400000 - 1) } catch (e) { asOfRef.current = null }
  }, [open, asOf, layer, fromText, restoreAsOf])

  const dateFields = useMemo(() => {
    const s = new Set<string>()
    for (const f of (layer?.fields || [])) if (f?.type === 'date' || f?.type === 'timestamp-offset') s.add(String(f.name).toLowerCase())
    return s
  }, [layer])
  const aliasOf = useCallback((name: string): string => {
    const f = (layer?.fields || []).find((x: any) => String(x.name).toLowerCase() === name.toLowerCase())
    return f?.alias || name
  }, [layer])
  const show = useCallback((name: string, v: any): string => {
    if (v !== null && v !== undefined && v !== '' && dateFields.has(name.toLowerCase()) && isFinite(Number(v))) {
      try { return new Date(Number(v)).toLocaleDateString(props.locale) } catch (e) { /* fall through */ }
    }
    return shortValue(v)
  }, [dateFields, props.locale])

  const run = async (): Promise<void> => {
    if (!layer) return
    const win = historyWindow(parseDay(fromText), parseDay(toText), Date.now())
    if (!win) { setMessage(t('historyBadDates')); return }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true); setMessage(''); setResult(null)
    props.onAction?.('history-compare')
    try {
      const extent = view?.extent || null
      const [a, b] = await Promise.all([
        snapshot(layer, win.from, extent, controller.signal),
        snapshot(layer, win.to, extent, controller.signal)
      ])
      if (controller.signal.aborted || !mounted.current) return
      const key = keyField(layer)
      const g = layer.geometryFieldsInfo || {}
      const diff = diffSnapshots(a.rows, b.rows, key, ignoredFields(layer), [g.shapeLengthFieldName, g.shapeAreaFieldName, 'Shape__Length', 'Shape__Area'])
      const byKey = (rows: any[]): Map<string, any> => {
        const m = new Map<string, any>()
        for (const r of rows) {
          const k = Object.keys(r).find(n => n.toLowerCase() === key.toLowerCase())
          if (k !== undefined && r[k] !== null && r[k] !== undefined) m.set(String(r[k]).toLowerCase(), r)
        }
        return m
      }
      setResult({ layerId: layer.id, from: win.from, to: win.to, diff, complete: a.complete && b.complete, before: byKey(a.rows), after: byKey(b.rows) })
      setTab(diff.changed.length ? 'changed' : diff.added.length ? 'added' : 'removed')
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return
      props.onError?.(err, 'history')
      if (mounted.current) setMessage(t('historyFailed'))
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (mounted.current && !controller.signal.aborted) setBusy(false)
    }
  }

  /** Label for a row: the layer's display field when it has a value, else the key. */
  const labelOf = (k: string): string => {
    const r = result?.after.get(k) || result?.before.get(k)
    const df = String(layer?.displayField || '')
    if (r && df) {
      const n = Object.keys(r).find(x => x.toLowerCase() === df.toLowerCase())
      if (n && r[n] !== null && r[n] !== undefined && String(r[n]).trim() !== '') return String(r[n])
    }
    return k
  }

  /** Zoom to one feature as it was at the right moment (the first date for a removed one). */
  const zoomTo = async (k: string, removed: boolean): Promise<void> => {
    if (!layer || !result || !view) return
    zoomAbortRef.current?.abort()
    const controller = new AbortController()
    zoomAbortRef.current = controller
    try {
      const key = keyField(layer)
      const kf = (layer.fields || []).find((f: any) => String(f.name).toLowerCase() === key.toLowerCase())
      const numeric = !!kf && ['oid', 'integer', 'small-integer', 'big-integer', 'double', 'single'].includes(kf.type)
      const q = layer.createQuery()
      const extra = keyWhere(key, k, numeric)
      q.where = q.where && q.where !== '1=1' ? `(${q.where}) AND (${extra})` : extra
      q.historicMoment = new Date(removed ? result.from : result.to)
      q.returnGeometry = true
      q.outFields = [layer.objectIdField || 'OBJECTID']
      q.num = 1
      const fs = await layer.queryFeatures(q, { signal: controller.signal })
      const geom = fs?.features?.[0]?.geometry
      if (controller.signal.aborted) return
      if (!geom) { setMessage(t('historyNoShape')); return }
      await view.goTo(geom.type === 'point' ? { target: geom, scale: Math.min(view.scale || 5000, 5000) } : geom, { animate: !reduceMotion(), signal: controller.signal })
    } catch (err) {
      if (!isAbortError(err) && !controller.signal.aborted) props.onError?.(err, 'history-zoom')
    }
  }

  const fmtDay = (ms: number): string => { try { return new Date(ms).toLocaleDateString(props.locale, { timeZone: 'UTC' }) } catch (e) { return isoDay(ms) } }
  const d = result?.diff
  const keys: string[] = !d ? [] : tab === 'added' ? d.added : tab === 'removed' ? d.removed : d.changed.map(c => c.key)
  const listed = keys.slice(0, HISTORY_LIST_MAX)
  const id = props.widgetId

  return (
    <div className='tm-section'>
      <button type='button' className='tm-sechead' aria-expanded={open} aria-controls={`${id}-history`} onClick={() => { setOpen(o => !o) }}>
        <CalciteIcon icon={open ? 'chevron-down' : 'chevron-right'} scale='s' />
        <span style={{ flex: 1 }}>{t('historyTitle')}</span>
      </button>
      {open && (
        <section id={`${id}-history`} aria-label={t('historyTitle')}>
          <div className='tm-dim' style={{ margin: '0 0 6px 0' }}>{t('historyIntro')}</div>
          {layers.length === 0 && <div className='tm-dim' role='status'>{t('historyNoLayers')}</div>}
          {layers.length > 0 && (
            <div>
              <label className='tm-dim' htmlFor={`${id}-history-layer`}>{t('historyLayer')}</label>
              <Select id={`${id}-history-layer`} size='sm' value={layerId} aria-label={t('historyLayer')}
                onChange={(e: any) => { setLayerId(e.target.value); setResult(null); setMessage('') }}>
                {layers.map(l => <Option key={l.id} value={l.id}>{l.title || l.id}</Option>)}
              </Select>
              <div className='tm-row' style={{ margin: '6px 0', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 120px', minWidth: 0 }}>
                  <label className='tm-dim' htmlFor={`${id}-history-from`}>{t('historyFrom')}</label>
                  <TextInput id={`${id}-history-from`} size='sm' type='date' value={fromText} max={isoDay(Date.now())} aria-label={t('historyFrom')}
                    onChange={(e: any) => { setFromText(e.target.value) }} />
                </div>
                <div style={{ flex: '1 1 120px', minWidth: 0 }}>
                  <label className='tm-dim' htmlFor={`${id}-history-to`}>{t('historyTo')}</label>
                  <TextInput id={`${id}-history-to`} size='sm' type='date' value={toText} max={isoDay(Date.now())} aria-label={t('historyTo')}
                    onChange={(e: any) => { setToText(e.target.value) }} />
                </div>
              </div>
              <div className='tm-row' style={{ gap: 6, flexWrap: 'wrap' }}>
                <Button size='sm' type='primary' disabled={busy || !layer} onClick={() => { void run() }}>{t('historyFind')}</Button>
                <Button size='sm' type='tertiary' onClick={() => { setFromText(isoDay(props.sliderMs)) }}>{t('historyUseSlider')}</Button>
              </div>
              <label className='tm-row' style={{ margin: '6px 0 0 0', gap: 6 }}>
                <Checkbox checked={asOf} aria-label={t('historyAsOf')} onChange={(e: any) => { setAsOf(e.target.checked); props.onAction?.('history-as-of') }} />
                <span>{t('historyAsOf')}</span>
              </label>
            </div>
          )}

          <div role='status' aria-live='polite' style={{ marginTop: 6 }}>
            {busy && <div><Loading type={LoadingType.Secondary} /><span className='tm-dim'>{t('historyWorking')}</span></div>}
            {message && <div className='tm-dim'>{message}</div>}
            {d && (
              <div>
                <div>{t('historySummary', { from: fmtDay(result.from), to: fmtDay(result.to), added: String(d.added.length), removed: String(d.removed.length), changed: String(d.changed.length), same: String(d.unchanged) })}</div>
                <div className='tm-dim'>{t('historyScope')}{!result.complete ? ' ' + t('historyIncomplete', { n: String(HISTORY_MAX_RECORDS) }) : ''}</div>
              </div>
            )}
          </div>

          {d && (d.added.length + d.removed.length + d.changed.length) > 0 && (
            <div>
              <div className='tm-modes' role='group' aria-label={t('historyShow')} style={{ margin: '6px 0' }}>
                {(['changed', 'added', 'removed'] as const).map(x => (
                  <button key={x} type='button' className='tm-chip' aria-pressed={tab === x} onClick={() => { setTab(x) }}>
                    {t(x === 'changed' ? 'historyChanged' : x === 'added' ? 'historyAdded' : 'historyRemoved', { n: String(x === 'changed' ? d.changed.length : x === 'added' ? d.added.length : d.removed.length) })}
                  </button>
                ))}
              </div>
              {keys.length === 0 && <div className='tm-dim'>{t('historyNoneInList')}</div>}
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 260, overflow: 'auto' }}>
                {listed.map(k => {
                  const change = tab === 'changed' ? d.changed.find(c => c.key === k) : null
                  return (
                    <li key={k} style={{ padding: '4px 0', borderBottom: '1px solid var(--sys-color-divider-tertiary, rgba(128,128,128,0.3))' }}>
                      <button type='button' className='tm-chip' title={t('historyZoom')} aria-label={t('historyZoomTo', { name: labelOf(k) })}
                        onClick={() => { void zoomTo(k, tab === 'removed') }}>
                        {labelOf(k)}
                      </button>
                      {change && change.shapeChanged && <div className='tm-dim'>{t('historyShapeChanged')}</div>}
                      {change && change.fields.map(f => (
                        <div key={f.name} className='tm-dim' style={{ overflowWrap: 'anywhere' }}>
                          {t('historyFieldChange', { field: aliasOf(f.name), before: show(f.name, f.before), after: show(f.name, f.after) })}
                        </div>
                      ))}
                    </li>
                  )
                })}
              </ul>
              {keys.length > listed.length && <div className='tm-dim'>{t('historyMore', { n: String(keys.length - listed.length) })}</div>}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export default HistoryPanel
