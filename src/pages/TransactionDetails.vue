<template>
  <q-page class="transaction-details-page">
    <!-- Header -->
    <div class="page-header" :class="{ 'page-header--branta': !!merchantVerification }">
      <q-btn
        flat
        round
        dense
        @click="$router.back()"
        class="back-btn"
        :aria-label="$t('Back')"
      >
        <Icon icon="tabler:chevron-left" width="18" height="18" />
      </q-btn>
      <div class="header-title">
        {{ $t(merchantVerification ? 'Payment' : 'Transaction details') }}
      </div>
      <div class="header-actions">
        <!-- The seal of a business that was checked before paying: opens the saved check. -->
        <button
          v-if="merchantVerification"
          type="button"
          class="receipt-verification-button"
          :aria-label="$t('Business check')"
          @click="showBrantaVerification = true"
        ><Icon icon="tabler:rosette-discount-check-filled" width="22" height="22" /></button>
        <q-btn
          flat
          round
          dense
          @click="shareTransaction"
          class="share-btn"
          :aria-label="$t('Share')"
        >
          <Icon icon="tabler:share" width="20" height="20" style="color: var(--text-secondary)" />
          <q-tooltip>{{ $t('Share') }}</q-tooltip>
        </q-btn>
        <q-btn flat round class="receipt-more" :aria-label="$t('More options')" :disable="!transaction">
          <Icon icon="tabler:dots-vertical" width="22" height="22" />
          <q-menu anchor="bottom right" self="top right">
            <q-list class="receipt-menu">
              <template v-if="payAgainTarget">
                <q-item clickable v-close-popup @click="showRecipientPayments = true">
                  <q-item-section>{{ $t('Payments to this recipient') }}</q-item-section>
                </q-item>
                <q-separator />
              </template>
              <q-item clickable v-close-popup @click="editNote">
                <q-item-section>{{ $t('Edit note') }}</q-item-section>
              </q-item>
              <q-item clickable v-close-popup @click="openContactPicker">
                <q-item-section>{{ assignedContact ? $t('Change contact') : $t('Assign contact') }}</q-item-section>
              </q-item>
              <q-item v-if="assignedContact" clickable v-close-popup @click="removeContact">
                <q-item-section>{{ $t('Remove contact') }}</q-item-section>
              </q-item>
              <q-item clickable v-close-popup @click="toggleDeveloperMode">
                <q-item-section>{{ showDeveloperMode ? $t('Hide technical details') : $t('Technical details') }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
      </div>
    </div>

    <!-- The saved business check: a sheet over the receipt, like the other
         detail sheets here. The dialog owns Back, Escape and focus return. -->
    <q-dialog v-model="showBrantaVerification" position="bottom">
      <section class="check-sheet" aria-labelledby="business-check-title">
        <div class="form-sheet-grabber" aria-hidden="true" />
        <header class="check-sheet__head">
          <h2 id="business-check-title" :lang="$i18n?.locale">{{ $t('Business check') }}</h2>
          <button type="button" class="check-sheet__done" @click="showBrantaVerification = false">{{ $t('Done') }}</button>
        </header>
        <BrantaVerificationDetails
          v-if="merchantVerification"
          class="branta-verification-view"
          :verification="merchantVerification"
          context="historical"
        />
      </section>
    </q-dialog>
    <div class="receipt-content">
    <!-- Skeleton Loading State -->
    <div v-if="loading">
      <!-- Hero Card skeleton -->
      <div class="transaction-hero">
        <div class="hero-card">
          <div class="hero-content">
            <q-skeleton type="circle" size="56px" animation="wave" style="margin-bottom: 10px;" />
            <q-skeleton type="text" width="140px" height="30px" animation="wave" />
            <q-skeleton type="text" width="90px" height="15px" animation="wave" style="margin-top: 6px;" />
            <q-skeleton type="text" width="70px" height="22px" animation="wave" style="margin-top: 10px; border-radius: 999px;" />
          </div>
        </div>
      </div>

      <!-- Detail Fields skeleton -->
      <div class="details-section">
        <div class="tx-table">
          <div v-for="n in 3" :key="'detail-skel-'+n" class="tx-row">
            <q-skeleton type="text" width="30%" height="12px" animation="wave" />
            <q-skeleton type="text" width="40%" height="14px" animation="wave" />
          </div>
        </div>
      </div>
    </div>

    <!-- Transaction Details -->
    <div v-else-if="transaction" class="transaction-content">
      <!-- Transaction Hero Card -->
      <div class="transaction-hero">
        <div class="hero-card">
          <!-- Hero Content: centered column - direction icon, signed amount,
               fiat value, status pill. The counterparty row in the table
               below carries the "who", so the type label isn't repeated here. -->
          <div class="hero-content">
            <!-- A Learn & Earn reward carries the BuhoGO mark, but only when
                 the user hasn't assigned a counterparty of their own. Plain
                 <img>: ContactAvatar's picture prop only accepts https/data
                 URLs, not a root-relative asset path. -->
            <span class="hero-avatar-wrap">
              <span v-if="isEarnReward && !heroAvatar" class="hero-avatar hero-avatar-earn">
                <img :src="earnBrandLogo" class="hero-earn-logo" alt="" aria-hidden="true" />
              </span>
              <ContactAvatar
                v-else-if="heroAvatar"
                class="hero-avatar"
                :entry="heroAvatar.entry"
                :picture="heroAvatar.picture"
                :logo="heroAvatar.logo"
                :name="heroAvatar.name"
                :initial-length="2"
              />
              <!-- Awaiting / expired with no known identity: the status
                   clock, same as the list row. A silhouette with a green
                   "received" badge read as money that arrived. -->
              <span
                v-else-if="!isSettled"
                class="hero-avatar hero-status-icon"
                :class="getStatusClass()"
              >
                <Icon :icon="getStatusIcon()" width="26" height="26" />
              </span>
              <!-- No known identity: the app-wide silhouette — the same
                   avatar-first anatomy as the transaction list, with the
                   movement-type badge carrying direction. -->
              <ContactAvatar
                v-else
                class="hero-avatar"
                :entry="{ address: getCounterpartyAddress() }"
              />
              <span
                v-if="heroBadge"
                class="hero-type-badge"
                :class="heroBadge.cls"
              >
                <Icon :icon="heroBadge.icon" width="12" height="12" />
              </span>
            </span>

            <!-- A verified business leads the receipt by name. -->
            <div v-if="merchantVerification?.name" class="hero-business">{{ merchantVerification.name }}</div>

            <div class="hero-amount" :class="getAmountClass()">
              {{ getFormattedAmount() }}
            </div>

            <!-- The fiat line is the value at settlement time (the rate
                 this payment actually happened at). Without one it is the
                 value at today's rate, marked as that ("≈ … today"), or
                 nothing when no current rate exists. -->
            <div class="hero-fiat">
              <q-skeleton v-if="loadingFiatRates && !transaction.fiatAtSettlement" type="text" width="60px" height="14px" style="margin: 0 auto;" />
              <template v-else-if="transaction.fiatAtSettlement && isSettled">
                {{ formatFiatValue(transaction.fiatAtSettlement.amount, transaction.fiatAtSettlement.currency) }} {{ $t('at settlement') }}
              </template>
              <template v-else>{{ getFiatAmount() }}</template>
            </div>

            <div class="hero-status-chip" :class="getStatusClass()">
              <Icon :icon="getStatusIcon()" width="12" height="12"/>
              {{ getTransactionStatus() }}
            </div>
          </div>
        </div>
      </div>

      <!--
        The message that came with the payment, directly under the amount.

        The list shortens this to one line; this is where the reader
        comes to see all of it, so it gets room to wrap rather than a
        slot in the data table between Network and Settled. Quoted,
        because it is someone else's words.
      -->
      <div v-if="txMessage" class="details-section">
        <div class="section-label">{{ $t('Message') }}</div>
        <div class="settings-card detail-card">
          <div class="tx-message-text">&#8220;{{ txMessage }}&#8221;</div>
        </div>
      </div>

      <div v-if="canRequestRepayment" class="repayment-entry">
        <button type="button" @click="openRepayment"><Icon :icon="linkedRepayment ? 'tabler:chart-bar' : 'buho:request'" width="18" height="18" />{{ $t(linkedRepayment ? 'View repayment' : 'Request repayment') }}</button>
      </div>
      <!-- Transaction Info -->
      <div class="details-section">
        <div class="tx-table">
          <!-- A recipient that can be paid again: the row opens the payments to it. -->
          <component
            :is="payAgainTarget ? 'button' : 'div'"
            v-if="counterpartyAddressDisplay"
            :type="payAgainTarget ? 'button' : null"
            class="tx-row"
            :class="{ 'tx-row--link': payAgainTarget, 'tx-row--with-check': counterpartyCheck }"
            :aria-haspopup="payAgainTarget ? 'dialog' : null"
            @click="payAgainTarget && (showRecipientPayments = true)"
          >
            <span class="tx-row-label">{{ transaction.type === 'outgoing' ? $t('To') : $t('Paid to') }}</span>
            <span class="tx-row-value">{{ counterpartyAddressDisplay }}</span>
            <Icon v-if="payAgainTarget" icon="tabler:chevron-right" width="16" height="16" class="tx-row-chevron" />
          </component>

          <div v-if="counterpartyCheck" class="tx-address-check">
            <PaymentAddressCheck :address="counterpartyCheck" />
          </div>

          <!-- Where a refund for this payment goes: the address that went
               with it when the store asked for one (LUD-18). -->
          <div v-if="refundAddress" class="tx-row">
            <span class="tx-row-label">{{ $t('Refunds to') }}</span>
            <span class="tx-row-value">{{ refundAddress }}</span>
          </div>

          <!-- How this payment was made, when an auxiliary path stamped a
               source (internal transfer, batch send, kiosk sale). -->
          <!-- An Auto-Transfer leads to the rule that sent it. -->
          <component
            :is="autoTransferRuleWalletId ? 'button' : 'div'"
            v-if="txTypeRowText"
            :type="autoTransferRuleWalletId ? 'button' : undefined"
            class="tx-row"
            :class="{ 'tx-row--link': autoTransferRuleWalletId }"
            @click="autoTransferRuleWalletId && $router.push(`/auto-transfer/${autoTransferRuleWalletId}`)"
          >
            <div class="tx-row-label">{{ $t('Type') }}</div>
            <div class="tx-row-value">{{ txTypeRowText }}</div>
            <Icon v-if="autoTransferRuleWalletId" icon="tabler:chevron-right" width="16" height="16" class="tx-row-chevron" />
          </component>

          <!-- Created + Settled as separate timestamps when the provider
               reports both; a single combined row otherwise. -->
          <template v-if="transaction.created_at && transaction.settled_at && transaction.created_at !== transaction.settled_at">
            <div class="tx-row">
              <div class="tx-row-label">{{ $t('Created') }}</div>
              <div class="tx-row-value">{{ formatPreciseDateTime(transaction.created_at) }}</div>
            </div>
            <div class="tx-row">
              <div class="tx-row-label">{{ $t('Settled') }}</div>
              <div class="tx-row-value">{{ formatPreciseDateTime(transaction.settled_at) }}</div>
            </div>
          </template>
          <div v-else class="tx-row">
            <div class="tx-row-label">{{ $t('Date & time') }}</div>
            <div class="tx-row-value">{{ formatDateTime(transaction.settled_at) }}</div>
          </div>

          <div v-if="isBitcoinTransaction()" class="tx-row">
            <div class="tx-row-label">{{ $t('Network') }}</div>
            <div class="tx-row-value">{{ $t('Bitcoin L1 (on-chain)') }}</div>
          </div>

          <!-- The message itself sits above, under the amount. These two
               rows exist only for the uncommon case where the provider
               sent text that is genuinely a second fact — an invoice
               description behind a payer's comment, or a raw memo that
               matches neither. -->
          <div v-if="txDescriptionDetail" class="tx-row">
            <div class="tx-row-label">{{ $t('Description') }}</div>
            <div class="tx-row-value">{{ txDescriptionDetail }}</div>
          </div>

          <div v-if="txMemoDetail" class="tx-row">
            <div class="tx-row-label">{{ $t('Memo') }}</div>
            <div class="tx-row-value">{{ txMemoDetail }}</div>
          </div>

          <!--
            Fee + total breakdown for outgoing payments with a fee.

            The hero shows what the recipient actually received (the
            amount the user typed). These two rows explain what was
            added on top: the SSP/network fee, and the resulting
            total deducted from the wallet. Together they make the
            balance change reconcile without any mental math.

            Spark-to-Spark transfers carry no fee → both rows hide.
            Incoming flows fall through to the single Fee row below
            for now (informational only) — separate change.
          -->
          <template v-if="showFeeBreakdown">
            <div class="tx-row">
              <div class="tx-row-label">{{ $t('Network fee') }}</div>
              <div class="tx-row-value">{{ formatAmount(transaction.fee, walletStore.useBip177Format) }}</div>
            </div>
            <div class="tx-row">
              <div class="tx-row-label">{{ $t('Total deducted') }}</div>
              <div class="tx-row-value">{{ formatAmount(totalDeductedSats, walletStore.useBip177Format) }}</div>
            </div>
          </template>
          <div
            v-else-if="transaction.fee && transaction.fee > 0"
            class="tx-row"
          >
            <div class="tx-row-label">{{ $t('Fee') }}</div>
            <div class="tx-row-value">{{ formatAmount(transaction.fee, walletStore.useBip177Format) }}</div>
          </div>

          <div v-if="invoiceExpiryMs" class="tx-row">
            <div class="tx-row-label">{{ transaction.status === 'expired' ? $t('Expired') : $t('Expires at') }}</div>
            <div class="tx-row-value">{{ formatDateTime(Math.floor(invoiceExpiryMs / 1000)) }}</div>
          </div>

          <div v-if="isSettled && getSettlementRateDisplay()" class="tx-row">
            <div class="tx-row-label">{{ $t('BTC price at settlement') }}</div>
            <div class="tx-row-value">{{ getSettlementRateDisplay() }}</div>
          </div>

          <!-- Pay again (utils/payAgain): one action row at the end of the
               details, the visible way to what History's swipe does. Paying
               the same recipient again must not mean finding the code again. -->
          <button v-if="payAgainTarget" type="button" class="pay-again-row" @click="payAgain">
            <span class="pay-again-icon" aria-hidden="true">
              <Icon icon="tabler:repeat" width="18" height="18" />
            </span>
            <span class="pay-again-copy">
              <strong class="pay-again-title">{{ $t('Pay again') }}</strong>
            </span>
            <Icon icon="tabler:chevron-right" width="18" height="18" class="pay-again-chevron" />
          </button>
        </div>
      </div>

      <!-- Sale breakdown (kiosk point-of-sale), only when the kiosk
           stamped one on this transaction. -->
      <div v-if="saleBreakdown" class="details-section">
        <div class="section-label">
          {{ $t('Sale') }}
        </div>
        <div class="tx-table">
          <div class="tx-row">
            <div class="tx-row-label">{{ $t('Subtotal') }}</div>
            <div class="tx-row-value">{{ formatAmount(saleBreakdown.baseSats, walletStore.useBip177Format) }}</div>
          </div>

          <div v-if="saleBreakdown.tipSats > 0" class="tx-row">
            <div class="tx-row-label">
              {{ saleBreakdown.roundUp && saleBreakdown.tipPercent == null ? $t('Round up') : $t('Tip') }}
            </div>
            <div class="tx-row-value">
              {{ formatAmount(saleBreakdown.tipSats, walletStore.useBip177Format) }}<template v-if="saleBreakdown.tipPercent != null"> ({{ formatPercent(saleBreakdown.tipPercent) }})</template>
            </div>
          </div>

          <div v-if="saleBreakdown.discountSats > 0" class="tx-row">
            <div class="tx-row-label">{{ $t('Discount') }}</div>
            <div class="tx-row-value">-{{ formatAmount(saleBreakdown.discountSats, walletStore.useBip177Format) }}</div>
          </div>

          <div v-if="saleBreakdown.itemCount > 1" class="tx-row">
            <div class="tx-row-label">{{ $t('Items') }}</div>
            <div class="tx-row-value">{{ saleBreakdown.itemCount }}</div>
          </div>

          <div class="tx-row tx-row-total">
            <div class="tx-row-label">{{ $t('Total') }}</div>
            <div class="tx-row-value">{{ formatAmount(saleBreakdown.totalSats, walletStore.useBip177Format) }}</div>
          </div>
        </div>
      </div>

      <div v-if="currentNote" class="details-section">
        <div class="section-label">{{ $t('NOTE') }}</div>
        <div class="settings-card detail-card">
          <p class="receipt-note">{{ currentNote }}</p>
        </div>
      </div>

      <!-- LUD-09 message from the recipient, persisted from the send.
           Labelled apart from the Message block above: that one is the
           text that rode along with the payment, this one is what the
           recipient's server sent back afterwards. -->
      <div v-if="currentSuccessAction" class="details-section">
        <div class="section-label">
          {{ $t('From the recipient') }}
        </div>
        <div class="settings-card detail-card">
          <div class="success-action-detail">
            <!-- message: plain text -->
            <div v-if="currentSuccessAction.tag === 'message'" class="sa-detail-text">
              {{ currentSuccessAction.message }}
            </div>

            <!-- url: the recipient's note, then the destination itself on the
                 pill so the link target is readable before it is opened (new tab
                 on web, in-app view on native). -->
            <template v-else-if="currentSuccessAction.tag === 'url'">
              <div v-if="currentSuccessAction.description" class="sa-detail-text">
                {{ currentSuccessAction.description }}
              </div>
              <button
                type="button"
                class="sa-detail-open"
                @click="openSuccessActionUrl(currentSuccessAction.url)"
              >
                <span class="sa-detail-open-label">{{ successActionUrlLabel }}</span>
                <Icon icon="tabler:external-link" width="16" height="16" class="sa-detail-open-icon" />
              </button>
            </template>

            <!-- aes: decrypted secret (tap to copy) -->
            <template v-else-if="currentSuccessAction.tag === 'aes'">
              <div v-if="currentSuccessAction.description" class="sa-detail-text">
                {{ currentSuccessAction.description }}
              </div>
              <div v-if="currentSuccessAction.decryptError" class="sa-detail-error">
                {{ $t('Could not decrypt the message') }}
              </div>
              <div
                v-else
                class="sa-detail-row"
                @click="copySuccessSecret(currentSuccessAction.secret)"
              >
                <span class="sa-detail-secret">{{ currentSuccessAction.secret }}</span>
                <Icon icon="tabler:copy" width="16" height="16" />
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- LUD-21 delivery confirmation (fiat landed on the recipient's mobile
           money), shown once confirmed. -->
      <div v-if="deliveryStatus && deliveryStatus.delivered" class="details-section">
        <div class="section-label">
          {{ $t('Delivery') }}
        </div>
        <div class="settings-card detail-card">
          <div class="success-action-detail">
            <div class="delivery-detail">
              <Icon icon="tabler:circle-check-filled" width="18" height="18" class="delivery-detail-ok" />
              <div class="delivery-detail-text">
                <div class="delivery-detail-title">{{ $t('Delivered') }}</div>
                <div v-if="deliveryStatus.recipient || deliveryStatus.receipt" class="delivery-detail-sub">
                  <span v-if="deliveryStatus.recipient">{{ deliveryStatus.recipient }}</span>
                  <span v-if="deliveryStatus.recipient && deliveryStatus.receipt"> · </span>
                  <span v-if="deliveryStatus.receipt">{{ $t('Receipt') }} {{ deliveryStatus.receipt }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Zapper Section — who zapped, what they said, and the harvest
           action: a zap is a contact introducing themselves with money.
           Identity is real or absent (profile from relays, silhouette
           until then) — never fabricated.

           Verified zaps only. Without a valid signature on the zap
           request the sender is an unproven claim, so there is nobody to
           name, quote or save; the row keeps its nostr badge and this
           section simply does not exist. See utils/zaps. -->
      <div v-if="zapInfo?.verified" class="profile-section">
        <div class="profile-card">
          <div class="profile-avatar" @click="viewNostrProfile">
            <ContactAvatar
              class="zapper-avatar"
              :picture="nostrProfile?.picture || ''"
              :entry="{}"
            />
          </div>
          <div class="profile-info" @click="viewNostrProfile">
            <div class="profile-name">{{ zapperName }}</div>
            <div class="profile-meta">
              <Icon icon="tabler:bolt" class="zap-icon q-mr-xs" />
              {{ $t('Zap transaction') }}
            </div>
            <div class="profile-about" v-if="zapInfo?.note">
              “{{ zapInfo.note }}”
            </div>
            <div class="profile-about" v-else-if="nostrProfile?.about">
              {{ nostrProfile.about }}
            </div>
          </div>
          <q-btn
            v-if="!zapperSaved"
            flat
            dense
            no-caps
            class="zapper-save-btn"
            :loading="savingZapper"
            @click.stop="saveZapperAsContact"
          >
            <Icon icon="tabler:user-plus" width="15" height="15" class="q-mr-xs" />
            {{ $t('Save') }}
          </q-btn>
          <Icon v-else icon="tabler:user-check" class="external-icon" />
        </div>
      </div>

      <!-- Developer Details -->
      <q-slide-transition>
        <div v-show="showDeveloperMode" class="developer-section">
          <div class="section-label">
            {{ $t('Technical details') }}
          </div>

          <div class="tx-table">
            <div
              v-if="transaction.id"
              class="tx-row tx-row-clickable"
              @click="copyToClipboard(transaction.id)"
            >
              <div class="tx-row-label">{{ $t('Transaction ID') }}</div>
              <div class="tx-row-value tx-row-value-copy">
                <span>{{ truncateMiddle(transaction.id) }}</span>
                <Icon icon="tabler:copy" width="14" height="14" class="copy-icon" />
              </div>
            </div>

            <div
              v-if="transaction.paymentHash || transaction.payment_hash"
              class="tx-row tx-row-clickable"
              @click="copyToClipboard(transaction.paymentHash || transaction.payment_hash)"
            >
              <div class="tx-row-label">{{ $t('Payment hash') }}</div>
              <div class="tx-row-value tx-row-value-copy">
                <span>{{ truncateMiddle(transaction.paymentHash || transaction.payment_hash) }}</span>
                <Icon icon="tabler:copy" width="14" height="14" class="copy-icon" />
              </div>
            </div>

            <div
              v-if="transaction.preimage"
              class="tx-row tx-row-clickable"
              @click="copyToClipboard(transaction.preimage)"
            >
              <div class="tx-row-label">{{ $t('Preimage') }}</div>
              <div class="tx-row-value tx-row-value-copy">
                <span>{{ truncateMiddle(transaction.preimage) }}</span>
                <Icon icon="tabler:copy" width="14" height="14" class="copy-icon" />
              </div>
            </div>

            <div
              v-if="transaction.payment_request"
              class="tx-row tx-row-clickable"
              @click="copyToClipboard(transaction.payment_request)"
            >
              <div class="tx-row-label">{{ $t('Invoice') }}</div>
              <div class="tx-row-value tx-row-value-copy">
                <span>{{ truncateMiddle(transaction.payment_request) }}</span>
                <Icon icon="tabler:copy" width="14" height="14" class="copy-icon" />
              </div>
            </div>
          </div>

          <!-- Raw JSON -->
          <div class="raw-section">
            <div class="section-label">
              {{ $t('Raw JSON') }}
            </div>
            <div class="raw-content">
              <pre class="raw-text">{{
                  JSON.stringify(transaction, null, 2)
                }}</pre>
              <q-btn
                flat
                dense
                @click="copyToClipboard(JSON.stringify(transaction, null, 2))"
                class="copy-btn"
              >
                <Icon icon="tabler:copy" width="16" height="16" />
              </q-btn>
            </div>
          </div>
        </div>
      </q-slide-transition>
    </div>

    <!-- Error State -->
    <div v-else class="error-state">
      <Icon icon="tabler:alert-triangle" style="font-size: 4rem; color: red;" />
      <div class="error-title">
        {{ $t('Transaction not found') }}
      </div>
      <div class="error-subtitle">
        {{ $t('The requested transaction could not be found or loaded.') }}
      </div>
      <q-btn
        :label="$t('Go back')"
        @click="$router.back()"
        class="go-back-btn"
      />
    </div>

    <q-dialog v-model="showNoteEditor" :persistent="savingNote" :aria-label="$t('Edit note')">
      <q-card class="receipt-note-dialog">
        <q-form @submit="saveNote">
          <q-card-section>
            <h2 class="receipt-note-title">{{ $t('Edit note') }}</h2>
            <q-input v-model="noteDraft" :aria-label="$t('NOTE')" type="textarea" autogrow
              autofocus maxlength="500" :disable="savingNote" />
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="$t('Cancel')" :disable="savingNote" v-close-popup />
            <q-btn flat no-caps :label="$t('Save')" :loading="savingNote" type="submit" />
          </q-card-actions>
        </q-form>
      </q-card>
    </q-dialog>

    <!-- Contact Picker Modal -->
    <q-dialog v-model="showContactPicker" aria-labelledby="contact-picker-title">
      <q-card class="contact-picker-dialog" :class="$q.dark.isActive ? 'card_dark_style' : 'card_light_style'">
        <q-card-section class="dialog-header">
          <div id="contact-picker-title" class="dialog-title">
            {{ $t('Select contact') }}
          </div>
          <q-btn
            flat
            round
            dense
            v-close-popup
            class="close-btn"
            :aria-label="$t('Cancel')"
            style="color: var(--text-muted)"
          >
            <Icon icon="tabler:x" width="20" height="20" />
          </q-btn>
        </q-card-section>

        <q-card-section class="contact-picker-search">
          <q-input
            v-model="contactSearch"
            :placeholder="$t('Search contacts…')"
            :aria-label="$t('Search contacts…')"
            dense
            borderless
            class="search-input"
            input-class="q-px-md"
          >
            <template v-slot:prepend>
              <Icon icon="tabler:search" class="q-ml-sm" style="color: var(--text-muted)" />
            </template>
          </q-input>
        </q-card-section>

        <q-scroll-area v-if="filteredContacts.length" class="contact-picker-results">
          <q-list class="contact-list">
            <q-item
              v-for="contact in filteredContacts"
              :key="contact.id"
              clickable
              v-ripple
              @click="assignContact(contact)"
              class="contact-item"
            >
              <q-item-section avatar>
                <ContactAvatar
                  class="contact-avatar-picker"
                  :entry="contact"
                  :initial-length="2"
                />
              </q-item-section>
              <q-item-section>
                <q-item-label class="item-label">
                  {{ contactDisplayName(contact, $t) }}
                </q-item-label>
                <q-item-label caption class="contact-address-caption item-caption">
                  {{ contactAddressLine(contact) }}
                </q-item-label>
              </q-item-section>
              <q-item-section side>
                <Icon icon="tabler:chevron-right" width="18" height="18" class="chevron-icon" />
              </q-item-section>
            </q-item>

          </q-list>
        </q-scroll-area>
        <div v-else class="empty-contacts-state" role="status">
          <Icon icon="tabler:users" width="48" height="48" style="color: var(--text-muted)" />
          <div class="empty-contacts-text">{{ $t('No contacts found') }}</div>
        </div>

        <q-card-actions class="contact-picker-actions">
          <q-btn
            unelevated
            no-caps
            :label="$t('Create contact')"
            class="create-contact-btn"
            @click="createContact"
          />
          <q-btn
            flat
            no-caps
            :label="$t('Cancel')"
            v-close-popup
            class="cancel-contact-btn"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
    <RequestMoneyFlow v-model="repaymentOpen" :initial-sats="repaymentSeed?.amountSats || 0" :initial-note="repaymentSeed?.note || ''" :source="repaymentSeed?.source || null" />
    <RecipientPaymentsSheet
      v-if="payAgainTarget"
      v-model="showRecipientPayments"
      :name="recipientPaymentsName"
      :address-line="recipientAddressLine === recipientPaymentsName ? '' : recipientAddressLine"
      :addresses="recipientPaymentAddresses"
      :contact-id="assignedContact?.id || ''"
      :current="transaction"
      :current-wallet-id="metadataWalletId || ''"
      :target="payAgainTarget"
    />
    </div>
  </q-page>
</template>

<script>
import { fiatRatesService } from '../utils/fiatRates.js';
import { approximately, formatAmount, formatAmountWithPrefix, formatFiatAmount, plainSpaces, formatNumber, formatPercent } from '../utils/amountFormatting.js';
import { useWalletStore } from '../stores/wallet';
import { useAddressBookStore } from '../stores/addressBook';
import { useTransactionMetadataStore } from '../stores/transactionMetadata';
import { normalizeTx, isInvoiceExpired, resolveExpiryMs } from '../services/txNormalizer.js';
import { matchLnAddressService } from '../services/lnAddressServices';
import { shareContent } from '../utils/share';
import { copySensitive } from '../utils/sensitiveClipboard.js';
import { openInAppBrowser } from '../utils/inAppBrowser.js';
import { brantaAvatar } from '../utils/branta.js';
import { formatSuccessActionUrl } from '../utils/successAction.js';
import { contactDisplayName, duplicateContactIds } from '../utils/contactDisplay.js';
import { compactDestination, isRawPaymentIdentifier, paymentDestinationLabel } from '../utils/paymentDestination.js';
import PaymentAddressCheck from '../components/PaymentAddressCheck.vue';
import { isLnurl } from '../utils/addressUtils.js';
import { payAgainTarget as resolvePayAgain } from '../utils/payAgain.js';
import { isPaidOnchain } from '../utils/walletCapabilities.js';
import { usePayContact } from '../composables/usePayContact.js';
import { serviceAddressLine } from '../utils/lnurlMetadata.js';
import { pollVerify } from '../utils/lnurlVerify.js';
import { lnurlFetch } from '../utils/lnurlHttp.js';
import { Icon } from '@iconify/vue';
import ContactAvatar from '../components/AddressBook/ContactAvatar.vue';
import { zapInfoFromTx } from '../utils/zaps';
import { getTxDescription, getTxMessage, isPlaceholderDescription } from '../utils/txMessage.js';
import { zapperProfile, zapperProfileEvent } from '../services/zapperProfiles';
import { NOSTRICH_HEAD_ICON } from '../utils/nostrIcon.js';
import { nwcPaymentHash } from '../utils/nwcWallet.js';
import { listNwcTransactions } from '../services/nwcReceive.js';
import { EARN_BRAND, earnRewardKind } from '../services/earnBrand';
import RequestMoneyFlow from '../components/chat/RequestMoneyFlow.vue';
import RecipientPaymentsSheet from '../components/RecipientPaymentsSheet.vue';
import { paymentTimeMs } from '../services/recipientPayments.js';
import BrantaVerificationDetails from '../components/BrantaVerificationDetails.vue';
import { useChatRuntime } from '../composables/useChatRuntime.js';
import { useMessagesStore } from '../stores/messages.js';
import { useAutoWithdrawStore } from '../stores/autoWithdraw';
import { contactSaveError } from '../utils/contactErrors.js';

// "Type" row text per metadata source (i18n message keys, resolved through
// $t at render time). Lookup map on purpose: later passes stamp more sources
// (e.g. 'nostr', 'phone') and only need a new entry here, no logic change.
const TX_SOURCE_TYPE_KEYS = {
  'internal-transfer': 'Internal transfer',
  'auto-transfer': 'Auto-Transfer',
  'social-bucket': 'Profile payout',
  batch: 'Batch payment',
  kiosk: 'Kiosk sale',
  returned: 'Back in your balance',
  nostr: 'Nostr payment',
  phone: 'Phone payment',
};

// How far an NWC receipt looks for its payment: five pages of 100.
const NWC_PAGE_SIZE = 100;
const NWC_LOOKUP_PAGES = 5;

export default {
  name: 'TransactionDetailsPage',
  components: { ContactAvatar, Icon, PaymentAddressCheck, RecipientPaymentsSheet, RequestMoneyFlow, BrantaVerificationDetails },
  setup() {
    const runtime = useChatRuntime();
    return {
      requestChatAvailable: runtime.available,
      requestChatMe: runtime.me,
      requestMessages: useMessagesStore(),
    };
  },
  data() {
    return {
      loading: true,
      showDeveloperMode: false,
      showBrantaVerification: false,
      loadedReceiptContext: '',
      loadedReceiptWalletId: null,
      showNoteEditor: false,
      showRecipientPayments: false,
      repaymentOpen: false,
      repaymentSeed: null,
      noteDraft: '',
      savingNote: false,
      transaction: null,
      nostrProfile: null,
      // NIP-57 zap info for this tx (utils/zaps), null for non-zaps.
      zapInfo: null,
      savingZapper: false,
      walletState: {},
      walletStore: null,
      addressBookStore: null,
      metadataStore: null,
      // LUD-21 delivery status for this tx (fiat-payout sends only): cached from
      // a prior confirmation, or re-checked once from the stored verify URL.
      deliveryStatus: null,
      showLoadingScreen: true,
      fiatRates: {},
      loadingFiatRates: true,
      // Contact picker
      showContactPicker: false,
      contactSearch: '',

    }
  },
  async created() {
    this.walletStore = useWalletStore();
    this.addressBookStore = useAddressBookStore();
    this.metadataStore = useTransactionMetadataStore();

    // Initialize stores. The wallet store is included because this page can
    // be entered directly (a shared link, a reload, a cold app start on this
    // route) without ever passing through the wallet page that normally
    // hydrates it. initialize() is idempotent and returns immediately when
    // another caller already ran it, so the normal in-app navigation path
    // pays nothing for this.
    await this.walletStore.initialize();
    await this.addressBookStore.initialize();
    await this.metadataStore.initialize();

    if (this._receiptDisposed) return;
    this.initializeTransactionDetails();
    this.loadFiatRates();
    // Keep an open "Awaiting payment" receipt honest: flip it to expired
    // the moment its deadline passes rather than on the next reload.
    this._invoiceExpiryTimer = setInterval(() => {
      if (isInvoiceExpired(this.transaction)) this.transaction.status = 'expired';
    }, 15000);
  },

  beforeUnmount() {
    this._receiptDisposed = true;
    if (this._zapProfileTimer) clearInterval(this._zapProfileTimer);
    if (this._invoiceExpiryTimer) clearInterval(this._invoiceExpiryTimer);
  },

  watch: {
    // Another receipt, wallet or route: the check on screen was the old one's.
    brantaReceiptContext: {
      flush: 'sync',
      handler() {
        this.showBrantaVerification = false;
        this.showRecipientPayments = false;
      },
    },
    merchantVerification(value, previous) {
      if (value !== previous) this.showBrantaVerification = false;
    },
    'fiatRates': {
      handler() {
        this.$forceUpdate();
      },
      deep: true
    }
  },

  computed: {
    brantaReceiptContext() {
      return [this.$route.fullPath, this.transaction?.id, this.metadataWalletId, this.walletStore?.activeWalletId].join('|');
    },
    // Zapper display name — profile name when the relays answered, a
    // shortened npub until then. Honest, never invented.
    zapperName() {
      const name = (this.nostrProfile?.displayName || this.nostrProfile?.name || '').trim();
      if (name) return name;
      const npub = this.transaction?.senderNpub || '';
      return npub ? `${npub.slice(0, 9)}…${npub.slice(-4)}` : '';
    },

    // Already in the book? Then the harvest button yields to a quiet check.
    zapperSaved() {
      if (!this.zapInfo?.pubkey || !this.addressBookStore) return false;
      try {
        return !!this.addressBookStore.findContactByPubkey(this.zapInfo.pubkey);
      } catch {
        return false;
      }
    },

    /**
     * The wallet that owns this transaction: the ?wallet= route param
     * when present (see getRouteWallet, which fetchTransactionFromWallet
     * also consults to pick a provider), else the active wallet. Every
     * metadata read/write on this page goes through this single id, so a
     * `/transaction/:id` deep link always reads and writes the wallet
     * whose list actually shows the change (see transactionMetadata.js).
     */
    metadataWalletId() {
      const routeWallet = this.getRouteWallet();
      if (routeWallet?.id) return routeWallet.id;
      return this.walletStore?.activeWalletId || null;
    },

    assignedContact() {
      if (!this.transaction || !this.metadataStore) return null;
      // Same live resolution as the history list: explicit contactId,
      // then manual removal, then the durable recipient address.
      return this.metadataStore.getContactForTransaction(this.transaction.id, this.metadataWalletId);
    },

    /**
     * Who the hero avatar represents, when we know: the assigned contact,
     * else a resolved Nostr counterparty's profile picture (stamped at
     * send time), else, for the phone-number payout rail, the provider's
     * bundled logo. null falls back to the plain direction circle.
     * Shape: { entry, picture?, name? } | null. `entry.address` is also
     * carried alongside a resolved picture so ContactAvatar's own bundled
     * provider-logo lookup (which its explicit `picture` URL gate doesn't
     * cover) can still resolve the phone-rail logo.
     */
    heroAvatar() {
      if (!this.transaction) return null;
      // A Branta-verified business is who was paid, as in the list.
      const business = this.merchantVerification;
      if (business?.name) return { logo: brantaAvatar(business), name: business.name, entry: {} };
      if (this.assignedContact) return { entry: this.assignedContact };
      if (!this.metadataStore) return null;
      const address = this.getCounterpartyAddress();
      const name = this.assignedContact?.name || address || '';
      const avatar = this.metadataStore.getCounterpartyAvatarForTransaction(this.transaction.id, this.metadataWalletId);
      if (avatar?.picture) return { picture: avatar.picture, name, entry: { address } };
      // Zap: the zapper's relay profile picture (loaded by the zapper
      // section below) — the receipt shows the same face the list does.
      if (this.zapInfo && this.nostrProfile?.picture) {
        return { picture: this.nostrProfile.picture, name: this.zapperName, entry: {} };
      }
      if (this.metadataStore.getSourceForTransaction(this.transaction.id, this.metadataWalletId) === 'phone' && address) {
        const svc = matchLnAddressService(address);
        const logo = svc?.logo || svc?.flag || null;
        if (logo) return { picture: logo, name, entry: { address } };
      }
      return null;
    },

    /**
     * Movement-type badge for the hero — identical vocabulary to the
     * transaction list (received / sent / POS / batch / transfer / zap),
     * so the receipt and the row that opened it agree. The status chip
     * below the amount carries pending/expired; the badge only ever
     * names the movement.
     */
    /** Money actually moved — false for awaiting, expired and failed. */
    isSettled() {
      return (this.transaction?.status || 'completed') === 'completed';
    },

    /**
     * Deadline of an unpaid incoming invoice (ms), shown as its own row so
     * "Awaiting payment" says until when. Null once paid or for sends.
     */
    invoiceExpiryMs() {
      const tx = this.transaction;
      if (!tx || tx.type !== 'incoming') return null;
      if (tx.status !== 'pending' && tx.status !== 'expired') return null;
      return resolveExpiryMs(tx);
    },

    heroBadge() {
      if (!this.transaction) return null;
      // Unsettled: the status icon/chip carry the state; a direction
      // badge would claim a movement that hasn't happened.
      if (!this.isSettled) return null;
      if (this.zapInfo || this.transaction.senderNpub) {
        return { icon: NOSTRICH_HEAD_ICON, cls: 'tx-badge-zap' };
      }
      try {
        const source = this.metadataStore?.getSourceForTransaction(this.transaction.id, this.metadataWalletId);
        if (source === 'kiosk') return { icon: 'tabler:building-store', cls: 'tx-badge-pos' };
        if (source === 'batch') return { icon: 'tabler:stack-2', cls: 'tx-badge-aux' };
        if (source === 'internal-transfer') return { icon: 'tabler:arrows-exchange', cls: 'tx-badge-aux' };
        if (source === 'auto-transfer') return { icon: 'tabler:arrow-autofit-right', cls: 'tx-badge-aux' };
        if (source === 'social-bucket') return { icon: 'tabler:user-dollar', cls: 'tx-badge-aux' };
      } catch { /* metadata store not ready — direction still applies */ }
      return this.transaction.type === 'incoming'
        ? { icon: 'tabler:arrow-down-left', cls: 'tx-badge-in' }
        : { icon: 'tabler:arrow-up-right', cls: 'tx-badge-out' };
    },

    currentNote() {
      if (!this.transaction || !this.metadataStore) return '';
      return this.metadataStore.getNoteForTransaction(this.transaction.id, this.metadataWalletId);
    },

    // LUD-09 message the recipient returned on this payment, persisted at send
    // time (already resolved — aes is decrypted before storage).
    //
    // Outgoing only: metadata is keyed by payment hash, and when both sides
    // of a payment live in this app (send from one wallet, receive on
    // another) the two transactions share that hash. Without the direction
    // guard the recipient wallet would show "Message from recipient" to the
    // recipient themselves.
    currentSuccessAction() {
      if (!this.transaction || !this.metadataStore) return null;
      if (this.transaction.type !== 'outgoing') return null;
      return this.metadataStore.getSuccessActionForTransaction(this.transaction.id, this.metadataWalletId);
    },

    /**
     * What Pay again would pay (utils/payAgain), or null. Outgoing payments
     * only: metadata is keyed by payment hash, so the receiving half of a
     * payment that lives twice in this app must not offer to pay itself.
     */
    payAgainTarget() {
      if (!this.transaction || !this.metadataStore) return null;
      return resolvePayAgain({
        tx: this.transaction,
        metadata: this.metadataStore.getMetadataForTransaction(this.transaction.id, this.metadataWalletId),
        withPayLink: true,
      });
    },

    /** Every address this payment's recipient is known by, for the payments to it. */
    recipientPaymentAddresses() {
      const meta = this.transaction && this.metadataStore
        ? this.metadataStore.getMetadataForTransaction(this.transaction.id, this.metadataWalletId)
        : null;
      return [this.payAgainTarget?.address, meta?.recipientAddress, meta?.payLink].filter(Boolean);
    },

    // An on-chain payment keeps no address of its own here: it may have been
    // one order's. The wallet's record still says where the money went.
    paidAddress() {
      return this.getCounterpartyAddress()
        || (this.transaction?.type === 'outgoing' && this.transaction.destinationAddress) || null;
    },

    // The receipt describes the historical payment. The summary checks
    // the actual repeat target, which can be a separate reusable pay link.
    counterpartyCheck() {
      const address = this.paidAddress;
      return isRawPaymentIdentifier(address) ? address : '';
    },

    counterpartyAddressDisplay() {
      const address = this.paidAddress;
      if (!address) return '';
      if (isLnurl(address)) return serviceAddressLine(address, this.$t);
      // Nothing to read in the address itself: who it belongs to, when known.
      return this.counterpartyCheck ? this.recipientKnownAs || this.$t('Bitcoin payment') : address;
    },

    /** The verified business or the contact this payment went to, '' when neither is known. */
    recipientKnownAs() {
      const name = this.merchantVerification?.name || this.assignedContact?.name;
      return name && !isRawPaymentIdentifier(name) ? name : '';
    },

    recipientPaymentsName() {
      return this.recipientKnownAs || this.recipientAddressLine || this.$t('Payments to this address');
    },

    recipientAddressLine() {
      const address = this.payAgainTarget?.address;
      if (!address) return '';
      if (isLnurl(address)) return serviceAddressLine(address, this.$t);
      return isRawPaymentIdentifier(address) ? '' : address;
    },

    duplicateIds() {
      return duplicateContactIds(this.addressBookStore?.entries || [], this.$t);
    },

    /**
     * Destination of a LUD-09 `url` action, shortened for the pill so the link
     * target stays readable here as well as on the success sheet.
     */
    successActionUrlLabel() {
      return formatSuccessActionUrl(this.currentSuccessAction?.url);
    },

    /**
     * Branta merchant verification stamped on this outgoing send (see
     * services/brantaVerification.js): the receipt-side counterpart to the
     * "Verified business" line on the confirm sheet
     * before sending. Outgoing only, same reasoning as
     * currentSuccessAction above (verification is only ever stamped by
     * the send path).
     */
    merchantVerification() {
      if (!this.transaction || !this.metadataStore) return null;
      if (this.transaction.type !== 'outgoing') return null;
      if (this.loadedReceiptContext !== this.$route.fullPath || this.loadedReceiptWalletId !== this.metadataWalletId) return null;
      return this.metadataStore.getMerchantVerificationForTransaction(this.transaction.id, this.metadataWalletId);
    },

    /** The address this payment shared for a refund (LUD-18), or null. */
    refundAddress() {
      if (!this.transaction || this.transaction.type !== 'outgoing') return null;
      return this.metadataStore?.getRefundAddressForTransaction?.(this.transaction.id, this.metadataWalletId) || null;
    },

    filteredContacts() {
      if (!this.addressBookStore) return [];
      const entries = [...this.addressBookStore.entries].sort((a, b) => {
        return (b.lastPaidAt || 0) - (a.lastPaidAt || 0);
      });
      const query = this.contactSearch.toLowerCase();
      if (!query) return entries;

      return entries.filter(c =>
        c.name.toLowerCase().includes(query) ||
        (c.address || c.lightningAddress || '').toLowerCase().includes(query)
      );
    },

    /**
     * The "user-meaningful" amount in sats for this view's hero:
     *
     *   - Outgoing with a fee → recipient amount (gross − fee).
     *     Matches what the user typed when they hit Send, which is
     *     the mental model most Lightning wallets present on a
     *     transaction detail page.
     *   - Otherwise → gross transfer amount unchanged.
     *
     * `transaction.amount` itself stays as the gross movement so
     * downstream list views (TransactionHistory, balance-delta
     * math) keep matching real wallet movement. Only the detail
     * page's hero + fiat conversion read from this derived value.
     *
     * @returns {number} non-negative sats
     */
    repaymentSource() {
      const tx = this.transaction;
      const walletId = tx?.walletId || this.$route.query.wallet || this.walletStore?.activeWalletId;
      return tx?.id && walletId ? { walletId: String(walletId), transactionId: String(tx.id) } : null;
    },
    canRequestRepayment() {
      return this.requestChatAvailable && this.isSettled && this.transaction?.type === 'outgoing'
        && Number.isSafeInteger(this.displayAmountSats) && this.displayAmountSats > 0 && Boolean(this.repaymentSource);
    },
    linkedRepayment() {
      return this.requestMessages.scope === this.requestChatMe ? this.requestMessages.requestGoalForSource(this.repaymentSource) : null;
    },
    displayAmountSats() {
      // The normalizer computed the recipient amount with the correct
      // per-provider fee semantics (Spark's amount includes the fee,
      // LNbits/NWC exclude it) — trust it when present.
      const recipient = Number(this.transaction?.recipientSats);
      if (Number.isFinite(recipient)) return Math.abs(recipient);
      const gross = Math.abs(Number(this.transaction?.amount) || 0);
      const fee = Number(this.transaction?.fee) || 0;
      if (this.transaction?.type === 'outgoing' && fee > 0) {
        // Defensive: clamp to 0 if a malformed record reports a fee
        // larger than the gross — never render a negative hero.
        return Math.max(0, gross - fee);
      }
      return gross;
    },

    /** True when the fee + total breakdown rows should render. */
    showFeeBreakdown() {
      const fee = Number(this.transaction?.feeSats ?? this.transaction?.fee) || 0;
      return this.transaction?.type === 'outgoing' && fee > 0;
    },

    /** Total deducted for the "Total" row in the breakdown. */
    totalDeductedSats() {
      const total = Number(this.transaction?.totalSats);
      if (Number.isFinite(total)) return Math.abs(total);
      return Math.abs(Number(this.transaction?.amount) || 0);
    },

    /**
     * Translated "Type" row text when an auxiliary payment path stamped a
     * metadata source on this tx; '' hides the row (unknown enums included,
     * so a newer stamp never renders a raw identifier).
     */
    /** The wallet whose Auto-Transfer rule sent this, while that rule exists. */
    autoTransferRuleWalletId() {
      if (!this.transaction?.id || !this.metadataStore) return null;
      if (this.metadataStore.getSourceForTransaction(this.transaction.id, this.metadataWalletId) !== 'auto-transfer') return null;
      return useAutoWithdrawStore().getConfig(this.metadataWalletId) ? this.metadataWalletId : null;
    },

    txTypeRowText() {
      // A reward has no metadata source stamped on it (it is an incoming
      // payment the app never sent), so name it from its own branding.
      if (this.earnRewardLabel) return this.earnRewardLabel;
      if (!this.transaction?.id || !this.metadataStore) return '';
      const source = this.metadataStore.getSourceForTransaction(this.transaction.id, this.metadataWalletId);
      const key = TX_SOURCE_TYPE_KEYS[source];
      return key ? this.$t(key) : '';
    },

    /** Learn & Earn mark shown on reward transactions. */
    earnBrandLogo() {
      return EARN_BRAND.logo;
    },

    /**
     * Localised label for a Learn & Earn reward, '' when this tx is not one.
     * The invoice memo stays untranslated so it keeps matching after a
     * language change; what the user reads is resolved here.
     */
    earnRewardLabel() {
      const kind = earnRewardKind(this.transaction);
      if (!kind) return '';
      return kind === 'bonus'
        ? this.$t('Learn & Earn bonus')
        : this.$t('Learn & Earn reward');
    },

    isEarnReward() {
      return this.earnRewardLabel !== '';
    },

    /**
     * Whether this transaction's own text belongs on the page at all.
     *
     * A zap's description is the raw kind-9734 payload; the zapper
     * section above already surfaces its human parts as a name and a
     * quoted note, so repeating the payload here would be noise at best.
     * A Learn & Earn reward's memo is the untranslated brand string that
     * the Type row already states in the user's language.
     */
    showsOwnText() {
      return !this.zapInfo && !this.isEarnReward;
    },

    /**
     * The message attached to this payment: the payer's comment when the
     * rails carried one, otherwise the invoice description. '' when the
     * payment carries nothing a person wrote — the placeholder memos
     * BuhoGO stamps on undescribed invoices resolve to '' here, so the
     * page stays silent rather than echoing our own filler.
     */
    txMessage() {
      const message = this.showsOwnText ? getTxMessage(this.transaction) : '';
      return isRawPaymentIdentifier(message) ? '' : message;
    },

    /**
     * The invoice description, when it is a second, distinct fact rather
     * than the same text the message block is already showing.
     */
    txDescriptionDetail() {
      if (!this.showsOwnText) return '';
      const description = getTxDescription(this.transaction);
      return description && !isRawPaymentIdentifier(description) && description !== this.txMessage ? description : '';
    },

    /**
     * The raw memo, when the provider sent one that matches neither the
     * message nor the description. Rare, and technical when it happens,
     * so it stays in the detail table rather than being promoted.
     */
    txMemoDetail() {
      if (!this.showsOwnText) return '';
      const memo = String(this.transaction?.memo || '').trim();
      if (isPlaceholderDescription(memo) || isRawPaymentIdentifier(memo)) return '';
      if (memo === this.txMessage || memo === this.txDescriptionDetail) return '';
      return memo;
    },

    /**
     * The curated point-of-sale breakdown a kiosk sale stamped on this
     * transaction at invoice-creation time (subtotal, tip/round-up
     * uplift, discount reserved for a future POS control, item count,
     * total), scoped to `walletId`. null for every transaction the kiosk
     * didn't create — the Sale section only renders when this is
     * non-null.
     */
    saleBreakdown() {
      if (!this.transaction?.id || !this.metadataStore) return null;
      return this.metadataStore.getSaleBreakdownForTransaction(this.transaction.id, this.metadataWalletId);
    }
  },

  methods: {
    formatPercent,
    openRepayment() {
      if (!this.canRequestRepayment) return;
      if (this.linkedRepayment) {
        this.$router.push({ name: 'request-goal', params: { goalId: this.linkedRepayment.id } });
        return;
      }
      const description = getTxDescription(this.transaction);
      this.repaymentSeed = {
        amountSats: this.displayAmountSats,
        source: { ...this.repaymentSource },
        note: String(this.transaction?.label || (isPlaceholderDescription(description) ? '' : description) || '').slice(0, 120),
      };
      this.repaymentOpen = true;
    },
    editNote() {
      this.noteDraft = this.currentNote;
      this.showNoteEditor = true;
    },

    async saveNote() {
      if (this.savingNote || !this.transaction) return;
      this.savingNote = true;
      try {
        await this.metadataStore.setNoteForTransaction(this.transaction.id, this.metadataWalletId, this.noteDraft);
        this.showNoteEditor = false;
      } catch {
        this.$q.notify({ type: 'negative', message: this.$t('Failed to save note') });
      } finally {
        this.savingNote = false;
      }
    },

    openContactPicker() {
      this.showContactPicker = true;
    },

    createContact() {
      if (!this.transaction?.id) return;
      const wallet = this.$route.query.wallet || this.metadataWalletId;
      const query = { action: 'create-contact', transaction: this.transaction.id, wallet };
      // On a receive, lnaddress is our own receiving address, not the sender.
      // An on-chain one can be saved when Pay again may pay it: then it is lasting.
      const lasting = this.payAgainTarget && isPaidOnchain(this.payAgainTarget.addressType) ? this.payAgainTarget.address : null;
      const address = this.transaction.type === 'outgoing' ? this.getCounterpartyAddress() || lasting : null;
      if (address) query.address = address;
      this.showContactPicker = false;
      this.$router.push({ path: '/address-book', query });
    },

    async assignContact(contact) {
      try {
        await this.metadataStore.setContactForTransaction(this.transaction.id, this.metadataWalletId, contact.id);
        this.showContactPicker = false;
        this.contactSearch = '';

        // A settled send assigned to them is a payment to them, made when
        // it was made: an older one never moves a newer "Last paid" back.
        // Something received from them is not paying them.
        if (this.transaction.type === 'outgoing' && this.isSettled) {
          const paidAt = paymentTimeMs(this.transaction);
          if (paidAt) await this.addressBookStore.recordPayment(contact.id, paidAt).catch(() => {});
        }

        this.$q.notify({
          type: 'positive',
          message: this.$t('Contact assigned'),
          
          timeout: 2000
        });
      } catch (error) {
        console.error('Error assigning contact:', error);
        this.$q.notify({
          type: 'negative',
          message: this.$t('Failed to assign contact'),
          
        });
      }
    },

    async removeContact() {
      try {
        // Use the dedicated clear so live address resolution won't
        // immediately re-attach the same contact after removal.
        await this.metadataStore.clearContactForTransaction(this.transaction.id, this.metadataWalletId);
        this.$q.notify({
          type: 'positive',
          message: this.$t('Contact removed'),
          
          timeout: 2000
        });
      } catch (error) {
        console.error('Error removing contact:', error);
        this.$q.notify({
          type: 'negative',
          message: this.$t('Failed to remove contact'),
          
        });
      }
    },

    /**
     * Middle-truncates long technical values (hashes, invoices) for the
     * developer-mode rows: keeps a `head`-char prefix and `tail`-char
     * suffix, dropping the middle. Returns the value unchanged when it's
     * already short enough that truncating wouldn't save space.
     *
     * @param {string} value
     * @param {number} head
     * @param {number} tail
     */
    truncateMiddle(value, head = 10, tail = 6) {
      if (!value || typeof value !== 'string') return value;
      if (value.length <= head + tail) return value;
      return `${value.substring(0, head)}...${value.substring(value.length - tail)}`;
    },

    async initializeTransactionDetails() {
      const context = this.$route.fullPath;
      const walletId = this.metadataWalletId;
      this.loadedReceiptContext = '';
      this.loadedReceiptWalletId = null;
      try {
        await this.loadTransactionDetails();
        if (this._receiptDisposed || this.$route.fullPath !== context || this.metadataWalletId !== walletId) return;
        this.loadedReceiptContext = context;
        this.loadedReceiptWalletId = walletId;
        this.loadDeveloperModePreference();
        this.showLoadingScreen = false;
        // Runs only after the transaction is loaded (cache hit OR async fetch),
        // so the stored verify URL / cached delivery status is always available.
        this.resolveDeliveryStatus();
      } catch (error) {
        console.error('Error initializing transaction details:', error);
        this.showLoadingScreen = false;
      }
    },

    async loadTransactionDetails() {
      this.loading = true;
      try {
        const txId = this.$route.params.id;

        // Load wallet state
        const savedState = localStorage.getItem('buhoGO_wallet_state');
        if (savedState) {
          this.walletState = JSON.parse(savedState);
        }

        // Try to find transaction in local storage first
        const cachedTransactions = localStorage.getItem('buhoGO_cached_transactions');
        if (cachedTransactions) {
          const transactions = JSON.parse(cachedTransactions);
          // Old caches were not wallet-scoped. Never let the receiving leg
          // of an internal transfer satisfy a link to the sending wallet.
          const walletId = this.$route.query.wallet;
          this.transaction = transactions.find(tx => tx.id === txId && (!walletId || tx.walletId === walletId)
            && (this.$route.query.direction !== 'outgoing' || tx.type === 'outgoing'));
        }

        // If not found locally, fetch from wallet
        if (!this.transaction) {
          await this.fetchTransactionFromWallet(txId);
        }

        // A self-payment may share a hash across both legs.
        if (this.$route.query.direction === 'outgoing' && this.transaction?.type !== 'outgoing') {
          this.transaction = null;
        }

        // Zap recognition + zapper profile. The list may have stamped
        // senderNpub already; a deep link lands here cold, so re-derive
        // from the description either way (NIP-57 kind-9734 parse, with
        // the legacy bare-npub fallback inside zapInfoFromTx).
        if (this.transaction) {
          this.zapInfo = zapInfoFromTx(this.transaction);
          if (this.zapInfo?.npub && !this.transaction.senderNpub) {
            this.transaction.senderNpub = this.zapInfo.npub;
          }
          if (this.zapInfo) this.loadZapperProfile();
        }

      } catch (error) {
        console.error('Error loading transaction details:', error);
        this.$q.notify({
          type: 'negative',
          message: this.$t('Couldn\'t load details'),
          
        });
      } finally {
        this.loading = false;
      }
    },

    /**
     * The wallet the tx list said this tx belongs to (?wallet= query
     * param), resolved against the current wallet list with a legacy-state
     * fallback. Only links without a wallet use the active wallet.
     */
    getRouteWallet() {
      try {
        const walletId = this.$route.query.wallet;
        if (!walletId) return null;
        return this.walletStore?.wallets?.find(w => w.id === walletId)
          || this.walletState.connectedWallets?.find(w => w.id === walletId) || null;
      } catch (error) {
        return null;
      }
    },

    async fetchTransactionFromWallet(txId) {
      try {
        // Prefer the wallet named in the route: /transaction/:id alone is
        // ambiguous across wallets (both sides of an internal payment can
        // share an id), so the tx list passes the owning wallet along.
        // An absent wallet param still uses the active wallet.
        const routeWallet = this.getRouteWallet();
        // An explicit wallet is authoritative. If it was removed, do not
        // accidentally show a matching hash from a different active wallet.
        if (this.$route.query.wallet && !routeWallet) return;
        const routeType = (routeWallet?.type || '').toLowerCase();

        if (routeWallet && routeType === 'spark') {
          await this.fetchSparkTransaction(txId, routeWallet.id);
        } else if (routeWallet && routeType === 'lnd') {
          await this.fetchLndTransaction(txId, routeWallet.id);
        } else if (routeWallet && routeType === 'lnbits') {
          await this.fetchLNBitsTransaction(txId, routeWallet.id);
        } else if (routeWallet && routeType === 'arkade') {
          await this.fetchArkadeTransaction(txId, routeWallet.id);
        } else if (routeWallet && routeType === 'nwc') {
          await this.fetchNWCTransaction(txId, routeWallet);
        } else if (routeWallet) {
          return;
        } else if (this.walletStore.isActiveWalletSpark) {
          await this.fetchSparkTransaction(txId);
        } else if (this.walletStore.activeWalletType === 'lnd') {
          await this.fetchLndTransaction(txId, this.walletStore.activeWalletId);
        } else if (this.walletStore.isActiveWalletLNBits) {
          await this.fetchLNBitsTransaction(txId);
        } else if (this.walletStore.isActiveWalletArkade) {
          await this.fetchArkadeTransaction(txId);
        } else if (this.walletStore.isActiveWalletNWC) {
          await this.fetchNWCTransaction(txId);
        }

      } catch (error) {
        console.error('Error fetching transaction from wallet:', error);
      }
    },

    async fetchSparkTransaction(txId, walletId = null) {
      // Ensure the Spark wallet is connected (auto-connects if a session PIN
      // is available). Each Spark wallet is a separate account with its own
      // provider, so a deep link that names one must
      // target it explicitly: without the id we would read whichever Spark
      // wallet is active, or throw outright when the active wallet is not
      // Spark at all.
      const provider = await this.walletStore.ensureSparkConnected(walletId);

      // Look up the exact SDK payment, including a just-completed transfer;
      // it need not have appeared in a paginated history response yet.
      const found = await provider.getTransaction(txId);

      if (found) {
        this.transaction = this.normalizeForDetails(found, 'spark');
        console.log('Transaction loaded with description:', this.transaction.description);
      }
    },

    /**
     * One canonical mapping for every provider's raw tx (see
     * services/txNormalizer.js), merged with the stored
     * price-at-settlement snapshot when the provider has none.
     */
    normalizeForDetails(rawTx, walletType) {
      const stored = this.metadataStore?.getFiatAtSettlementForTransaction(rawTx?.id, this.metadataWalletId) || null;
      return normalizeTx(rawTx, { walletType, fiatAtSettlement: stored });
    },

    async fetchArkadeTransaction(txId, walletId = null) {
      // Arkade uses a provider like Spark; getTransactions() already returns
      // direction as 'incoming'/'outgoing' and unix-seconds timestamps.
      const provider = await this.walletStore.ensureArkadeConnected(walletId || this.walletStore.activeWalletId);

      const transactions = await provider.getTransactions();
      // A link kept from before a deposit got its lasting id names it by
      // its earlier one (its aliases).
      const found = transactions.find(tx => tx.id === txId)
        || transactions.find(tx => tx.aliases?.includes(txId));

      if (found) {
        this.transaction = this.normalizeForDetails(found, 'arkade');
      }
    },

    /**
     * An NWC payment, from the wallet the route names (else the active one),
     * over its one relay connection (store.nwcConnection, #395). History
     * names the wallet from the wallet store, whose NWC wallets carry their
     * connection as `nwcUrl`: the wallet is checked by type, not by a field
     * of the old saved state. A payment further down than the first page is
     * looked for a few pages on, since History can list it.
     */
    async fetchNWCTransaction(txId, wallet = null) {
      const targetWallet = wallet || this.walletStore.activeWallet;
      if (!targetWallet?.id || targetWallet.type !== 'nwc') {
        throw new Error('No active NWC wallet found');
      }

      const nwc = await this.walletStore.nwcConnection(targetWallet.id);
      for (let page = 0; page < NWC_LOOKUP_PAGES; page += 1) {
        // The same read as History, so the receipt shows History's figure.
        const transactions = await listNwcTransactions(nwc, { limit: NWC_PAGE_SIZE, offset: page * NWC_PAGE_SIZE });
        // By the hash its invoice names (utils/nwcWallet), as History and
        // every notification name it; the wallet's own fields still match
        // an id saved before.
        const wanted = String(txId).toLowerCase();
        const found = transactions.find(tx => (this.$route?.query?.direction !== 'outgoing' || tx.type === 'outgoing')
          && (nwcPaymentHash(tx) === wanted || tx.id === txId || tx.payment_hash === txId));
        if (found) {
          const paymentHash = nwcPaymentHash(found);
          this.transaction = this.normalizeForDetails({
            ...found,
            id: paymentHash || found.id || found.payment_hash || txId,
            payment_hash: paymentHash || found.payment_hash,
            fee: found.fee || found.fees_paid || 0,
            payment_request: found.payment_request || found.invoice || null
          }, 'nwc');
          return;
        }
        if (transactions.length < NWC_PAGE_SIZE) return;
      }
    },

    async fetchLndTransaction(txId, walletId) {
      const provider = await this.walletStore.ensureLndConnected(walletId);
      const hash = txId.replace(/^(in-|out-)/, '');
      const row = await provider.getPayment(hash, txId.startsWith('out-') ? 'send' : txId.startsWith('in-') ? 'receive' : null);
      if (row) this.transaction = this.normalizeForDetails(row, 'lnd');
    },

    async fetchLNBitsTransaction(txId, walletId = null) {
      const targetId = walletId || this.walletStore.activeWallet?.id;
      if (!targetId) {
        throw new Error('No active LNbits wallet found');
      }

      let provider = this.walletStore.providers[targetId];
      if (!provider) {
        await this.walletStore.connectLNBitsWallet(targetId);
        provider = this.walletStore.providers[targetId];
      }

      if (!provider) {
        throw new Error('Could not connect to LNbits wallet');
      }

      const transactions = await provider.getTransactions({ limit: 100, offset: 0 });
      // LNbits reports send/receive until normalizeForDetails maps the direction.
      const found = transactions.find(tx => tx.id === txId
        && (this.$route?.query?.direction !== 'outgoing' || tx.type === 'send' || tx.type === 'outgoing'));

      if (found) {
        this.transaction = this.normalizeForDetails(found, 'lnbits');
      }
    },

    /**
     * Real zapper profile via the shared reactive cache (relays through
     * zapperProfiles) — polled briefly because the cache fills async.
     * Nothing is fabricated: no profile means the section renders the
     * shortened npub and the silhouette, same honesty as the tx list.
     */
    loadZapperProfile() {
      const read = () => {
        const profile = zapperProfile(this.zapInfo);
        if (profile) this.nostrProfile = profile;
        return !!profile;
      };
      if (read()) return;
      let attempts = 0;
      const timer = setInterval(() => {
        attempts += 1;
        if (read() || attempts >= 10) clearInterval(timer);
      }, 800);
      this._zapProfileTimer = timer;
    },

    /**
     * Harvest a zapper into the address book — the zap already told us
     * who they are (pubkey) and the profile fetch supplies lud16 +
     * name/avatar. Uses the same store path as Add contact → Search,
     * so dedupe and Nostr metadata handling stay identical.
     */
    async saveZapperAsContact() {
      // `verified` is what earns a zapper a name; saving one as a contact
      // is that attribution made permanent, so it needs the same proof.
      // The button is already hidden without it — this is the backstop.
      if (!this.zapInfo?.verified) return;
      if (!this.zapInfo?.pubkey || !this.zapInfo?.npub) return;
      this.savingZapper = true;
      try {
        // The address book verifies the raw kind-0 event itself
        // (kind / author / signature) — hand it the original, cached
        // from the list's fetch or freshly pulled here.
        const event = await zapperProfileEvent(this.zapInfo);
        if (!event) {
          this.$q.notify({
            type: 'info',
            message: this.$t("This zapper hasn't published a profile yet"),
          });
          return;
        }
        await this.addressBookStore.addNostrContact({
          pubkey: this.zapInfo.pubkey,
          npub: this.zapInfo.npub,
          event,
          allowWithoutLightningAddress: true,
        });
        this.$q.notify({ type: 'positive', message: this.$t('Contact added') });
      } catch (error) {
        // Most common: already saved. The words come from the error's code,
        // never from the store's English message.
        const { type, message, caption } = contactSaveError(error, this.$t.bind(this));
        this.$q.notify({ type, message, caption: caption || undefined });
      } finally {
        this.savingZapper = false;
      }
    },

    loadDeveloperModePreference() {
      // Always start closed — devs can toggle per session
      this.showDeveloperMode = false;
    },

    toggleDeveloperMode() {
      this.showDeveloperMode = !this.showDeveloperMode;
    },

    getTransactionTypeLabel() {
      if (this.isBitcoinTransaction()) {
        return this.transaction.type === 'incoming' ? this.$t('Bitcoin deposit') : this.$t('Bitcoin withdrawal');
      }
      if (this.transaction.senderNpub) return this.$t('Zap received');
      return this.transaction.type === 'incoming' ? this.$t('Payment received') : this.$t('Payment sent');
    },

    getTransactionIconClass() {
      if (this.isBitcoinTransaction()) return 'tx-status-bitcoin';
      if (this.transaction.senderNpub) return 'tx-status-zap';
      return this.transaction.type === 'incoming' ? 'tx-status-received' : 'tx-status-sent';
    },


    /**
     * Check if transaction is a Bitcoin L1 deposit/withdrawal
     */
    isBitcoinTransaction() {
      if (!this.transaction) return false;
      // Check rawType or type from Spark SDK
      const rawType = (this.transaction.rawType || '').toLowerCase();
      if (rawType.includes('l1') || rawType.includes('deposit') || rawType.includes('withdrawal') ||
          rawType.includes('coop_exit') || rawType.includes('static_deposit')) {
        return true;
      }
      // Check description/memo
      const desc = (this.transaction.description || this.transaction.memo || '').toLowerCase();
      if (desc.includes('bitcoin deposit') || desc.includes('bitcoin withdrawal') ||
          desc.includes('l1 deposit') || desc.includes('l1 withdrawal')) {
        return true;
      }
      return false;
    },

    getAccentClass() {
      if (this.transaction.senderNpub) return 'accent-zap';
      return this.transaction.type === 'incoming' ? 'accent-positive' : 'accent-negative';
    },

    getTransactionStatus() {
      if (this.transaction.status === 'expired') return this.$t('Expired');
      if (this.transaction.settled) return this.$t('Completed');
      if (this.transaction.pending || this.transaction.status === 'pending') {
        return this.transaction.type === 'incoming' ? this.$t('Awaiting payment') : this.$t('Pending');
      }
      if (this.transaction.status === 'failed') return this.$t('Failed');
      return this.$t('Completed');
    },

    getStatusIcon() {
      if (this.transaction.status === 'expired') return 'tabler:clock-x';
      if (this.transaction.status === 'failed') return 'tabler:circle-x';
      if (this.transaction.settled) return 'tabler:circle-check';
      if (this.transaction.pending || this.transaction.status === 'pending') return 'tabler:clock';
      return 'tabler:circle-check';
    },

    getStatusClass() {
      if (this.transaction.status === 'expired' || this.transaction.status === 'failed') return 'status-expired';
      if (this.transaction.settled) return 'status-completed';
      if (this.transaction.pending || this.transaction.status === 'pending') return 'status-pending';
      return 'status-completed';
    },

    getAmountClass() {
      if (this.transaction.status === 'pending') return 'amount-pending';
      if (this.transaction.status === 'expired' || this.transaction.status === 'failed') return 'amount-expired';
      return this.transaction.type === 'incoming' ? 'amount-positive' : 'amount-negative';
    },

    contactDisplayName,

    contactAddressLine(entry) {
      const address = entry.address || entry.lightningAddress;
      if (!address) return this.$t('No payment address yet');
      const label = paymentDestinationLabel(address, this.$t);
      if (this.duplicateIds.has(entry.id) && isRawPaymentIdentifier(address)) {
        return label + ' · ' + compactDestination(address);
      }
      return label;
    },

    getCounterpartyAddress() {
      if (!this.transaction) return null;
      if (this.transaction.type === 'outgoing' && this.transaction.id && this.metadataStore) {
        const meta = this.metadataStore.getMetadataForTransaction(this.transaction.id, this.metadataWalletId);
        if (meta?.recipientAddress) return meta.recipientAddress;
      }
      if (this.transaction.type === 'incoming' && this.transaction.lnaddress) {
        return this.transaction.lnaddress;
      }
      return null;
    },

    /** Currency-symbol formatting shared by the fiat rows. */
    formatFiatValue(amount, currency) {
      return formatFiatAmount(Number(amount), currency || 'USD');
    },

    /**
     * The BTC price row: the rate this payment actually settled at.
     * Provided directly by LNbits; captured live for other providers.
     */
    getSettlementRateDisplay() {
      const snap = this.transaction?.fiatAtSettlement;
      if (!snap || !Number.isFinite(Number(snap.rate))) return null;
      // Written as every fiat figure, in whole units.
      return snap.currency ? formatFiatAmount(Number(snap.rate), snap.currency, { digits: 0 }) : formatNumber(Number(snap.rate));
    },

    /**
     * Template-facing wrapper around the imported `formatAmount`
     * helper from `utils/amountFormatting.js`. Module-level imports
     * aren't auto-exposed on an Options API component instance, so
     * the template can't reach the helper directly. Wrapping it as
     * a method (same name, same signature) lets every existing
     * call site in the template — `formatAmount(transaction.fee,
     * walletStore.useBip177Format)` etc. — resolve correctly.
     *
     * @param {number} sats
     * @param {boolean} useBip177
     */
    formatAmount(sats, useBip177) {
      return formatAmount(sats, useBip177);
    },

    getFormattedAmount() {
      const prefix = this.transaction.type === 'incoming' ? '+' : '-';
      return formatAmountWithPrefix(this.displayAmountSats, this.walletStore.useBip177Format, prefix);
    },

    async loadFiatRates() {
      try {
        this.loadingFiatRates = true;
        await fiatRatesService.ensureRatesLoaded();
        this.fiatRates = await fiatRatesService.getRates();
      } catch (error) {
        console.error('Error loading fiat rates:', error);
      } finally {
        this.loadingFiatRates = false;
      }
    },

    /**
     * For a payment without a value recorded when it happened: its value at
     * today's rate, said as that ("≈ … today"), the same words History
     * uses. Nothing while the rates load or when none is current: no value
     * beats a wrong one.
     */
    getFiatAmount() {
      if (this.loadingFiatRates || !this.transaction) return '';
      // Fiat tracks the hero amount so the two never disagree.
      // For an outgoing payment with a fee, both reflect what the
      // recipient received (not the gross deducted).
      const value = fiatRatesService.formatSatsAsFiat(this.displayAmountSats, this.walletState?.preferredFiatCurrency || 'USD');
      return value ? approximately(this.$t('{amount} today', { amount: value })) : '';
    },

    formatDateTime(timestamp) {
      const date = new Date(timestamp * 1000);
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
      const txDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());

      if (txDate.getTime() === today.getTime()) {
        return `${this.$t('Today at')} ${date.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        })}`;
      } else if (txDate.getTime() === yesterday.getTime()) {
        return `${this.$t('Yesterday at')} ${date.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        })}`;
      } else {
        return date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        }) + ` ${this.$t('at')} ${date.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        })}`;
      }
    },

    formatTimestamp(timestamp) {
      return new Date(timestamp * 1000).toISOString();
    },

    /**
     * Precise locale datetime (down to the second) for the split
     * Created/Settled rows, so two settlements a few seconds apart
     * read as distinct instead of both rounding to the same minute.
     */
    formatPreciseDateTime(ts) {
      return new Date(ts * 1000).toLocaleString(this.$i18n?.locale || 'en-US', {
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    },

    async copyToClipboard(text) {
      try {
        await navigator.clipboard.writeText(text);
        this.$q.notify({
          type: 'positive',
          message: this.$t('Copied'),
          
        });
      } catch (error) {
        console.error('Failed to copy to clipboard:', error);
        this.$q.notify({
          type: 'negative',
          message: this.$t('Couldn\'t copy'),
          
        });
      }
    },

    // Open a LUD-09 `url` successAction (a receipt, a group invite, a download).
    // Scheme-validated upstream to http(s), and the destination is printed on the
    // button itself, so nothing opens the user hasn't read.
    // New tab on web, in-app view (Custom Tab / SFSafariViewController) on native.
    openSuccessActionUrl(url) {
      if (url) openInAppBrowser(url);
    },

    /**
     * Pay this recipient again: handed to the wallet page's dispatcher, the
     * same route a contact tap takes, so it gets the whole send pipeline and
     * ends on the slide. Nothing is sent from here.
     */
    payAgain() {
      const name = this.heroAvatar?.name || this.assignedContact?.name || '';
      usePayContact(this).payAgain(this.payAgainTarget, {
        walletId: this.metadataWalletId,
        name: isRawPaymentIdentifier(name) ? '' : name,
      });
    },

    // LUD-21: show the fiat-delivery confirmation for this tx. Prefer a cached
    // status; otherwise do a single re-check of the stored verify URL (already
    // validated same-domain at send time). Best-effort — never blocks the view.
    async resolveDeliveryStatus() {
      if (!this.transaction || !this.metadataStore) return;
      const cached = this.metadataStore.getDeliveryStatusForTransaction(this.transaction.id, this.metadataWalletId);
      if (cached) { this.deliveryStatus = cached; return; }
      const verifyUrl = this.metadataStore.getVerifyUrlForTransaction(this.transaction.id, this.metadataWalletId);
      if (!verifyUrl) return;
      const status = await pollVerify(verifyUrl, null, { timeoutMs: 0, intervalMs: 0, fetchImpl: lnurlFetch });
      if (!status) return;
      this.deliveryStatus = status;
      // Cache once delivery is confirmed so later views are instant and offline.
      if (status.delivered) {
        try {
          await this.metadataStore.setDeliveryStatusForTransaction(this.transaction.id, this.metadataWalletId, status);
        } catch { /* best-effort cache */ }
      }
    },

    // The decrypted `aes` secret is proof-of-payment material, so copy it via
    // the sensitive-clipboard helper (auto-wipe), matching the success screen.
    async copySuccessSecret(secret) {
      if (!secret) return;
      try {
        await copySensitive(secret);
        this.$q.notify({ type: 'positive', message: this.$t('Copied') });
      } catch (error) {
        console.error('Failed to copy secret:', error);
        this.$q.notify({ type: 'negative', message: this.$t("Couldn't copy") });
      }
    },

    viewNostrProfile() {
      if (this.transaction.senderNpub) {
        const nostrUrl = `https://snort.social/p/${this.transaction.senderNpub}`;
        window.open(nostrUrl, '_blank');
      }
    },

    async shareTransaction() {
      if (!this.transaction) return;

      const direction = this.transaction.type === 'incoming' ? this.$t('Received') : this.$t('Sent');
      // The text leaves the app: plain spaces, not the screen's non-breaking ones.
      const amount = plainSpaces(this.getFormattedAmount());
      const fiat = plainSpaces(this.getFiatAmount());
      const date = this.formatDateTime(this.transaction.settled_at);
      const desc = this.txMessage;

      let text = `${direction} ${amount}`;
      if (fiat) text += ` (${fiat})`;
      text += `\n${date}`;
      if (desc) text += `\n${desc}`;
      text += '\n\nvia BuhoGO\nhttps://home.mybuho.de/buhogo';

      const result = await shareContent({ title: `${direction} ${amount}`, text });
      if (result.reason === 'unsupported' || result.reason === 'error') {
        await this.copyToClipboard(text);
      }
    }
  }
}
</script>

<style scoped>
.receipt-verification-button { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 44px; height: 44px; border: 0; padding: 0; border-radius: 50%; color: var(--brand-accent-text); background: transparent; cursor: pointer; }
.receipt-verification-button:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }
.receipt-verification-button:active { background: var(--bg-input); }
/* The saved business check, as a sheet (same frame as the payments sheet). */
.check-sheet {
  pointer-events: all;
  width: 100%;
  max-width: 520px;
  max-height: min(86dvh, calc(100dvh - var(--safe-top, 0px) - 8px));
  overflow-y: auto;
  box-sizing: border-box;
  padding: 0 20px calc(12px + var(--safe-bottom, 0px));
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  border-top: 1px solid var(--border-card);
  background: var(--bg-card);
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
}
.check-sheet__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0 4px; }
.check-sheet__head h2 { margin: 0; min-width: 0; font-size: 1.25rem; font-weight: 800; line-height: 1.3; overflow-wrap: anywhere; hyphens: auto; }
.check-sheet__done {
  flex: 0 0 auto;
  min-height: 44px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--brand-accent-text);
  font: 600 1rem 'Manrope', sans-serif;
  cursor: pointer;
}
.check-sheet__done:focus-visible { outline: 2px solid var(--brand-accent-text); outline-offset: -2px; }
.check-sheet .branta-verification-details { padding-top: 8px; }
.transaction-details-page { container-type: inline-size; }
.page-header--branta .back-btn, .page-header--branta .share-btn, .page-header--branta .receipt-more { min-width: 44px; min-height: 44px; flex-shrink: 0; }
@container (max-width: 18rem) {
  .page-header--branta { flex-wrap: wrap; }
  .page-header--branta .header-title { order: 2; flex: 0 0 100%; margin-top: 8px; }
  .page-header--branta .header-actions { margin-left: auto; }
}
.repayment-entry {
  padding: 0 20px 20px;
}
.repayment-entry button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 48px;
  border: 1px solid var(--border-card);
  border-radius: 14px;
  background: var(--bg-card);
  color: var(--text-primary);
  font:
    600 14px Manrope,
    sans-serif;
  cursor: pointer;
}
.repayment-entry button:focus-visible {
  outline: 2px solid var(--chat-focus, #2563eb);
  outline-offset: 3px;
}

/* ===== Base Page ===== */
.transaction-details-page {
  background: var(--bg-secondary);
  min-height: 100vh;
  font-family: 'Manrope', sans-serif;
  overflow-x: hidden;
  max-width: 100vw;
  /* The header owns the top safe-area inset (see .page-header), so the
     global .q-page top padding is cancelled here. */
  padding-top: 0;
}

/* ===== Header ===== */
/* The header owns the top inset: its background fills the area under the
   status bar and the title sits just beneath it. The sticky offset must
   stay 0: overflow-x:hidden on this page (and on html/body) turns those
   elements into scroll containers, so a non-zero `top` doesn't pin the
   header to the viewport — it displaces it downward over the hero card
   even before any scrolling (the Android "gap above the title" bug). */
.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(1rem + var(--safe-top, 0px)) 1rem 1rem;
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border-card);
  position: sticky;
  top: 0;
  z-index: 100;
}

.back-btn {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-primary);
  transition: background-color 0.15s ease;
}

.back-btn:hover {
  background: var(--bg-input);
}

.header-title {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--text-primary);
  font-size: 1.25rem;
  font-weight: 600;
  flex: 1;
  text-align: center;
}

.header-actions {
  display: flex;
  gap: 0.5rem;
}


/* ===== LUD-09 message from recipient ===== */
/* LUD-11 pay again: one action row, the card's only content. */
.pay-again-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 10px 16px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.pay-again-row:active {
  opacity: 0.85;
}

.pay-again-row:focus-visible {
  outline: 2px solid var(--brand-accent);
  outline-offset: -2px;
  border-radius: inherit;
}

.pay-again-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--brand-accent-soft);
  color: var(--brand-accent-text);
}

.pay-again-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.pay-again-title {
  font: 700 0.9375rem/1.3 'Manrope', sans-serif;
  color: var(--text-primary);
}


.pay-again-chevron {
  flex-shrink: 0;
  color: var(--text-secondary);
}

.success-action-detail {
  padding: 8px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sa-detail-text {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-primary);
  line-height: 1.5;
  word-break: break-word;
}

.sa-detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-input);
  color: var(--text-muted);
  cursor: pointer;
}

.sa-detail-secret {
  font-family: 'SF Mono', ui-monospace, 'Roboto Mono', monospace;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  word-break: break-all;
}

/* url action: a single elegant "open" row (new tab on web, in-app on native). */
.sa-detail-open {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: 10px;
  background: var(--bg-input);
  color: var(--text-primary);
  cursor: pointer;
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  transition: filter 0.15s ease, transform 0.08s ease;
}

.sa-detail-open:active { transform: scale(0.99); }

.sa-detail-open-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sa-detail-open-icon {
  flex-shrink: 0;
  opacity: 0.65;
}

/* LUD-21 delivery confirmation row. */
.delivery-detail {
  display: flex;
  align-items: center;
  gap: 10px;
}
.delivery-detail-ok {
  color: #34C759;
  flex-shrink: 0;
}
.delivery-detail-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.delivery-detail-title {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
}
.delivery-detail-sub {
  font-family: 'Manrope', sans-serif;
  font-size: 12px;
  color: var(--text-secondary);
  word-break: break-word;
}

.sa-detail-error {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  color: #FF6B6B;
}

/* ===== Loading States ===== */
.loading-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 60vh;
  text-align: center;
  background: var(--bg-primary);
}

.loading-text {
  margin-top: 1rem;
  color: var(--text-secondary);
  font-size: 1rem;
}

/* ===== Transaction Content ===== */
.transaction-content {
  min-height: calc(100vh - 80px);
  /* Bottom-most content wrapper for the loaded state - clears the Android
     gesture/nav bar the same way the rest of the app does. */
  padding-bottom: max(1rem, var(--safe-bottom, 0px));
}

/* ===== Transaction Hero Card ===== */
.transaction-hero {
  padding: 1rem;
}

.hero-card {
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  border-radius: var(--radius-md);
  overflow: visible;
}

/* Centered column: direction icon, signed amount, fiat value, status pill. */
.hero-content {
  padding: 28px 20px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

/* direction-circle is defined globally in app.css; enlarged for the hero */
.hero-direction-circle {
  width: 56px;
  height: 56px;
  min-width: 56px;
  font-size: 26px;
  margin-bottom: 10px;
}

/* Same footprint as .hero-direction-circle, for the ContactAvatar variant
   shown when the hero knows who the payment was with. */
.hero-avatar-wrap {
  position: relative;
  display: inline-flex;
  margin-bottom: 10px;
}

.hero-avatar-wrap .hero-avatar {
  margin-bottom: 0;
}

/* Movement-type badge on the hero — same vocabulary and colors as the
   transaction list, so the receipt and the row agree at a glance. */
.hero-type-badge {
  position: absolute;
  right: -3px;
  bottom: -3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  box-shadow: 0 0 0 2.5px var(--bg-card);
}

.tx-badge-in { background: #10B981; }
.tx-badge-out { background: #EF4444; }
.tx-badge-pos { background: #3B82F6; }
.tx-badge-aux { background: #64748B; }
.tx-badge-zap { background: #662482; }

/* Nostr ostrich head, sized up for the same reason as in the history
   list: it is filled art, not a stroked glyph, so it needs roughly
   three quarters of the disc to stay readable. This disc is 20px. */
.tx-badge-zap :deep(svg) {
  width: 15px;
  height: 15px;
}

.hero-avatar {
  width: 56px;
  height: 56px;
  min-width: 56px;
  font-size: 20px;
  font-weight: 600;
  font-family: 'Manrope', sans-serif;
  margin-bottom: 10px;
}

/* Learn & Earn reward hero. The BuhoGO mark is a full-bleed square tile
   carrying its own dark backdrop, so it fills the circle rather than sitting
   on a tinted one. */
.hero-avatar-earn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  overflow: hidden;
}

.hero-earn-logo {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
}

/* In the hero, an outgoing payment is a normal event, not a warning — the
   global red direction wash reads as an error at this size. Scoped override
   only: incoming keeps its soft green, the global classes stay untouched. */
.hero-direction-circle.direction-circle-red {
  background: var(--bg-input);
  color: var(--text-secondary);
}

.direction-circle-bitcoin {
  background: rgba(247, 147, 26, 0.15);
  color: #F7931A;
}

.hero-amount {
  font-family: 'Manrope', sans-serif;
  font-size: 30px;
  font-weight: 700;
  line-height: 1.25;
}

.hero-amount.amount-positive {
  color: #15DE72;
}

.hero-amount.amount-negative {
  color: var(--text-primary);
}

/* Unpaid invoice: neutral, not the received-green. */
.hero-amount.amount-pending {
  color: var(--text-primary);
}

/* Expired/failed: never arrived — muted and struck through. */
.hero-amount.amount-expired {
  color: var(--text-muted);
  text-decoration: line-through;
}

/* Status clock in place of the avatar for awaiting/expired receipts. */
.hero-status-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
}

.hero-status-icon.status-pending {
  background: rgba(245, 166, 35, 0.14);
  color: #F5A623;
}

.hero-status-icon.status-expired {
  background: rgba(239, 68, 68, 0.10);
  color: #EF4444;
}

.hero-fiat {
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 500;
  color: var(--text-muted);
  margin-top: 2px;
}

.hero-status-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: 'Manrope', sans-serif;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 12px;
  border-radius: 999px;
  margin-top: 10px;
}

.hero-status-chip.status-completed {
  background: rgba(21, 222, 114, 0.14);
  color: #15DE72;
}

.hero-status-chip.status-pending {
  background: rgba(245, 166, 35, 0.14);
  color: #F5A623;
}

/* Expired invoice: muted text on a soft red-tinted wash — clearly "dead",
   without the alarm-red of a failure. */
.hero-status-chip.status-expired {
  background: rgba(255, 68, 68, 0.10);
  color: var(--text-muted);
}

/* ===== Profile Section ===== */
.profile-section {
  padding: 1rem;
  cursor: pointer;
}

.zapper-avatar {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  cursor: pointer;
}

.zapper-save-btn {
  flex-shrink: 0;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  background: var(--bg-input);
}

.profile-card {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  border-radius: var(--radius-md);
  transition: background-color 0.2s;
}

.profile-card:hover {
  background: var(--bg-input);
}

.profile-info {
  flex: 1;
}

.profile-name {
  font-size: 1.125rem;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 0.25rem;
}

.profile-meta {
  display: flex;
  align-items: center;
  color: #15DE72;
  font-weight: 500;
  margin-bottom: 0.5rem;
}

.zap-icon {
  color: #78D53C;
}

.profile-about {
  color: var(--text-secondary);
  font-size: 0.875rem;
}

.external-icon {
  color: var(--text-secondary);
}

/* ===== Details Section ===== */
.details-section {
  padding: 0 1rem;
  margin-bottom: 1rem;
}

/* The message is reading matter, not a data field: full size, free to
   wrap over as many lines as it needs, and never truncated here. */
.tx-message-text {
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  line-height: 1.5;
  color: var(--text-primary);
  padding: 14px 16px;
  overflow-wrap: anywhere;
}

.section-label {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  margin: 1.5rem 0 0.5rem 0.25rem;
  color: var(--text-muted);
}

.section-label:first-child {
  margin-top: 0.5rem;
}

/* ===== Cards ===== */
.settings-card {
  border-radius: var(--radius-md);
  overflow: hidden;
  margin-bottom: 0;
}

.detail-card {
  background: var(--bg-card);
  border: 1px solid var(--border-card);
}

.settings-card :deep(.q-item) {
  padding: 14px 16px;
  min-height: 48px;
}

/* ===== Item labels / captions (unified) ===== */
.item-label {
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 500;
}

.item-caption {
  color: var(--text-secondary);
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  margin-top: 2px;
}

.chevron-icon {
  color: var(--text-muted);
  font-size: 18px;
}

.icon-muted {
  color: var(--text-muted);
}


/* ===== Transaction Table (key-value card) ===== */
.tx-table {
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.tx-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border-card);
}

.tx-row:last-child {
  border-bottom: none;
}

.tx-row--link {
  width: 100%;
  align-items: center;
  border-left: 0;
  border-right: 0;
  border-top: 0;
  background: none;
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.tx-row--link .tx-row-value { flex: 1; }
.tx-table .tx-row--with-check {
  padding-bottom: 0;
  min-height: 44px;
  border-bottom: 0;
}
.tx-address-check {
  display: flex;
  justify-content: flex-end;
  padding: 0 16px 6px;
  border-bottom: 1px solid var(--border-card);
}
.tx-row-chevron {
  flex-shrink: 0;
  margin-left: -8px;
  color: var(--text-muted);
}

.tx-row-label {
  flex-shrink: 0;
  max-width: 45%;
  color: var(--text-secondary);
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
}

.tx-row-value {
  min-width: 0;
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 500;
  text-align: right;
  word-break: break-word;
}

.tx-row-clickable {
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.tx-row-clickable:hover,
.tx-row-clickable:active {
  background: var(--bg-input);
}

.tx-row-value-copy {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.tx-row-value-copy span {
  font-family: 'SF Mono', ui-monospace, 'Roboto Mono', monospace;
  font-size: 13px;
}

.copy-icon {
  color: var(--text-muted);
  opacity: 0.7;
  flex-shrink: 0;
}

/* A row that is a button (the verified business, the recipient of a payment
   that can be made again) looks like every other row. */
.tx-row-verified,
button.tx-row {
  width: 100%;
  border: none;
  border-bottom: 1px solid var(--border-card);
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
}

.tx-row-verified:focus-visible,
button.tx-row:focus-visible {
  outline: 2px solid var(--brand-accent, #059573);
  outline-offset: -2px;
}

.hero-business {
  margin-top: 8px;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
}

/* Sale breakdown's closing Total row — bolder value, same emphasis
   weight already used elsewhere in this file (.delivery-detail-title). */
.tx-row-total .tx-row-value {
  font-weight: 700;
}

/* ===== Contact Picker Dialog ===== */
.contact-picker-dialog {
  width: 420px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 48px - var(--safe-top, 0px) - var(--safe-bottom, 0px));
  display: flex;
  flex-direction: column;
  border-radius: 24px;
}

.contact-picker-dialog .dialog-header {
  padding: 16px 20px 12px;
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.contact-picker-dialog .dialog-title {
  flex: 1;
  color: var(--text-primary);
  font-family: 'Manrope', sans-serif;
  font-size: 1.0625rem;
  line-height: 1.4;
  font-weight: 600;
}

.contact-picker-dialog .close-btn {
  width: 44px;
  height: 44px;
  margin-right: -8px;
}

.contact-picker-search {
  padding: 0 20px 12px;
  flex-shrink: 0;
}

.contact-picker-results {
  height: 280px;
  min-height: 80px;
  flex: 0 1 auto;
  margin: 0 20px;
}

.contact-picker-actions {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 20px 12px;
  border-top: 1px solid var(--border-card);
}

.contact-picker-actions .q-btn {
  width: 100%;
  min-height: 44px;
  margin: 0;
  border-radius: 12px;
  font-size: 1rem;
}

.contact-picker-actions :deep(.q-btn__content) { white-space: normal; }
.create-contact-btn { background: var(--brand-accent); color: #07130d; font-weight: 600; }
.card_light_style .create-contact-btn { background: var(--btn-neutral-bg); color: var(--btn-neutral-fg); }
.cancel-contact-btn { color: var(--text-secondary); }
.contact-picker-dialog :deep(button:focus-visible) { outline: 2px solid var(--brand-accent-text); outline-offset: 2px; }

.search-input :deep(.q-field__control) {
  min-height: 44px;
  background: var(--bg-input);
  border-radius: var(--radius-md);
  color: var(--text-primary);
}

.contact-list {
  padding: 0;
}

.contact-item {
  border-radius: 12px;
  margin-bottom: 8px;
  padding: 12px;
  background: var(--bg-input);
}

.contact-item:hover {
  background: var(--bg-secondary);
}

.contact-avatar-picker {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  color: white;
  font-family: 'Manrope', sans-serif;
}

.contact-address-caption {
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

.empty-contacts-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 0;
  overflow-y: auto;
  padding: 28px 16px;
  gap: 12px;
}

.empty-contacts-text {
  font-family: 'Manrope', sans-serif;
  font-size: 0.9375rem;
  line-height: 1.5;
  text-align: center;
  color: var(--text-secondary);
}

/* ===== Developer / Technical Section =====
   Rows share the unified .tx-table look above; this section only adds
   the caption spacing and the raw-JSON block underneath. */
.developer-section {
  padding: 0 1rem 1rem 1rem;
}

.raw-section {
  margin-top: 1.25rem;
}

.raw-content {
  position: relative;
  background: var(--bg-card);
  border: 1px solid var(--border-card);
  border-radius: var(--radius-md);
}

.raw-text {
  padding: 1rem;
  font-size: 0.75rem;
  overflow-x: auto;
  margin: 0;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--text-primary);
}

.copy-btn {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  background: var(--bg-input);
  border: 1px solid var(--border-card);
  border-radius: 4px;
  color: var(--text-primary);
}

/* ===== Error State ===== */
.error-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 60vh;
  text-align: center;
  padding: 2rem;
  background: var(--bg-primary);
}

.error-title {
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 1rem 0 0.5rem;
}

.error-subtitle {
  color: var(--text-secondary);
  font-size: 0.875rem;
  margin-bottom: 1.5rem;
}

.go-back-btn {
  border-radius: 24px !important;
  background: linear-gradient(135deg, #15DE72, #059573) !important;
  color: #0C0C0C !important;
  font-weight: 600 !important;
  box-shadow: 0px 4px 8px 0px rgba(61, 61, 61, 0.25) !important;
  font-family: 'Manrope', sans-serif !important;
}

/* ===== Responsive Design ===== */
@media (max-width: 480px) {
  .hero-content {
    padding: 24px 16px 20px;
  }

  .hero-amount {
    font-size: 26px;
  }

  .profile-section {
    padding: 1rem 0.75rem;
  }

  .details-section {
    padding: 0 0.75rem;
  }

  .developer-section {
    padding: 0 0.75rem 1rem 0.75rem;
  }

  .tx-row {
    padding: 12px 14px;
  }

  .raw-text {
    font-size: 0.6875rem;
    padding: 0.75rem;
  }

  .settings-card :deep(.q-item) {
    padding: 12px 14px;
    min-height: 44px;
  }
}

.back-btn, .share-btn, .receipt-more { min-width: 44px; min-height: 44px; color: var(--text-secondary); }
.receipt-menu { width: min(16rem, calc(100vw - 32px)); max-width: 100%; font-size: 1rem; }
.receipt-menu .q-item { min-height: 44px; overflow-wrap: anywhere; white-space: normal; }
.receipt-note { margin: 0; padding: 14px 16px; font-size: 1rem; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.receipt-note-dialog { width: 420px; max-width: 100%; border-radius: 20px; background: var(--bg-card); color: var(--text-primary); }
.receipt-note-title { margin: 0 0 16px; font-size: 1.25rem; line-height: 1.3; font-weight: 700; }
.receipt-note-dialog :deep(.q-field__control:after) { border-color: var(--brand-accent-text); }
.receipt-note-dialog :deep(textarea) { font-size: 1rem; line-height: 1.5; }
.receipt-note-dialog .q-btn { min-height: 44px; font-size: 1rem; color: var(--brand-accent-text); }
.receipt-note-dialog .q-card__actions { gap: 8px; padding: 8px 16px 16px; }
@media (max-width: 380px) {
  .page-header { flex-wrap: wrap; gap: 8px; }
  .header-title { order: 3; flex-basis: 100%; }
}
</style>
