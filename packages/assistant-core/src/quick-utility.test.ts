import { describe, expect, it } from 'vitest'
import { createGroundedReply } from './response-renderer'
import { parseQuickUtility } from './quick-utility'

const fixedNow = Date.parse('2026-12-30T15:00:00Z')
const timezone = 'America/Chicago'

describe('quick utility local replies', () => {
  it.each([
    ['9 + 10', '19'],
    ['9 + 10?', '19'],
    ['9 + 10 =', '19'],
    ["what's 9 + 10?", '19'],
    ['what is 9 + 10', '19'],
    ['calculate (2 + 3) * 4', '20'],
    ['compute 100 - 37', '63'],
    ['solve 2^10', '1,024'],
    ['equals 6 × 7', '42'],
    ['12 ÷ 3', '4'],
    ['10 / 2', '5'],
    ['10 - 2', '8'],
    ['-2^2', '-4'],
    ['(-2)^2', '4'],
    ['2^-3', '0.125'],
    ['0.1 + 0.2', '0.3'],
    ['calculate 10/2', '5'],
    ['10/2=', '5'],
    ['100/4', '25']
  ])('evaluates %s to %s', (text, expected) => {
    const result = parseQuickUtility(text, timezone, fixedNow)
    expect(result).not.toBeNull()
    expect(result?.kind).toBe('math')
    expect(result?.detail).toBe(expected)

    const reply = createGroundedReply({
      requestId: 'req-1',
      speechAct: 'conversation-answer',
      facts: [{ key: 'DETAIL', kind: 'text', value: result!.detail }],
      templates: result!.templates
    })
    expect(reply.text).toContain(expected)
  })

  it('returns friendly error messages for division by zero and bounds violations', () => {
    const divZero = parseQuickUtility('10 / 0', timezone, fixedNow)
    expect(divZero?.kind).toBe('math')
    expect(divZero?.detail).toMatch(/divide by zero/iu)

    const hugeExponent = parseQuickUtility('2^500', timezone, fixedNow)
    expect(hugeExponent?.kind).toBe('math')
    expect(hugeExponent?.detail).toMatch(/too large/iu)

    const negZeroPower = parseQuickUtility('0^-2', timezone, fixedNow)
    expect(negZeroPower?.kind).toBe('math')
    expect(negZeroPower?.detail).toMatch(/negative power/iu)

    const complexRoot = parseQuickUtility('(-4)^0.5', timezone, fixedNow)
    expect(complexRoot?.kind).toBe('math')
    expect(complexRoot?.detail).toMatch(/real number/iu)

    const tooManyOps = parseQuickUtility(
      Array.from({ length: 30 }, () => '1').join(' + '),
      timezone,
      fixedNow
    )
    expect(tooManyOps?.kind).toBe('math')
    expect(tooManyOps?.detail).toMatch(/more steps/iu)

    for (const entry of [divZero, hugeExponent, negZeroPower, complexRoot, tooManyOps]) {
      const reply = createGroundedReply({
        requestId: 'req-err',
        speechAct: 'conversation-answer',
        facts: [{ key: 'DETAIL', kind: 'text', value: entry!.detail }],
        templates: entry!.templates
      })
      expect(reply.text).toContain(entry!.detail)
    }
  })

  it('handles literal calendar date math in the user timezone', () => {
    const weekday = parseQuickUtility('what day is january 19th?', timezone, fixedNow)
    expect(weekday?.kind).toBe('date-math')
    expect(weekday?.detail).toBe('January 19, 2027 is a Tuesday.')

    const explicitWeekday = parseQuickUtility(
      'what day of the week is 2026-12-25?',
      timezone,
      fixedNow
    )
    expect(explicitWeekday?.detail).toBe('December 25, 2026 was a Friday.')

    const until = parseQuickUtility('how many days until january 19th?', timezone, fixedNow)
    expect(until?.detail).toBe('There are 20 days until January 19, 2027 (Tuesday).')

    const till = parseQuickUtility('how many days till 1/19?', timezone, fixedNow)
    expect(till?.detail).toBe('There are 20 days until January 19, 2027 (Tuesday).')

    const fromToday = parseQuickUtility(
      'how many days from today to January 1, 2027?',
      timezone,
      fixedNow
    )
    expect(fromToday?.detail).toBe('There are 2 days until January 1, 2027 (Friday).')

    const since = parseQuickUtility('how many days since December 20, 2026?', timezone, fixedNow)
    expect(since?.detail).toBe('It has been 10 days since December 20, 2026.')

    const between = parseQuickUtility(
      'how many days between January 1, 2027 and January 19, 2027?',
      timezone,
      fixedNow
    )
    expect(between?.detail).toBe('There are 18 days between January 1, 2027 and January 19, 2027.')

    const offsetDays = parseQuickUtility('what date is 14 days from today?', timezone, fixedNow)
    expect(offsetDays?.detail).toBe('14 days from today is Wednesday, January 13, 2027.')

    const offsetWeeks = parseQuickUtility(
      'what date is 2 weeks from January 19, 2027?',
      timezone,
      fixedNow
    )
    expect(offsetWeeks?.detail).toBe('2 weeks from January 19, 2027 is Tuesday, February 2, 2027.')

    const offsetMonths = parseQuickUtility('what date is 2 months from now?', timezone, fixedNow)
    expect(offsetMonths?.detail).toBe('2 months from today is Sunday, February 28, 2027.')

    for (const entry of [
      weekday,
      explicitWeekday,
      until,
      till,
      fromToday,
      since,
      between,
      offsetDays,
      offsetWeeks,
      offsetMonths
    ]) {
      const reply = createGroundedReply({
        requestId: 'req-date',
        speechAct: 'conversation-answer',
        facts: [{ key: 'DETAIL', kind: 'text', value: entry!.detail }],
        templates: entry!.templates
      })
      expect(reply.text).toContain(entry!.detail)
    }
  })

  it('respects the timezone boundary when rolling yearless dates', () => {
    const nearMidnightUtc = Date.parse('2027-01-01T02:00:00Z')
    expect(
      parseQuickUtility('what date is 1 day from today?', 'America/Chicago', nearMidnightUtc)
        ?.detail
    ).toBe('1 day from today is Friday, January 1, 2027.')
    expect(
      parseQuickUtility('what date is 1 day from today?', 'UTC', nearMidnightUtc)?.detail
    ).toBe('1 day from today is Saturday, January 2, 2027.')
  })

  it.each([
    '10/19',
    '10/19/2026',
    '2026-10-19',
    '10-19-2026',
    'what is 10/19?',
    '42',
    'how many days until my final exam?',
    'how many days until graduation?',
    'what date is 14 days from my birthday?',
    'what day is February 30th?',
    'add a reminder for 9 + 10 tomorrow',
    '9 + 10 and add lunch tomorrow',
    'Explain why leaves change color in the fall',
    'Write one warm sentence about studying',
    'What is the live weather right now?',
    '10000000 days from today',
    'what date is 99999 days from today?'
  ])('returns null for non-utility or ambiguous input: %s', (text) => {
    expect(parseQuickUtility(text, timezone, fixedNow)).toBeNull()
  })
})
