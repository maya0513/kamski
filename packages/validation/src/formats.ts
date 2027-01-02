const LOCAL_PART = /^[^\s()<>[\]:;@\\,."]+(?:\.[^\s()<>[\]:;@\\,."]+)*$/u;
const DOMAIN_LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u;
const FINAL_LABEL = /^\p{L}{2,}$/u;
const DATE_FORM = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;

export function scalarLength(value: string): number {
  return [...value.matchAll(/./gsu)].length;
}

const ENCODER = new TextEncoder();

function octetLength(value: string): number {
  return ENCODER.encode(value).length;
}

function validDomain(domain: string): boolean {
  const labels = domain.split(".");
  if (labels.length < 2) {
    return false;
  }
  let finalLabel = "";
  for (const label of labels) {
    if (octetLength(label) > 63 || !DOMAIN_LABEL.test(label)) {
      return false;
    }
    finalLabel = label;
  }
  return FINAL_LABEL.test(finalLabel);
}

export function isEmailAddress(value: string): boolean {
  // The mail limits are octet counts, not character counts: a 64-character
  // Local part of three-byte characters is 192 octets on the wire.
  if (octetLength(value) > 254) {
    return false;
  }
  const at = value.lastIndexOf("@");
  if (at <= 0) {
    return false;
  }
  const local = value.slice(0, at);
  if (octetLength(local) > 64 || !LOCAL_PART.test(local)) {
    return false;
  }
  return validDomain(value.slice(at + 1));
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

export function isCalendarDate(value: string): boolean {
  const match = DATE_FORM.exec(value);
  if (match?.groups === undefined) {
    return false;
  }
  const year = Number(match.groups.year),
    month = Number(match.groups.month),
    day = Number(match.groups.day);
  if (year < 1 || month < 1 || month > 12) {
    return false;
  }
  return day >= 1 && day <= daysInMonth(year, month);
}
