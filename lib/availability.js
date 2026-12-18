const DAYS = ['sun','mon','tue','wed','thu','fri','sat'];
function validTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}
function normalizeAvailability(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const timezone = String(source.timezone || 'America/Chicago');
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()); }
  catch { throw new Error('Availability timezone must be a valid IANA timezone.'); }
  const startDate = source.startDate ? String(source.startDate) : '';
  const endDate = source.endDate ? String(source.endDate) : '';
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if ((startDate && !datePattern.test(startDate)) || (endDate && !datePattern.test(endDate))) throw new Error('Schedule dates must use YYYY-MM-DD format.');
  if (startDate && endDate && startDate > endDate) throw new Error('Schedule end date must be on or after its start date.');
  const weekly = {};
  for (const day of DAYS) {
    const windows = Array.isArray(source.weekly?.[day]) ? source.weekly[day] : [];
    if (windows.length > 4) throw new Error('Each day can have at most four request windows.');
    weekly[day] = windows.map(window => {
      const start = String(window?.start || ''), end = String(window?.end || '');
      if (!validTime(start) || !validTime(end) || start === end) throw new Error('Each schedule window needs valid, different start and end times (HH:MM).');
      return { start, end };
    });
  }
  return { timezone, startDate, endDate, weekly };
}
function zonedParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit',
    weekday:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value;
  const weekday = get('weekday').toLowerCase().slice(0,3);
  return { date: get('year')+'-'+get('month')+'-'+get('day'), day: DAYS[['sun','mon','tue','wed','thu','fri','sat'].indexOf(weekday)], minute:Number(get('hour'))*60+Number(get('minute')) };
}
function previousDateKey(dateKey) {
  const [y,m,d] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(y,m-1,d)-86400000);
  return date.toISOString().slice(0,10);
}
function inDateRange(dateKey, config) {
  return (!config.startDate || dateKey >= config.startDate) && (!config.endDate || dateKey <= config.endDate);
}
function requestWindowOpen(experience, now = new Date()) {
  const mode = experience?.availabilityMode || 'legacy';
  if (mode === 'always') return true;
  if (mode === 'manual') return experience.manualOpen === true;
  if (mode === 'legacy') {
    const parts = zonedParts(now, process.env.TIME_ZONE || 'America/Chicago');
    return parts.minute >= 16*60+45 && parts.minute < 22*60;
  }
  if (mode !== 'scheduled') return false;
  let config;
  try { config = normalizeAvailability(experience.availability); } catch { return false; }
  const current = zonedParts(now, config.timezone);
  if (inDateRange(current.date, config) && config.weekly[current.day].some(w => {
    const start=Number(w.start.slice(0,2))*60+Number(w.start.slice(3));
    const end=Number(w.end.slice(0,2))*60+Number(w.end.slice(3));
    return start < end ? current.minute >= start && current.minute < end : current.minute >= start;
  })) return true;
  const previousKey = previousDateKey(current.date);
  if (!inDateRange(previousKey, config)) return false;
  const previousDay = DAYS[(DAYS.indexOf(current.day)+6)%7];
  return config.weekly[previousDay].some(w => {
    const start=Number(w.start.slice(0,2))*60+Number(w.start.slice(3));
    const end=Number(w.end.slice(0,2))*60+Number(w.end.slice(3));
    return start > end && current.minute < end;
  });
}
module.exports = { DAYS, normalizeAvailability, requestWindowOpen };
