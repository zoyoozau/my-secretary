const { parseISO } = require('date-fns');
const { formatInTimeZone } = require('date-fns-tz');

const BANGKOK_TIME_ZONE = 'Asia/Bangkok';

function nextMonth(year, month) {
  if (month === 12) return { year: year + 1, month: 1 };
  return { year, month: month + 1 };
}

/**
 * Parse only explicit add-event commands. Ambiguous sentences and questions
 * must go through the AI flow so merely asking about a date cannot create data.
 */
function tryStaticParseAddEvent(text, now = new Date()) {
  const normalized = String(text || '').trim();
  const hasAddIntent = /(เพิ่ม|จด|ลง|บันทึก)\s*นัด|ช่วยนัด|นัด.*ให้หน่อย/.test(normalized);
  if (!hasAddIntent) return null;

  const dateMatch = normalized.match(/วันที่\s*(\d{1,2})/);
  const timeMatch = normalized.match(/เวลา\s*(\d{1,2}[:.]\d{2})\s*-\s*(\d{1,2}[:.]\d{2})/);
  if (!dateMatch || !timeMatch) return null;

  const day = Number(dateMatch[1]);
  const startClock = timeMatch[1].replace('.', ':');
  const endClock = timeMatch[2].replace('.', ':');
  const [startHour, startMinute] = startClock.split(':').map(Number);
  const [endHour, endMinute] = endClock.split(':').map(Number);

  if (day < 1 || day > 31 || startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) {
    return null;
  }

  let [year, month] = formatInTimeZone(now, BANGKOK_TIME_ZONE, 'yyyy-MM').split('-').map(Number);
  const buildDateTime = () => {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return {
      date,
      start: parseISO(`${date}T${startClock}:00+07:00`),
      end: parseISO(`${date}T${endClock}:00+07:00`)
    };
  };

  let candidate = buildDateTime();
  if (Number.isNaN(candidate.start.getTime()) || Number.isNaN(candidate.end.getTime()) || candidate.start >= candidate.end) {
    return null;
  }

  // An omitted month means the next occurrence of that day, never a past date.
  if (candidate.start <= now) {
    ({ year, month } = nextMonth(year, month));
    candidate = buildDateTime();
  }

  // Reject impossible dates such as 31 February, which parseISO normalizes.
  if (formatInTimeZone(candidate.start, BANGKOK_TIME_ZONE, 'yyyy-MM-dd') !== candidate.date) return null;

  const title = normalized
    .replace(/วันที่\s*\d{1,2}/, '')
    .replace(/เวลา\s*\d{1,2}[:.]\d{2}\s*-\s*\d{1,2}[:.]\d{2}/, '')
    .replace(/ช่วย(?:เพิ่ม|จด|ลง|บันทึก)?นัด|เพิ่มนัด|จดนัด|ลงนัด|บันทึกนัด|นัดให้หน่อย|ให้เลขา|หน่อย/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!title) return null;
  return {
    summary: title,
    startTime: `${candidate.date}T${startClock}:00+07:00`,
    endTime: `${candidate.date}T${endClock}:00+07:00`
  };
}

module.exports = { tryStaticParseAddEvent };
