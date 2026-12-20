// Reading and showing birthdays. Used by the bot and, as an identical copy, by the website (web/src/birthday.ts).
// A test checks that both copies stay the same.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export interface Birthday { birthday_month: number; birthday_day: number; birth_year: number | null }

const real = (m: number, d: number, y: number | null) =>
  m >= 1 && m <= 12 && d >= 1 && d <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] && (y === null || (y >= 1900 && y <= 2100)) && (y === null || m !== 2 || d !== 29 || new Date(Date.UTC(y, 1, 29)).getUTCDate() === 29);

// Accepts "14 Mar", "March 14", "14 March 2005", "14/3", "14.03.2005" (day first) and "2005-03-14". Returns null if it can't.
export function parseBirthday(text: string): Birthday | null {
  const s = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  const month = (w: string) => { const i = MONTHS.findIndex((m) => w.startsWith(m.toLowerCase())); return w.length >= 3 && i >= 0 ? i + 1 : 0; };
  let d = 0, m = 0, y: number | null = null, x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = s.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/))) [d, m, y] = [+x[1], +x[2], x[3] ? +x[3] : null];
  else if ((x = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/))) [d, m, y] = [+x[1], month(x[2]), x[3] ? +x[3] : null];
  else if ((x = s.match(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/))) [m, d, y] = [month(x[1]), +x[2], x[3] ? +x[3] : null];
  return real(m, d, y) ? { birthday_month: m, birthday_day: d, birth_year: y } : null;
}

type HasBirthday = { birthday_month?: number | null; birthday_day?: number | null; birth_year?: number | null };
export const formatBirthday = (p: HasBirthday) => p.birthday_month && p.birthday_day ? `${p.birthday_day} ${MONTHS[p.birthday_month - 1]}${p.birth_year ? ' ' + p.birth_year : ''}` : '';

export const birthdayWhen = (days: number) => days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;

// "turns 21 in 3 days (Sat 14 Mar)" for a row of people_status.
export function birthdaySoon(p: { days_to_birthday?: number | null; turns?: number | null; next_birthday?: string | null }) {
  if (p.days_to_birthday == null) return '';
  const date = p.next_birthday ? new Date(String(p.next_birthday).slice(0, 10) + 'T00:00:00Z') : null;
  const day = date ? ` (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]})` : '';
  return `${p.turns ? `turns ${p.turns} ` : 'birthday '}${birthdayWhen(p.days_to_birthday)}${p.days_to_birthday > 0 ? day : ''}`;
}
