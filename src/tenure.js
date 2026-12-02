const UNIT_FORMS = Object.freeze({
  days: ['день', 'дня', 'дней'],
  weeks: ['неделя', 'недели', 'недель'],
  months: ['месяц', 'месяца', 'месяцев'],
  years: ['год', 'года', 'лет'],
});

const MAX_TENURE = Object.freeze({
  days: 36500,
  weeks: 5200,
  months: 1200,
  years: 100,
});

function normalizeMilestone(milestone) {
  if (!milestone || typeof milestone.roleId !== 'string') return null;

  const amount = Number.isInteger(milestone.amount)
    ? milestone.amount
    : milestone.days;
  const unit = Number.isInteger(milestone.amount) ? milestone.unit : 'days';

  if (!Number.isInteger(amount) || !Object.hasOwn(MAX_TENURE, unit)) return null;
  if (amount < 1 || amount > MAX_TENURE[unit]) return null;

  return { roleId: milestone.roleId, amount, unit };
}

function formatTenure(milestone) {
  const normalized = normalizeMilestone(milestone);
  if (!normalized) return 'Некорректный срок';

  const lastTwoDigits = normalized.amount % 100;
  const lastDigit = normalized.amount % 10;
  const formIndex = lastTwoDigits >= 11 && lastTwoDigits <= 14
    ? 2
    : lastDigit === 1
      ? 0
      : lastDigit >= 2 && lastDigit <= 4
        ? 1
        : 2;
  return `${normalized.amount} ${UNIT_FORMS[normalized.unit][formIndex]}`;
}

function approximateDays(milestone) {
  const normalized = normalizeMilestone(milestone);
  if (!normalized) return Infinity;

  const multipliers = { days: 1, weeks: 7, months: 365.2425 / 12, years: 365.2425 };
  return normalized.amount * multipliers[normalized.unit];
}

function addCalendarMonths(date, amount) {
  const result = new Date(date);
  const originalDay = result.getUTCDate();
  const monthIndex = result.getUTCMonth() + amount;
  const year = result.getUTCFullYear() + Math.floor(monthIndex / 12);
  const month = monthIndex % 12;

  result.setUTCDate(1);
  result.setUTCFullYear(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDay));
  return result;
}

function hasReachedTenure(joinedAt, milestone, now = new Date()) {
  const normalized = normalizeMilestone(milestone);
  if (!normalized || !(joinedAt instanceof Date) || Number.isNaN(joinedAt.getTime())) return false;

  let dueAt;
  switch (normalized.unit) {
    case 'days':
      dueAt = new Date(joinedAt);
      dueAt.setUTCDate(dueAt.getUTCDate() + normalized.amount);
      break;
    case 'weeks':
      dueAt = new Date(joinedAt);
      dueAt.setUTCDate(dueAt.getUTCDate() + normalized.amount * 7);
      break;
    case 'months':
      dueAt = addCalendarMonths(joinedAt, normalized.amount);
      break;
    case 'years':
      dueAt = addCalendarMonths(joinedAt, normalized.amount * 12);
      break;
    default:
      return false;
  }

  return now.getTime() >= dueAt.getTime();
}

module.exports = {
  MAX_TENURE,
  UNIT_FORMS,
  approximateDays,
  formatTenure,
  hasReachedTenure,
  normalizeMilestone,
};
