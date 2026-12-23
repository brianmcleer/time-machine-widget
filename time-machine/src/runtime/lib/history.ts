/**
 * Time Machine - History: what changed in a layer between two dates, read from
 * the layer's own record of edits (geodatabase archiving) instead of a date field.
 *
 * A feature service on an archive-enabled enterprise geodatabase can answer
 * "what did this layer hold on this day" (the historicMoment of a query). Two such
 * answers, compared here, give what was added, removed and changed in between.
 *
 * Pure logic only: no Experience Builder or Maps SDK imports, so this file is unit
 * tested with node --test (tests/history.test.js). The widget runs the queries.
 */

/** A layer can answer "as of a date" only when its service says so. */
export function supportsHistory (layer: any): boolean {
  if (!layer || layer.type !== 'feature') return false
  return layer.capabilities?.query?.supportsHistoricMoment === true
}

/** Most records read for each of the two dates. Beyond it the result is marked incomplete. */
export const HISTORY_MAX_RECORDS = 4000
export const HISTORY_PAGE = 1000
/** Most rows listed on screen; the counts above the list always cover everything found. */
export const HISTORY_LIST_MAX = 200

/** Fields that change on every edit or describe storage, not the feature. Compared case-insensitively. */
const NOISE = new Set([
  'objectid', 'fid', 'oid', 'globalid', 'gdb_from_date', 'gdb_to_date', 'gdb_archive_oid', 'gdb_is_delete', 'gdb_branch_id',
  'gdb_deleted_at', 'gdb_deleted_by', 'gdb_geomattr_data', 'gdb_from_moment',
  'created_user', 'created_date', 'last_edited_user', 'last_edited_date',
  'creator', 'creationdate', 'editor', 'editdate',
  'shape', 'shape_length', 'shape_area', 'shape__length', 'shape__area', 'shape.stlength()', 'shape.starea()',
  'st_length(shape)', 'st_area(shape)'
])

/** Field names to leave out of the comparison: the fixed list plus the layer's own id and editor tracking fields. */
export function ignoredFields (layer: any): Set<string> {
  const out = new Set(NOISE)
  const add = (n: any): void => { if (typeof n === 'string' && n) out.add(n.toLowerCase()) }
  add(layer?.objectIdField); add(layer?.globalIdField)
  const e = layer?.editFieldsInfo
  if (e) { add(e.creatorField); add(e.creationDateField); add(e.editorField); add(e.editDateField) }
  const g = layer?.geometryFieldsInfo
  if (g) { add(g.shapeLengthFieldName); add(g.shapeAreaFieldName) }
  return out
}

/** The field that tells one feature from another across time: the global id when the layer has one, else the object id. */
export function keyField (layer: any): string {
  return String(layer?.globalIdField || layer?.objectIdField || 'OBJECTID')
}

export interface FieldChange { name: string, before: any, after: any }
export interface ChangedRow { key: string, fields: FieldChange[], shapeChanged: boolean }
export interface HistoryDiff {
  added: string[]
  removed: string[]
  changed: ChangedRow[]
  unchanged: number
}

const same = (x: any, y: any): boolean => {
  const nx = x === undefined || x === '' ? null : x
  const ny = y === undefined || y === '' ? null : y
  if (nx === ny) return true
  if (typeof nx === 'number' && typeof ny === 'number') return Math.abs(nx - ny) <= 1e-9 * Math.max(1, Math.abs(nx), Math.abs(ny))
  return false
}

function findKey (attrs: any, name: string): string | undefined {
  if (!attrs) return undefined
  if (name in attrs) return name
  const lower = name.toLowerCase()
  return Object.keys(attrs).find(k => k.toLowerCase() === lower)
}

/**
 * Compare two sets of attribute rows. Rows are matched on `key` (case-insensitive field
 * name). A row counts as changed when any compared field differs, or when its shape
 * length or area differs (the only sign of a moved or reshaped feature without reading
 * every geometry). Rows with no key value are ignored.
 */
export function diffSnapshots (before: any[], after: any[], key: string, ignore: Set<string>, shapeFields: string[] = []): HistoryDiff {
  const index = (rows: any[]): Map<string, any> => {
    const m = new Map<string, any>()
    for (const r of rows || []) {
      const k = findKey(r, key)
      if (k === undefined || r[k] === null || r[k] === undefined) continue
      m.set(String(r[k]).toLowerCase(), r)
    }
    return m
  }
  const a = index(before); const b = index(after)
  const shape = new Set(shapeFields.filter(Boolean).map(f => f.toLowerCase()))
  const out: HistoryDiff = { added: [], removed: [], changed: [], unchanged: 0 }
  for (const [k, rowB] of b) {
    const rowA = a.get(k)
    if (!rowA) { out.added.push(k); continue }
    const fields: FieldChange[] = []
    let shapeChanged = false
    const names = new Set<string>([...Object.keys(rowA), ...Object.keys(rowB)].map(n => n.toLowerCase()))
    for (const lower of names) {
      const ka = Object.keys(rowA).find(n => n.toLowerCase() === lower)
      const kb = Object.keys(rowB).find(n => n.toLowerCase() === lower)
      const va = ka !== undefined ? rowA[ka] : null
      const vb = kb !== undefined ? rowB[kb] : null
      if (same(va, vb)) continue
      if (shape.has(lower)) { shapeChanged = true; continue }
      if (ignore.has(lower)) continue
      fields.push({ name: kb ?? ka ?? lower, before: va, after: vb })
    }
    if (fields.length > 0 || shapeChanged) {
      fields.sort((x, y) => x.name.localeCompare(y.name))
      out.changed.push({ key: k, fields, shapeChanged })
    } else out.unchanged++
  }
  for (const k of a.keys()) if (!b.has(k)) out.removed.push(k)
  return out
}

/** The two dates in order, as whole-day moments: the start of the first day and the end of the second. */
export function historyWindow (fromMs: number, toMs: number, nowMs: number): { from: number, to: number } | null {
  if (!isFinite(fromMs) || !isFinite(toMs)) return null
  let lo = Math.min(fromMs, toMs); let hi = Math.max(fromMs, toMs)
  const day = 86400000
  lo = Math.floor(lo / day) * day
  hi = Math.floor(hi / day) * day + day - 1
  if (hi > nowMs) hi = nowMs
  if (lo >= hi) return null
  return { from: lo, to: hi }
}

/** A value as short text for the changes list. Dates stored as numbers are left as numbers; the widget formats known date fields. */
export function shortValue (v: any, max = 60): string {
  if (v === null || v === undefined || v === '') return '\u2205'
  const s = String(v)
  return s.length > max ? s.slice(0, max - 1) + '\u2026' : s
}

/** A where clause for one feature by its key, with the value quoted safely. Numbers stay numbers. */
export function keyWhere (field: string, value: string, isNumber: boolean): string {
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(field)) return '1=0'
  if (isNumber) return /^-?\d+$/.test(value) ? `${field} = ${value}` : '1=0'
  const v = String(value).replace(/'/g, "''")
  // Global ids are stored upper case with braces on some services and bare on others.
  return `UPPER(${field}) = '${v.toUpperCase()}'`
}
