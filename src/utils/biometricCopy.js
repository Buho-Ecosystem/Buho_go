// The Settings summary and the choices in the sheet use the same labels.
const choices = [
  { value: 'off', label: 'Off', caption: 'No verification in BuhoGO.' },
  { value: 'sending', label: 'When sending', caption: 'Open freely. Confirm each payment.' },
  { value: 'opening', label: 'When opening', caption: 'Unlock when you open or return to BuhoGO. Pay without another check.' },
]

export const protectionLabel = mode => choices.find(choice => choice.value === mode).label

export function protectionOptions(t) {
  return choices.map(({ value, label, caption }) => ({ value, label: t(label), caption: t(caption) }))
}
