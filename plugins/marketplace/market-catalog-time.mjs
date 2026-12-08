const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

/** Validate the written UTC day before JavaScript can roll it into a later month. */
export function parseCatalogUtcTime(value) {
  if (typeof value !== 'string' || !timestamp.test(value)) return undefined
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return undefined
  const day = value.slice(0, 10)
  const midnight = new Date(day + 'T00:00:00Z')
  return midnight.toISOString().slice(0, 10) === day ? time : undefined
}
