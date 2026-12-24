<template>
  <!--
    A split payee row: tapping the ROW navigates to the contact's
    page, and the capsule button on the right performs the primary
    action (pay) with its own distinct hit target. Two zones, one
    row, no chevron — the capsule anchors the right edge. The method and unread count share the avatar.
  -->
  <div class="payee-row">
    <button
      type="button"
      class="payee-open"
      @click="$emit('open', entry)"
    >
      <!-- Avatar: their picture, else the first character of their name. -->
      <span class="payee-avatar-wrap">
        <ContactAvatar
          class="payee-avatar"
          :entry="entry"
        />
        <ContactPaymentBadge v-if="isPayable" :entry="entry" />
        <!-- Unread chat messages: a pin on the avatar's corner, so the
             row keeps its layout. -->
        <span v-if="unread > 0" class="payee-unread" role="img" :aria-label="`${$t('New messages')}: ${unread}`">{{ unreadBadge }}</span>
      </span>

      <span class="payee-copy">
        <span class="payee-name">{{ displayName }}</span>
        <!-- Identity-only Nostr contact: saved (or restored) without a
             current address. Calm, not an error — their page explains
             and re-checks. -->
        <span v-if="!isPayable" class="payee-unavailable">{{ $t('No address yet') }}</span>
      </span>

    </button>

    <button
      v-if="isPayable"
      type="button"
      class="payee-pay"
      :aria-label="$t('Pay {name}', { name: displayName })"
      @click.stop="$emit('pay', entry)"
    >
      {{ $t('Pay') }}
    </button>
  </div>
</template>

<script>
import ContactAvatar from './ContactAvatar.vue'
import ContactPaymentBadge from './ContactPaymentBadge.vue'
import { contactDisplayName } from '../../utils/contactDisplay.js'

export default {
  name: 'AddressBookEntry',
  components: { ContactAvatar, ContactPaymentBadge },
  props: {
    entry: {
      type: Object,
      required: true
    },
    /** Unread chat messages from this contact (0: no badge). */
    unread: {
      type: Number,
      default: 0
    }
  },
  emits: ['pay', 'open'],
  computed: {
    unreadBadge() {
      return this.unread > 99 ? '99+' : String(this.unread)
    },
    displayName() {
      return contactDisplayName(this.entry, this.$t)
    },
    displayAddress() {
      return this.entry.address || this.entry.lightningAddress || ''
    },
    /**
     * Whether this entry has a usable payment destination right now.
     * The only entries this flags false are identity-only Nostr
     * contacts whose `address` hasn't been resolved yet.
     */
    isPayable() {
      return !!this.displayAddress
    }
  }
}
</script>

<style scoped>
.payee-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  flex-wrap: wrap;
  min-height: 62px;
  padding: 10px 2px;
  border: 0;
  background: none;
  text-align: left;
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.payee-open {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1 1 10rem;
  min-width: 0;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.payee-open:focus-visible,
.payee-pay:focus-visible {
  outline: 2px solid var(--brand-accent);
  outline-offset: 2px;
  border-radius: 8px;
}

.payee-row + .payee-row {
  border-top: 1px solid var(--border-card);
}

.payee-row:active {
  background: rgba(127, 127, 127, 0.06);
}

.payee-avatar-wrap {
  position: relative;
  display: flex;
  flex-shrink: 0;
}

.payee-unread {
  position: absolute;
  top: -4px;
  right: -6px;
  min-width: 18px;
  height: 17px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  border: 2px solid var(--bg-primary);
  border-radius: 999px;
  background: var(--brand-accent);
  color: #04150b;
  font: 800 9px/1 'Manrope', sans-serif;
  pointer-events: none;
}

.payee-avatar {
  width: 40px;
  height: 40px;
  min-width: 40px;
  border-radius: 50%;
  overflow: hidden;
  flex-shrink: 0;
}

.payee-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.payee-name {
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}

.payee-unavailable {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

/* The capsule action: its own pressable target on the row's right
   edge, visually distinct from the navigation row. */
.payee-pay {
  flex: 0 0 auto;
  margin-left: auto;
  min-height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  font-family: 'Manrope', sans-serif;
  font-size: 0.75rem;
  font-weight: 750;
  letter-spacing: 0.04em;
  color: var(--brand-accent-text, var(--color-green));
  background: var(--brand-accent-soft);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform 0.1s ease;
}

.payee-pay:active {
  transform: scale(0.95);
}
</style>
