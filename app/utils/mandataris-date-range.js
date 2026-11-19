/**
 * Formats a single mandataris date for display.
 *
 * The values come straight from SPARQL (`mandaat:start` / `mandaat:einde`), so they can be
 * full `xsd:dateTime` literals. The author only needs the day, month and year, so the time
 * part is dropped. Empty or malformed values render as an empty string instead of
 * "Invalid Date", which keeps the pill and the exported HTML clean.
 */
export function formatMandatarisDate(value) {
  if (!value) return '';

  const date = new Date(value);
  if (isNaN(date.getTime())) return '';

  // dd-mm-yyyy, matching the format used elsewhere in the application.
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${date.getFullYear()}`;
}

/**
 * Formats the mandate period for display next to the mandataris name.
 *
 * A mandate may still be running, in which case there is no end date. Showing only the
 * available side (instead of "01-01-2020 - ") keeps the pill readable. When both sides
 * exist they are joined with a dash, matching the existing mandatee tables.
 */
export function formatMandatarisPeriod(start, end) {
  const startDate = formatMandatarisDate(start);
  const endDate = formatMandatarisDate(end);

  if (startDate && endDate) {
    return `${startDate} - ${endDate}`;
  }
  return startDate || endDate;
}
