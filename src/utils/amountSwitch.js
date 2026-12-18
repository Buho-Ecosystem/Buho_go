/**
 * Switching the unit an amount is typed in (Bitcoin, the person's currency,
 * a recipient's currency) keeps the amount. One rule for every amount field:
 * the send sheet, batch send and the amount keypad.
 *
 * - Switching writes the amount in the new unit. A conversion is rounded, so
 *   what was typed is kept beside it: { value, unit, sats, shown }.
 * - Switching back without an edit restores exactly what was typed, so
 *   ₿ 6,251 never returns as ₿ 6,250 and €5.00 never as €4.99.
 * - An edit makes the figure on screen the new amount: what was kept only
 *   counts while the field still shows the conversion (keptAmount).
 *
 * Free of Vue and of rates: the caller says what the amount is in sats and
 * how sats are written in the unit switched to.
 */

/**
 * What was typed before the switch, while the field still shows its
 * conversion; null once the field was edited, emptied or reset.
 *
 * @param {object|null} kept
 * @param {{ value: string, unit: string }} field - what the field holds now
 * @returns {object|null}
 */
export function keptAmount(kept, { value, unit }) {
  return kept && kept.shown === value && kept.unit !== unit ? kept : null
}

/**
 * The field after switching to `unit`.
 *
 * @param {{ value: string, unit: string, sats: number, kept?: object|null }} field
 *   `sats` is the amount the field stands for; `kept` as returned last time.
 * @param {string} unit - the unit switched to
 * @param {(sats: number) => string} written - sats written in that unit
 * @returns {{ value: string, unit: string, kept: object|null }}
 */
export function switchAmountUnit(field, unit, written) {
  const kept = keptAmount(field.kept, field)
  if (kept?.unit === unit) return { value: kept.value, unit, kept: null }
  if (!(field.sats > 0)) return { value: '', unit, kept: null }
  const shown = written(field.sats)
  const typed = kept || { value: field.value, unit: field.unit, sats: field.sats }
  return { value: shown, unit, kept: { ...typed, shown } }
}
