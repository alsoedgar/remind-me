import { Temporal } from '@js-temporal/polyfill'

export interface QuickUtilityResult {
  kind: 'math' | 'date-math'
  detail: string
  templates: readonly string[]
}

const maxExpressionLength = 120
const maxOperators = 24
const maxDepth = 16
const maxExponentAbs = 100
const maxDayOffset = 10_000
const maxWeekOffset = 1_500
const maxMonthOffset = 1_200

const mathTemplates: readonly string[] = [
  '<DETAIL>. Need to add a deadline or set a quick reminder?',
  "That's <DETAIL>. Let me know if you'd like to save anything to your calendar.",
  'That works out to <DETAIL>. Want to put a due date or reminder on your calendar?',
  'It equals <DETAIL>. Happy to help if you want to schedule anything around that.'
]

const mathErrorTemplates: readonly string[] = [
  '<DETAIL> Let me know if you want to try another calculation or add a reminder.',
  '<DETAIL> Want to try a different expression instead?'
]

const dateMathTemplates: readonly string[] = [
  '<DETAIL> Want me to check that day or mark an event?',
  "<DETAIL> Let me know if you'd like to add a reminder or look at your schedule.",
  '<DETAIL> I can check your plans for that date or help you save something.'
]

class MathEvalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MathEvalError'
  }
}

type MathToken =
  | { type: 'number'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }

function tokenizeMath(expression: string): MathToken[] | null {
  const tokens: MathToken[] = []
  let index = 0
  while (index < expression.length) {
    const ch = expression[index]!
    if (/\s/u.test(ch)) {
      index += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' })
      index += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' })
      index += 1
      continue
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'op', value: ch })
      index += 1
      continue
    }
    if (ch === '×') {
      tokens.push({ type: 'op', value: '*' })
      index += 1
      continue
    }
    if (ch === '÷') {
      tokens.push({ type: 'op', value: '/' })
      index += 1
      continue
    }
    if (/[0-9.]/u.test(ch)) {
      let end = index
      let sawDot = false
      while (end < expression.length) {
        const next = expression[end]!
        if (next >= '0' && next <= '9') {
          end += 1
        } else if (next === '.' && !sawDot) {
          sawDot = true
          end += 1
        } else {
          break
        }
      }
      const raw = expression.slice(index, end)
      if (raw === '.') return null
      const value = Number(raw)
      if (!Number.isFinite(value)) return null
      tokens.push({ type: 'number', value })
      index = end
      continue
    }
    return null
  }
  return tokens
}

function formatNumber(value: number): string {
  const normalized = Object.is(value, -0) ? 0 : value
  const cleaned = Number(normalized.toPrecision(12))
  if (Math.abs(cleaned) >= 1e12 || (cleaned !== 0 && Math.abs(cleaned) < 1e-6)) {
    return Number(cleaned.toPrecision(10)).toString()
  }
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 }).format(cleaned)
}

function evaluateMathTokens(tokens: readonly MathToken[]): number {
  let cursor = 0
  let operators = 0

  const bumpOp = (): void => {
    operators += 1
    if (operators > maxOperators) {
      throw new MathEvalError('That expression has more steps than I can evaluate quickly here.')
    }
  }

  const peek = (): MathToken | undefined => tokens[cursor]
  const consume = (): MathToken | undefined => {
    const token = tokens[cursor]
    cursor += 1
    return token
  }

  const parseAddSub = (depth: number): number => {
    if (depth > maxDepth) {
      throw new MathEvalError('That expression is nested too deeply to evaluate safely here.')
    }
    let left = parseMulDiv(depth)
    while (true) {
      const next = peek()
      if (next?.type !== 'op' || (next.value !== '+' && next.value !== '-')) break
      consume()
      bumpOp()
      const right = parseMulDiv(depth)
      left = next.value === '+' ? left + right : left - right
      if (!Number.isFinite(left)) {
        throw new MathEvalError('That result is too large to calculate cleanly here.')
      }
    }
    return left
  }

  const parseMulDiv = (depth: number): number => {
    let left = parseUnary(depth)
    while (true) {
      const next = peek()
      if (next?.type !== 'op' || (next.value !== '*' && next.value !== '/')) break
      consume()
      bumpOp()
      const right = parseUnary(depth)
      if (next.value === '/') {
        if (right === 0) {
          throw new MathEvalError("You can't divide by zero.")
        }
        left /= right
      } else {
        left *= right
      }
      if (!Number.isFinite(left)) {
        throw new MathEvalError('That result is too large to calculate cleanly here.')
      }
    }
    return left
  }

  const parseUnary = (depth: number): number => {
    const next = peek()
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      consume()
      bumpOp()
      const value = parseUnary(depth + 1)
      return next.value === '-' ? -value : value
    }
    return parsePower(depth)
  }

  const parsePower = (depth: number): number => {
    const base = parsePrimary(depth)
    const next = peek()
    if (next?.type === 'op' && next.value === '^') {
      consume()
      bumpOp()
      const exponent = parseUnary(depth + 1)
      if (!Number.isFinite(exponent) || Math.abs(exponent) > maxExponentAbs) {
        throw new MathEvalError('That exponent is too large to calculate safely here.')
      }
      if (base === 0 && exponent < 0) {
        throw new MathEvalError("You can't raise zero to a negative power.")
      }
      if (base < 0 && !Number.isInteger(exponent)) {
        throw new MathEvalError("That power doesn't produce a real number.")
      }
      const result = base ** exponent
      if (!Number.isFinite(result)) {
        throw new MathEvalError('That result is too large to calculate cleanly here.')
      }
      return result
    }
    return base
  }

  const parsePrimary = (depth: number): number => {
    const token = consume()
    if (!token) throw new SyntaxError('Unexpected end of expression')
    if (token.type === 'number') return token.value
    if (token.type === 'lparen') {
      const value = parseAddSub(depth + 1)
      const closing = consume()
      if (closing?.type !== 'rparen') throw new SyntaxError('Missing closing parenthesis')
      return value
    }
    throw new SyntaxError('Unexpected token')
  }

  const result = parseAddSub(0)
  if (cursor !== tokens.length) throw new SyntaxError('Unexpected trailing token')
  if (operators === 0) throw new SyntaxError('No arithmetic operator')
  return result
}

function isBareSlashDate(raw: string): boolean {
  const match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/u.exec(raw)
  if (!match?.[1] || !match[2]) return false
  const month = Number(match[1])
  const day = Number(match[2])
  return month >= 1 && month <= 12 && day >= 1 && day <= 31
}

function isBareHyphenDate(raw: string): boolean {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(raw)
  if (iso?.[2] && iso[3]) {
    const month = Number(iso[2])
    const day = Number(iso[3])
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
  }
  const us = /^(\d{1,2})-(\d{1,2})-(\d{2,4})$/u.exec(raw)
  if (us?.[1] && us[2]) {
    const month = Number(us[1])
    const day = Number(us[2])
    return month >= 1 && month <= 12 && day >= 1 && day <= 31
  }
  return false
}

function parseMathUtility(text: string): QuickUtilityResult | null {
  if (text.length > maxExpressionLength) return null
  const cueMatch = /^(?:what(?:'s|s| is)|calculate|compute|solve|equals)\s+(.+)$/iu.exec(text)
  const hasStrongCue = /^(?:calculate|compute|solve)\s+/iu.test(text)
  const bodyRaw = (cueMatch?.[1] ?? text).trim()
  const hasTrailingEquals = /=\s*\??$/u.test(bodyRaw)
  const expression = bodyRaw.replace(/(?:\s*=\s*\??|\s*\?)$/u, '').trim()
  if (!expression || expression.length > maxExpressionLength) return null
  if (!/[+\-*/×÷^]/u.test(expression)) return null
  if (!hasTrailingEquals && !hasStrongCue && isBareSlashDate(expression)) return null
  if (!hasTrailingEquals && !hasStrongCue && isBareHyphenDate(expression)) return null

  const tokens = tokenizeMath(expression)
  if (!tokens || tokens.length < 2) return null

  try {
    const value = evaluateMathTokens(tokens)
    return {
      kind: 'math',
      detail: formatNumber(value),
      templates: mathTemplates
    }
  } catch (error) {
    if (error instanceof MathEvalError) {
      return {
        kind: 'math',
        detail: error.message,
        templates: mathErrorTemplates
      }
    }
    return null
  }
}

const monthNames: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
}

interface ParsedDateParts {
  date: Temporal.PlainDate
  hasExplicitYear: boolean
}

function makeValidDate(year: number, month: number, day: number): Temporal.PlainDate | null {
  if (year < 1 || year > 9999) return null
  try {
    return Temporal.PlainDate.from({ year, month, day }, { overflow: 'reject' })
  } catch {
    return null
  }
}

function resolveYearlessDate(
  month: number,
  day: number,
  anchor: Temporal.PlainDate,
  direction: 'future' | 'past'
): Temporal.PlainDate | null {
  if (direction === 'future') {
    for (let offset = 0; offset <= 8; offset += 1) {
      const candidate = makeValidDate(anchor.year + offset, month, day)
      if (!candidate) continue
      if (Temporal.PlainDate.compare(candidate, anchor) >= 0) return candidate
    }
    return null
  }
  for (let offset = 0; offset <= 8; offset += 1) {
    const candidate = makeValidDate(anchor.year - offset, month, day)
    if (!candidate) continue
    if (Temporal.PlainDate.compare(candidate, anchor) <= 0) return candidate
  }
  return null
}

function normalizeYear(rawYear: string): number | null {
  const year = Number(rawYear)
  if (!Number.isInteger(year)) return null
  if (rawYear.length === 2) return 2000 + year
  return year >= 1 && year <= 9999 ? year : null
}

function parseLiteralDate(
  raw: string,
  anchor: Temporal.PlainDate,
  direction: 'future' | 'past'
): ParsedDateParts | null {
  const cleaned = raw.trim().replace(/^the\s+/iu, '')
  if (!cleaned) return null

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(cleaned)
  if (iso?.[1] && iso[2] && iso[3]) {
    const date = makeValidDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
    return date ? { date, hasExplicitYear: true } : null
  }

  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/u.exec(cleaned)
  if (slash?.[1] && slash[2]) {
    const month = Number(slash[1])
    const day = Number(slash[2])
    if (slash[3]) {
      const year = normalizeYear(slash[3])
      if (year === null) return null
      const date = makeValidDate(year, month, day)
      return date ? { date, hasExplicitYear: true } : null
    }
    const date = resolveYearlessDate(month, day, anchor, direction)
    return date ? { date, hasExplicitYear: false } : null
  }

  const monthFirst = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{2,4}))?$/iu.exec(cleaned)
  if (monthFirst?.[1] && monthFirst[2]) {
    const month = monthNames[monthFirst[1].toLocaleLowerCase()]
    if (!month) return null
    const day = Number(monthFirst[2])
    if (monthFirst[3]) {
      const year = normalizeYear(monthFirst[3])
      if (year === null) return null
      const date = makeValidDate(year, month, day)
      return date ? { date, hasExplicitYear: true } : null
    }
    const date = resolveYearlessDate(month, day, anchor, direction)
    return date ? { date, hasExplicitYear: false } : null
  }

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+([a-z]+)\.?(?:,?\s+(\d{2,4}))?$/iu.exec(
    cleaned
  )
  if (dayFirst?.[1] && dayFirst[2]) {
    const month = monthNames[dayFirst[2].toLocaleLowerCase()]
    if (!month) return null
    const day = Number(dayFirst[1])
    if (dayFirst[3]) {
      const year = normalizeYear(dayFirst[3])
      if (year === null) return null
      const date = makeValidDate(year, month, day)
      return date ? { date, hasExplicitYear: true } : null
    }
    const date = resolveYearlessDate(month, day, anchor, direction)
    return date ? { date, hasExplicitYear: false } : null
  }

  return null
}

function formatDate(date: Temporal.PlainDate): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(date.year, date.month - 1, date.day)))
}

function formatWeekday(date: Temporal.PlainDate): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(date.year, date.month - 1, date.day)))
}

function formatWeekdayDate(date: Temporal.PlainDate): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(date.year, date.month - 1, date.day)))
}

function pluralDays(count: number): string {
  return `${count} ${count === 1 ? 'day' : 'days'}`
}

function todayInTimezone(timezone: string, nowMs: number): Temporal.PlainDate {
  try {
    return Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO(timezone).toPlainDate()
  } catch {
    return Temporal.Instant.fromEpochMilliseconds(nowMs).toZonedDateTimeISO('UTC').toPlainDate()
  }
}

function parseDateMathUtility(
  text: string,
  timezone: string,
  nowMs: number
): QuickUtilityResult | null {
  const cleaned = text.replace(/[.!?]+$/u, '').trim()
  if (!cleaned || cleaned.length > maxExpressionLength) return null
  const today = todayInTimezone(timezone, nowMs)

  const weekdayMatch =
    /^what day(?:\s+of\s+the\s+week)?\s+(?:is|was|will)\s+(.+?)(?:\s+(?:be|fall\s+on))?$/iu.exec(
      cleaned
    )
  if (weekdayMatch?.[1]) {
    const parsed = parseLiteralDate(weekdayMatch[1], today, 'future')
    if (!parsed) return null
    const tense = Temporal.PlainDate.compare(parsed.date, today) < 0 ? 'was' : 'is'
    return {
      kind: 'date-math',
      detail: `${formatDate(parsed.date)} ${tense} a ${formatWeekday(parsed.date)}.`,
      templates: dateMathTemplates
    }
  }

  const daysUntilMatch =
    /^how many days(?:\s+(?:are|is))?(?:\s+there)?(?:\s+left)?\s+(until|till|since|from\s+(?:today|now)\s+(?:to|until|till))\s+(.+)$/iu.exec(
      cleaned
    )
  if (daysUntilMatch?.[1] && daysUntilMatch[2]) {
    const isSince = daysUntilMatch[1].toLocaleLowerCase() === 'since'
    const parsed = parseLiteralDate(daysUntilMatch[2], today, isSince ? 'past' : 'future')
    if (!parsed) return null
    const diff = today.until(parsed.date, { largestUnit: 'days' }).days
    const formatted = formatDate(parsed.date)
    if (diff === 0) {
      return {
        kind: 'date-math',
        detail: `${formatted} is today.`,
        templates: dateMathTemplates
      }
    }
    if (isSince) {
      const detail =
        diff < 0
          ? `It has been ${pluralDays(Math.abs(diff))} since ${formatted}.`
          : `${formatted} is still ${pluralDays(diff)} away.`
      return {
        kind: 'date-math',
        detail,
        templates: dateMathTemplates
      }
    }
    const detail =
      diff > 0
        ? diff === 1
          ? `There is 1 day until ${formatted} (${formatWeekday(parsed.date)}).`
          : `There are ${pluralDays(diff)} until ${formatted} (${formatWeekday(parsed.date)}).`
        : `${formatted} was ${pluralDays(Math.abs(diff))} ago.`
    return {
      kind: 'date-math',
      detail,
      templates: dateMathTemplates
    }
  }

  const betweenMatch =
    /^how many days(?:\s+are)?(?:\s+there)?\s+between\s+(.+?)\s+and\s+(.+)$/iu.exec(cleaned)
  if (betweenMatch?.[1] && betweenMatch[2]) {
    const startRaw = betweenMatch[1]
    const endRaw = betweenMatch[2]
    const startFirst = parseLiteralDate(startRaw, today, 'future')
    const endFirst = parseLiteralDate(endRaw, today, 'future')
    if (!startFirst || !endFirst) return null
    let start = startFirst.date
    let end = endFirst.date
    if (startFirst.hasExplicitYear && !endFirst.hasExplicitYear) {
      const aligned = parseLiteralDate(endRaw, start, 'future')
      if (!aligned) return null
      end = aligned.date
    } else if (!startFirst.hasExplicitYear && endFirst.hasExplicitYear) {
      const aligned = parseLiteralDate(startRaw, end, 'past')
      if (!aligned) return null
      start = aligned.date
    } else if (
      !startFirst.hasExplicitYear &&
      !endFirst.hasExplicitYear &&
      Temporal.PlainDate.compare(end, start) < 0
    ) {
      const rolled = parseLiteralDate(endRaw, start, 'future')
      if (!rolled) return null
      end = rolled.date
    }
    const diff = Math.abs(start.until(end, { largestUnit: 'days' }).days)
    const verb = diff === 1 ? 'is' : 'are'
    return {
      kind: 'date-math',
      detail: `There ${verb} ${pluralDays(diff)} between ${formatDate(start)} and ${formatDate(end)}.`,
      templates: dateMathTemplates
    }
  }

  const offsetMatch =
    /^what(?:'s|s| is)?(?:\s+the)?\s+date(?:\s+is)?\s+(\d{1,5})\s+(days?|weeks?|months?)\s+from\s+(.+)$/iu.exec(
      cleaned
    )
  if (offsetMatch?.[1] && offsetMatch[2] && offsetMatch[3]) {
    const amount = Number(offsetMatch[1])
    const unitRaw = offsetMatch[2].toLocaleLowerCase()
    const baseRaw = offsetMatch[3].trim()
    const isTodayBase = /^(?:today|now)$/iu.test(baseRaw)
    const base = isTodayBase ? today : parseLiteralDate(baseRaw, today, 'future')?.date
    if (!base || !Number.isInteger(amount) || amount < 0) return null

    let result: Temporal.PlainDate
    let unitLabel: string
    if (unitRaw.startsWith('day')) {
      if (amount > maxDayOffset) return null
      result = base.add({ days: amount })
      unitLabel = amount === 1 ? 'day' : 'days'
    } else if (unitRaw.startsWith('week')) {
      if (amount > maxWeekOffset) return null
      result = base.add({ weeks: amount })
      unitLabel = amount === 1 ? 'week' : 'weeks'
    } else {
      if (amount > maxMonthOffset) return null
      result = base.add({ months: amount })
      unitLabel = amount === 1 ? 'month' : 'months'
    }

    const baseLabel = isTodayBase ? 'today' : formatDate(base)
    return {
      kind: 'date-math',
      detail: `${amount} ${unitLabel} from ${baseLabel} is ${formatWeekdayDate(result)}.`,
      templates: dateMathTemplates
    }
  }

  return null
}

/**
 * Answers simple, full-turn arithmetic and literal calendar date math locally
 * without invoking any language model. Returns null for everything else so
 * calendar parsing and open-ended chat remain unchanged.
 */
export function parseQuickUtility(
  text: string,
  timezone: string,
  nowMs: number = Date.now()
): QuickUtilityResult | null {
  const normalized = text.normalize('NFKC').replace(/[‘’]/gu, "'").trim().replace(/\s+/gu, ' ')
  if (!normalized || normalized.length > maxExpressionLength) return null

  return parseDateMathUtility(normalized, timezone, nowMs) ?? parseMathUtility(normalized)
}
