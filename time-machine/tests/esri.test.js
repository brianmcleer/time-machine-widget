// Run: node tests/transpile.js && node --test tests/
// Esri check (EB 1.22, Maps SDK 5.2): map component first, named highlights, cancellable queries,
// chapter popups keep the layer's own filter. Plain objects stand in for the SDK and the DOM.
const test = require('node:test')
const assert = require('node:assert/strict')
const mc = require('./build/runtime/lib/mapComponent.js')
const eng = require('./build/runtime/lib/layerEngine.js')
const dc = require('./build/runtime/lib/dateCache.js')
const st = require('./build/runtime/lib/story.js')

const el = (tag = 'div') => {
  const attrs = {}
  const e = { tagName: tag.toUpperCase(), style: {}, removed: false, setAttribute: (k, v) => { attrs[k] = v }, getAttribute: (k) => (k in attrs ? attrs[k] : null), remove: () => { e.removed = true } }
  return e
}
const mapComp = () => {
  const m = { children: [], appendChild: (c) => { m.children.push(c) } }
  return m
}
const uiView = () => {
  const ui = { added: [], removed: [], components: ['zoom', 'compass', 'attribution'], add: (e, p) => { ui.added.push([e, p]) }, remove: (e) => { ui.removed.push(e) } }
  return { ui }
}
const abortErr = () => { const e = new Error('AbortError'); e.name = 'AbortError'; return e }

test('addToMapCorner: slot on the map component; view.ui only without one', () => {
  const m = mapComp(); const view = uiView(); const e = el()
  const off = mc.addToMapCorner({ mapComponent: m, view }, e, 'top-right')
  assert.equal(e.getAttribute('slot'), 'top-right'); assert.equal(m.children[0], e); assert.equal(view.ui.added.length, 0)
  off(); assert.equal(e.removed, true)
  const v2 = uiView(); const e2 = el()
  const off2 = mc.addToMapCorner({ view: v2 }, e2, 'bottom-left')
  assert.deepEqual(v2.ui.added[0], [e2, 'bottom-left'])
  off2(); assert.equal(v2.ui.removed[0], e2)
})

test('addToMapManual: default slot, referenceElement set on arcgis-* components; view.ui manual fallback', () => {
  const m = mapComp(); const swipe = el('arcgis-swipe'); const card = el()
  mc.addToMapManual({ mapComponent: m, view: uiView() }, swipe)
  mc.addToMapManual({ mapComponent: m, view: uiView() }, card)
  assert.equal(swipe.referenceElement, m); assert.equal(card.referenceElement, undefined)
  assert.equal(swipe.getAttribute('slot'), null)
  const v = uiView(); const e = el()
  mc.addToMapManual({ view: v }, e)
  assert.deepEqual(v.ui.added[0], [e, 'manual'])
})

test('cleanStage hides corner children and restores them; view.ui.components without a component', () => {
  const m = mapComp(); const zoom = el(); zoom.setAttribute('slot', 'top-left'); const ours = el(); ours.setAttribute('slot', 'top-right'); const loose = el()
  m.children.push(zoom, ours, loose)
  const undo = mc.cleanStage({ mapComponent: m }, [ours])
  assert.equal(zoom.style.visibility, 'hidden'); assert.equal(ours.style.visibility, undefined); assert.equal(loose.style.visibility, undefined)
  undo(); assert.equal(zoom.style.visibility, undefined)
  const v = uiView()
  const undo2 = mc.cleanStage({ view: v })
  assert.deepEqual(v.ui.components, ['attribution'])
  undo2(); assert.deepEqual(v.ui.components, ['zoom', 'compass', 'attribution'])
})

test('popups go through the map component when there is one', async () => {
  const calls = []
  const m = { openPopup: async (o) => { calls.push(['mc-open', o]) }, closePopup: async () => { calls.push(['mc-close']) } }
  const view = { openPopup: () => calls.push(['view-open']), closePopup: () => calls.push(['view-close']) }
  await mc.openMapPopup({ mapComponent: m, view }, { features: [1] })
  mc.closeMapPopup({ mapComponent: m, view })
  assert.deepEqual(calls.map(c => c[0]), ['mc-open', 'mc-close'])
  calls.length = 0
  await mc.openMapPopup({ view }, {}); mc.closeMapPopup({ view })
  assert.deepEqual(calls.map(c => c[0]), ['view-open', 'view-close'])
})

test('ensureHighlight adds a named entry once and removes only its own', () => {
  const items = [{ name: 'default' }]
  const hl = { find: (f) => items.find(f), add: (x) => { items.push(x) }, remove: (x) => { items.splice(items.indexOf(x), 1) } }
  const a = mc.ensureHighlight({ highlights: hl }, 'time-machine-w1-new', '#0079c1')
  assert.equal(a.name, 'time-machine-w1-new'); assert.equal(items.length, 2); assert.equal(items[1].color, '#0079c1')
  const b = mc.ensureHighlight({ highlights: hl }, 'time-machine-w1-new', '#000')
  b.remove(); assert.equal(items.length, 2)
  a.remove(); assert.equal(items.length, 1)
  assert.equal(mc.ensureHighlight({}, 'x', '#000').name, null)
  // shared by two widgets: the second keeps the entry after the first lets go
  const c = mc.ensureHighlight({ highlights: hl }, 'shared', '#111'); const d = mc.ensureHighlight({ highlights: hl }, 'shared', '#111')
  c.remove(); c.remove(); assert.ok(items.find(x => x.name === 'shared'))
  d.remove(); assert.equal(items.find(x => x.name === 'shared'), undefined)
  // an entry someone else added is used but never removed
  items.push({ name: 'foreign' })
  mc.ensureHighlight({ highlights: hl }, 'foreign', '#222').remove()
  assert.ok(items.find(x => x.name === 'foreign'))
})

test('sdkStats passes the signal, rethrows a cancel and leaves no failure note', async () => {
  let seen = null
  const obj = queryLayer({ queryFeatures: async (q, o) => { seen = o; throw abortErr() } })
  const ac = new AbortController()
  eng.statsNotes.delete('p')
  await assert.rejects(eng.sdkStats(target(obj), 'ISSUE_DATE', 'w1', undefined, ac.signal), { name: 'AbortError' })
  assert.equal(seen.signal, ac.signal)
  assert.equal(eng.statsNotes.has('p'), false)
})

function queryLayer (impl) {
  return { id: 'p', type: 'feature', definitionExpression: 'STATUS = 1', objectIdField: 'OBJECTID', createQuery () { return { where: this.definitionExpression || '1=1' } }, ...impl }
}
const target = (obj) => ({ key: 'p', title: 'Permits', kind: 'layer', target: obj, pick: { start: 'ISSUE_DATE' } })

test('newSince passes the signal and rethrows a cancel instead of answering empty', async () => {
  let seen = null
  const obj = queryLayer({ queryObjectIds: async (q, o) => { seen = o; throw abortErr() } })
  const ac = new AbortController()
  await assert.rejects(eng.newSince(target(obj), 'w1', Date.UTC(2020, 0, 1), Date.UTC(2021, 0, 1), 'year', undefined, undefined, ac.signal), { name: 'AbortError' })
  assert.equal(seen.signal, ac.signal)
  const failing = queryLayer({ queryObjectIds: async () => { throw new Error('400') } })
  assert.deepEqual(await eng.newSince(target(failing), 'w1', Date.UTC(2020, 0, 1), Date.UTC(2021, 0, 1), 'year'), [])
})

test('activityCounts passes the signal and rethrows a cancel', async () => {
  let seen = null
  const obj = queryLayer({ queryFeatures: async (q, o) => { seen = o; throw abortErr() } })
  const ac = new AbortController()
  await assert.rejects(eng.activityCounts(target(obj), 'year', 'w1', [], Date.UTC(2020, 0, 1), 'year', undefined, ac.signal), { name: 'AbortError' })
  assert.equal(seen.signal, ac.signal)
})

test('loadDateCache: a cancelled read rejects (not a failed layer); a failed read still resolves null', async () => {
  const ac = new AbortController()
  const obj = queryLayer({ queryFeatures: async (q, o) => { assert.equal(o.signal, ac.signal); ac.abort(); throw abortErr() } })
  await assert.rejects(dc.loadDateCache(target(obj), { widgetId: 'w1', max: 100, signal: ac.signal }), { name: 'AbortError' })
  const bad = queryLayer({ queryFeatures: async () => { throw new Error('500') } })
  assert.equal(await dc.loadDateCache(target(bad), { widgetId: 'w1', max: 100 }), null)
})

test('showChapterFeature keeps the layer filter, ANDs the chapter clause, opens the popup on the map component', async () => {
  let where = null; let opened = null
  const layer = queryLayer({ queryFeatures: async (q) => { where = q.where; return { features: [{ attributes: {}, geometry: { type: 'point' } }] } } })
  const map = { allLayers: { toArray: () => [layer] } }
  const jmv = { mapComponent: { openPopup: async (o) => { opened = o } }, view: { openPopup: () => { throw new Error('view popup used') } } }
  const ok = await st.showChapterFeature(jmv, map, { date: '2020-01-01', featureLayerId: 'p', featureWhere: "PERMIT = 'B-1'" })
  assert.equal(ok, true)
  assert.equal(where, "(STATUS = 1) AND (PERMIT = 'B-1')")
  assert.equal(opened.features.length, 1)
  layer.definitionExpression = null
  await st.showChapterFeature(jmv, map, { date: '2020-01-01', featureLayerId: 'p' })
  assert.equal(where, '1=1')
})
