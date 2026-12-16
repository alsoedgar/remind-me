const units = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen'
]
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const amount =
  '(?:\\d+|an?|' +
  units.join('|') +
  '|(?:' +
  tens.join('|') +
  ')(?:[ -](?:' +
  units.slice(1, 10).join('|') +
  '))?)'
const durationPattern = new RegExp(
  '\\b(in|for)\\s+(?:(half an hour|a quarter of an hour)|(' +
    amount +
    ')\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b(?:\\s+(?:and\\s+)?(' +
    amount +
    ')\\s*(?:minutes?|mins?|m)\\b|\\s+and a half\\b)?)\\b',
  'giu'
)

const calendarDelayPattern = new RegExp('\\bin\\s+(' + amount + ')\\s+(days?|weeks?)\\b', 'iu')
const durationPrefix = new RegExp(
  '^(' + amount + ')[ -](hours?|hrs?|minutes?|mins?)\\s+(?:of\\s+)?(?=\\S)',
  'iu'
)

export function leadingDuration(
  title: string
): { title: string; minutes: number; prefix: string } | null {
  const match = durationPrefix.exec(title)
  if (!match?.[1] || !match[2]) return null
  const minutes = numberValue(match[1].toLowerCase()) * (/^h/iu.test(match[2]) ? 60 : 1)
  return { title: title.slice(match[0].length), minutes, prefix: match[0] }
}
const repeatCountPattern = new RegExp(
  '\\bfor\\s+(' + amount + ')\\s+(?:times|occurrences?)\\b',
  'iu'
)

export function requestedOccurrences(text: string): number | null {
  const quantity = repeatCountPattern.exec(text)?.[1]
  return quantity ? numberValue(quantity.toLowerCase()) : null
}

export function calendarDelay(
  text: string
): { start: number; end: number; text: string; days: number } | null {
  const match = calendarDelayPattern.exec(text)
  if (!match?.[1] || !match[2]) return null
  const days = numberValue(match[1].toLowerCase()) * (/weeks?/iu.test(match[2]) ? 7 : 1)
  return days > 0 && days <= 3650
    ? { start: match.index, end: match.index + match[0].length, text: match[0], days }
    : null
}

function numberValue(value: string): number {
  if (/^\d+$/u.test(value)) return Number(value)
  if (value === 'a' || value === 'an') return 1
  const [whole, unit] = value.split(/[ -]/u)
  if (!whole) return 0
  if (units.includes(whole)) return units.indexOf(whole)
  return (tens.indexOf(whole) + 2) * 10 + (unit ? units.indexOf(unit) : 0)
}

export interface DurationMatch {
  start: number
  end: number
  text: string
  minutes: number | null
}

/** Keep the source span so the timing never becomes part of the task title. */
export function findDuration(text: string, connector: 'in' | 'for'): DurationMatch | null {
  const matches = [...text.matchAll(durationPattern)].filter(
    (match) => match[1]?.toLowerCase() === connector
  )
  const match = matches[0]
  if (!match) return null
  const [, , fraction, quantity, unit, extra] = match.map((part) => part?.toLowerCase())
  const hours = unit?.startsWith('h')
  const extraMinutes = extra ? numberValue(extra) : /and a half$/iu.test(match[0]) ? 30 : 0
  const minutes = fraction
    ? fraction.startsWith('half')
      ? 30
      : 15
    : numberValue(quantity ?? '0') * (hours ? 60 : 1) + extraMinutes
  const end = match.index + match[0].length
  const valid =
    matches.length === 1 &&
    minutes > 0 &&
    minutes <= 10_080 &&
    (!extraMinutes || hours) &&
    !/^\s+(?:and\s+)?(?:a half|\d+\s*(?:h|m|s)\w*\b)/iu.test(text.slice(end))
  return { start: match.index, end, text: match[0], minutes: valid ? minutes : null }
}
