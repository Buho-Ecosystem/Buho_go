<template>
  <q-dialog
    v-model="show"
    persistent
    maximized
    transition-show="fade"
    transition-hide="fade"
    class="payment-confirmation"
    @hide="$emit('hidden')"
  >
    <!--
      The whole surface is the dismiss target: one tap anywhere closes it.
      Interactive children (save, link, secret) stop propagation so acting
      on them never doubles as a dismissal.
    -->
    <div
      class="confirmation-backdrop"
      :class="$q.dark.isActive ? 'backdrop-dark' : 'backdrop-light'"
      @click="closeNow"
    >
      <div class="confirmation-content">
        <!--
          Success animation. The shared SuccessCheckmark primitive
          owns the visual; we just gate it on the local
          `showAnimation` flag so the entrance is synced with the
          rest of this surface's fade-in sequence.
        -->
        <!-- A payment still on its way is not a paid one: a neutral mark,
             never the success check. The label says what it is. -->
        <div
          v-if="pending"
          class="pending-mark"
          :class="[{ 'fade-in': showAnimation }, $q.dark.isActive ? 'pending-mark--dark' : 'pending-mark--light']"
          aria-hidden="true"
        >
          <Icon icon="tabler:clock" width="52" height="52" />
        </div>
        <SuccessCheckmark v-else :animate="showAnimation" :accent="accentColor" />

        <!-- Amount Display. The amount + fiat lines are hidden when we
             can't determine the paid amount (zero-amount invoice paid via
             the Spark event path, which carries no amount info). The
             "Bitcoin received" label still shows so the user gets clear
             confirmation. -->
        <div class="amount-section" :class="{ 'fade-in': showAmount }">
          <div class="amount-label" :class="$q.dark.isActive ? 'text-grey-4' : 'text-grey-6'">
            {{ label || $t('Bitcoin received') }}
          </div>
          <div v-if="amount > 0" class="amount-value" :class="$q.dark.isActive ? 'text-white' : 'text-grey-9'">
            {{ formatAmount(amount) }}
          </div>
          <div v-if="amount > 0 && fiatAmount" class="fiat-value" :class="$q.dark.isActive ? 'text-grey-5' : 'text-grey-6'">
            {{ fiatAmount }}
          </div>
          <!-- What the payment cost, when the paying wallet reported it. -->
          <div v-if="amount > 0 && feeSats > 0" class="fiat-value" :class="$q.dark.isActive ? 'text-grey-5' : 'text-grey-6'">
            {{ $t('Network fee') }} · {{ formatAmount(feeSats) }}
          </div>
          <!--
            Recipient line. Renders just below the amount because it's
            context for the *amount*, not a footer afterthought. Used by
            the send-success flow; receive/withdraw don't pass it.
          -->
          <!-- A verified business: named as on the sheet and the receipt,
               with its mark and the seal. -->
          <div v-if="verifiedRecipient" class="verified-recipient">
            <BrantaMerchantMark :verification="verifiedRecipient" :size="28" decorative />
            <span class="verified-recipient-name">{{ namedRecipient(verifiedRecipient.name) }}</span>
            <span class="verified-recipient-seal" role="img" :aria-label="$t('Verified business')">
              <Icon icon="tabler:rosette-discount-check-filled" width="16" height="16" />
            </span>
          </div>
          <div
            v-else-if="recipient"
            class="recipient-line"
            :class="$q.dark.isActive ? 'text-grey-5' : 'text-grey-6'"
          >
            {{ namedRecipient(recipient) }}
          </div>
          <div v-if="payingWallet && (pending || (!verifiedRecipient && !recipient))" class="payment-followup">
            <span>{{ $t('From {wallet}', { wallet: payingWallet }) }}</span>
            <button type="button" @click.stop="viewPayment">
              {{ hasReceipt ? $t('View receipt') : $t('View history') }}
              <Icon icon="tabler:chevron-right" width="16" height="16" />
            </button>
          </div>
          <!-- Where a payment that is still on its way can be followed. -->
          <div
            v-if="pending"
            class="pending-note"
            :class="$q.dark.isActive ? 'text-grey-4' : 'text-grey-7'"
            role="status"
          >
            {{ $t('It is not confirmed yet. History shows when it has arrived.') }}
          </div>
        </div>

        <!--
          LUD-21 delivery status — a fiat-payout send (ChapSmart/Tando/Bitzed)
          confirms, live, that the local currency actually landed on the
          recipient's mobile-money account, with the receipt id + verified name.
        -->
        <div
          v-if="deliveryStatus"
          class="delivery-status"
          :class="[$q.dark.isActive ? 'delivery-status--dark' : 'delivery-status--light', { 'fade-in': showAmount }]"
        >
          <template v-if="deliveryStatus.delivered">
            <Icon icon="tabler:circle-check-filled" width="18" height="18" class="delivery-status-ok" />
            <div class="delivery-status-text">
              <div class="delivery-status-title">{{ $t('Delivered') }}</div>
              <div v-if="deliveryStatus.recipient || deliveryStatus.receipt" class="delivery-status-sub">
                <span v-if="deliveryStatus.recipient">{{ deliveryStatus.recipient }}</span>
                <span v-if="deliveryStatus.recipient && deliveryStatus.receipt"> · </span>
                <span v-if="deliveryStatus.receipt">{{ $t('Receipt') }} {{ deliveryStatus.receipt }}</span>
              </div>
            </div>
          </template>
          <template v-else-if="!deliveryStatus.done">
            <q-spinner size="16px" :color="$q.dark.isActive ? 'grey-5' : 'grey-7'" />
            <div class="delivery-status-text">
              <div class="delivery-status-title">{{ $t('Confirming delivery…') }}</div>
            </div>
          </template>
          <template v-else>
            <Icon icon="tabler:clock" width="18" height="18" class="delivery-status-pending" />
            <div class="delivery-status-text">
              <div class="delivery-status-title">{{ $t('Delivery in progress') }}</div>
              <div class="delivery-status-sub">{{ $t('It can take a moment to reach the recipient') }}</div>
            </div>
          </template>
        </div>

        <!--
          LUD-09 successAction — the recipient's post-payment message. Shown as
          a distinct card (not the faint footer `description`) because it can
          carry a link to open or a one-time secret to copy. Opening the link
          or copying the secret cancels automatic dismissal.
        -->
        <div
          v-if="successAction"
          class="success-action-area"
          :class="{ 'fade-in': showAmount }"
        >
          <div
            class="success-action-card"
            :class="$q.dark.isActive ? 'sa-card-dark' : 'sa-card-light'"
          >
            <!-- A `url` action without a description is a bare call to action,
                 so it skips the generic caption. -->
            <div
              v-if="successAction.tag !== 'url' || successAction.description"
              class="success-action-label"
              :class="$q.dark.isActive ? 'text-grey-5' : 'text-grey-6'"
            >
              {{ $t('From the recipient') }}
            </div>

            <!-- message: plain text -->
            <div
              v-if="successAction.tag === 'message'"
              class="success-action-text"
              :class="$q.dark.isActive ? 'text-white' : 'text-grey-9'"
            >
              {{ successAction.message }}
            </div>

            <!-- url: the recipient's note, then the destination itself on the
                 pill so the payer sees where the tap leads before taking it.
                 openInAppBrowser opens a new tab on web and an in-app view
                 (Custom Tab / SFSafariViewController) on native. -->
            <template v-else-if="successAction.tag === 'url'">
              <div
                v-if="successAction.description"
                class="success-action-text"
                :class="$q.dark.isActive ? 'text-white' : 'text-grey-9'"
              >
                {{ successAction.description }}
              </div>
              <button
                type="button"
                class="success-action-open"
                :class="$q.dark.isActive ? 'sa-open-dark' : 'sa-open-light'"
                @click.stop="openSuccessActionUrl"
              >
                <span class="success-action-open-label">{{ successActionUrlLabel }}</span>
                <Icon icon="tabler:external-link" width="16" height="16" class="success-action-open-icon" />
              </button>
            </template>

            <!-- aes: decrypted secret (tap to copy), or a graceful failure note -->
            <template v-else-if="successAction.tag === 'aes'">
              <div
                v-if="successAction.description"
                class="success-action-text"
                :class="$q.dark.isActive ? 'text-white' : 'text-grey-9'"
              >
                {{ successAction.description }}
              </div>
              <div v-if="successAction.decryptError" class="success-action-error">
                {{ $t('Could not decrypt the message') }}
              </div>
              <button
                v-else
                type="button"
                class="success-action-secret"
                :class="$q.dark.isActive ? 'sa-secret-dark' : 'sa-secret-light'"
                @click.stop="copySecret"
              >
                <span class="success-action-secret-text">{{ successAction.secret }}</span>
                <Icon icon="tabler:copy" width="16" height="16" />
              </button>
            </template>
          </div>
        </div>

        <!--
          Save-to-Contacts opt-in. Fades in with the countdown block so
          the celebration peak (checkmark + amount) isn't competing for
          attention. Tapping it dismisses the modal and emits up to the
          parent, which opens the save-contact dialog.
        -->
        <div
          v-if="showSaveContact"
          class="save-contact-area"
          :class="{ 'fade-in': showFooter }"
        >
          <q-btn
            outline
            no-caps
            rounded
            class="save-contact-btn"
            :class="$q.dark.isActive ? 'save-contact-btn-dark' : 'save-contact-btn-light'"
            @click.stop="onSaveContactClicked"
          >
            <Icon icon="tabler:user-plus" width="16" height="16" class="q-mr-xs" />
            {{ saveContactLabel || $t('Save to Contacts') }}
          </q-btn>
        </div>
      </div>

      <!-- Bottom area: the close button, the dismissal hint and the
           description. The screen closes on its own and any tap closes it
           sooner; the button is the way to close it for a keyboard, a switch
           or a screen reader, none of which can tap "anywhere". -->
      <div class="bottom-area">
        <button
          type="button"
          class="done-btn"
          :class="{ 'fade-in': showFooter }"
          @click.stop="closeNow"
        >
          {{ $t('Done') }}
        </button>
        <div
          class="dismiss-hint"
          :class="[{ 'fade-in': showFooter }, $q.dark.isActive ? 'text-grey-6' : 'text-grey-5']"
        >
          {{ $t('Tap anywhere to close') }}
        </div>

        <div
          v-if="description"
          class="description-section"
          :class="[{ 'fade-in': showFooter }, $q.dark.isActive ? 'desc-dark' : 'desc-light']"
        >
          {{ description }}
        </div>
      </div>

      <!-- Confetti particles (disabled for now — keep for future use)
      <div class="confetti-container" v-if="showConfetti">
        <div v-for="i in 24" :key="i" class="confetti" :style="getConfettiStyle(i)"></div>
      </div>
      -->

    </div>
  </q-dialog>
</template>

<script>
import { Icon } from '@iconify/vue';
import { formatAmount as formatAmountUtil } from '../utils/amountFormatting.js';
import { useWalletStore } from '../stores/wallet';
import { copySensitive } from '../utils/sensitiveClipboard.js';
import SuccessCheckmark from './SuccessCheckmark.vue';
import BrantaMerchantMark from './BrantaMerchantMark.vue';
import { openInAppBrowser } from '../utils/inAppBrowser.js';
import { formatSuccessActionUrl } from '../utils/successAction.js';

// The timer starts after the 700 ms entrance: 6.3 seconds here gives every
// confirmation seven seconds from opening. A tap anywhere closes sooner.
const AUTO_CLOSE_SECONDS = 6.3;

export default {
  name: 'PaymentConfirmation',
  components: { Icon, SuccessCheckmark, BrantaMerchantMark },
  props: {
    modelValue: {
      type: Boolean,
      default: false
    },
    amount: {
      type: Number,
      default: 0
    },
    fiatAmount: {
      type: String,
      default: ''
    },
    /**
     * The fee the paying wallet reported for this payment, in sats. Shown
     * in one line only for a figure above zero: several wallets answer 0
     * when they report no fee, so a zero never reads as "Free" here.
     */
    feeSats: {
      type: Number,
      default: null
    },
    description: {
      type: String,
      default: ''
    },
    label: {
      type: String,
      default: ''
    },
    accentColor: {
      type: String,
      default: 'green'
    },
    /**
     * The payment is still on its way: the wallet has it but has not said
     * it is paid. The screen then shows a neutral mark in place of the
     * success check and says where the payment can be followed.
     */
    pending: {
      type: Boolean,
      default: false
    },
    payingWallet: { type: String, default: '' },
    hasReceipt: { type: Boolean, default: false },
    /**
     * Counterparty for this transaction (display string, e.g. a
     * Lightning address or contact name). Renders
     * as "To {recipient}" by default. The send flow passes this; the
     * receive and withdraw flows leave it empty.
     */
    recipient: {
      type: String,
      default: ''
    },
    /**
     * Words before `recipient`. Left out, the line reads "To {name}" in the
     * app's language. A caller can pass its own prefix, or '' to show the
     * recipient bare.
     */
    recipientPrefix: {
      type: String,
      default: null
    },
    /**
     * The business that was paid, as its check was saved ({ name, logoUrl,
     * logoLightUrl, environment }). Named in place of the plain recipient
     * line; the receipt keeps the saved check.
     */
    verifiedRecipient: {
      type: Object,
      default: null
    },
    /**
     * Shows a "Save to Contacts" button below the amount. The click is
     * forwarded via `save-contact-clicked` so the parent can run the save
     * flow. If the user dismisses the modal without tapping the button,
     * they've opted out — no dialog should pop afterwards.
     */
    showSaveContact: {
      type: Boolean,
      default: false
    },
    /** Override the save-button label if a host wants different copy. */
    saveContactLabel: {
      type: String,
      default: ''
    },
    /**
     * LUD-09 successAction returned by the recipient, already resolved for
     * display: { tag:'message', message }, { tag:'url', description, url }, or
     * { tag:'aes', description, secret, decryptError }. Opening a link or
     * copying a secret cancels auto-close so the screen remains available.
     */
    successAction: {
      type: Object,
      default: null
    },
    /**
     * LUD-21 delivery status for a fiat-payout send, updated live as we poll
     * the provider's verify URL: { settled, delivered, receipt, recipient,
     * amount, done }. `done` marks the poll terminal. null on ordinary sends.
     */
    deliveryStatus: {
      type: Object,
      default: null
    }
  },
  emits: ['update:modelValue', 'closed', 'hidden', 'view-payment', 'save-contact-clicked'],
  setup() {
    const walletStore = useWalletStore();
    return {
      walletStore
    };
  },
  data() {
    return {
      showAnimation: false,
      showAmount: false,
      showFooter: false,
      showConfetti: false,
      closeTimer: null,
      animationTimeout: null,
    }
  },
  computed: {
    show: {
      get() {
        return this.modelValue
      },
      set(value) {
        this.$emit('update:modelValue', value)
      }
    },
    /**
     * A fiat-payout delivery that is still confirming holds the screen open —
     * an in-flight process must never vanish mid-report. Everything else
     * uses the shared auto-close timer; a tap anywhere closes sooner.
     */
    holdsOpen() {
      return !!this.deliveryStatus && !this.deliveryStatus.done
    },
    /**
     * The destination of a LUD-09 `url` action, shortened for the pill. Shown
     * instead of a generic "Open link" so the payer reads the host before
     * tapping — the link may point anywhere, not just at the paid service.
     */
    successActionUrlLabel() {
      return formatSuccessActionUrl(this.successAction?.url)
    }
  },
  watch: {
    modelValue(newVal) {
      if (newVal) {
        this.startAnimationSequence()
      } else {
        this.cleanup()
      }
    },
    // The hold has a live input — the LUD-21 delivery poll — so when it
    // releases mid-view (delivery confirms) the timer must start then, and
    // if a fresh poll ever re-arms it, stop again.
    holdsOpen(holding) {
      if (!this.modelValue || !this.showFooter) return
      if (holding) {
        this.clearCloseTimer()
      } else {
        this.startCloseTimer()
      }
    }
  },
  beforeUnmount() {
    this.cleanup()
  },
  methods: {
    /** "To Anna": the recipient with the words before it (see `recipientPrefix`). */
    namedRecipient(name) {
      return this.recipientPrefix === null ? this.$t('To {name}', { name }) : `${this.recipientPrefix}${name}`
    },

    startAnimationSequence() {
      this.showAnimation = false
      this.showAmount = false
      this.showFooter = false
      this.showConfetti = false

      setTimeout(() => {
        this.showAnimation = true
        // this.showConfetti = true // confetti disabled for now
      }, 80)

      setTimeout(() => {
        this.showAmount = true
      }, 380)

      setTimeout(() => {
        this.showFooter = true
        if (!this.holdsOpen) {
          this.startCloseTimer()
        }
      }, 700)
    },

    startCloseTimer() {
      this.clearCloseTimer()
      this.closeTimer = setTimeout(() => this.closeNow(), AUTO_CLOSE_SECONDS * 1000)
    },

    clearCloseTimer() {
      if (this.closeTimer) {
        clearTimeout(this.closeTimer)
        this.closeTimer = null
      }
    },

    viewPayment() {
      this.cleanup()
      this.$emit('view-payment')
    },

    closeNow() {
      this.cleanup()
      this.show = false
      this.$emit('closed')
    },

    /**
     * User opted in to saving the recipient. Dismiss the modal first so
     * the parent's save-contact dialog opens onto a clean stack — no
     * stacked modals, no lingering checkmark. Parent listens on
     * `save-contact-clicked` to drive the dialog.
     */
    onSaveContactClicked() {
      this.cleanup()
      this.show = false
      this.$emit('save-contact-clicked')
      // We deliberately do NOT emit 'closed' here. The parent treats
      // 'closed' as "user dismissed without saving"; the save click is
      // a separate, explicit signal.
    },

    cleanup() {
      this.clearCloseTimer()
      if (this.animationTimeout) {
        clearTimeout(this.animationTimeout)
        this.animationTimeout = null
      }
    },

    formatAmount(sats) {
      if (!sats) return formatAmountUtil(0, this.walletStore.useBip177Format);
      return formatAmountUtil(sats, this.walletStore.useBip177Format);
    },

    /**
     * Copy a decrypted `aes` secret. Uses the sensitive-clipboard helper so the
     * value is wiped after a short window — it's proof-of-payment material the
     * user can also re-copy later from Transaction Details.
     */
    /**
     * Open a LUD-09 `url` successAction (a receipt, a group invite, a download).
     * Scheme-validated upstream to http(s); the destination is on the button the
     * user tapped, so nothing opens that they haven't read. New tab on web,
     * in-app view on native.
     */
    openSuccessActionUrl() {
      const url = this.successAction?.url;
      if (!url) return;
      // The user is acting on the content — the screen must not vanish
      // beneath them while they are away in the browser. From here on it
      // waits for their tap.
      this.clearCloseTimer();
      openInAppBrowser(url);
    },

    async copySecret() {
      const secret = this.successAction?.secret;
      if (!secret) return;
      this.clearCloseTimer();
      try {
        await copySensitive(secret);
        this.$q.notify({ type: 'positive', message: this.$t('Copied') });
      } catch (err) {
        console.error('[PaymentConfirmation] copy failed:', err);
        this.$q.notify({ type: 'negative', message: this.$t("Couldn't copy") });
      }
    },

    getConfettiStyle(index) {
      const greenColors = ['#34C759', '#FFD43B', '#3B82F6', '#8B5CF6', '#F59E0B']
      const orangeColors = ['#F7931A', '#FFD43B', '#34C759', '#FF9500', '#FFCC00']
      const colors = this.accentColor === 'orange' ? orangeColors : greenColors
      const color = colors[index % colors.length]
      const left = Math.random() * 100
      const animDuration = 1.4 + Math.random() * 0.6
      const animDelay = Math.random() * 0.3
      const size = 6 + Math.random() * 5

      return {
        left: `${left}%`,
        backgroundColor: color,
        width: `${size}px`,
        height: `${size}px`,
        animationDuration: `${animDuration}s`,
        animationDelay: `${animDelay}s`
      }
    }
  }
}
</script>

<style scoped>
.payment-confirmation :deep(.q-dialog__inner) {
  padding: 0;
}

.confirmation-backdrop {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  overflow: hidden;
}

.backdrop-dark {
  background: #0C0C0C;
}

.backdrop-light {
  background: var(--bg-primary);
}

.confirmation-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rem;
  padding: 2rem;
  z-index: 10;
}

/*
  Checkmark animation, success circle, and pulse ring now live in
  `SuccessCheckmark.vue` so batch and internal-transfer surfaces can
  reuse the exact same visual moment without depending on this
  modal.
*/

/* Amount Section */
.amount-section {
  text-align: center;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.amount-section.fade-in {
  opacity: 1;
  transform: translateY(0);
}

/* The mark of a payment still on its way: the success mark's size, no colour of success. */
.pending-mark {
  width: 110px;
  height: 110px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.pending-mark.fade-in {
  opacity: 1;
}

.pending-mark--dark {
  background: rgba(255, 255, 255, 0.08);
  color: #d1d5db;
}

.pending-mark--light {
  background: rgba(0, 0, 0, 0.06);
  color: #4b5563;
}

.pending-note {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  margin: 0.75rem auto 0;
  max-width: 280px;
}

.amount-label {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  margin-bottom: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.12em;
}

.amount-value {
  font-family: 'Manrope', sans-serif;
  font-size: 3rem;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.1;
}

.fiat-value {
  font-family: 'Manrope', sans-serif;
  font-size: 18px;
  font-weight: 500;
  margin-top: 0.5rem;
  opacity: 0.7;
}

/*
  Recipient line. Sits just under the fiat value with restrained
  styling so the amount stays the visual anchor. Truncates with
  ellipsis on narrow viewports rather than wrapping into the layout.
*/
.verified-recipient {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  max-width: 300px;
  margin: 0.9rem auto 0;
  font-family: 'Manrope', sans-serif;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text-primary);
}
.verified-recipient-name { min-width: 0; overflow-wrap: anywhere; }
.verified-recipient-seal { display: inline-flex; flex: none; color: var(--brand-accent-text); }

.payment-followup {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 8px;
  margin-top: 8px;
  color: var(--text-secondary);
  font-size: 14px;
  overflow-wrap: anywhere;
}
.payment-followup button {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0;
  background: none;
  border: none;
  color: var(--brand-accent-text);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.recipient-line {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  margin-top: 0.75rem;
  max-width: 280px;
  margin-left: auto;
  margin-right: auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/*
  Save-to-Contacts area. Sits between the amount block and the bottom
  countdown/close area so it reads as context for the just-sent
  amount, not as a footer afterthought.
*/
.save-contact-area {
  display: flex;
  justify-content: center;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.save-contact-area.fade-in {
  opacity: 1;
  transform: translateY(0);
}

.save-contact-btn {
  padding: 10px 22px;
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.save-contact-btn-dark {
  color: #FFF;
  border-color: rgba(255, 255, 255, 0.18);
}

.save-contact-btn-dark:hover {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.28);
}

.save-contact-btn-light {
  color: var(--text-primary);
  border-color: var(--border-card);
}

.save-contact-btn-light:hover {
  background: rgba(0, 0, 0, 0.03);
}

/* Bottom area: countdown + description, anchored toward bottom */
.bottom-area {
  position: absolute;
  left: 0;
  right: 0;
  bottom: max(2rem, env(safe-area-inset-bottom, 2rem));
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.25rem;
  z-index: 10;
  padding: 0 1.5rem;
}

.dismiss-hint {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  letter-spacing: 0.01em;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.dismiss-hint.fade-in {
  opacity: 0.75;
  transform: translateY(0);
}

/* Close button: a real control, at least 44pt tall, in the neutral tone so
   the checkmark stays the one accent on the screen. */
.done-btn {
  min-width: 168px;
  min-height: 48px;
  padding: 10px 28px;
  border: 0;
  border-radius: var(--radius-pill);
  font-family: 'Manrope', sans-serif;
  font-size: 1rem;
  font-weight: 600;
  cursor: pointer;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}
.done-btn.fade-in {
  opacity: 1;
  transform: translateY(0);
}
.backdrop-dark .done-btn { background: rgba(255, 255, 255, 0.12); color: #fff; }
.backdrop-light .done-btn { background: var(--btn-neutral-bg); color: var(--btn-neutral-fg); }
.done-btn:focus-visible { outline-offset: 3px; }
.backdrop-dark .done-btn:focus-visible { outline: 2px solid #fff; }
.backdrop-light .done-btn:focus-visible { outline: 2px solid var(--btn-neutral-bg); }

/* Description (e.g. "BuhoGO Payment") — centered footer */
.description-section {
  text-align: center;
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.02em;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
  transition-delay: 0.08s;
  max-width: 320px;
  line-height: 1.4;
  word-break: break-word;
}

.description-section.fade-in {
  opacity: 1;
  transform: translateY(0);
}

.desc-dark {
  color: rgba(255, 255, 255, 0.45);
}

.desc-light {
  color: rgba(0, 0, 0, 0.45);
}

/* LUD-09 successAction card */
/* LUD-21 delivery status: a compact live confirmation row (fiat landed). */
.delivery-status {
  width: 100%;
  max-width: 340px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  text-align: left;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}
.delivery-status.fade-in { opacity: 1; transform: translateY(0); }
.delivery-status--dark { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.1); }
.delivery-status--light { background: rgba(0, 0, 0, 0.03); border: 1px solid var(--border-card); }
.delivery-status-ok { color: #34C759; flex-shrink: 0; }
.delivery-status-pending { color: #F59E0B; flex-shrink: 0; }
.delivery-status-text { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.delivery-status-title { font-family: 'Manrope', sans-serif; font-size: 14px; font-weight: 700; color: var(--text-primary); }
.delivery-status-sub {
  font-family: 'Manrope', sans-serif;
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-word;
}

.success-action-area {
  width: 100%;
  display: flex;
  justify-content: center;
  opacity: 0;
  transform: translateY(8px);
  transition: opacity 0.4s cubic-bezier(0.2, 0.7, 0.2, 1),
              transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1);
}

.success-action-area.fade-in {
  opacity: 1;
  transform: translateY(0);
}

.success-action-card {
  width: 100%;
  max-width: 340px;
  border-radius: 16px;
  padding: 1rem 1.125rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.625rem;
  text-align: center;
}

.sa-card-dark {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.sa-card-light {
  background: rgba(0, 0, 0, 0.03);
  border: 1px solid var(--border-card);
}

.success-action-label {
  font-family: 'Manrope', sans-serif;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.1em;
}

.success-action-text {
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
  max-height: 38vh;
  overflow-y: auto;
}

.success-action-error {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  color: #FF6B6B;
}

/* url action: a single elegant "open" pill (new tab on web, in-app on native). */
.success-action-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  max-width: 100%;
  padding: 0.625rem 1rem;
  border-radius: 12px;
  border: 1px solid;
  background: transparent;
  cursor: pointer;
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 600;
  transition: filter 0.15s ease, transform 0.08s ease;
}

.success-action-open:hover { filter: brightness(1.06); }
.success-action-open:active { transform: scale(0.98); }

.sa-open-dark {
  border-color: rgba(255, 255, 255, 0.25);
  color: #FFF;
}

.sa-open-light {
  border-color: var(--border-card);
  color: var(--text-primary);
}

.success-action-open-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.success-action-open-icon {
  flex-shrink: 0;
  opacity: 0.7;
}

/* Decrypted secret: a tap-to-copy chip styled to read as "copyable value". */
.success-action-secret {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  max-width: 100%;
  padding: 0.625rem 0.875rem;
  border-radius: 12px;
  border: 1px dashed;
  background: transparent;
  cursor: pointer;
  font-family: inherit;
}

.sa-secret-dark {
  border-color: rgba(255, 255, 255, 0.25);
  color: #FFF;
}

.sa-secret-light {
  border-color: var(--border-card);
  color: var(--text-primary);
}

.success-action-secret-text {
  font-family: 'SF Mono', ui-monospace, 'Roboto Mono', monospace;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  word-break: break-all;
  text-align: left;
}

/* Confetti */
.confetti-container {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: hidden;
}

.confetti {
  position: absolute;
  top: -10px;
  border-radius: 2px;
  animation: confetti-fall linear forwards;
}

@keyframes confetti-fall {
  0% {
    transform: translateY(0) rotate(0deg);
    opacity: 1;
  }
  100% {
    transform: translateY(100vh) rotate(540deg);
    opacity: 0;
  }
}

/* Reduced motion: disable all entry/exit animation */
@media (prefers-reduced-motion: reduce) {
  .success-animation,
  .amount-section,
  .pending-mark,
  .success-action-area,
  .done-btn,
  .dismiss-hint,
  .description-section {
    transition: none !important;
    animation: none !important;
    transform: none !important;
    opacity: 1 !important;
  }
  .checkmark-check {
    animation: none !important;
    stroke-dashoffset: 0 !important;
  }
  .pulse-ring-once,
  .confetti-container {
    display: none !important;
  }
}

/* Responsive */
@media (max-width: 480px) {
  .amount-value {
    font-size: 2.5rem;
  }

  .success-animation,
  .success-circle,
  .pulse-ring-once {
    width: 96px;
    height: 96px;
  }

  .checkmark {
    width: 44px;
    height: 44px;
  }
}
</style>
