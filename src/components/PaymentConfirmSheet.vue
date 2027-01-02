<!--
  PaymentConfirmSheet
  Single shared confirm-and-send sheet used everywhere a user reviews a
  payment before it goes out: scanner-driven LNURL/Lightning Address /
  invoice flows from Wallet.vue, and (next) the contact-driven flow from
  PaymentModal.

  Responsibilities — strictly presentational:
    - One screen: recipient hero, amount (editable for free/range, locked for
      fixed), optional comment, fee. While the parent checks the recipient
      with Branta (`recipient.checking`) the row pulses in place and the
      commit control waits; a matched business is the recipient row itself:
      logo, name and "Verified business". Tapping the row opens its check.
    - The commit control morphs into the filling ProgressCta on submit:
      slide-to-confirm above the high-value threshold, a tap button below it.
    - Validates the entered amount against the supplied constraints before
      emitting `confirm`.
    - "Pay with": draws the wallet choice (the header pill and its chooser
      view) from the entries the parent supplies and reports the pick. The verdict on the picked wallet
      arrives through the same `walletCanPay` / `walletHint` pair the rail
      check always used, so a wallet that cannot pay disables the commit
      control and shows its reason in the existing banner.
    - "Refunds to" (`payment.refund`, RefundAddressField): the address that
      goes with the payment when the service asks for one (LUD-18), in one
      group with the network fee. A needed address that is missing, or one
      the service just refused, holds the commit control. A service that
      requires details BuhoGO never shares (`payment.payerBlocked`) holds it
      too, with the reason above.
    - What it costs, in one fee slot with the total under it: the quote, a
      limit the payment is held to ("Up to"), "Free", or one line saying the
      fee is calculated when sending. The slot keeps its place while a quote
      is on its way and while a contact payment is still being made ready
      (`preparing`), so the rows below it never move.
    - In the wallet chooser one tap on a wallet that can pay chooses it and
      returns to the review; a wallet that cannot pay keeps its reason in
      its row.

  It does NOT route to Spark / LNbits / NWC, fetch LNURL data, or talk to
  fiat-rate services beyond the small util import — the parent owns the
  send pipeline and the source of truth for the payment payload.
-->
<template>
  <q-dialog
    v-model="show"
    :position="isRedeem && !$q.screen.lt.sm ? 'standard' : 'bottom'"
    :persistent="!isRedeem || isSending || isComplete"
    :aria-labelledby="titleId"
    :class="[$q.dark.isActive ? 'dialog_dark' : 'dialog_light', { 'payment-send-dialog': verb === 'send' }]"
    :style="sendViewportStyle"
    @escape-key="onEscape"
  >
    <q-card ref="card" class="sheet-card" :class="[{ 'sheet-card--redeem': isRedeem, 'sheet-card--contextual': contextual, 'sheet-card--send': verb === 'send', 'sheet-card--compact': keyboardCompact }, $q.dark.isActive ? 'sheet-card-dark' : 'sheet-card-light']" @keydown.esc="onEscape">
      <!-- Swipe down anywhere on the grab bar or the header to close. -->
      <div class="sheet-top" v-touch-swipe.mouse.down="onHeaderSwipe">
        <div v-if="!isRedeem" class="grab-bar"></div>

        <header class="top-row" :class="{ 'top-row--send': verb === 'send', 'top-row--child': walletPickerOpen || detailsOpen || brantaDetailsOpen || takeover }">
          <button
            v-if="verb === 'send'"
            type="button"
            class="top-btn send-back-btn sheet-nav-icon"
            :disabled="isSending || isComplete || (takeover && takeoverLocked)"
            :aria-label="$t(walletPickerOpen || detailsOpen || brantaDetailsOpen ? 'Back' : 'Cancel')"
            @click="onTopAction"
          ><Icon :icon="walletPickerOpen || detailsOpen || brantaDetailsOpen ? 'tabler:chevron-left' : 'tabler:x'" width="22" height="22" /></button>
          <q-btn v-else flat round dense @click="onTopAction" class="top-btn glass-back-btn" :disable="takeover ? takeoverLocked : isRedeem && (isSending || isComplete)" :aria-label="$t('Cancel')">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
          </q-btn>
          <h2 class="top-title" :id="titleId" :lang="$i18n?.locale">{{ walletPickerOpen ? $t('Pay with') : brantaDetailsOpen ? $t('Business check') : detailsOpen ? $t('Payment details') : takeover ? takeoverTitle : topTitle }}</h2>
          <button
            v-if="verb === 'send' && !walletPickerOpen && !detailsOpen && !brantaDetailsOpen && !takeover"
            ref="walletTrigger"
            type="button"
            class="payment-wallet-trigger pay-with-field"
            :disabled="preparationActive || isSending || isComplete || !payingWallets.length"
            :aria-label="selectedPayingWallet ? $t('Pay with {name}', { name: selectedPayingWallet.name || $t('Wallet') }) : $t('Choose wallet')"
            @click="openWalletPicker"
          >
            <span class="payment-wallet-mark" :class="{ 'payment-wallet-mark--arkade': selectedPayingWallet?.type === 'arkade' }" aria-hidden="true">
              <WalletBrandMark v-if="selectedPayingWallet" :type="selectedPayingWallet.type" :size="18" />
              <Icon v-else icon="tabler:wallet" width="18" height="18" />
            </span>
            <span>{{ headerWalletName }}</span>
            <q-spinner v-if="preparationActive && !preparationFailed" size="13px" />
            <Icon v-else icon="tabler:chevron-down" width="13" height="13" />
          </button>
          <div v-else class="top-action"></div>
        </header>
      </div>

      <!--
        One confirm-and-send screen. The amount is editable for free/range and
        locked for fixed (so a fixed-amount invoice / LNURL lands here directly,
        with nothing to tap before the slide/Send), and the commit gesture lives
        on the same screen. Each piece of info (recipient, payment type, amount,
        fee) is shown exactly once.
      -->
      <!-- A card the phone is still reading: the card itself, at once, so the
           tap gets an answer before the card's service does. -->
      <div v-if="isReading" class="stage stage-reading">
        <CardFace reading :name="payment.card?.name" :host="payment.card?.host" />
        <div class="reading-status" role="status"><q-spinner size="16px" />{{ $t('Reading card…') }}</div>
      </div>

      <!-- The card's PIN (or what came of it) in place of the amount and the
           slide: same sheet, same card and amount, nothing new to orient in. -->
      <div v-show="takeover" class="stage stage-takeover">
        <slot name="takeover" />
      </div>

      <div v-if="!isReading" v-show="!takeover && !walletPickerOpen && !detailsOpen && !brantaDetailsOpen" class="stage stage-compose" :class="{ 'stage--refund': !!refundRow }">
          <!-- Amount leads: the recipient was chosen on the screen before,
               so the number is this screen's job and takes the stage.
               Locked, range, or free depending on mode. -->
          <section class="amount-stage" :class="{ 'amount-stage--locked': amountMode === 'fixed' }">
            <div v-if="anonymousAddressPayment" class="amount-destination">
              <img src="/icons/bitcoin.svg" :alt="$t('Bitcoin payment')" class="recipient-bitcoin-logo" />
              <button type="button" class="recipient-info" :aria-label="$t('Payment details')" @click="openPaymentDetails">
                <Icon icon="tabler:info-circle" width="17" height="17" />
              </button>
            </div>
            <input
              :value="amountFieldValue"
              @input="onAmountChange($event)"
              @focus="onAmountFocus"
              @blur="onAmountBlur"
              type="text"
              inputmode="decimal"
              :aria-label="amountMode === 'fixed' ? `${$t('Amount')}: ${formattedConfirmAmount}` : $t('Amount')"
              class="amount-input"
              :class="{ 'amount-input--invalid': amountRefused }"
              :aria-invalid="amountRefused ? 'true' : undefined"
              :aria-describedby="amountDescribedBy"
              :placeholder="amountPlaceholder"
              :readonly="amountMode === 'fixed' || isSending || isComplete"
              :tabindex="amountMode === 'fixed' ? -1 : undefined"
              :autofocus="!contextual"
            />
            <div class="amount-denomination">
              <button
                type="button"
                class="unit-pill"
                :disabled="amountMode === 'fixed' || isSending || isComplete"
                :aria-label="amountMode === 'fixed' ? null : $t('Change currency')"
                @click="toggleCurrency"
              >
                <span>{{ unitPillLabel }}</span>
                <Icon v-if="amountMode !== 'fixed'" icon="tabler:arrows-up-down" width="11" height="11" />
                <Icon v-else icon="tabler:lock" width="11" height="11" />
              </button>
              <span v-if="verb === 'send' && fiatEquivalent" class="amount-conversion">{{ fiatEquivalent }}</span>
            </div>
            <!-- Keep the denomination and its conversion together; limits
                 remain a separate helper so neither pushes the other away. -->
            <div
              v-if="limitsLine || limitsHelperReserved || (verb !== 'send' && fiatEquivalent)"
              class="amount-helper"
              :class="{ 'amount-helper--limits': amountMode === 'range' || minSats > 0, 'amount-helper--exceeded': amountLimitState === 'above' }"
            >
              <!-- The recipient's limits, from before the first digit. Read
                   out with the field, and at once when the amount passes the
                   maximum. -->
              <span :id="amountLimitsId" :role="amountLimitState === 'above' ? 'alert' : undefined">{{ limitsLine }}</span>
              <span v-if="verb !== 'send'" class="amount-helper-convert">{{ fiatEquivalent }}</span>
            </div>
            <!-- "Use all": what the paying wallet holds, and one tap to send
                 it. Nothing is said beside it: where it cannot work it is
                 greyed out, and a tap is answered by the parent, off the sheet. -->
            <div v-if="useAll" class="use-all-row">
              <span class="use-all-balance">{{ $t('Available') }} · <HiddenAmount>{{ useAll.balanceText }}</HiddenAmount></span>
              <button
                type="button"
                class="use-all-pill"
                :class="{ 'use-all-pill--off': !useAll.ready }"
                :disabled="useAll.busy || isSending || isComplete"
                :aria-busy="useAll.busy ? 'true' : undefined"
                :aria-disabled="useAll.ready ? undefined : 'true'"
                @click="$emit('use-all')"
              >
                {{ $t('Use all') }}
              </button>
            </div>
            <!-- No current exchange rate: the amount is typed in Bitcoin and
                 nothing is converted. Said in one line, never silently. -->
            <div v-if="rateNotice" class="amount-helper amount-helper--notice" role="status">{{ rateNotice }}</div>
            <!-- A till code's own rand amount, beside the person's display
                 currency, so the price at the till stays in view. -->
            <div v-if="zarSecondary" class="zar-secondary">
              {{ $t('{amount} at the till', { amount: zarSecondary }) }}
            </div>
            <!-- Said before the slide, not after: from this amount on, the
                 card asks for its PIN. Appears only once the amount reaches
                 the card's limit, so it never suggests an amount. -->
            <div v-if="needsCardPin" class="card-pin-note">
              <Icon icon="tabler:lock" width="13" height="13" />
              <span>{{ $t('Needs the card PIN') }}</span>
            </div>
          </section>

          <!-- Inline validation -->
          <div v-if="amountInvalidReason" :id="amountErrorId" class="amount-error" role="alert">
            <Icon icon="tabler:alert-circle" width="13" height="13" />
            <span>{{ amountInvalidReason }}</span>
          </div>

          <!-- The recipient cell: who (avatar + name), where (one quiet
               identifier line), and everything else behind the info glyph.
               A business Branta matched is named here like any recipient,
               with "Verified business" under its name; the row then opens
               the check. No verification marks the app cannot honestly make. -->
          <section
            v-if="!anonymousAddressPayment"
            class="recipient-cell"
            :class="{ 'recipient-cell--checking': recipientChecking }"
            :aria-busy="recipientChecking ? 'true' : null"
            :aria-label="recipientChecking ? $t('Checking the business') : null"
          >
            <div
              ref="recipientIdentity"
              class="recipient-identity"
              :class="{ 'recipient-identity--action': verifiedRecipient }"
              :role="verifiedRecipient ? 'button' : null"
              :tabindex="verifiedRecipient ? 0 : null"
              @click="verifiedRecipient && openBrantaDetails('review')"
              @keydown.enter.prevent="verifiedRecipient && openBrantaDetails('review')"
              @keydown.space.prevent="verifiedRecipient && openBrantaDetails('review')"
            >
            <div
              class="recipient-avatar"
              :class="{
                'has-logo': showRecipientLogo,
                'recipient-avatar--type': verb === 'send' && !recipientUsesIdentity,
                'recipient-avatar--silhouette': isSilhouetteRecipient || isServiceRecipient
              }"
              :style="showRecipientLogo
                ? (recipientLogoBg ? { background: recipientLogoBg } : null)
                : (isSilhouetteRecipient || isServiceRecipient ? null : { background: recipientColor })"
            >
              <img
                v-if="showRecipientLogo"
                :src="recipientLogo"
                :alt="verifiedRecipient ? '' : recipientName"
                class="recipient-logo"
                :class="{ 'recipient-logo--contain': recipientLogoContain }"
                :style="recipientLogoContain && recipientLogoInset
                  ? { padding: recipientLogoInset }
                  : null"
                @error="logoFailed = true"
              />
              <!-- A service keeps its storefront fallback if its logo fails. -->
              <img v-else-if="verb === 'send' && !recipientUsesIdentity" src="/icons/bitcoin.svg" alt="" class="recipient-bitcoin-logo" />
              <Icon v-else-if="isServiceRecipient" icon="tabler:building-store" width="24" height="24" />
              <svg
                v-else-if="isSilhouetteRecipient"
                class="recipient-glyph"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 12.3a4.05 4.05 0 1 0 0-8.1 4.05 4.05 0 0 0 0 8.1Zm0 2.2c-4.3 0-7.6 2.6-8.1 6.3h16.2c-.5-3.7-3.8-6.3-8.1-6.3Z" />
              </svg>
              <span v-else>{{ recipientInitial }}</span>
            </div>
            <div v-if="recipientChecking" class="recipient-meta" aria-hidden="true">
              <span class="recipient-skeleton recipient-skeleton--name"></span>
              <span class="recipient-skeleton"></span>
            </div>
            <div v-else class="recipient-meta">
              <div class="recipient-name-row">
                <div class="recipient-name" :lang="$i18n?.locale">{{ recipientName }}</div>
                <!-- Countdown chip — present for time-bounded merchant QRs.
                     Flips to an urgent red state once the remaining time
                     drops below the supplied threshold (defaults to 20s),
                     same behavior as the original SA-retail flow. -->
                <div
                  v-if="countdownSeconds > 0"
                  class="countdown-chip"
                  :class="{ 'countdown-chip--urgent': countdownIsUrgent }"
                >
                  <Icon icon="tabler:clock" width="11" height="11" />
                  <span>{{ formattedCountdown }}</span>
                </div>
              </div>
              <div v-if="verifiedRecipient" class="recipient-verified">
                <Icon icon="tabler:rosette-discount-check-filled" width="15" height="15" />
                <span>{{ $t('Verified business') }}</span>
              </div>
              <div v-else-if="recipientAddressLabel" class="recipient-addr">{{ compactRecipientIdentifier }}</div>
            </div>
            </div>
            <button
              v-if="!recipientChecking && (verb === 'send' || addressNeedsDetails)"
              type="button"
              class="recipient-info"
              :aria-label="$t('Payment details')"
              @click="openPaymentDetails"
            >
              <Icon icon="tabler:info-circle" width="17" height="17" />
            </button>
          </section>

          <!-- The labeled detail panel behind the info glyph, with copy
               for manual verification against another surface. Only for
               destinations the cell's line cannot show whole. -->
          <transition name="fade-collapse">
            <div v-if="verb !== 'send' && showAddress && addressNeedsDetails" class="recipient-details">
              <div class="recipient-details-copy">
                <div class="recipient-details-label">{{ $t('Address') }}</div>
                <div class="recipient-details-value">{{ recipientAddress }}</div>
              </div>
              <button
                type="button"
                class="recipient-details-copy-btn"
                :aria-label="$t('Copy')"
                @click="copyAddress"
              >
                <Icon :icon="addressCopied ? 'tabler:check' : 'tabler:copy'" width="14" height="14" />
              </button>
              <span class="spoken-only" role="status">{{ addressCopied ? $t('Copied') : '' }}</span>
            </div>
          </transition>

          <!-- Rare context keeps its quiet lines under the cell: the
               fiat-payout delivery hint, the hosting-wallet name, the
               invoice's own description, the redeem rail override. -->
          <div v-if="verb !== 'send' && recipientLnService" class="ln-service-hint">
            <Icon icon="tabler:device-mobile" width="13" height="13" />
            <span>{{ recipientLnService.hint }}</span>
          </div>
          <div v-else-if="verb !== 'send' && recipientWalletBrand" class="wallet-brand-hint">
            <Icon icon="tabler:wallet" width="13" height="13" />
            <span>{{ recipientWalletBrand }}</span>
          </div>
          <div v-if="verb !== 'send' && payment?.description" class="payment-desc">
            <Icon icon="tabler:file-description" width="14" height="14" />
            <span>{{ payment.description }}</span>
          </div>
          <div v-if="verb !== 'send' && payment?.recipient?.viaOverride" class="amount-confirm-via">
            {{ payment.recipient.viaOverride }}
          </div>

          <!-- Wallet capability hint (e.g. Bitcoin/Spark needs Spark wallet).
               Only while there is still a choice: once the payment is on its
               way, the balance it is held against has already paid it. -->
          <div v-if="!preparationActive && !isSending && !isComplete && !walletCanPay && walletHint" class="wallet-hint" role="alert">
            <Icon icon="tabler:alert-circle" width="14" height="14" />
            <span>
              {{ walletHint }}
              <button v-if="walletHintAction" type="button" class="wallet-hint-action" @click="$emit('wallet-hint-action')">{{ walletHintAction }}</button>
            </span>
          </div>
          <!-- The default wallet sat this one out: who pays instead. -->
          <div v-else-if="!preparationActive && walletNotice" class="wallet-hint" role="status">
            <Icon icon="tabler:switch-horizontal" width="14" height="14" />
            <span>{{ walletNotice }}</span>
          </div>

          <!-- LUD-18: the service will not take the payment without details
               BuhoGO never shares, so the protocol says not to pay. -->
          <div v-if="payerBlocked" class="wallet-hint" role="status">
            <Icon icon="tabler:alert-triangle" width="14" height="14" />
            <span>{{ $t("This service asks for details BuhoGO can't share. Ask them for another way to pay.") }}</span>
          </div>

          <!-- Stale-rates warning. Surfaced for merchant payments where
               the displayed sats / fiat amount was computed against a
               cached rate that's now older than the freshness window. -->
          <div v-if="payment?.ratesStale" class="wallet-hint" role="status">
            <Icon icon="tabler:alert-triangle" width="14" height="14" />
            <span>{{ $t('Exchange rates may be outdated') }}</span>
          </div>

          <!-- A send that came back for another look: why, in one plain line. -->
          <div v-if="payment?.reviewNotice" class="wallet-hint" role="status">
            <Icon icon="tabler:eye" width="14" height="14" />
            <span>{{ payment.reviewNotice }}</span>
          </div>

          <!-- The fee check reached no server: why, before the slide. -->
          <div v-if="payment?.connectionNotice" class="wallet-hint" role="status">
            <Icon icon="tabler:wifi-off" width="14" height="14" />
            <span>{{ payment.connectionNotice }}</span>
          </div>

          <!-- Flow-specific extras (e.g. the on-chain fee panel: balance
               row, speed cards, fee breakdown). Slot content renders
               inside the stage so it inherits the sheet's rhythm; when
               present it owns fee display, so the generic footnote below
               stays out of the way. -->
          <slot v-if="!preparationActive" name="extras" />

          <!-- Facts about the payment, read as one group: the note, what it
               costs and, when the service asks for one, the refund address.
               One fee slot, whatever is known: a pulse while the payment is
               made ready or quoted, the quote, a limit ("Up to"), "Free", or
               one line saying the fee is calculated when sending (a wallet
               that cannot tell beforehand). The total sits under it in the
               same states, so the group keeps its rows from the first
               moment to the last and nothing below it moves. -->
          <div
            v-if="factGroupVisible"
            class="fact-group"
            role="group"
            :class="{ 'payment-summary': verb === 'send', 'payment-preparation-details': preparationActive }"
            :aria-busy="preparing ? 'true' : null"
            :aria-label="preparing ? $t('Getting ready to pay') : null"
          >
            <div v-if="noteRowReserved" class="note-row" aria-hidden="true">
              <span class="note-label">{{ $t('Note (optional)') }}</span>
              <i class="preparation-placeholder preparation-placeholder--note"></i>
            </div>
            <div v-else-if="!preparationActive && payment?.commentAllowed" class="note-row">
              <label :for="noteId" class="note-label">{{ $t('Note (optional)') }}</label>
              <input
                :id="noteId"
                :value="comment"
                :readonly="isSending || isComplete"
                @input="onCommentChange"
                type="text"
                :placeholder="$t('Add a note')"
                class="note-input"
                :maxlength="payment?.commentMaxLength || 100"
              />
            </div>
            <div v-if="feeSlotVisible" class="fee-row" :class="{ 'fee-row--joined': !!refundRow && !preparationActive }">
              <template v-if="preparationActive || feeRowVisible">
                <span class="fee-row-label">{{ preparationActive ? $t('Network fee') : feeRowLabel }}</span>
                <span class="fee-row-value">
                  <i v-if="preparationActive" class="preparation-placeholder preparation-placeholder--fee" aria-hidden="true"></i>
                  <q-spinner-dots v-else-if="payment?.feeEstimate?.isEstimating" class="fee-pending" size="14px" />
                  <span v-else>{{ feeRowValueText }}</span>
                </span>
              </template>
              <span v-else class="fee-row-label payment-fee-notice" role="status">{{ payment.feeNotice }}</span>
            </div>

            <RefundAddressField
              v-if="refundRow && !preparationActive"
              :refund="refundRow"
              :joined="feeSlotVisible"
              :disabled="isSending || isComplete"
              @pick="onRefundPick"
            />
            <div v-if="totalRowVisible" class="payment-total-row">
              <span>{{ $t('Total') }}</span>
              <i v-if="totalRowPending" class="preparation-placeholder preparation-placeholder--total" aria-hidden="true"></i>
              <strong v-else>{{ totalRowValueText }}</strong>
            </div>
          </div>

        </div>

        <div v-if="brantaDetailsOpen && recipientVerification" class="stage branta-verification-view" tabindex="-1" ref="brantaView"><BrantaVerificationDetails :verification="recipientVerification" context="current" /></div>

        <div v-if="detailsOpen" class="stage payment-details-view" tabindex="-1" ref="detailsView">
          <button v-if="recipientVerification" type="button" class="branta-current-check" @click="openBrantaDetails('details')">
            <Icon icon="tabler:rosette-discount-check-filled" width="20" height="20" />
            <span>{{ $t('Business check') }}</span>
            <Icon icon="tabler:chevron-right" width="16" height="16" />
          </button>
          <dl class="payment-details-list">
            <div v-if="paymentDetails.typeLabel"><dt>{{ $t('Payment type') }}</dt><dd>{{ paymentDetails.typeLabel }}</dd></div>
            <div v-if="paymentDetails.networkLabel">
              <dt>{{ $t('Network') }}</dt>
              <dd class="payment-details-network">
                <PaymentMark v-if="networkMark" :address-type="networkMark" :size="22" />
                {{ paymentDetails.networkLabel }}
              </dd>
            </div>
            <div v-if="detailsAddress" class="payment-details-destination">
              <dt>{{ paymentDetails.addressLabel || $t(payment?.recipient?.addressType === 'invoice' ? 'Payment request' : 'Address') }}<button type="button" class="payment-details-copy" :aria-label="$t('Copy')" @click="copyAddress"><Icon :icon="addressCopied ? 'tabler:check' : 'tabler:copy'" width="18" height="18" /></button><span class="spoken-only" role="status">{{ addressCopied ? $t('Copied') : '' }}</span></dt>
              <dd class="payment-details-address">{{ detailsAddress }}</dd>
            </div>
            <div v-if="paymentDetails.description"><dt>{{ $t('Description') }}</dt><dd>{{ paymentDetails.description }}</dd></div>
            <div v-for="(item, index) in detailsMetadata" :key="index"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div>
          </dl>
        </div>

        <div v-if="walletPickerOpen" class="stage payment-wallet-picker">
          <p class="payment-wallet-intro">{{ $t('Choose a wallet for this payment.') }}</p>
          <div class="payment-wallet-options" role="radiogroup" :aria-label="$t('Pay with')" @keydown="onWalletPickerKeydown">
            <button
              v-for="wallet in payingWallets"
              :key="wallet.id"
              type="button"
              role="radio"
              class="payment-wallet-option"
              :data-wallet-id="wallet.id"
              :tabindex="wallet.id === walletPickerTabId ? 0 : -1"
              :class="{ 'payment-wallet-option--selected': wallet.id === sendingWalletId }"
              :aria-checked="wallet.id === sendingWalletId ? 'true' : 'false'"
              :aria-disabled="walletSelectable(wallet) ? undefined : 'true'"
              @click="pickWallet(wallet)"
            >
              <span class="payment-wallet-tile" :class="{ 'payment-wallet-tile--arkade': wallet.type === 'arkade' }">
                <WalletBrandMark :type="wallet.type" :size="20" />
              </span>
              <span class="payment-wallet-copy">
                <span class="payment-wallet-name">
                  <strong>{{ wallet.name || $t('Wallet') }}</strong>
                  <span v-if="wallet.id === preferredWalletId" class="payment-wallet-preferred">{{ $t('Default') }}</span>
                </span>
                <small v-balance-updating="walletPickerBalancePending(wallet)">
                  {{ walletPickerDetail(wallet) }}<template v-if="walletPickerBalance(wallet) !== null"> · <HiddenAmount :class="{ 'balance-stale': walletPickerBalanceOutdated(wallet) }">{{ walletPickerBalance(wallet) }}</HiddenAmount></template>
                </small>
              </span>
              <Icon
                :icon="wallet.id === sendingWalletId ? 'tabler:circle-check-filled' : 'tabler:circle'"
                width="21"
                height="21"
                class="payment-wallet-radio"
              />
            </button>
          </div>
          <p v-if="!payingWallets.length" class="payment-wallet-note">{{ $t('No wallet can make this payment.') }}</p>
          <p class="payment-wallet-note">{{ $t('This is just for this payment.') }}</p>
        </div>

        <!-- Getting ready: the commit control's own place says so, with no
             extra line above it that would later leave a gap. -->
        <div v-if="preparationActive && !detailsOpen && !brantaDetailsOpen" class="cta-row confirm-cta preparation-cta">
          <div v-if="preparationFailed" class="preparation-error" role="status">
            <Icon icon="tabler:alert-circle" width="17" height="17" />
            <span>
              <strong>{{ $t('Can\'t get this payment ready') }}</strong>
              <small>{{ preparationError }}</small>
            </span>
          </div>
          <button v-if="preparationFailed && preparationRetryable" type="button" class="primary-cta preparation-retry" @click="$emit('retry-preparation')">{{ $t('Try again') }}</button>
          <button v-else-if="preparationFailed" type="button" class="primary-cta preparation-retry" @click="onTopAction">{{ $t('Close') }}</button>
          <template v-else>
            <div class="primary-cta primary-cta--waiting preparation-status" role="status" aria-live="polite">
              <q-spinner size="16px" aria-hidden="true" />
              <span>{{ $t('Getting ready to pay…') }}</span>
            </div>
            <div v-if="preparationSlow" class="fee-footnote preparation-slow" role="status">{{ $t('This is taking longer than usual. You can try again later.') }}</div>
          </template>
        </div>

        <!-- Commit control — pinned OUTSIDE the scroll region so the commit
             affordance (and its footnote) is always on screen, whatever the
             middle band holds. Idle: slide-to-confirm above the threshold, a
             tap button below it. Once committed (either way) it morphs into
             the filling ProgressCta — trickle while in flight, then 100% +
             check on success — bridging cleanly into the confirmation screen
             with no separate confirm step and no blank in between. -->
        <div v-else-if="!isReading" v-show="!takeover && !walletPickerOpen && !detailsOpen && !brantaDetailsOpen" class="cta-row confirm-cta">
            <transition name="cta-swap" mode="out-in">
              <ProgressCta
                v-if="isSending || isComplete"
                key="progress"
                :label="sendingLabel"
                :done="isComplete"
                :done-label="$t(verb === 'send' ? 'Sent' : 'Received')"
                :tall="requiresSlide"
              />
              <button v-else-if="verb === 'send' && !walletCanPay && anotherWalletCanPay" key="choose-wallet" type="button" class="primary-cta choose-wallet-cta" @click="openWalletPicker">{{ $t('Choose another wallet') }}</button>
              <!-- No other wallet to choose and this one only failed to connect: one way forward. -->
              <button v-else-if="verb === 'send' && !walletCanPay && walletRetryable" key="retry-wallet" type="button" class="primary-cta" :disabled="walletRetrying" @click="$emit('retry-wallet')">{{ walletRetrying ? $t('Connecting…') : $t('Try again') }}</button>
              <SlideToSend
                v-else-if="requiresSlide"
                key="slide"
                ref="slideRef"
                :label="slideLabel"
                :disabled="!canSubmit"
                :tone="isRedeem ? 'receive' : 'send'"
                :lock-at-end="needsCardPin"
                @complete="emitConfirm"
              />
              <button
                v-else
                key="button"
                type="button"
                class="primary-cta"
                :disabled="!canSubmit"
                @click="emitConfirm"
              >
                {{ primaryCtaLabel }}
              </button>
            </transition>

            <!-- Status line during send takes priority over the generic fees
                 footnote, which only shows when no fee data is displayed. -->
            <div v-if="isSending && statusMessage && statusMessage !== sendingLabel" class="fee-footnote status-line">
              {{ statusMessage }}
            </div>
            <div v-else-if="!isSending && !isComplete && !feeSlotVisible && !extrasTotal && verb === 'send'" class="fee-footnote">
              {{ $t('Network fees apply') }}
            </div>
        </div>
    </q-card>
  </q-dialog>
</template>

<script>
import { useWalletStore } from '../stores/wallet'
import { mapState } from 'pinia'
import { fiatRatesService } from '../utils/fiatRates.js'
import { approximately, formatAmount, formatFiatAmount, formatNumber, formatPaymentAmount, paymentAmountParts, fiatDecimals, withFiatSign } from '../utils/amountFormatting.js'
import { normalizePaymentAmountInput, formatPaymentAmountDraft, caretAcrossGrouping, typedDecimalMark } from '../utils/paymentAmountInput.js'
import { keptAmount, switchAmountUnit } from '../utils/amountSwitch.js'
import SlideToSend from './SlideToSend.vue'
import PaymentMark from './PaymentMark.vue'
import BrantaVerificationDetails from './BrantaVerificationDetails.vue'
import ProgressCta from './ProgressCta.vue'
import WalletBrandMark from './WalletBrandMark.vue'
import HiddenAmount from './HiddenAmount.vue'
import { payingWalletReasonText, paymentFeeText, paymentTotalText } from '../utils/payingWallets.js'
import RefundAddressField from './RefundAddressField.vue'
import CardFace from './CardFace.vue'
import { onAndroidBack } from '../utils/androidBack.js'
import { firstCharacter } from '../utils/firstCharacter.js'
import { isRawPaymentIdentifier } from '../utils/paymentDestination.js'
import balanceUpdating from '../directives/balanceUpdating.js'

// Below this, a tap "Send" button; above it, slide-to-confirm. Both morph into
// the same filling ProgressCta once committed.
const SLIDE_THRESHOLD_SATS = 10000
const ADDRESS_NETWORKS = { bitcoin: 'Bitcoin', silent_payment: 'Bitcoin', spark: 'Spark', arkade: 'Arkade' }

// Only the presentation groups and denominates. displayAmount remains a plain
// decimal draft and amountInSats remains the executor value.
function fiatPrecision(vm) {
  return fiatDecimals(vm.fiatCurrencyCode || vm.preferredFiatCurrency || 'USD')
}
/** What the sheet's amounts are shown in right now (see paymentAmountParts). */
function denominationOf(vm) {
  if (vm.currentCurrency === 'btc') return { kind: 'btc' }
  if (vm.isLocalDenomination && vm.payoutCurrency?.multiplier > 0) {
    return { kind: 'local', code: vm.payoutCurrency.code, multiplier: vm.payoutCurrency.multiplier, decimals: vm.payoutCurrency.decimals || 0 }
  }
  if (vm.currentCurrency && vm.currentCurrency !== 'sats') {
    const code = vm.fiatCurrencyCode || vm.preferredFiatCurrency || 'USD'
    const rate = vm.fiatRate
    if (rate > 0) return { kind: 'fiat', code, rate, decimals: fiatPrecision(vm) }
  }
  return { kind: 'sats', bip177: !!vm.useBip177Format }
}
const reviewParts = (vm, sats) => paymentAmountParts(sats, denominationOf(vm))
const reviewAmount = (vm, sats) => formatPaymentAmount(sats, denominationOf(vm))
/**
 * The fee estimate the fee row can show, or null: none given, or a number
 * that is no whole count of sats (never shown as a price or in a total).
 */
function shownFee(payment) {
  const fee = payment?.feeEstimate
  if (!fee) return null
  if (fee.sats != null && (!Number.isSafeInteger(fee.sats) || fee.sats < 0)) return null
  return fee.isEstimating || fee.label || typeof fee.sats === 'number' ? fee : null
}
/**
 * The most a payment may cost on top of its amount, for a fee shown as a
 * limit. Typed in the recipient's currency the amount is an estimate and the
 * service adds its own fee, so the limit is the wider one the parent gives
 * for that case (`payoutSats`); without it, no limit can be stated.
 */
function feeLimitSats(vm, fee) {
  if (!vm.isLocalDenomination) return fee.sats
  return Number.isSafeInteger(fee.payoutSats) && fee.payoutSats >= fee.sats ? fee.payoutSats : null
}
/** The separators an amount may be typed with: the app language's and the device's. */
const amountLocales = vm => [vm.$i18n?.locale, undefined]

export default {
  name: 'PaymentConfirmSheet',
  components: { SlideToSend, PaymentMark, BrantaVerificationDetails, ProgressCta, WalletBrandMark, HiddenAmount, RefundAddressField, CardFace },
  directives: { balanceUpdating },
  props: {
    modelValue: { type: Boolean, default: false },
    /**
     * Normalized payment payload. See file header for the full schema.
     * The component is presentational — the parent owns this object.
     */
    payment: { type: Object, default: null },
    /** A contact handoff opens this same sheet before its payment details arrive. */
    contextual: { type: Boolean, default: false },
    preparing: { type: Boolean, default: false },
    preparationError: { type: String, default: '' },
    /** False when asking again cannot change the answer: the sheet offers Close, not Try again. */
    preparationRetryable: { type: Boolean, default: true },
    preparationSlow: { type: Boolean, default: false },
    preferredWalletId: { type: String, default: null },
    /**
     * Whether the wallet that pays can pay this payment. The parent derives it
     * from the SELECTED wallet (`sendingWalletId`), so picking a wallet that
     * cannot pay disables the commit control; `walletHint` says why.
     */
    walletCanPay: { type: Boolean, default: true },
    walletHint: { type: String, default: '' },
    /**
     * "Use all" for this payment: `{ balanceText, ready, busy }`, or null
     * where there is none (the request sets the amount, or the destination
     * brings its own). `ready` false greys it out; it can still be tapped,
     * and the parent says why. `use-all` on tap; the parent writes the
     * amount with setAmountSats.
     */
    useAll: { type: Object, default: null },
    /** Where the hint leads, as a link after its sentence ('' for none): `wallet-hint-action` on tap. */
    walletHintAction: { type: String, default: '' },
    /**
     * The selected wallet cannot pay only because its connection failed:
     * with no other wallet to choose, the commit control's place offers
     * "Try again" (`retry-wallet`). `walletRetrying` while the parent connects it.
     */
    walletRetryable: { type: Boolean, default: false },
    walletRetrying: { type: Boolean, default: false },
    /** A plain line about the paying wallet that blocks nothing (the default wallet sat this one out). */
    walletNotice: { type: String, default: '' },
    /**
     * "Pay with": the user's wallets for this payment, as built by
     * utils/payingWallets.listPayingWallets (active wallet first). Empty by
     * default, which hides the field — redeem / charge never pass it.
     */
    payingWallets: { type: Array, default: () => [] },
    /** Id of the wallet that pays; null before a payment is set. */
    sendingWalletId: { type: String, default: null },
    isSending: { type: Boolean, default: false },
    /**
     * Flips true the moment the payment SUCCEEDS, so the CTA can snap its
     * fill to 100% + a checkmark before the success screen appears. Stays
     * false on failure (the CTA returns to idle and the slide resets).
     */
    isComplete: { type: Boolean, default: false },
    /**
     * Verb mode. 'send' is the default outgoing-payment vocabulary;
     * 'charge' uses the same incoming layout for a fixed kiosk sale.
     * 'redeem' switches every label to its incoming-withdrawal twin
     * ("Redeem from", "Slide to redeem", etc.) so LNURL-Withdraw can
     * use the same sheet without leaking send-specific copy.
     */
    verb: {
      type: String,
      default: 'send',
      validator: (v) => ['send', 'redeem', 'charge'].includes(v)
    },
    /** The sheet's own name when the verb's is not the one ("Withdraw"). */
    title: {
      type: String,
      default: ''
    },
    /** Whether the extras slot shows its own total (the on-chain panel does). */
    extrasHaveTotal: {
      type: Boolean,
      default: true
    },
    /**
     * Optional status text shown alongside the spinner while
     * `isSending` is true. Useful for multi-stage operations like
     * LNURL-Withdraw ("Generating invoice…" → "Awaiting confirmation…")
     * where a bare spinner would hide what's actually happening.
     */
    statusMessage: { type: String, default: '' },
    /**
     * Extra parent-owned commit condition, ANDed into the standard gates
     * (wallet capability + amount validity). Used by flows whose slot
     * content must settle before committing — e.g. the on-chain fee
     * panel: no confirmed fee quote, no send. Defaults open so ordinary
     * payments never need to pass it.
     */
    commitGate: { type: Boolean, default: true },
    /**
     * The parent's `takeover` slot replaces the amount and the commit
     * control while true: a card's PIN asked for in place, or how the card
     * answered. The top button then emits `takeover-cancel` (disabled while
     * `takeoverLocked`, e.g. while the PIN is being checked).
     */
    takeover: { type: Boolean, default: false },
    takeoverTitle: { type: String, default: '' },
    takeoverLocked: { type: Boolean, default: false }
  },
  emits: ['update:modelValue', 'confirm', 'cancel', 'wallet-hint-action', 'use-all', 'amount-changed', 'update:sendingWalletId', 'refund-pick', 'takeover-cancel', 'retry-preparation', 'retry-wallet'],
  data() {
    return {
      showAddress: false,
      addressCopied: false,
      displayAmount: this.payment?.amount?.mode === 'fixed' ? String(this.payment.amount.fixedSats || 0) : '',
      currentCurrency: 'sats',
      amountFocused: false,
      // Whether the parent fills the `extras` slot; $slots is not reactive,
      // so this is read again before every render (beforeUpdate).
      extrasFilled: !!this.$slots?.extras,
      comment: '',
      // Whether the rates were asked for since the sheet was first shown,
      // how often, and the moment their age is judged at (read again on
      // every keystroke, change of unit and confirm).
      fiatRatesLoaded: false,
      rateReads: 0,
      rateClock: Date.now(),
      // The person asked for fiat (or their setting does) while no current rate exists.
      fiatAsked: false,
      logoFailed: false,
      _copyTimer: null,
      walletPickerOpen: false,
      detailsOpen: false,
      brantaDetailsOpen: false,
      // Where the business check was opened from: Back returns there.
      brantaDetailsFrom: 'review',
      amountEdited: false,
      amountInputError: false,
      amountInputPartial: false,
      denominationChanged: false,
      // What was typed before the unit was switched (utils/amountSwitch.js).
      amountKept: null,
      commentEdited: false,
      visualViewportHeight: null,
      visualViewportBottom: 0
    }
  },
  computed: {
    titleId() { return `payment-confirm-title-${this.$.uid}` },
    noteId() { return `payment-note-${this.$.uid}` },
    amountErrorId() { return `payment-amount-error-${this.$.uid}` },
    amountLimitsId() { return `payment-amount-limits-${this.$.uid}` },
    /** The amount cannot be paid as it stands: unreadable, or above the maximum. */
    amountRefused() { return !!this.amountInvalidReason || this.amountLimitState === 'above' },
    /** What a screen reader hears with the field: its limits, and what is wrong with it. */
    amountDescribedBy() {
      return [this.limitsLine && this.amountLimitsId, this.amountInvalidReason && this.amountErrorId].filter(Boolean).join(' ') || undefined
    },
    /** The keyboard is up: less air, so the amount, the fee and the total stay in view above it. */
    keyboardCompact() {
      return this.verb === 'send' && this.visualViewportHeight !== null
        && (this.visualViewportBottom > 0 || this.visualViewportHeight < 540)
    },
    sendViewportStyle() {
      return this.verb === 'send' && this.visualViewportHeight ? {
        '--payment-viewport-height': `${this.visualViewportHeight}px`,
        '--payment-viewport-bottom': `${this.visualViewportBottom}px`,
      } : undefined
    },
    ...mapState(useWalletStore, ['preferredFiatCurrency', 'denominationCurrency', 'useBip177Format']),

    show: {
      get() { return this.modelValue },
      set(v) {
        this.$emit('update:modelValue', v)
        if (!v && this.isRedeem) this.$emit('cancel')
      }
    },

    preparationActive() { return this.verb === 'send' && (this.preparing || !!this.preparationError) },
    preparationFailed() { return !this.preparing && !!this.preparationError },
    selectedPayingWallet() { return this.payingWallets.find(wallet => wallet.id === this.sendingWalletId) || null },
    headerWalletName() {
      if (this.selectedPayingWallet) return this.selectedPayingWallet.name || this.$t('Wallet')
      return this.sendingWalletId ? this.$t('Wallet unavailable') : this.$t('Wallet')
    },
    /** The row Tab lands on: the paying wallet when it can pay, else the first that can. */
    walletPickerTabId() {
      return this.walletSelectable(this.selectedPayingWallet) ? this.sendingWalletId : this.payingWallets.find(wallet => this.walletSelectable(wallet))?.id
    },
    // `payment.details`: { typeLabel?, networkLabel?, address, addressLabel?,
    // description?, metadata? }. Without it, the destination is named in
    // plain words and a network only where it decides what a person can do.
    paymentDetails() {
      if (this.payment?.details) return this.payment.details
      const type = this.payment?.recipient?.addressType
      const network = ADDRESS_NETWORKS[type]
      const label = { lightning: 'Payment address', invoice: 'Payment request', lnurl: 'Payment link', silent_payment: 'Silent payment address' }[type]
      return {
        networkLabel: network ? this.$t(network) : '',
        addressLabel: this.$t(label || 'Address'),
        address: this.recipientAddress,
        description: this.payment?.description || '',
      }
    },
    networkMark() {
      // Only pair the known destination type with its own label. A wallet's
      // brand or an unknown network label is not evidence of the route.
      const type = this.payment?.recipient?.addressType
      return this.recipientIsRawAddress && this.paymentDetails.networkLabel === this.$t(ADDRESS_NETWORKS[type]) ? type : ''
    },
    detailsAddress() { return this.paymentDetails.address || this.recipientAddress },
    detailsMetadata() {
      const metadata = Array.isArray(this.paymentDetails.metadata) ? this.paymentDetails.metadata : [
        ...(this.recipientLnService?.hint ? [{ label: this.$t('Details'), value: this.recipientLnService.hint }] : []),
        ...(this.recipientWalletBrand ? [{ label: this.$t('Wallet'), value: this.recipientWalletBrand }] : []),
      ]
      return metadata.filter(item => item && typeof item.label === 'string' && item.label.trim()
        && (typeof item.value === 'string' && item.value.trim() || typeof item.value === 'number' && Number.isFinite(item.value)))
    },
    compactRecipientIdentifier() {
      const identifier = this.recipientAddressLabel
      // Show the whole host. A shortened hostname could hide the actual site.
      if (this.payment?.recipient?.addressType === 'lnurl') return identifier
      return identifier.length > 36 ? `${identifier.slice(0, 17)}…${identifier.slice(-12)}` : identifier
    },
    /** A send to an address of its own kind: Bitcoin, Spark or Arkade. */
    recipientIsRawAddress() {
      return this.verb === 'send' && Object.hasOwn(ADDRESS_NETWORKS, this.payment?.recipient?.addressType) && !!this.recipientAddress
    },
    anonymousAddressPayment() {
      if (!this.recipientIsRawAddress || this.recipientUsesIdentity || this.recipientChecking || this.countdownSeconds > 0) return false
      // A contact handoff may supply a name even before the person is saved.
      return this.recipientName === this.$t('Bitcoin payment')
    },
    recipientUsesIdentity() {
      const recipient = this.payment?.recipient
      // A verified business without artwork keeps its own initial, never the generic mark.
      return !!(recipient?.matchedContact || recipient?.silhouette || recipient?.service || recipient?.verification || this.showRecipientLogo)
    },

    // ───── Recipient ─────
    recipientName() {
      const name = this.payment?.recipient?.name
      if (this.verb === 'send' && ((!name && this.recipientIsRawAddress) || isRawPaymentIdentifier(name))) {
        return this.$t('Bitcoin payment')
      }
      return name || this.$t('Recipient')
    },
    recipientColor() {
      return this.payment?.recipient?.color || '#3B82F6'
    },
    recipientLogo() {
      return this.payment?.recipient?.logoUrl || ''
    },
    // Render the logo image only when we have a URL that has not failed to
    // load; otherwise the avatar falls back to the colored initial rather
    // than a broken-image glyph (this is a verified-merchant trust surface).
    showRecipientLogo() {
      return !!this.recipientLogo && !this.logoFailed
    },
    // Art without its own background plate (merchant marks from Branta, a
    // wordmark, a bare wallet logomark) is fitted whole inside the circle
    // rather than cropped edge-to-edge. App-icon art stays full-bleed.
    recipientLogoContain() {
      return this.payment?.recipient?.logoContain === true
    },
    // Optional per-logo override of the contain padding, for art whose
    // silhouette is known to clear the circle at a tighter inset (see
    // walletBrands). Empty -> the conservative default in the stylesheet.
    recipientLogoInset() {
      return this.payment?.recipient?.logoInset || ''
    },
    // Optional avatar backdrop for a logo that needs one (e.g. ZBD's white
    // wordmark, which would vanish on the default white circle). Empty -> the
    // default `.has-logo` white background.
    recipientLogoBg() {
      return this.payment?.recipient?.logoBg || ''
    },
    recipientInitial() {
      const explicit = this.payment?.recipient?.initial
      if (explicit) return explicit
      return firstCharacter(this.payment?.recipient?.name).toLocaleUpperCase() || '?'
    },
    recipientAddress() {
      return this.payment?.recipient?.address || ''
    },
    // A verified business is named, not addressed: its raw destination
    // stays one tap away behind the info button.
    recipientAddressLabel() {
      if (this.recipientVerification) return ''
      if (this.verb === 'send') {
        if (this.payment?.recipient?.addressType === 'lightning') {
          return this.payment?.recipient?.addressLabel || this.recipientAddress
        }
        // A service can choose its own name. Keep the actual domain visible
        // independently, and leave encoded requests and addresses in details.
        const { addressType, addressLabel, name } = this.payment?.recipient || {}
        if (addressType === 'lnurl' && addressLabel && addressLabel !== name) return addressLabel
        return ''
      }
      return this.payment?.recipient?.addressLabel || this.recipientAddress
    },
    isServiceRecipient() {
      return !!this.payment?.recipient?.service
    },
    // Keep the exact destination available when the row uses a friendly
    // label, or when the address is too long to read in the row itself.
    addressNeedsDetails() {
      return this.recipientAddressLabel !== this.recipientAddress || this.recipientAddress.length > 34
    },
    // Branta: the check still running (the row waits, so does the commit
    // control), and a verified business (named in the recipient row).
    recipientChecking() {
      return this.payment?.recipient?.checking === true
    },
    recipientVerification() {
      return this.payment?.recipient?.verification || null
    },
    /** The recipient row names a verified business and opens its check. */
    verifiedRecipient() {
      return this.verb === 'send' && !!this.recipientVerification && !this.recipientChecking
    },

    // Picture-less matched contact → the app-wide silhouette mark. A
    // loaded logo (photo / brand / Branta) always wins over it.
    isSilhouetteRecipient() {
      return !!this.payment?.recipient?.silhouette && !this.showRecipientLogo
    },

    // Fiat-payout service context (Tando, Bitzed, …), attached by the
    // parent adapter when the destination is a recognized phone-payout
    // Lightning Address. Absent on every normal payment, so the hint
    // simply never renders in the common case.
    recipientLnService() {
      return this.payment?.recipient?.lnService || null
    },

    // Hosting consumer wallet name (Wallet of Satoshi, Phoenix, Blink, …),
    // attached by the parent adapter when the address domain matches a known
    // wallet. Absent otherwise, so the brand hint never renders in that case.
    recipientWalletBrand() {
      return this.payment?.recipient?.walletBrand || null
    },


    // LUD-21 / currency-extension (#207) payout currency, present when the
    // provider returns one (fiat-payout addresses: ChapSmart TZS, Tando KES,
    // Bitzed ZMW). Shape: { code, symbol, decimals, minSendable, maxSendable,
    // multiplier }, where multiplier is millisats per 1 unit of the currency.
    // Lets the sender denominate in the recipient's currency with the sat cost
    // derived from the callback's own multiplier — no external rate needed.
    payoutCurrency() {
      return this.payment?.payoutCurrency || null
    },
    // True while the amount is being entered in the recipient's local currency.
    isLocalDenomination() {
      return !!this.payoutCurrency && this.currentCurrency === this.payoutCurrency.code
    },
    // Single source of truth for how the amount is denominated, so every
    // consumer switches on one value instead of re-deriving from currentCurrency
    // (which now also holds a payout code like 'TZS', not just sats/btc/fiat).
    denominationMode() {
      if (this.isLocalDenomination) return 'local'
      if (this.currentCurrency === 'sats') return 'sats'
      if (this.currentCurrency === 'btc') return 'btc'
      return 'fiat'
    },

    // ───── Amount mode ─────

    amountMode() {
      return this.payment?.amount?.mode || 'free'
    },
    fixedSats() {
      return this.payment?.amount?.fixedSats || 0
    },
    minSats() {
      return this.payment?.amount?.minSats || 0
    },
    maxSats() {
      return this.payment?.amount?.maxSats || 0
    },

    fiatCurrencyCode() {
      return (this.preferredFiatCurrency || 'USD').toUpperCase()
    },
    /**
     * The price every fiat figure here is converted with: the display
     * currency's rate as the rates service judges it current (at most an
     * hour old), else 0. A rate the service still holds from an earlier
     * fetch is no price to turn a typed amount into Bitcoin with.
     */
    fiatRate() {
      // The service is not reactive: every read of it here follows a load or the clock.
      void this.rateReads
      return fiatRatesService.freshRate(this.fiatCurrencyCode, this.rateClock)
    },
    /** The rates were asked for and none is current: fiat is not on offer. */
    fiatUnavailable() {
      return this.fiatRatesLoaded && !this.fiatRate
    },
    /** One plain line where an amount would be typed in fiat and cannot be. */
    rateNotice() {
      if (!this.fiatUnavailable || this.amountMode === 'fixed' || this.payoutCurrency) return ''
      const wanted = this.fiatAsked || !['sats', 'btc'].includes(this.denominationCurrency || 'sats')
      return wanted ? this.$t('No current exchange rate. Enter the amount in Bitcoin.') : ''
    },
    unitPillLabel() {
      if (this.amountMode === 'fixed') return reviewParts(this, this.fixedSats).unit
      if (this.isLocalDenomination) return this.payoutCurrency.code
      if (this.currentCurrency === 'sats') return this.useBip177Format ? '₿' : 'sats'
      if (this.currentCurrency === 'btc') return 'BTC'
      return this.fiatCurrencyCode
    },

    // The numeric amount in sats derived from the input + currency mode.
    amountInSats() {
      if (this.amountMode === 'fixed') return this.fixedSats
      if (this.amountInputError || this.amountInputPartial) return 0
      // A conversion into the display currency is rounded: the amount is
      // still what was typed before the switch.
      if (this.typedBeforeSwitch && this.denominationMode === 'fiat') return this.typedBeforeSwitch.sats
      const n = parseFloat(this.displayAmount)
      if (!isFinite(n) || n <= 0) return 0
      // Local payout currency: sats = localAmount × (millisats-per-unit) / 1000.
      // This is an estimate for the recipient amount; the provider fee is added
      // on top and reflected in the real invoice we fetch at send time.
      if (this.isLocalDenomination) {
        return Math.floor((n * this.payoutCurrency.multiplier) / 1000)
      }
      if (this.currentCurrency === 'sats') return Number.isSafeInteger(n) ? n : 0
      if (this.currentCurrency === 'btc') {
        const [whole = '0', fraction = ''] = String(this.displayAmount).split('.')
        if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return 0
        const sats = BigInt(whole || '0') * 100000000n + BigInt(fraction.padEnd(8, '0').slice(0, 8))
        return sats <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(sats) : 0
      }
      // The rates service's rule: only at a current rate, in exact arithmetic.
      void this.rateReads
      return fiatRatesService.convertFiatToSatsSync(this.displayAmount, this.fiatCurrencyCode, this.rateClock) || 0
    },

    /**
     * What was typed before the unit was switched, while the field still
     * shows its conversion; null after an edit or a reset.
     */
    typedBeforeSwitch() {
      return keptAmount(this.amountKept, { value: this.displayAmount, unit: this.currentCurrency })
    },
    /**
     * An amount below the display currency's last digit: its conversion reads
     * "0.00", so the field says "less than" instead.
     */
    showsTinyAmount() {
      return !!this.typedBeforeSwitch && this.denominationMode === 'fiat' && !(parseFloat(this.displayAmount) > 0)
    },

    amountPlaceholder() {
      if (this.isLocalDenomination) return formatNumber(0, { digits: this.payoutCurrency.decimals > 0 ? 2 : 0 })
      if (this.currentCurrency === 'sats') return '0'
      if (this.currentCurrency === 'btc')  return formatNumber(0, { digits: 8 })
      return formatNumber(0, { digits: fiatPrecision(this) })
    },

    // The red line under the amount: only an amount that cannot be read.
    // Where the amount stands against the recipient's limits is the limits
    // line's to say (amountLimitState, limitsLine).
    amountInvalidReason() {
      return this.amountInputError ? this.$t('Check the amount format.') : ''
    },

    /**
     * Where the typed amount stands against the recipient's limits:
     * 'below' (not there yet: the button waits), 'above' (cannot be paid:
     * said in red at once) or '' (in range, or nothing typed).
     */
    amountLimitState() {
      if (this.amountInputError || !this.displayAmount || this.amountMode === 'fixed') return ''
      // Typed in the recipient's currency: held to the provider's own limits
      // in that currency. The sat estimate excludes the provider fee, so the
      // sat bounds do not line up and must not be used here.
      if (this.isLocalDenomination) {
        const n = parseFloat(this.displayAmount)
        if (!isFinite(n) || n <= 0) return ''
        if (n < this.localMinimum) return 'below'
        return this.payoutCurrency.maxSendable && n > this.payoutCurrency.maxSendable ? 'above' : ''
      }
      const sats = this.amountInSats
      if (sats <= 0) return ''
      // A recipient's minimum (range), or one the parent sets for a free
      // amount (`amount.minSats`: the least a Bitcoin address can be sent).
      if (this.minSats > 0 && sats < this.minSats) return 'below'
      // The recipient's maximum (range), or one the parent sets for a free
      // amount (`amount.maxSats`).
      return (this.amountMode === 'range' || this.maxSats > 0) && sats > this.maxSats ? 'above' : ''
    },
    /**
     * The smallest amount in the recipient's currency: the provider's own
     * minimum, or else the smallest worth at least 1 sat, so an amount below
     * it never ends in a silent 0-sat dead end.
     */
    localMinimum() {
      const { minSendable, multiplier } = this.payoutCurrency
      return minSendable || Math.max(1, Math.ceil(1000 / multiplier))
    },

    isAmountAcceptable() {
      const sats = this.amountInSats
      if (sats <= 0) return false
      return !this.amountInvalidReason && !this.amountLimitState
    },

    canSubmit() {
      return !this.isSending && !this.isComplete && this.walletCanPay && this.isAmountAcceptable && this.commitGate && !this.recipientChecking
        && !this.payerBlocked && !this.refundHolds && !this.preparationActive && !this.walletPickerOpen && !this.detailsOpen && !this.brantaDetailsOpen
        && !this.payment?.feeEstimate?.isEstimating && !this.amountInputError && !this.amountInputPartial
    },

    // ───── Refunds to (LUD-18) ─────
    /** The refund row as the parent built it, or null for none. */
    refundRow() {
      const refund = this.payment?.refund
      return refund && typeof refund === 'object' ? refund : null
    },
    /** The service requires details BuhoGO never shares. */
    payerBlocked() {
      return this.payment?.payerBlocked === true
    },
    /** A needed address is missing, or the one chosen was just refused (in any case). */
    refundHolds() {
      const refund = this.refundRow
      if (!refund) return false
      if (refund.required && !refund.selected) return true
      const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()
      return !!refund.selected && same(refund.selected, refund.refusedAddress)
    },

    /**
     * The recipient's limits written in the unit being typed: { min, max },
     * '' for a limit there is none of. In a currency the minimum rounds UP to
     * its last digit (a cent, a whole yen) and the maximum DOWN, so the line
     * never promises an amount the sat bounds would reject.
     */
    limitFigures() {
      if (this.isLocalDenomination) {
        const { maxSendable, code } = this.payoutCurrency
        const written = (amount) => (amount ? withFiatSign(formatNumber(amount, { maxDigits: 3 }), code) : '')
        return { min: written(this.localMinimum), max: written(maxSendable) }
      }
      const figures = (written) => ({ min: this.minSats ? written(this.minSats, Math.ceil) : '', max: this.maxSats ? written(this.maxSats, Math.floor) : '' })
      // No current rate: the sat bounds below.
      if (this.denominationMode === 'fiat' && this.fiatRate) {
        const scale = 10 ** fiatPrecision(this)
        return figures((sats, round) => formatFiatAmount(round(sats * this.fiatRate / 100000000 * scale) / scale, this.fiatCurrencyCode))
      }
      if (this.denominationMode === 'btc') return figures((sats) => formatPaymentAmount(sats, { kind: 'btc' }))
      // The same form as the amount, the fee and the total: "₿ 1" or "1 sats".
      return figures((sats) => formatPaymentAmount(sats, { kind: 'sats', bip177: !!this.useBip177Format }))
    },

    /**
     * Whether the paying wallet can reach the recipient's maximum. Only then
     * is the maximum worth naming before an amount is typed. A balance that
     * is not known counts as reaching it; so does money coming in (redeem,
     * charge), which no balance of ours limits.
     */
    maximumReachable() {
      if (this.verb !== 'send') return true
      const balance = this.selectedPayingWallet?.balanceSats
      if (!Number.isFinite(balance)) return true
      const maxSats = this.isLocalDenomination
        ? Math.floor((this.payoutCurrency.maxSendable || 0) * this.payoutCurrency.multiplier / 1000)
        : this.maxSats
      return balance >= maxSats
    },

    /**
     * The one line under the amount that names the recipient's limits, from
     * before the first digit: "Between ₿ 1,000 and ₿ 500,000", or "At least
     * ₿ 1,000" when the wallet cannot reach the maximum. Below the minimum it
     * stays as it is (the amount is unfinished, not wrong); above the maximum
     * it says so, in red (amountLimitState). A fixed amount has none. A free
     * one names the minimum the parent set, if any (a Bitcoin address's), and
     * speaks up when it passes the maximum.
     */
    limitsLine() {
      if (this.amountMode === 'fixed') return ''
      const { min, max } = this.limitFigures
      if (this.amountLimitState === 'above') return this.$t('At most {amount}', { amount: max })
      const ranged = this.amountMode === 'range'
      // A free amount's maximum is the app's own ceiling, never worth naming
      // up front; its minimum, where it has one, is.
      if (!ranged && !min) return ''
      if (ranged && min && max && this.maximumReachable) return this.$t('Between {min} and {max}', { min, max })
      if (min) return this.$t('At least {amount}', { amount: min })
      return max ? this.$t('At most {amount}', { amount: max }) : ''
    },

    formattedCountdown() {
      const s = this.countdownSeconds
      const m = Math.floor(s / 60)
      const r = s % 60
      return `${m}:${String(r).padStart(2, '0')}`
    },

    // ───── The till's rand amount (till codes) ─────
    // The code prints the price in rand. It stays in view beside the
    // person's display currency, written like the line above it, so the
    // conversion can be checked. Hidden only while the line above already
    // reads in rand: without exchange rates, or with that line in Bitcoin,
    // the till's own price is the one figure left to check against.
    zarSecondary() {
      const z = this.payment?.zarAmount
      if (!z) return ''
      const randAbove = this.fiatCurrencyCode === 'ZAR' && this.currentCurrency === 'sats'
        && !this.isLocalDenomination && !!this.fiatEquivalent
      if (randAbove) return ''
      return formatFiatAmount(Number(z), 'ZAR')
    },

    // ───── Fee estimate ─────
    // `payment.feeEstimate`: { sats, isEstimating, label?, isLimit? }.
    //   sats         the quote, or with `isLimit` the most the payment may cost
    //   isEstimating a quote is on its way
    //   label        words instead of a number ("Free · instant")
    feeRowVisible() {
      const fee = shownFee(this.payment)
      // A limit that cannot be stated for this denomination shows no row at all, never a label without a value.
      return !!fee && !(fee.isLimit && feeLimitSats(this, fee) === null)
    },
    /** "Choose another wallet" is offered only when there is another wallet that can make this payment. */
    anotherWalletCanPay() {
      return this.payingWallets.some(wallet => wallet.id !== this.sendingWalletId && this.walletSelectable(wallet))
    },

    feeRowValueText() {
      const fee = shownFee(this.payment)
      if (!fee) return ''
      if (fee.label) return fee.label
      if (typeof fee.sats !== 'number') return ''
      // One wording of a fee for every screen (payingWallets).
      const sats = fee.isLimit ? feeLimitSats(this, fee) : fee.sats
      return sats === null ? '' : paymentFeeText(sats, !!fee.isLimit, (amount) => reviewAmount(this, amount), (key, values) => this.$t(key, values))
    },
    /**
     * "Network fee", or "Fees" when the limit shown covers more than that:
     * what the recipient's service adds (an amount typed in the recipient's
     * currency), or the service fee of the wallet's own server.
     */
    feeRowLabel() {
      const fee = shownFee(this.payment)
      return fee?.isLimit && (this.isLocalDenomination || fee.coversServiceFee) ? this.$t('Fees') : this.$t('Network fee')
    },
    /** The fee slot: a quote, a limit, "Free", the line that says the fee comes later, or its place held while getting ready. */
    feeSlotVisible() {
      if (this.preparationActive) return this.amountInSats > 0
      return this.feeRowVisible || !!this.payment?.feeNotice
    },
    /** What is paid in all, under the fee, whenever the fee slot shows (the on-chain panel has its own breakdown). */
    totalRowVisible() {
      return this.verb === 'send' && this.feeSlotVisible && !this.extrasTotal && this.amountInSats > 0
    },
    /** The total waits with the fee it depends on. */
    totalRowPending() {
      return this.preparationActive || !!this.payment?.feeEstimate?.isEstimating
    },
    totalRowValueText() {
      const fee = shownFee(this.payment)
      // A fee that comes later is named, never guessed into the sum.
      const extra = fee?.isLimit ? feeLimitSats(this, fee) : fee?.sats
      return paymentTotalText(this.amountInSats, extra, !!fee?.isLimit, (amount) => reviewAmount(this, amount), (key, values) => this.$t(key, values))
    },
    /**
     * A payment to an address almost always takes a note, which is only
     * known once the address has answered: its row is held while the payment
     * is made ready, so the review does not grow when it is.
     */
    noteRowReserved() {
      return this.preparationActive && ['lightning', 'lnurl'].includes(this.payment?.recipient?.addressType)
    },
    /**
     * The group of facts under the recipient shows when it has a row to show.
     * A payment that could not be made ready has none: held rows there would
     * read as still loading, next to the reason it failed.
     */
    factGroupVisible() {
      if (this.preparationFailed) return false
      if (this.preparationActive) return this.feeSlotVisible || this.noteRowReserved
      return this.feeSlotVisible || !!this.refundRow || !!this.payment?.commentAllowed
    },
    /** While a payment is made ready its limits are not known yet: their line is held, so the amount card keeps its height. */
    limitsHelperReserved() {
      return this.verb === 'send' && this.preparing && this.amountMode !== 'fixed'
    },

    requiresSlide() {
      // Tap button up to the threshold; slide-to-confirm above it. Flows
      // can force the deliberate gesture regardless of amount (on-chain
      // sends: every transaction is irreversible, so always slide). A card
      // always slides: one gesture for every card amount.
      return !!this.payment?.forceSlide || this.isCard || this.amountInSats > SLIDE_THRESHOLD_SATS
    },

    // ───── Card (Bolt Card withdraw) ─────
    /** `payment.card`: { name, host, pinLimit (msat) } for a tapped card. */
    isCard() { return !!this.payment?.card },
    /** The sheet is up before the card's service answered. */
    isReading() { return !!this.payment?.reading },
    /** LUD-XX: the card asks for its PIN when amount (msat) reaches pinLimit. */
    needsCardPin() {
      const limit = this.payment?.card?.pinLimit
      return this.isCard && Number.isSafeInteger(limit) && limit > 0 && this.amountInSats > 0 && this.amountInSats * 1000 >= limit
    },

    // True when the parent filled the `extras` slot (e.g. the on-chain
    // fee panel). Slot content owns its own fee display then, so the
    // generic "Network fees apply" footnote stays out of the way.
    hasExtras() {
      return this.extrasFilled
    },
    extrasTotal() {
      return this.hasExtras && this.extrasHaveTotal
    },

    fiatEquivalent() {
      const sats = this.amountInSats
      if (!sats) return ''
      // Denominating in the recipient's currency → the shadow shows the sat
      // estimate for the amount (the recipient still receives the exact local
      // amount; the fee is added on top in the real invoice).
      if (this.isLocalDenomination) {
        return `≈\u00a0${formatPaymentAmount(sats, { kind: 'sats', bip177: !!this.useBip177Format })}`
      }
      // No converted figure without a current rate (see fiatRate).
      const rate = this.fiatRate
      if (!rate) return ''
      if (this.denominationMode === 'fiat') {
        return `≈\u00a0${formatPaymentAmount(sats, { kind: 'sats', bip177: !!this.useBip177Format })}`
      }
      const currency = this.fiatCurrencyCode
      return approximately(formatFiatAmount(sats * rate / 100000000, currency))
    },

    // A converted figure says so on the anchor too, not only in the rows.
    fixedAmountDisplay() {
      const parts = reviewParts(this, this.fixedSats)
      return parts.approximate ? approximately(parts.number) : parts.number
    },
    formattedConfirmAmount() { return reviewAmount(this, this.amountInSats) },
    /**
     * The amount field, in the phone's number format: always its decimal mark,
     * grouped like every other figure here except while it is being typed in.
     */
    amountFieldValue() {
      if (this.amountMode === 'fixed') return this.fixedAmountDisplay
      if (this.showsTinyAmount) {
        const digits = fiatPrecision(this)
        return `<\u00a0${formatPaymentAmountDraft((10 ** -digits).toFixed(digits))}`
      }
      return formatPaymentAmountDraft(this.displayAmount, { grouped: !this.amountFocused })
    },

    // ───── Verb-aware copy ─────
    // Centralized so the rest of the template stays oblivious to the
    // send/redeem distinction. New verbs (e.g. 'pay-request') would land
    // here and ripple out cleanly.
    isRedeem() { return this.verb === 'redeem' || this.verb === 'charge' },

    topTitle() {
      if (this.isCard || this.isReading) return this.$t('Receive from card')
      if (this.verb === 'charge') return this.$t('Charge card')
      if (this.title) return this.title
      return this.isRedeem ? this.$t('Redeem from') : this.$t('Send')
    },

    confirmSendLabel() {
      const verb = this.verb === 'charge' ? this.$t('Charge') : this.isRedeem ? this.$t('Redeem') : this.$t('Send')
      return `${verb} ${this.formattedConfirmAmount}`
    },

    slideLabel() {
      if (this.isCard) return `${this.$t('Slide to receive')} ${this.formattedConfirmAmount}`
      const phrase = this.verb === 'charge' ? this.$t('Slide to charge') : this.isRedeem ? this.$t('Slide to redeem') : this.$t('Slide to send')
      return `${phrase} ${this.formattedConfirmAmount}`
    },

    // Idle tap-button label (the in-flight / done states are owned by
    // ProgressCta now, so this no longer handles the sending case).
    primaryCtaLabel() {
      // No valid amount entered yet (free/range): prompt to enter one.
      if (!this.isAmountAcceptable && this.amountMode !== 'fixed') {
        return this.$t('Enter amount')
      }
      return this.verb === 'send' ? this.$t('Send') : this.confirmSendLabel
    },

    // In-flight label shown inside the filling ProgressCta.
    sendingLabel() {
      if (this.isCard) return this.$t('Receiving…')
      return this.isRedeem ? this.$t('Redeeming…') : this.$t('Sending…')
    }
  },
  watch: {
    takeover(active) {
      if (!active) return
      // A late changed-code verdict takes priority over every child view.
      // Whatever fills the takeover slot marks its own first control.
      this.walletPickerOpen = false
      this.detailsOpen = false
      this.brantaDetailsOpen = false
      this.$nextTick(() => this.$refs.card?.$el.querySelector('.stage-takeover [data-autofocus]')?.focus())
    },
    /**
     * Reset only on the open transition. We deliberately do NOT watch
     * `payment` deeply: the parent rebuilds that object whenever any of
     * its dependencies change (merchant countdown ticking each second,
     * fee estimate resolving, etc.), and a deep watcher would wipe the
     * user's typed amount on every tick. Internal state is fresh per
     * open, which is the only meaningful identity for "this sheet is
     * showing a new payment".
     */
    show(v) {
      if (v) {
        this.resetForFreshOpen()
        this.loadFiatRates()
      } else { this.walletPickerOpen = false; this.detailsOpen = false; this.brantaDetailsOpen = false }
      this.listenForBack(v)
      // The keyboard is followed only while there is a sheet to keep above it.
      if (v) this.startViewportTracking()
      else this.stopViewportTracking()
    },
    preparing(pending, wasPending) {
      // Resolving metadata must never erase an amount typed while waiting.
      // A newly known fixed invoice is the sole exception: its amount wins.
      if (wasPending && !pending && this.show && !this.preparationError) this.initializeResolvedDetails()
    },
    // A new/changed logo URL (e.g. a Branta verification arriving async
    // after the sheet opened) gets a fresh chance to load.
    recipientLogo() {
      this.logoFailed = false
    },
    /**
     * Live amount signal for parents whose slot content depends on the
     * entered amount (the on-chain fee panel quotes per amount). Emits
     * the normalized sat value on every change, any denomination.
     */
    amountInSats(sats) {
      this.$emit('amount-changed', sats)
    },
    /** The rate went out of date while the sheet was open. */
    fiatUnavailable(gone) {
      if (gone) this.leaveFiatWithoutRate()
    },
    /** The card's answer arrived in an open sheet: start it like a fresh open. */
    isReading(reading, wasReading) {
      if (wasReading && !reading && this.show) this.resetForFreshOpen()
    }
  },
  beforeUpdate() {
    this.extrasFilled = !!this.$slots?.extras
  },
  mounted() {
    // The contextual host can mount directly into its first visible payment.
    if (this.show) {
      this.startViewportTracking()
      this.resetForFreshOpen()
      this.loadFiatRates()
      this.listenForBack(true)
    }
  },
  beforeUnmount() {
    this._stopBackListener?.()
    this.stopViewportTracking()
    if (this._copyTimer) clearTimeout(this._copyTimer)
  },
  methods: {
    syncVisualViewport() {
      const viewport = window.visualViewport
      if (!viewport || Math.abs((viewport.scale || 1) - 1) > .01 || !Number.isFinite(viewport.height) || viewport.height <= 0) {
        this.visualViewportHeight = null
        this.visualViewportBottom = 0
        return
      }
      this.visualViewportHeight = Math.round(viewport.height)
      this.visualViewportBottom = Math.max(0, Math.round(window.innerHeight - (viewport.offsetTop || 0) - viewport.height))
    },
    startViewportTracking() {
      if (this.verb !== 'send' || typeof window === 'undefined' || this._viewportListener) return
      this._viewportListener = () => this.syncVisualViewport()
      window.visualViewport?.addEventListener('resize', this._viewportListener, { passive: true })
      window.visualViewport?.addEventListener('scroll', this._viewportListener, { passive: true })
      window.addEventListener('resize', this._viewportListener, { passive: true })
      this.syncVisualViewport()
    },
    stopViewportTracking() {
      if (!this._viewportListener || typeof window === 'undefined') return
      window.visualViewport?.removeEventListener('resize', this._viewportListener)
      window.visualViewport?.removeEventListener('scroll', this._viewportListener)
      window.removeEventListener('resize', this._viewportListener)
      this._viewportListener = null
      this.visualViewportHeight = null
      this.visualViewportBottom = 0
    },
    /** The business check, from the recipient row ('review') or from Payment details. */
    openBrantaDetails(from = 'details') {
      if (!this.recipientVerification || this.isSending || this.isComplete) return
      this.brantaDetailsFrom = from === 'review' ? 'review' : 'details'
      this.walletPickerOpen = false
      this.detailsOpen = false
      this.brantaDetailsOpen = true
      this.$nextTick(() => this.$refs.brantaView?.focus())
    },
    closeBrantaDetails() {
      this.brantaDetailsOpen = false
      const toReview = this.brantaDetailsFrom === 'review'
      this.detailsOpen = !toReview
      this.$nextTick(() => {
        if (toReview) this.$refs.recipientIdentity?.focus?.()
        else this.$refs.card?.$el.querySelector('.branta-current-check')?.focus()
      })
    },
    openPaymentDetails() {
      if (this.verb !== 'send') { this.showAddress = !this.showAddress; return }
      if (this.isSending || this.isComplete) return
      this.walletPickerOpen = false
      this.brantaDetailsOpen = false
      this.detailsOpen = true
      this.$nextTick(() => this.$refs.detailsView?.focus())
    },

    closePaymentDetails() {
      this.detailsOpen = false
      this.$nextTick(() => this.$refs.card?.$el.querySelector('.recipient-info')?.focus())
    },

    async loadFiatRates() {
      try {
        await fiatRatesService.ensureRatesLoaded()
      } catch (e) {
        console.error('Could not load fiat rates:', e)
      } finally {
        this.fiatRatesLoaded = true
        this.rateReads += 1
        this.rateClock = Date.now()
        this.leaveFiatWithoutRate()
      }
    },

    /**
     * Without a current rate the amount is typed in Bitcoin. An amount
     * typed in fiat is cleared: it can no longer be turned into Bitcoin, and
     * the sheet says why (rateNotice).
     */
    leaveFiatWithoutRate() {
      if (!this.fiatUnavailable || this.denominationMode !== 'fiat' || this.isSending || this.isComplete) return
      this.fiatAsked = true
      // An amount typed in Bitcoin and only shown in fiat is still known.
      const typed = this.typedBeforeSwitch
      this.currentCurrency = 'sats'
      if (this.amountMode !== 'fixed') {
        this.displayAmount = typed ? String(typed.sats) : ''
        this.amountKept = null
        this.amountInputError = false
        this.amountInputPartial = false
      }
    },

    /** From the detail panel: copy the raw destination for cross-checking. */
    async copyAddress() {
      const address = this.detailsAddress || this.recipientAddress
      if (!address) return
      try {
        await navigator.clipboard.writeText(address)
        this.addressCopied = true
        if (this._copyTimer) clearTimeout(this._copyTimer)
        this._copyTimer = setTimeout(() => { this.addressCopied = false }, 1600)
      } catch {
        // Clipboard can be unavailable (permissions). The string stays
        // selectable in the panel; say so, since nothing else shows it.
        this.$q.notify({ type: 'negative', message: this.$t("Couldn't copy") })
      }
    },

    resetForFreshOpen() {
      this.amountFocused = false
      this.walletPickerOpen = false
      this.detailsOpen = false
      this.brantaDetailsOpen = false
      this.showAddress = false
      this.addressCopied = false
      this.amountEdited = false
      this.amountInputError = false
      this.amountInputPartial = false
      this.denominationChanged = false
      this.amountKept = null
      this.fiatAsked = false
      this.rateClock = Date.now()
      this.commentEdited = false
      // A payment made for a request starts with that request's note (the recipient must accept comments).
      this.comment = this.payment?.commentAllowed
        ? String(this.payment.defaultComment || '').slice(0, this.payment.commentMaxLength || 100)
        : ''
      this.logoFailed = false
      // Fiat-payout addresses default to the recipient's own currency (the
      // natural "send 10,000 shillings" model); everything else uses the user's
      // saved denomination preference.
      this.currentCurrency = this.payoutCurrency ? this.payoutCurrency.code : (this.denominationCurrency || 'sats')
      // For fixed mode, prefill the visible input so users can read the
      // amount they're about to send. The `readonly` flag on the input
      // keeps it un-editable.
      if (this.amountMode === 'fixed') {
        this.displayAmount = String(this.fixedSats)
        this.currentCurrency = this.denominationCurrency || 'sats'
      } else if (this.payoutCurrency && this.payment?.amount?.defaultPayout > 0) {
        // A payment made again starts with the amount the recipient was
        // sent, in their currency.
        this.displayAmount = String(this.payment.amount.defaultPayout)
        this.currentCurrency = this.payoutCurrency.code
      } else if (this.payment?.amount?.defaultAmount) {
        this.displayAmount = String(this.payment.amount.defaultAmount)
        this.currentCurrency = 'sats'
      } else {
        this.displayAmount = ''
      }
      // The parent starts every open at zero (the on-chain fee panel quotes
      // per amount), so report the starting amount even when it equals the
      // last one and the watcher stays silent.
      this.$nextTick(() => this.$emit('amount-changed', this.amountInSats))
    },

    initializeResolvedDetails() {
      // Terms arrive after the sheet opens. Fill only defaults the person
      // has not already edited, including an intentionally cleared draft.
      if (!this.commentEdited && this.payment?.commentAllowed) {
        this.comment = String(this.payment.defaultComment || '').slice(0, this.payment.commentMaxLength || 100)
      }
      if (this.amountMode === 'fixed') {
        this.amountInputError = false
        this.amountInputPartial = false
        this.displayAmount = String(this.fixedSats)
        if (!this.denominationChanged) this.currentCurrency = this.denominationCurrency || 'sats'
      } else if (!this.amountEdited && !this.denominationChanged) {
        if (this.payoutCurrency && this.payment?.amount?.defaultPayout > 0) {
          this.displayAmount = String(this.payment.amount.defaultPayout)
          this.currentCurrency = this.payoutCurrency.code
        } else if (!this.displayAmount && this.payment?.amount?.defaultAmount > 0) {
          this.displayAmount = String(this.payment.amount.defaultAmount)
          this.currentCurrency = 'sats'
        } else if (!this.displayAmount && this.payoutCurrency) {
          this.currentCurrency = this.payoutCurrency.code
        }
      }
    },

    walletSelectable(wallet) { return !!wallet?.usable && !wallet.connectionFailed },

    walletPickerDetail(wallet) {
      if (wallet.connectionFailed) return this.$t('Unavailable right now')
      if (wallet.hint) return wallet.hint
      if (wallet.reason) return payingWalletReasonText(wallet.reason, this.$t.bind(this))
      // The figure beside it is what the wallet has to spend. Which kind of
      // wallet it is, its mark already says.
      return this.$t('Available')
    },

    walletPickerBalance(wallet) {
      const balance = useWalletStore().getDisplayBalance(wallet.id)
      return balance?.known ? formatAmount(balance.balance, this.useBip177Format) : null
    },
    walletPickerBalanceOutdated(wallet) {
      const balance = useWalletStore().getDisplayBalance(wallet.id)
      return wallet.connectionFailed || balance?.outdated || balance?.isCached
    },
    /** A balance still being read pulses in its row; there is no label for it. */
    walletPickerBalancePending(wallet) {
      const balance = useWalletStore().getDisplayBalance(wallet.id)
      return !!balance?.refreshing && !wallet.connectionFailed
    },

    openWalletPicker() {
      if (this.verb !== 'send' || this.preparationActive || this.isSending || this.isComplete) return
      this.detailsOpen = false
      this.walletPickerOpen = true
      this.$nextTick(() => this.$refs.card?.$el.querySelector('.payment-wallet-option[tabindex="0"]')?.focus())
    },

    closeWalletPicker() {
      this.walletPickerOpen = false
      this.$nextTick(() => this.$refs.walletTrigger?.focus())
    },

    /**
     * One tap chooses: the wallet pays this payment and the review is back.
     * The parent owns the selection (it re-evaluates capability, balance and
     * fees for it), so this only reports the id. A wallet that cannot pay
     * says why in its row and stays where it is. A pick can never arrive
     * mid-send: the trigger is disabled then, and this guard covers a stray
     * event all the same.
     */
    pickWallet(wallet) {
      if (this.isSending || this.isComplete || !this.walletSelectable(wallet)) return
      this.$emit('update:sendingWalletId', wallet.id)
      this.closeWalletPicker()
    },

    /** Arrow keys move through the wallets that can pay; Enter or Space chooses. */
    onWalletPickerKeydown(event) {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      const options = Array.from(event.currentTarget.querySelectorAll('[role="radio"]:not([aria-disabled="true"])'))
      if (!options.length) return
      const at = options.indexOf(document.activeElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : ['ArrowDown', 'ArrowRight'].includes(event.key) ? (at + 1) % options.length : at < 0 ? options.length - 1 : (at - 1 + options.length) % options.length
      event.preventDefault()
      options[next].focus()
    },

    onEscape(event) {
      if (this.verb !== 'send') return // idle redeem/charge retain Quasar's native close
      // Persistent QDialog suppresses its escape-key event. Handle the card
      // event before Quasar's window listener, once, including while busy.
      event?.stopPropagation()
      event?.preventDefault()
      if (!this.isSending && !this.isComplete) this.onTopAction()
    },

    /** The person chose on the refund row; the parent owns the choice. */
    onRefundPick(pick) {
      if (this.isSending || this.isComplete) return
      this.$emit('refund-pick', pick)
    },

    onTopAction() {
      if (this.brantaDetailsOpen) { this.closeBrantaDetails(); return }
      if (this.walletPickerOpen) { this.closeWalletPicker(); return }
      if (this.detailsOpen) { this.closePaymentDetails(); return }
      if (this.takeover) {
        if (!this.takeoverLocked) this.$emit('takeover-cancel')
        return
      }
      if (this.isSending || this.isComplete) return
      this.show = false
      if (!this.isRedeem) this.$emit('cancel')
    },

    /**
     * Swipe down and Android's Back close the sheet like its back button,
     * but never while a payment is on its way: a gesture can be accidental,
     * the button is right there.
     */
    onHeaderSwipe() {
      if (!this.isSending && !this.isComplete) this.onTopAction()
    },

    /**
     * Quasar answers Back only for dialogs that also close on any route
     * change, and this one must not: the pay hand-over clears the URL right
     * after it opens. Redeem's dialog does close that way while idle, so
     * Quasar handles its Back.
     */
    listenForBack(open) {
      this._stopBackListener?.()
      this._stopBackListener = open && !this.isRedeem ? onAndroidBack(() => this.onBackButton()) : null
    },

    onBackButton() {
      if (this.isTopDialog()) this.onHeaderSwipe()
    },

    /** False while another dialog (an error, a confirmation) sits above this sheet; Back then belongs to that one. */
    isTopDialog() {
      const own = this.$refs.card?.$el.closest('[id^="q-portal--dialog--"]')
      const dialogs = document.querySelectorAll('body > [id^="q-portal--dialog--"]')
      return !!own && dialogs[dialogs.length - 1] === own
    },

    onAmountChange(event) {
      if (this.isSending || this.isComplete || this.amountMode === 'fixed') {
        if (event?.target) event.target.value = this.amountFieldValue
        return
      }
      // A rate ages while the sheet is open: each keystroke reads the clock.
      this.rateClock = Date.now()
      // "< 0.01" is not a draft to edit: the first key starts a new amount.
      if (this.showsTinyAmount) {
        this.displayAmount = ''
        if (event?.target) event.target.value = event.inputType === 'insertText' ? event.data || '' : ''
      }
      // An edit makes the figure on screen the amount.
      this.amountKept = null
      const previous = this.displayAmount
      const decimalEdit = !this.amountInputError && /^\d+\.\d*$/.test(previous)
        && ((event?.inputType === 'insertText' && /^\d$/.test(event.data || ''))
          || ['deleteContentBackward', 'deleteContentForward', 'deleteByCut'].includes(event?.inputType))
      if (event?.target) this.displayAmount = event.target.value
      this.amountEdited = true
      const precision = this.currentCurrency === 'sats' ? 0 : this.currentCurrency === 'btc' ? 8
        : this.isLocalDenomination ? this.payoutCurrency.decimals || 0 : fiatPrecision(this)
      const input = event?.target
      const result = normalizePaymentAmountInput(this.displayAmount, {
        locales: amountLocales(this), precision, caret: input?.selectionStart, decimalMark: decimalEdit ? typedDecimalMark() : null,
      })
      this.amountInputError = !!result.error
      this.amountInputPartial = !result.error && !result.complete
      if (result.value !== this.displayAmount) {
        this.displayAmount = result.value
        if (input?.setSelectionRange && typeof result.caret === 'number') this.$nextTick(() => {
          if (typeof document === 'undefined' || document.activeElement === input) input.setSelectionRange(result.caret, result.caret)
        })
      }
    },
    onCommentChange(event) {
      if (this.isSending || this.isComplete) { event.target.value = this.comment; return }
      this.comment = event.target.value
      this.commentEdited = true
    },
    /**
     * Editing drops the grouping. The field is rewritten here, before anything
     * selects in it, so a caret or a selection made as it gains focus stays on
     * the same digits and typing replaces what was selected.
     */
    onAmountFocus(event) {
      const input = event?.target
      const resting = input?.value ?? ''
      this.amountFocused = true
      const editing = this.amountFieldValue
      if (!input || resting === editing) return
      const at = index => caretAcrossGrouping(resting, editing, index ?? resting.length)
      const [start, end] = [at(input.selectionStart), at(input.selectionEnd)]
      input.value = editing
      input.setSelectionRange?.(start, end)
    },
    onAmountBlur() {
      this.amountFocused = false
      if (this.isSending || this.isComplete || this.amountMode === 'fixed' || this.amountInputError) return
      const value = String(this.displayAmount || '')
      if (!value) return
      const precision = this.currentCurrency === 'sats' ? 0 : this.currentCurrency === 'btc' ? 8
        : this.isLocalDenomination ? this.payoutCurrency.decimals || 0 : fiatPrecision(this)
      // Pad the accepted canonical decimal directly. A float round trip can
      // move the last satoshi in a large BTC value or round extra precision.
      const match = /^(\d*)(?:\.(\d*))?$/.exec(value)
      if (!match || !match[1] && !match[2] || (match[2] || '').length > precision) {
        this.amountInputError = true
        return
      }
      const whole = (match[1] || '0').replace(/^0+(?=\d)/, '')
      this.displayAmount = precision ? `${whole}.${(match[2] || '').padEnd(precision, '0')}` : whole
      this.amountInputPartial = false
    },

    toggleCurrency() {
      if (this.amountMode === 'fixed' || this.isSending || this.isComplete) return
      // Fiat is offered only with a current rate. Without one the amount
      // stays in Bitcoin, the sheet says why, and the rates are asked for again.
      if (!this.payoutCurrency && this.currentCurrency === 'sats') {
        this.rateClock = Date.now()
        if (!this.fiatRate) {
          this.fiatAsked = true
          this.loadFiatRates()
          return
        }
      }
      // Fiat-payout addresses toggle between the recipient's currency and sats;
      // everything else toggles between sats and the user's global fiat.
      const order = this.payoutCurrency
        ? [this.payoutCurrency.code, 'sats']
        : ['sats', this.fiatCurrencyCode.toLowerCase()]
      const next = order[(order.indexOf(this.currentCurrency) + 1) % order.length]
      // The amount is kept: written in the new unit, and restored exactly as
      // typed when switching back without an edit (utils/amountSwitch.js).
      const switched = switchAmountUnit(
        { value: this.displayAmount, unit: this.currentCurrency, sats: this.amountInSats, kept: this.amountKept },
        next,
        (sats) => this.amountWrittenIn(next, sats),
      )
      this.denominationChanged = true
      this.amountInputError = false
      this.amountInputPartial = false
      this.currentCurrency = switched.unit
      this.displayAmount = switched.value
      this.amountKept = switched.kept
    },

    /** Sats as the field's plain draft in `unit`: whole sats, or the currency's own digits. */
    amountWrittenIn(unit, sats) {
      if (unit === 'sats') return String(sats)
      if (unit === this.payoutCurrency?.code) {
        return (sats * 1000 / this.payoutCurrency.multiplier).toFixed(this.payoutCurrency.decimals || 0)
      }
      return (sats * this.fiatRate / 100000000).toFixed(fiatPrecision(this))
    },

    /**
     * Public (called via ref): set the amount from outside, in sats.
     * Used by slot content that owns a "Use all" affordance (on-chain
     * fee panel) — switches the denomination to sats so the written
     * value means exactly what the caller computed.
     */
    setAmountSats(sats) {
      if (this.amountMode === 'fixed' || this.isSending || this.isComplete) return
      this.amountEdited = true
      this.denominationChanged = true
      this.amountInputError = false
      this.amountInputPartial = false
      this.currentCurrency = 'sats'
      this.amountKept = null
      this.displayAmount = String(Math.max(0, Math.floor(sats)))
    },

    emitConfirm() {
      // The rate a fiat amount was typed at must still be current when it is
      // sent; if not, the amount reads as nothing and the confirm is refused.
      this.rateClock = Date.now()
      if (!this.canSubmit) {
        this.$refs.slideRef?.reset()
        return
      }
      const payload = {
        amountSats: this.amountInSats,
        comment: this.comment || ''
      }
      // When denominating in the recipient's currency, carry the exact local
      // amount + code so the parent can request an Option-A (currency) invoice:
      // the recipient then receives exactly this amount, provider fee on top.
      // Round to the currency's decimals so the callback never receives an
      // over-precise value (the input may not have blurred before slide-to-send).
      if (this.isLocalDenomination && this.amountMode !== 'fixed') {
        const decimals = this.payoutCurrency.decimals || 0
        const amount = Number(parseFloat(this.displayAmount).toFixed(decimals))
        payload.payout = { code: this.payoutCurrency.code, amount }
      }
      if (this.payment?.feeEstimate) payload.fee = this.payment.feeEstimate
      this.$emit('confirm', payload)
    },

    /**
     * Public API — the parent calls this on send-failure so the slide
     * thumb returns to the start and the confirm button re-enables.
     */
    resetSlide() {
      this.$refs.slideRef?.reset()
    }
  }
}
</script>

<style scoped>
/* ─── Surface ─── */
.sheet-card {
  width: 100%;
  max-width: 520px;
  max-height: min(94vh, calc(100vh - var(--safe-top, 0px) - 8px));
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  background: var(--bg-card);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: 'Manrope', sans-serif;
  padding-bottom: max(1rem, var(--safe-bottom, 0px));
  container-type: inline-size;
}

.sheet-card-dark { box-shadow: 0 -20px 60px rgba(0, 0, 0, 0.55); }
.sheet-card-light {
  border-top: 1px solid var(--border-card);
  box-shadow: 0 -20px 50px rgba(40, 34, 20, 0.12);
}
/* Mobile keyboards can shrink only the visual viewport. Keep both the
   bottom-anchored dialog and its scroll region above that keyboard. */
:global(.payment-send-dialog .q-dialog__inner--bottom) { bottom: var(--payment-viewport-bottom, 0px); }
.sheet-card--send { max-height: calc(var(--payment-viewport-height, 94vh) - var(--safe-top, 0px) - 8px); }

.grab-bar {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--text-muted);
  opacity: 0.45;
  margin: 8px auto 4px;
  flex-shrink: 0;
}

/* ─── Top row ─── */
.sheet-top {
  flex-shrink: 0;
  user-select: none;
  touch-action: pan-x;
}
.top-row {
  display: flex;
  align-items: center;
  padding: 4px 12px 8px;
  flex-shrink: 0;
}
.top-btn { /* size + glass come from .glass-back-btn (app.css) */ }
.top-title {
  margin: 0;
  line-height: 1.4;
  flex: 1;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: -0.005em;
}
/* Mirrors the left button's width so the title stays optically centered;
   holds the top-right verification seal when present. */
.top-action {
  width: 40px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.top-row--send {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 6px;
  padding: 6px 12px 10px;
}
.top-row--send.top-row--child { grid-template-columns: 44px minmax(0, 1fr) 44px; }
.send-back-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
}
.send-back-btn:disabled { opacity: .5; cursor: default; }
.payment-wallet-trigger {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  width: fit-content;
  max-width: 100%;
  justify-self: end;
  min-width: 0;
  min-height: 44px;
  padding: 6px;
  border: 0;
  border-radius: 12px;
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
  font-size: .875rem;
  line-height: 1.35;
  cursor: pointer;
}
.payment-wallet-trigger > :not(span) { flex-shrink: 0; }
.payment-wallet-trigger span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.payment-wallet-mark { display: grid; place-items: center; flex: 0 0 26px; width: 26px; height: 26px; border-radius: 8px; background: #202020; color: #fff; }
.payment-wallet-mark--arkade { background: var(--arkade-tile, #202020); }
.payment-wallet-trigger:disabled { cursor: default; opacity: .65; }
@container (max-width: 18rem) {
  .top-row--send:not(.top-row--child) { grid-template-columns: 44px minmax(0, 1fr) 44px; }
  .top-row--send:not(.top-row--child) .payment-wallet-trigger { grid-column: 1 / -1; justify-self: end; width: auto; max-width: 100%; }
  .top-row--send:not(.top-row--child) .payment-wallet-trigger > span:not(.payment-wallet-mark) { white-space: normal; overflow-wrap: anywhere; }
}
.sheet-card--send .recipient-info { flex: 0 0 44px; width: 44px; min-height: 44px; }
.sheet-card--send .stage-compose > * { flex-shrink: 0; }
.sheet-card--send .amount-stage { padding: 18px 0 12px; }
.sheet-card--send .amount-stage { border: 1px solid var(--border-card); border-radius: 22px; padding: 22px 12px 18px; }
.sheet-card--send .payment-summary { border: 1px solid var(--border-card); border-radius: 20px; background: var(--bg-card); padding: 2px 0; overflow: hidden; }
.sheet-card--send .payment-summary .fee-row { min-height: 52px; padding: 14px 16px; border-radius: 0; background: transparent; font-size: .875rem; }
.sheet-card--send .payment-summary .payment-total-row { margin: 0 16px; padding: 16px 0; font-size: 1rem; }
.sheet-card--send .payment-summary .payment-total-row strong { font-weight: 700; }
.sheet-card--send .payment-summary .note-row { min-height: 52px; padding: 12px 16px; border-radius: 0; background: transparent; flex-wrap: wrap; }
/* In the summary the refund row is one more of its rows: no shading of its
   own, the same padding, and the summary's inset hairline above it. */
.sheet-card--send .payment-summary :deep(.refund-row) { position: relative; min-height: 52px; padding: 14px 16px; border-radius: 0; background: transparent; box-shadow: none; font-size: .875rem; }
.sheet-card--send .payment-summary :deep(.refund-row--joined)::before { content: ''; position: absolute; top: 0; left: 16px; right: 16px; border-top: 1px solid var(--border-card); }
.sheet-card--send .payment-summary :deep(.refund-row:active:not(:disabled)),
.sheet-card--send .payment-summary :deep(.refund-row--open) { background: var(--brand-accent-soft); }
.sheet-card--send .payment-summary :deep(.refund-hint),
.sheet-card--send .payment-summary :deep(.refund-panel) { margin: 0 12px 12px; }
.note-label { color: var(--text-secondary); font-size: .8125rem; line-height: 1.5; }
.sheet-card--send .payment-summary .note-input { flex: 1 1 140px; text-align: right; font-size: 1rem; }
.branta-current-check { display: flex; align-items: center; gap: 9px; min-height: 48px; padding: 10px 0; border: 0; background: transparent; font: inherit; font-size: .875rem; color: var(--brand-accent-text); cursor: pointer; text-align: left; }
.branta-current-check > :last-child { margin-left: auto; }
.branta-current-check:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 3px; }
.sheet-card--send .note-input { font-size: 1rem; min-width: 0; }
.sheet-card--send .recipient-avatar--type { background: transparent !important; box-shadow: none; text-shadow: none; }
/* Keyboard up (keyboardCompact): the same rows with less air between them. */
.sheet-card--compact .stage { gap: 8px; padding-top: 2px; padding-bottom: 4px; }
.sheet-card--compact .confirm-cta { padding-top: 6px; }
.sheet-card--compact .amount-stage { padding: 6px 12px; gap: 4px; }
.sheet-card--compact .amount-input { font-size: 32px; line-height: 40px; }
.sheet-card--compact .amount-denomination .unit-pill { min-height: 36px; }
.sheet-card--compact .use-all-row { margin-top: 0; }
.sheet-card--compact .recipient-cell { padding: 6px 12px; }
.sheet-card--compact .recipient-avatar { width: 36px; height: 36px; min-width: 36px; font-size: 15px; }
.sheet-card--compact .payment-summary .fee-row { min-height: 40px; padding: 8px 16px; }
.sheet-card--compact .payment-summary .note-row { min-height: 44px; padding: 6px 16px; }
.sheet-card--compact .payment-summary .payment-total-row { padding: 7px 0; }
.recipient-bitcoin-logo { width: 44px; height: 44px; display: block; }
.amount-destination { position: relative; display: flex; justify-content: center; align-items: center; width: 100%; min-height: 44px; }
.amount-destination .recipient-info { position: absolute; inset-inline-end: 0; }
.payment-details-network { display: flex; align-items: center; gap: 9px; }
.payment-details-view { padding-top: 12px; }
.payment-details-list { margin: 0; }
.payment-details-list > div { padding: 15px 0; border-bottom: 1px solid var(--border-card); }
.payment-details-list dt { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; font-size: .8125rem; line-height: 1.5; color: var(--text-secondary); }
.payment-details-list dd { margin: 6px 0 0; font-size: .9375rem; line-height: 1.65; color: var(--text-primary); overflow-wrap: anywhere; white-space: pre-wrap; }
.payment-details-list .payment-details-address { font-family: ui-monospace, SFMono-Regular, monospace; font-size: .8125rem; user-select: text; }
.payment-details-copy { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; flex-shrink: 0; border: 0; border-radius: 50%; background: var(--bg-input); color: var(--text-primary); cursor: pointer; }
/* The fee slot when the wallet cannot tell the fee beforehand: one line in the fee row's place. */
.payment-fee-notice { font-size: .8125rem; line-height: 1.5; font-weight: 400; letter-spacing: 0; }
.payment-total-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 13px 12px; border-top: 1px solid var(--border-card); color: var(--text-primary); font-size: .875rem; }
.payment-total-row strong { font-weight: 650; text-align: right; }
.payment-total-row .preparation-placeholder { align-self: center; }

/* Send reviews keep the source screen underneath one sheet. Their middle
   scrolls independently so Cancel and the primary action remain reachable. */
.sheet-card--send .top-row { gap: 8px; }
/* Long words at large text break at a syllable, with a hyphen (needs the lang above). */
.sheet-card--send .top-title { font-size: .9375rem; overflow-wrap: anywhere; hyphens: auto; }
.sheet-card--send .top-action { flex: 0 0 24px; width: 24px; }
.sheet-card--send .primary-cta { height: auto; min-height: 48px; padding: 12px; font-size: 1rem; overflow-wrap: anywhere; }
/* A long name breaks at a syllable, with a hyphen (needs its lang); the
   address wraps whole instead of losing its end at large text. */
.sheet-card--send .recipient-name { font-size: 1rem; white-space: normal; overflow-wrap: break-word; hyphens: auto; }
.sheet-card--send .recipient-addr { font-size: .8125rem; font-family: inherit; white-space: normal; overflow-wrap: anywhere; }
/* Said to a screen reader, never drawn. */
.spoken-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.sheet-card--send .amount-helper,
.sheet-card--send .wallet-hint,
.sheet-card--send .fee-footnote { font-size: .8125rem; }
.sheet-card--send .unit-pill { min-height: 44px; font-size: .8125rem; }
.amount-denomination { display: contents; }
.sheet-card--send .amount-denomination { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px 12px; max-width: 100%; }
.sheet-card--send .amount-conversion { font-size: .875rem; line-height: 1.5; color: var(--text-secondary); font-variant-numeric: tabular-nums; }
/* One line, held even while its text is still to come (limitsHelperReserved). */
.sheet-card--send .amount-helper { justify-content: center; text-align: center; line-height: 1.5; min-height: 1.5em; }
/* A recipient with limits: room for two lines from the start, so a longer
   sentence or language never moves what is below while typing. */
.sheet-card--send .amount-helper--limits { min-height: 3em; align-items: flex-start; }
.amount-helper--exceeded > span:first-child { color: #EF4444; }
.sheet-card--send .unit-pill:disabled { opacity: 1; }
.sheet-card--send button:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 3px; }

/* Getting ready: the rows of the ready review, their values still to come. */
.preparation-placeholder { display: block; height: 10px; border-radius: 4px; background: var(--border-card); }
.preparation-placeholder--fee { width: 46px; }
.preparation-placeholder--total { width: 72px; height: 12px; }
.preparation-placeholder--note { width: 64px; margin-left: auto; }
/* The commit control's place while there is nothing to commit yet. */
.primary-cta--waiting { gap: 9px; opacity: .55; cursor: default; }
.preparation-error { display: flex; align-items: flex-start; gap: 9px; color: var(--text-secondary); font-size: .8125rem; line-height: 1.5; text-align: left; padding: 0 2px 12px; }
.preparation-error > :first-child { flex-shrink: 0; margin-top: 3px; }
.preparation-error small { display: block; margin-top: 4px; font-size: .75rem; color: var(--text-muted); }
.preparation-error strong { font-weight: 600; color: var(--text-primary); }
.payment-wallet-intro,
.payment-wallet-note { margin: 0; font-size: .8125rem; line-height: 1.5; color: var(--text-secondary); }
.payment-wallet-note { color: var(--text-muted); }
.payment-wallet-options { overflow: hidden; flex-shrink: 0; border: 1px solid var(--border-card); border-radius: var(--radius-md); }
.payment-wallet-option { display: flex; align-items: center; gap: 11px; width: 100%; min-height: 76px; padding: 14px 12px; border: 0; background: transparent; text-align: left; font: inherit; color: var(--text-primary); cursor: pointer; }
.payment-wallet-option + .payment-wallet-option { border-top: 1px solid var(--border-card); }
.payment-wallet-option--selected { background: var(--bg-input); }
.payment-wallet-option[aria-disabled="true"] { color: var(--text-muted); cursor: default; }
.payment-wallet-tile { width: 36px; height: 36px; flex: 0 0 36px; display: flex; align-items: center; justify-content: center; border-radius: 10px; background: linear-gradient(135deg, #2A2A2A, #1A1A1A); }
.payment-wallet-tile--arkade { background: var(--arkade-tile, #101010); }
.payment-wallet-copy { flex: 1; min-width: 0; }
.payment-wallet-name { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px 8px; }
.payment-wallet-name strong { font-size: .9375rem; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
.payment-wallet-copy small { display: block; margin-top: 4px; font-size: .75rem; line-height: 1.5; color: var(--text-secondary); overflow-wrap: anywhere; }
/* The sign and its number stay on one line. */
.payment-wallet-copy small .hidden-amount { white-space: nowrap; }
.payment-wallet-preferred { font-size: .6875rem; color: var(--brand-accent-text); }
.payment-wallet-radio { flex: 0 0 21px; color: var(--brand-accent-text); }
.payment-wallet-option[aria-disabled="true"] .payment-wallet-radio { color: var(--text-muted); }
@media (prefers-reduced-motion: reduce) { .preparation-status :deep(.q-spinner) { animation: none; } }

/* ─── Stages ───
   The stage is the ONLY scroll region, and with the compressed rhythm
   below it should never actually scroll in the normal states — the
   overflow is a safety net for extreme content (long memos, the
   on-chain panel on very short viewports), never the design. The
   commit control lives outside it, always on screen. */
.stage {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 6px 20px 8px;
  gap: 12px;
  overflow-y: auto;
}

@supports (height: 1dvh) {
  .sheet-card {
    max-height: min(94dvh, calc(100dvh - var(--safe-top, 0px) - 8px));
  }
  .sheet-card--send {
    max-height: min(94dvh, calc(var(--payment-viewport-height, 100dvh) - var(--safe-top, 0px) - 8px));
  }
  /* What the keyboard leaves is all there is: the sheet may take it whole. */
  .sheet-card--send.sheet-card--compact {
    max-height: calc(var(--payment-viewport-height, 100dvh) - var(--safe-top, 0px) - 8px);
  }
}
/* ─── Recipient ───
   The recipient cell: one quiet chip row below the amount. The avatar and
   name carry it; verification lives in the top-right corner. */
.recipient-cell {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 11px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-input);
}

.recipient-cell--checking .recipient-avatar {
  animation: recipient-checking 1.6s ease-in-out infinite;
}

.recipient-skeleton {
  display: block;
  width: 44%;
  height: 10px;
  margin-top: 7px;
  border-radius: 5px;
  background: var(--border-card);
  animation: recipient-checking 1.6s ease-in-out infinite;
}

.recipient-skeleton--name {
  width: 62%;
  height: 13px;
  margin-top: 0;
}

@keyframes recipient-checking {
  50% { opacity: 0.45; }
}

@media (prefers-reduced-motion: reduce) {
  .recipient-cell--checking .recipient-avatar,
  .recipient-skeleton { animation: none; }
}

.recipient-avatar {
  width: 40px;
  height: 40px;
  min-width: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12);
  flex-shrink: 0;
  overflow: hidden;
}

/* Silhouette hero — the same grey placeholder recipe as ContactAvatar,
   so the confirm sheet and every list agree. */
.recipient-avatar--silhouette {
  background: var(--bg-input);
  color: var(--text-secondary);
  text-shadow: none;
  box-shadow: none;
}

.body--dark .recipient-avatar--silhouette {
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.05);
}

.recipient-glyph {
  /* Filled marks read smaller than strokes — 52% matches the
     reference wallet's bust-to-disc ratio. */
  width: 52%;
  height: 52%;
  display: block;
}
.recipient-avatar.has-logo { background: #fff; box-shadow: inset 0 0 0 1px var(--border-card); }
.recipient-logo { width: 100%; height: 100%; object-fit: cover; }
/* Plate-less art (merchant marks, wordmarks, bare wallet logomarks): fitted
   whole rather than cropped. The inset is a percentage so it holds at every
   avatar size, and defaults deep enough (logo ≈ 0.62 of the avatar) that even
   a full-bleed square keeps its corners inside the circle. A logo whose
   silhouette is known can override it per brand via `logoInset`. */
.recipient-logo--contain { object-fit: contain; padding: 19%; }

.recipient-meta { flex: 1; min-width: 0; }

/* Avatar and name as one unit. For a verified business it is a button that
   opens the check, so the whole identity is the target, not a small glyph. */
.recipient-identity {
  display: flex;
  align-items: center;
  gap: 11px;
  flex: 1;
  min-width: 0;
  min-height: 44px;
}
.recipient-identity--action {
  border-radius: var(--radius-sm, 10px);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.recipient-identity--action:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 3px; }

/* The trust signal in words, with its seal: never colour alone. */
.recipient-verified {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 0.8125rem;
  color: var(--text-secondary);
}
.recipient-verified :deep(svg) { flex: 0 0 auto; color: var(--brand-accent-text); }

.recipient-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.recipient-name {
  flex: 1;
  font-size: 15px;
  font-weight: 650;
  color: var(--text-primary);
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Send keeps readable handles and service domains below the name. */
.recipient-addr {
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recipient-info {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 0;
  background: var(--bg-card);
  box-shadow: inset 0 0 0 1px var(--border-card);
  color: var(--text-secondary);
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: color 0.15s ease;
}
.recipient-info[aria-expanded="true"] { color: var(--text-primary); }

/* The labeled detail panel the info glyph opens. */
.recipient-details {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-input);
  overflow: hidden;
}
.recipient-details-copy { flex: 1; min-width: 0; }
.recipient-details-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 3px;
}
.recipient-details-value {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-primary);
  word-break: break-all;
  line-height: 1.5;
  user-select: text;
}
.recipient-details-copy-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 0;
  background: var(--bg-card);
  box-shadow: inset 0 0 0 1px var(--border-card);
  color: var(--text-secondary);
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* Fiat-payout service hint (Tando, Bitzed, …): a quiet line reminding
   the user the money lands as local currency. The wallet-brand hint
   (Wallet of Satoshi, Phoenix, …) shares the look, and the invoice's
   own description joins them as a third quiet line. */
.ln-service-hint,
.wallet-brand-hint,
.payment-desc {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 0 2px;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--text-secondary);
}
.ln-service-hint svg,
.wallet-brand-hint svg,
.payment-desc svg { flex: 0 0 auto; margin-top: 2px; color: var(--text-muted); }

/* Countdown chip — neutral grey for the standing time, flips to a soft
   red wash once the remaining time crosses the urgent threshold so users
   notice without us shouting. */
.countdown-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  background: rgba(120, 120, 120, 0.14);
  color: var(--text-secondary);
  box-shadow: inset 0 0 0 1px rgba(120, 120, 120, 0.22);
}

.countdown-chip--urgent {
  background: rgba(239, 68, 68, 0.14);
  color: #DC2626;
  box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.30);
  animation: countdown-pulse 1s ease-in-out infinite;
}

.body--dark .countdown-chip--urgent {
  color: #FCA5A5;
}

@keyframes countdown-pulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.04); }
}

/* The recipient hero is identity-only now (logo, name, verified badge).
   The "via X" line and inline address reveal moved to the payment
   indicator below the hero. */
.fade-collapse-enter-active, .fade-collapse-leave-active {
  transition: opacity 0.16s ease, max-height 0.2s ease;
  overflow: hidden;
  max-height: 80px;
}
.fade-collapse-enter-from, .fade-collapse-leave-to { opacity: 0; max-height: 0; }

/* ─── Wallet hint ─── */
.wallet-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  line-height: 1.4;
  background: rgba(245, 158, 11, 0.10);
  color: #B45309;
  box-shadow: inset 0 0 0 1px rgba(245, 158, 11, 0.22);
}
/* "Use all": the paying wallet's balance and the one tap that sends all of
   it, as on the Bitcoin-address panel. */
.use-all-row { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; margin-top: 4px; }
.use-all-balance { font-size: 12px; color: var(--text-muted); letter-spacing: 0.01em; font-variant-numeric: tabular-nums; }
.use-all-pill {
  border: none;
  background: var(--brand-accent-soft);
  color: var(--brand-accent);
  border-radius: var(--radius-pill);
  padding: 4px 12px;
  min-height: 28px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
  transition: filter 0.15s ease, transform 0.08s ease;
}
.use-all-pill:hover:not(:disabled) { filter: brightness(1.05); }
.use-all-pill:active:not(:disabled) { transform: scale(0.96); }
.use-all-pill:disabled, .use-all-pill--off { opacity: 0.4; }
.use-all-pill:disabled { cursor: default; }
/* The link a hint ends in: the hint's own colour, underlined, on one line. */
.wallet-hint-action {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
  white-space: nowrap;
  cursor: pointer;
}
/* A hint that wraps keeps its icon whole, beside the first line (one
   line of 12.5px text is 17.5px tall: 2px above centres the 14px icon). */
.wallet-hint { align-items: flex-start; }
.wallet-hint > svg { flex-shrink: 0; margin-top: 2px; }
.body--dark .wallet-hint {
  background: rgba(245, 158, 11, 0.12);
  color: #F59E0B;
  box-shadow: inset 0 0 0 1px rgba(245, 158, 11, 0.28);
}

/* ─── Amount stage ─── */
.amount-stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 2px 0 0;
  gap: 8px;
}
.amount-stage--locked .amount-input { color: var(--text-primary); cursor: default; }

.amount-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  text-align: center;
  font-family: 'Manrope', sans-serif;
  font-size: 48px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--text-primary);
  caret-color: var(--color-green);
  padding: 0;
}
.amount-input::placeholder { color: var(--text-muted); opacity: 0.45; }
.amount-input--invalid { color: #EF4444; }

.unit-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: var(--radius-pill);
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  border: none;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.unit-pill:hover:not(:disabled) { color: var(--text-primary); }
.unit-pill:disabled { cursor: default; opacity: 0.7; }
.body--light .unit-pill { background: rgba(17, 24, 39, 0.05); }

/* One helper row under the amount: limits left, conversion right. */
.amount-helper {
  width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-top: 2px;
  min-height: 16px;
  font-size: 11.5px;
  color: var(--text-muted);
  letter-spacing: 0.01em;
  font-variant-numeric: tabular-nums;
}
.amount-helper-convert { margin-left: auto; }

/* ─── Card ─── */
.stage-reading {
  align-items: center;
  justify-content: center;
  gap: 18px;
  padding: 18px 36px 28px;
  min-height: 300px;
}
.reading-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-secondary);
}
.stage-takeover { padding-bottom: 12px; }
.card-pin-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}

/* ZAR secondary — sits below the helper row for SA-retail merchants when
   the user's preferred fiat differs from the QR's native ZAR amount. */
.zar-secondary {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
}

/* Fee row — slim, neutral, non-clickable. Same visual rhythm as the
   "Network fees apply" footnote it replaces when concrete fee data
   exists. Confirm-stage variant gets slightly more breathing room. */
.fee-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-input);
  font-size: .78125rem;
  color: var(--text-secondary);
  min-height: 2rem;
  /* At large text a long label takes its own line; the figure is never cut. */
  flex-wrap: wrap;
}

/* With the refund row right below, the two read as one group of facts:
   the same height, one surface, a hairline between them. */
.fact-group { display: flex; flex-direction: column; }
.fee-row--joined {
  min-height: 44px;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.fee-row-label {
  font-weight: 500;
  letter-spacing: 0.01em;
}

.fee-row-value {
  font-weight: 600;
  color: var(--text-primary);
  display: inline-flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
  margin-left: auto;
  white-space: nowrap;
}

.amount-error {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  color: #EF4444;
}

/* ─── Note ─── */
.note-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-input);
  transition: box-shadow 0.15s ease;
}
.note-row:focus-within {
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.35);
}
.note-icon { color: var(--text-muted); flex-shrink: 0; }
.note-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-family: inherit;
  /* 16px on purpose: anything smaller makes iOS zoom the sheet on focus. */
  font-size: 16px;
  color: var(--text-primary);
}
.note-input::placeholder { color: var(--text-muted); }

/* ─── CTA ─── */
.cta-row { margin-top: 6px; }

/* Pinned commit footer — sibling of the scroll region, so it never
   leaves the screen. Carries the stage's horizontal padding itself. */
.confirm-cta {
  margin-top: 0;
  padding: 10px 20px 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}

.primary-cta {
  width: 100%;
  height: 52px;
  border-radius: var(--radius-pill);
  border: none;
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.005em;
  cursor: pointer;
  background: var(--gradient-green);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: filter 0.15s ease, transform 0.08s ease, opacity 0.15s ease;
}
.body--light .primary-cta { background: var(--btn-neutral-bg); color: var(--btn-neutral-fg); }
.primary-cta:hover:not(:disabled) { filter: brightness(1.05); }
.primary-cta:active:not(:disabled) { transform: scale(0.985); filter: brightness(0.95); }
.primary-cta:disabled { opacity: 0.4; cursor: not-allowed; }

.fee-footnote { text-align: center; font-size: 11px; color: var(--text-muted); }

/* Idle CTA (button / slide) -> filling ProgressCta. A short cross-fade keeps
   the morph smooth when the user commits. */
.cta-swap-enter-active,
.cta-swap-leave-active { transition: opacity 0.2s ease; }
.cta-swap-enter-from,
.cta-swap-leave-to { opacity: 0; }

/* Optional rail line (e.g. LNURL-Withdraw → "Lightning · Withdrawal"). */
.amount-confirm-via {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

@media (max-width: 480px) {
  .stage { padding: 6px 16px 8px; gap: 11px; }
  .confirm-cta { padding: 10px 16px 0; }
  .recipient-avatar { width: 44px; height: 44px; min-width: 44px; font-size: 18px; }
  .amount-input { font-size: 40px; }
  .primary-cta { height: 50px; font-size: 14.5px; }
}
/* Short phones with the refund row: a little less air, so Pay with stays on
   screen with the row and the slide below it. Other sheets keep theirs. */
@media (max-height: 600px) {
  .stage--refund { gap: 8px; padding-top: 2px; }
  .stage--refund .amount-stage { gap: 4px; }
  .stage--refund .amount-input { font-size: 36px; }
  .stage--refund .recipient-cell { padding: 8px 12px; }
}

/* Redeem keeps the familiar review surface and scales with larger text. */
.sheet-card--redeem .top-title { font-size: 1rem; }
.sheet-card--redeem .top-row { padding-top: 12px; }
.sheet-card--redeem .top-btn { min-width: 44px; min-height: 44px; }
.sheet-card--redeem .recipient-name { font-size: 1rem; white-space: normal; overflow-wrap: anywhere; }
.sheet-card--redeem .recipient-addr,
.sheet-card--redeem .amount-confirm-via,
.sheet-card--redeem .amount-helper { font-size: .875rem; }
.sheet-card--redeem .primary-cta { font-size: 1rem; min-height: 48px; height: auto; padding: 12px; }
.sheet-card--redeem .unit-pill { min-height: 44px; font-size: .875rem; }
@media (min-width: 600px) { .sheet-card--redeem { border-radius: var(--radius-xl); } }
</style>
