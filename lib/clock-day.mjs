const easternDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Indiana/Indianapolis', year: 'numeric', month: '2-digit', day: '2-digit',
});
const easternClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Indiana/Indianapolis', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function parts(format, date) {
  return Object.fromEntries(format.formatToParts(date).map(p => [p.type, p.value]));
}
export function workDate(date = new Date()) {
  const { year, month, day } = parts(easternDate, date);
  return year + '-' + month + '-' + day;
}
function localMidnight(utcDate) {
  const target = +utcDate;
  let instant = target;
  for (let i = 0; i < 3; i++) {
    const { year, month, day, hour, minute, second } = parts(easternClock, new Date(instant));
    instant += target - Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
  }
  return new Date(instant).toISOString();
}
export function workDayBounds(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2000-01-01' || date > '2099-12-31') return null;
  const utc = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(+utc) || utc.toISOString().slice(0, 10) !== date) return null;
  return { start: localMidnight(utc), end: localMidnight(new Date(+utc + 86400000)) };
}
export function summarizeDay(rows, { start, end }) {
  const startMs = Date.parse(start), endMs = Date.parse(end);
  const shifts = rows.map(shift => ({ ...shift, milliseconds: shift.clock_out
    ? Math.max(0, Math.min(endMs, Date.parse(shift.clock_out)) - Math.max(startMs, Date.parse(shift.clock_in)))
    : null }));
  return { shifts, minutes: Math.floor(shifts.reduce((total, shift) => total + (shift.milliseconds ?? 0), 0) / 60000) };
}
