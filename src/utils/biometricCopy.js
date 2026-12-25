// Keep the summary short enough to sit beside Wallet protection in Settings.
export function protectionLabel({ opening, sending }) {
  if (opening && sending) return 'App & payments'
  if (opening) return 'When opening'
  return sending ? 'When sending' : 'Off'
}
