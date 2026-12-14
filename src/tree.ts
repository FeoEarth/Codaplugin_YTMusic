// Only the InnerTube boundary uses open objects. Select renderer subtrees explicitly
// and never pass renderer dictionaries, navigation URLs or tracking fields to Coda.
export type Raw = Record<string, any>
export const str = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
export const rows = (value: unknown): Raw[] =>
  Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []

export function findAll(root: unknown, ...keys: string[]): Raw[] {
  const result: Raw[] = []
  function visit(x: any, depth: number) {
    if (!x || typeof x !== 'object' || depth > 50) return
    if (Array.isArray(x)) {
      for (const value of x) visit(value, depth + 1)
    } else {
      for (const key of Object.keys(x)) {
        const value = x[key]
        if (!value || typeof value !== 'object') continue
        if (keys.includes(key)) result.push(value)
        else visit(value, depth + 1)
      }
    }
  }
  visit(root, 0)
  return result
}

export function first(root: unknown, ...keys: string[]): Raw | undefined {
  return findAll(root, ...keys)[0]
}

export const label = (v: any): string =>
  str(v) || str(v?.simpleText) || str(v?.content) || rows(v?.runs).map(t => t.text).join('').trim()

export function imageURL(value: unknown): string | undefined {
  const url = str(value)
  return /^https:\/\/(?:[\w-]+\.)*(?:ytimg\.com|ggpht\.com|googleusercontent\.com)\/[^\s\\]+$/i.test(url)
    ? url : undefined
}

export function cover(v: any): string | undefined {
  const t = v?.thumbnailRenderer || v?.thumbnail || v?.thumbnails || v
  const images = rows(t?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? t?.thumbnails ?? t)
  return images.sort((a, b) => b.width - a.width).map(i => imageURL(i.url)).find(Boolean)
}

export function unique<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter(i => {
    if (seen.has(i.id)) return false
    seen.add(i.id)
    return true
  })
}

export function positive(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

export function errorCode(e: unknown): string {
  const code = str((e as Raw)?.code)
  return code === 'permission' ? 'permission-denied' : code
}
