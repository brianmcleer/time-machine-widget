'use strict'
// History: which layers can answer "as of a date", and the comparison of two snapshots.
const test = require('node:test')
const assert = require('node:assert/strict')
const h = require('./build/runtime/lib/history.js')

test('supportsHistory: feature layers whose service says so, nothing else', () => {
  assert.equal(h.supportsHistory({ type: 'feature', capabilities: { query: { supportsHistoricMoment: true } } }), true)
  assert.equal(h.supportsHistory({ type: 'feature', capabilities: { query: { supportsHistoricMoment: false } } }), false)
  assert.equal(h.supportsHistory({ type: 'feature', capabilities: { query: {} } }), false)
  assert.equal(h.supportsHistory({ type: 'feature' }), false)
  assert.equal(h.supportsHistory({ type: 'map-image', capabilities: { query: { supportsHistoricMoment: true } } }), false)
  assert.equal(h.supportsHistory(null), false)
})

test('keyField: global id first, then object id', () => {
  assert.equal(h.keyField({ globalIdField: 'GlobalID', objectIdField: 'OBJECTID' }), 'GlobalID')
  assert.equal(h.keyField({ objectIdField: 'FID' }), 'FID')
  assert.equal(h.keyField({}), 'OBJECTID')
})

test('ignoredFields: the fixed list plus the layer\'s own id, editor and shape fields', () => {
  const ig = h.ignoredFields({ objectIdField: 'OID_1', globalIdField: 'GID', editFieldsInfo: { editorField: 'WhoEdited', editDateField: 'WhenEdited' }, geometryFieldsInfo: { shapeLengthFieldName: 'SHAPE.STLength()' } })
  for (const f of ['oid_1', 'gid', 'whoedited', 'whenedited', 'last_edited_date', 'gdb_from_date', 'shape.stlength()', 'objectid']) assert.ok(ig.has(f), f)
  assert.ok(!ig.has('owner'))
})

const IG = h.ignoredFields({ objectIdField: 'OBJECTID', globalIdField: 'GlobalID' })
const row = (id, extra) => ({ OBJECTID: id, GlobalID: '{' + String(id).padStart(4, '0') + '}', ...extra })

test('diffSnapshots: added, removed, changed and unchanged', () => {
  const before = [row(1, { OWNER: 'Smith', ZONE: 'R-4' }), row(2, { OWNER: 'Jones', ZONE: 'C-1' }), row(3, { OWNER: 'Lee', ZONE: 'R-8' })]
  const after = [row(1, { OWNER: 'Smith', ZONE: 'R-4' }), row(2, { OWNER: 'Garcia', ZONE: 'C-2' }), row(4, { OWNER: 'New', ZONE: 'R-4' })]
  const d = h.diffSnapshots(before, after, 'GlobalID', IG)
  assert.deepEqual(d.added, ['{0004}'])
  assert.deepEqual(d.removed, ['{0003}'])
  assert.equal(d.unchanged, 1)
  assert.equal(d.changed.length, 1)
  assert.equal(d.changed[0].key, '{0002}')
  assert.deepEqual(d.changed[0].fields, [{ name: 'OWNER', before: 'Jones', after: 'Garcia' }, { name: 'ZONE', before: 'C-1', after: 'C-2' }])
  assert.equal(d.changed[0].shapeChanged, false)
})

test('diffSnapshots: editor tracking and storage fields alone are not a change', () => {
  const before = [row(1, { OWNER: 'Smith', last_edited_date: 1, last_edited_user: 'a', GDB_FROM_DATE: 10 })]
  const after = [row(1, { OWNER: 'Smith', last_edited_date: 2, last_edited_user: 'b', GDB_FROM_DATE: 20 })]
  const d = h.diffSnapshots(before, after, 'GlobalID', IG)
  assert.equal(d.changed.length, 0); assert.equal(d.unchanged, 1)
})

test('diffSnapshots: empty text, null and missing are the same; tiny number noise is ignored', () => {
  const d = h.diffSnapshots([row(1, { A: '', B: null, N: 0.1 + 0.2 })], [row(1, { A: null, N: 0.3 })], 'GlobalID', IG)
  assert.equal(d.changed.length, 0)
  const d2 = h.diffSnapshots([row(1, { N: 10 })], [row(1, { N: 10.5 })], 'GlobalID', IG)
  assert.equal(d2.changed.length, 1)
})

test('diffSnapshots: a different shape length or area marks the shape as changed', () => {
  const d = h.diffSnapshots([row(1, { OWNER: 'Smith', Shape__Area: 100 })], [row(1, { OWNER: 'Smith', Shape__Area: 140 })], 'GlobalID', IG, ['Shape__Area', 'Shape__Length'])
  assert.equal(d.changed.length, 1); assert.equal(d.changed[0].shapeChanged, true); assert.deepEqual(d.changed[0].fields, [])
  // Without naming the shape fields they are storage noise and ignored.
  assert.equal(h.diffSnapshots([row(1, { Shape__Area: 100 })], [row(1, { Shape__Area: 140 })], 'GlobalID', IG).changed.length, 0)
})

test('diffSnapshots: key field name and value case do not matter; rows with no key are skipped', () => {
  const d = h.diffSnapshots([{ globalid: '{ABCD}', OWNER: 'x' }, { OWNER: 'no key' }], [{ GLOBALID: '{abcd}', OWNER: 'y' }], 'GlobalID', IG)
  assert.equal(d.changed.length, 1); assert.equal(d.added.length, 0); assert.equal(d.removed.length, 0)
  assert.deepEqual(h.diffSnapshots(null, undefined, 'GlobalID', IG), { added: [], removed: [], changed: [], unchanged: 0 })
})

test('diffSnapshots: object id key for layers with no global id', () => {
  const d = h.diffSnapshots([{ OBJECTID: 5, A: 1 }], [{ OBJECTID: 5, A: 2 }, { OBJECTID: 6, A: 1 }], 'OBJECTID', IG)
  assert.deepEqual(d.added, ['6']); assert.equal(d.changed[0].key, '5')
})

test('historyWindow: dates in order, whole days, never past now, null when empty', () => {
  const day = 86400000
  const now = Date.UTC(2026, 11, 23, 18)
  const w = h.historyWindow(Date.UTC(2026, 5, 1, 13), Date.UTC(2026, 2, 1, 9), now)
  assert.equal(w.from, Date.UTC(2026, 2, 1)); assert.equal(w.to, Date.UTC(2026, 5, 1) + day - 1)
  assert.equal(h.historyWindow(Date.UTC(2026, 2, 1), Date.UTC(2027, 0, 1), now).to, now)
  assert.equal(h.historyWindow(Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1), now), null)
  assert.equal(h.historyWindow(NaN, 5, now), null)
  // The same day twice is still a window: start of the day to its end (or now).
  assert.ok(h.historyWindow(Date.UTC(2026, 5, 1), Date.UTC(2026, 5, 1), now))
})

test('keyWhere: values are quoted safely, numbers checked, odd field names refused', () => {
  assert.equal(h.keyWhere('GlobalID', '{ab-12}', false), "UPPER(GlobalID) = '{AB-12}'")
  assert.equal(h.keyWhere('GlobalID', "x' OR '1'='1", false), "UPPER(GlobalID) = 'X'' OR ''1''=''1'")
  assert.equal(h.keyWhere('OBJECTID', '42', true), 'OBJECTID = 42')
  assert.equal(h.keyWhere('OBJECTID', '42 OR 1=1', true), '1=0')
  assert.equal(h.keyWhere('OBJECTID; DROP', '1', true), '1=0')
})

test('shortValue: empty shows a mark, long text is cut', () => {
  assert.equal(h.shortValue(null), '\u2205'); assert.equal(h.shortValue(''), '\u2205')
  assert.equal(h.shortValue('abc'), 'abc'); assert.equal(h.shortValue('x'.repeat(100)).length, 60)
})

test('off by default: the config default is false and the shipped config does not set it', () => {
  const { CONFIG_DEFAULTS } = require('./build/config.js')
  assert.equal(CONFIG_DEFAULTS.allowHistory, false)
  const fs = require('node:fs'); const path = require('node:path')
  const root = path.join(__dirname, '..')
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')).allowHistory, undefined)
  // The widget and the settings panel both accept only true.
  assert.match(fs.readFileSync(path.join(root, 'src/runtime/widget.tsx'), 'utf8'), /cfg\.allowHistory === true && jmv\?\.view/)
  assert.match(fs.readFileSync(path.join(root, 'src/setting/setting.tsx'), 'utf8'), /this\.get\('allowHistory'\) === true/)
  assert.match(fs.readFileSync(path.join(root, 'src/configXml.ts'), 'utf8'), /'allowHistory'/)
})

test('help guide: the History section and its trouble line appear only when the setting is on', () => {
  const messages = require('./build/runtime/translations/default.js').default
  const { buildHelpSections } = require('./build/runtime/helpSections.js')
  const t = (id, values) => { if (!(id in messages)) throw new Error('Missing translation key: ' + id); return String(messages[id]).replace(/\{(\w+)\}/g, (m, k) => (values && values[k] != null ? String(values[k]) : m)) }
  const flags = (history) => new Proxy({ history }, { get: (o, k) => (k in o ? o[k] : true) })
  const off = JSON.stringify(buildHelpSections(t, flags(false)))
  const onSecs = buildHelpSections(t, flags(true))
  const on = JSON.stringify(onSecs)
  assert.ok(!off.includes(messages.helpHistory1)); assert.ok(!off.includes(messages.helpTroubleHistory)); assert.ok(!off.includes('Find changes'))
  assert.ok(on.includes(messages.helpHistory1)); assert.ok(on.includes(messages.helpTroubleHistory))
  assert.equal(new Set(onSecs.map(s => s.icon)).size, onSecs.length, 'icons are distinct')
  // The guide names the controls exactly as the panel spells them.
  for (const key of ['historyTitle', 'historyFind', 'historyAsOf']) assert.ok(on.includes(messages[key]), key)
  for (const word of ['Changed', 'Added', 'Removed']) assert.ok(on.includes(word), word)
})
