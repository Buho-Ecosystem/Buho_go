<!--
  BatchSendModal.vue
  Send payments to multiple contacts in one batch operation.
  5-step wizard: Select → Amount → Review → Execute → Summary
-->
<template>
  <q-dialog
    v-model="isVisible"
    position="bottom"
    persistent
    @before-hide="onBeforeHide"
  >
    <q-card class="batch-modal" :class="themeClass">
      <!-- Header -->
      <header class="modal-header">
        <div class="header-content">
          <div class="step-indicator">
            <div
              v-for="n in totalSteps"
              :key="n"
              class="step-dot"
              :class="getStepClass(n)"
            >
              <Icon v-if="n < step" icon="tabler:check" />
              <span v-else>{{ n }}</span>
            </div>
          </div>
          <h2 class="header-title">{{ stepTitle }}</h2>
          <div v-if="payer" class="header-payer">{{ $t('Pay with {name}', { name: payer.wallet.name || $t('Wallet') }) }}</div>
        </div>
        <q-btn
          v-if="step !== 4"
          flat
          round
          dense
          class="close-btn"
          @click="confirmClose"
        >
          <Icon icon="tabler:x" width="20" height="20" />
        </q-btn>
      </header>

      <!-- Body -->
      <main class="modal-body">
        <!-- Step 1: Contact Selection -->
        <section v-if="step === 1" class="step-content">
          <!-- Selection Header -->
          <div class="selection-header">
            <div class="selection-count">
              <span class="count-number">{{ selectedContacts.length }}</span>
              <span class="count-label">{{ $t('contacts selected') }}</span>
            </div>
            <div class="selection-actions">
              <q-btn
                flat
                no-caps
                dense
                size="sm"
                :label="$t('Select all')"
                class="action-link"
                @click="selectAll"
                :disable="selectableContacts.length === 0"
              />
              <q-btn
                flat
                no-caps
                dense
                size="sm"
                :label="$t('Clear')"
                class="action-link"
                @click="clearSelection"
                :disable="selectedContacts.length === 0"
              />
            </div>
          </div>

          <!-- Search -->
          <div class="search-container">
            <Icon icon="tabler:search" class="search-icon" />
            <input
              v-model="searchQuery"
              type="text"
              :placeholder="$t('Search contacts…')"
              class="search-input"
            />
            <Icon
              v-if="searchQuery"
              icon="tabler:circle-x"
              class="clear-icon"
              @click="searchQuery = ''"
            />
          </div>

          <!-- Contact List -->
          <div class="contact-list">
            <div
              v-for="contact in filteredContacts"
              :key="contact.id"
              class="contact-item"
              :class="{ 'contact-selected': isSelected(contact), 'contact-disabled': !canSelectContact(contact) }"
              @click="toggleContact(contact)"
            >
              <!-- Checkbox -->
              <div class="contact-checkbox">
                <div class="checkbox-box" :class="{ 'checkbox-checked': isSelected(contact) }">
                  <Icon v-if="isSelected(contact)" icon="tabler:check" />
                </div>
              </div>

              <!-- Avatar with Type Indicator -->
              <div class="avatar-wrap">
                <ContactAvatar class="contact-avatar" :entry="contact" />
                <div class="type-dot" :style="{ background: getTypeColor(contact.addressType) }">
                  <svg v-if="contact.addressType === 'spark'" width="10" height="10" viewBox="0 0 135 128" fill="white">
                    <path fill-rule="evenodd" clip-rule="evenodd" d="M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554Z"/>
                  </svg>
                  <Icon v-else-if="contact.addressType === 'bitcoin'" icon="tabler:currency-bitcoin" width="10" height="10" />
                  <Icon v-else icon="tabler:bolt" width="10" height="10" />
                </div>
              </div>

              <!-- Info -->
              <div class="contact-info">
                <div class="contact-name">
                  {{ contact.name }}
                  <Icon v-if="contact.isFavorite" icon="tabler:star-filled" width="12" height="12" class="favorite-star" />
                </div>
                <div class="contact-address">{{ truncateAddress(contact.address || contact.lightningAddress) }}</div>
              </div>
            </div>

            <!-- Empty: no contacts at all -->
            <div v-if="allContacts.length === 0" class="empty-state empty-state--primary">
              <img
                src="/Onboarding wizard spark/storyset-online-friends-bro.svg"
                class="empty-illustration-img"
                alt=""
                aria-hidden="true"
              />
              <div class="empty-title">{{ $t('No contacts yet') }}</div>
              <div class="empty-subtitle">
                {{ $t('Save contacts in the Address Book to send to multiple people at once.') }}
              </div>
            </div>

            <!-- Empty: filtered search has no matches -->
            <div v-else-if="filteredContacts.length === 0" class="empty-state">
              <Icon icon="tabler:search" />
              <span>{{ $t('No contacts found') }}</span>
            </div>
          </div>

          <!-- Spark-only Contacts Warning -->
          <div v-if="hasSparkOnlySelected && !isSparkWallet" class="warning-banner">
            <Icon icon="tabler:alert-triangle" />
            <span>{{ $t('Some contacts require Spark wallet') }}</span>
          </div>
        </section>

        <!-- Step 2: Amount Entry -->
        <section v-if="step === 2" class="step-content">
          <!-- Recipients Summary -->
          <div class="recipients-summary">
            <div class="recipients-avatars">
              <div
                v-for="(contact, idx) in selectedContacts.slice(0, 4)"
                :key="contact.id"
                class="mini-avatar-wrap"
                :style="{ zIndex: 10 - idx }"
              >
                <ContactAvatar class="mini-avatar" :entry="contact" />
                <div class="mini-type-dot" :style="{ background: getTypeColor(contact.addressType) }">
                  <svg v-if="contact.addressType === 'spark'" width="6" height="6" viewBox="0 0 135 128" fill="white">
                    <path fill-rule="evenodd" clip-rule="evenodd" d="M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554Z"/>
                  </svg>
                  <Icon v-else-if="contact.addressType === 'bitcoin'" icon="tabler:currency-bitcoin" width="10" height="10" />
                  <Icon v-else icon="tabler:bolt" width="10" height="10" />
                </div>
              </div>
              <div v-if="selectedContacts.length > 4" class="mini-avatar-wrap">
                <div class="mini-avatar more-count">
                  +{{ selectedContacts.length - 4 }}
                </div>
              </div>
            </div>
            <span class="recipients-text">
              {{ $t('Sending to {count} contacts', { count: selectedContacts.length }) }}
            </span>
          </div>

          <!-- Mode Toggle -->
          <div class="mode-toggle">
            <button
              class="mode-btn"
              :class="{ 'mode-active': !customAmountsMode }"
              @click="customAmountsMode = false"
            >
              <Icon icon="tabler:equal" />
              <span class="mode-label">{{ $t('Same amount') }}</span>
            </button>
            <button
              class="mode-btn"
              :class="{ 'mode-active': customAmountsMode }"
              @click="customAmountsMode = true"
            >
              <Icon icon="tabler:adjustments-horizontal" />
              <span class="mode-label">{{ $t('Custom amounts') }}</span>
            </button>
          </div>

          <!-- UNIFORM MODE -->
          <template v-if="!customAmountsMode">
            <!-- Amount Input -->
            <div class="amount-input-section">
              <div class="amount-input-wrap">
                <input
                  ref="amountInput"
                  :value="amountFieldValue"
                  type="text"
                  inputmode="decimal"
                  class="amount-input"
                  :placeholder="amountPlaceholder"
                  @input="onAmountInput"
                  @blur="formatAmount"
                />
                <button class="currency-toggle" @click="toggleCurrency">
                  {{ currency === 'sats' ? bitcoinUnit : fiatCurrency }}
                </button>
              </div>
              <div class="amount-conversion">
                {{ currency === 'sats' ? fiatEquivalent : satsEquivalent }}
              </div>
              <!-- No current exchange rate: the amount is typed in Bitcoin, and one line says why. -->
              <div v-if="rateNotice" class="amount-conversion" role="status">{{ rateNotice }}</div>
            </div>

            <!-- Calculation Preview -->
            <div v-if="amountPerRecipient > 0" class="calc-preview">
              <div class="calc-breakdown">
                <span class="calc-per-person">{{ amountText(amountPerRecipient) }}</span>
                <span class="calc-multiply">× {{ selectedContacts.length }} {{ $t('recipients') }}</span>
              </div>
              <div class="calc-equals">=</div>
              <div class="calc-result">
                <span class="calc-total-sats">{{ amountText(totalAmount) }}</span>
                <span class="calc-total-fiat">{{ getFiatValue(totalAmount) }}</span>
              </div>
            </div>
          </template>

          <!-- CUSTOM MODE -->
          <template v-else>
            <!-- DISABLED: Quick Fill Helper - commented out for simplicity
            <div class="quick-fill">
              <input
                v-model="quickFillAmount"
                type="text"
                inputmode="decimal"
                class="quick-fill-input"
                :placeholder="$t('Amount')"
              />
              <q-btn
                flat
                dense
                no-caps
                class="quick-fill-btn"
                :disable="!quickFillAmount"
                @click="fillAllAmounts"
              >
                {{ $t('Fill all') }}
              </q-btn>
            </div>
            -->

            <div class="custom-amounts-list">
              <div
                v-for="contact in selectedContacts"
                :key="contact.id"
                class="custom-amount-row"
              >
                <div class="custom-contact">
                  <div class="avatar-wrap">
                    <ContactAvatar class="custom-avatar" :entry="contact" />
                    <div class="type-dot" :style="{ background: getTypeColor(contact.addressType) }">
                      <svg v-if="contact.addressType === 'spark'" width="10" height="10" viewBox="0 0 135 128" fill="white">
                        <path fill-rule="evenodd" clip-rule="evenodd" d="M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554Z"/>
                      </svg>
                      <Icon v-else-if="contact.addressType === 'bitcoin'" icon="tabler:currency-bitcoin" width="10" height="10" />
                      <Icon v-else icon="tabler:bolt" width="10" height="10" />
                    </div>
                  </div>
                  <span class="custom-name">{{ contact.name }}</span>
                </div>
                <div class="custom-input-wrap">
                  <input
                    type="text"
                    inputmode="decimal"
                    class="custom-input"
                    :value="customAmounts[contact.id] || ''"
                    placeholder="0"
                    @input="e => updateCustomAmount(contact.id, e.target.value)"
                  />
                  <span class="custom-unit">{{ bitcoinUnit }}</span>
                </div>
              </div>
            </div>

            <!-- Custom Mode Total -->
            <div v-if="totalAmount > 0" class="custom-total-preview">
              <span class="custom-total-label">{{ $t('Total') }}:</span>
              <span class="custom-total-value">{{ amountText(totalAmount) }}</span>
              <span class="custom-total-fiat">{{ getFiatValue(totalAmount) }}</span>
            </div>
          </template>

          <!-- Balance Card -->
          <div class="balance-card" :class="{ 'balance-warning': isOverSafeLimit, 'balance-error': isOverBalance }">
            <div class="balance-header">
              <Icon icon="tabler:wallet" />
              <span>{{ $t('Wallet balance') }}</span>
            </div>
            <div class="balance-details">
              <div class="balance-item">
                <span class="balance-label">{{ $t('Available') }}</span>
                <span class="balance-value">{{ availableBalanceText }}</span>
              </div>
              <div class="balance-item balance-sending">
                <span class="balance-label">{{ $t('Sending') }}</span>
                <span class="balance-value">-{{ amountText(totalAmount) }}</span>
              </div>
              <div v-if="remainingBalance !== null" class="balance-divider"></div>
              <div v-if="remainingBalance !== null" class="balance-item balance-remaining">
                <span class="balance-label">{{ remainingLabel }}</span>
                <span class="balance-value" :class="{ 'value-warning': isOverSafeLimit, 'value-error': isOverBalance }">
                  {{ amountText(Math.max(0, remainingBalance)) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Warning/Error Messages -->
          <div v-if="isOverBalance" class="error-banner">
            <Icon icon="tabler:alert-circle" />
            <span>{{ $t('Insufficient balance') }}</span>
          </div>
          <div v-else-if="isOverNodeLimit" class="error-banner">
            <Icon icon="tabler:alert-circle" />
            <span>{{ $t('Your node can send up to {amount}', { amount: amountText(nodeSendLimit) }) }}</span>
          </div>
          <div v-else-if="isOverSafeLimit" class="warning-banner">
            <Icon icon="tabler:alert-triangle" />
            <span>{{ $t('Fees come on top. Your balance may not cover every payment.') }}</span>
          </div>

          <!-- Custom Mode Validation -->
          <div v-if="customAmountsMode && !allContactsHaveAmount && totalAmount > 0" class="info-banner">
            <Icon icon="tabler:info-circle" />
            <span>{{ $t('Enter amount for all contacts') }}</span>
          </div>
        </section>

        <!-- Step 3: Review -->
        <section v-if="step === 3" class="step-content">
          <div class="review-list">
            <div
              v-for="contact in selectedContacts"
              :key="contact.id"
              class="review-item"
            >
              <div class="avatar-wrap">
                <ContactAvatar class="review-avatar" :entry="contact" />
                <div class="type-dot" :style="{ background: getTypeColor(contact.addressType) }">
                  <svg v-if="contact.addressType === 'spark'" width="10" height="10" viewBox="0 0 135 128" fill="white">
                    <path fill-rule="evenodd" clip-rule="evenodd" d="M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554Z"/>
                  </svg>
                  <Icon v-else-if="contact.addressType === 'bitcoin'" icon="tabler:currency-bitcoin" width="10" height="10" />
                  <Icon v-else icon="tabler:bolt" width="10" height="10" />
                </div>
              </div>
              <div class="review-info">
                <div class="review-name">{{ contact.name }}</div>
                <div class="review-address">{{ truncateAddress(contact.address || contact.lightningAddress) }}</div>
              </div>
              <div class="review-amount">
                <div class="amount-sats">{{ amountText(getContactAmount(contact)) }}</div>
                <div class="amount-fiat">{{ getFiatValue(getContactAmount(contact)) }}</div>
              </div>
            </div>
          </div>

          <!-- What the batch costs, in the review's words: the sum of the
               amounts, then the fees as a quote, a limit the sends are held
               to ("Up to"), "Free", or one line saying the wallet cannot
               tell beforehand. Never a guessed figure. -->
          <div class="fee-summary">
            <div class="fee-row">
              <span>{{ $t('Subtotal') }}</span>
              <span>{{ amountText(totalAmount) }}</span>
            </div>
            <div v-if="batchCost.feeText || batchCost.feeNote" class="fee-row">
              <template v-if="batchCost.feeText">
                <span>{{ $t('Fees') }}</span>
                <span>{{ batchCost.feeText }}</span>
              </template>
              <span v-else role="status">{{ batchCost.feeNote }}</span>
            </div>
            <div v-if="batchCost.totalText" class="fee-row fee-total">
              <span>{{ $t('Total') }}</span>
              <span>{{ batchCost.totalText }}</span>
            </div>
          </div>

          <div v-if="batchCost.blocked" class="error-banner">
            <Icon icon="tabler:alert-circle" />
            <span>{{ batchCost.blocked }}</span>
            <q-btn v-if="batchCost.state === 'failed'" flat dense no-caps size="sm" class="action-link" :label="$t('Try again')" @click="loadOnchainQuotes" />
          </div>
          <div v-else-if="batchCost.warning" class="warning-banner">
            <Icon icon="tabler:alert-triangle" />
            <span>{{ batchCost.warning }}</span>
          </div>
        </section>

        <!-- Step 4: Executing -->
        <section v-if="step === 4" class="step-content">
          <!-- Progress Bar -->
          <div class="progress-section">
            <div class="progress-bar">
              <div class="progress-fill" :style="{ width: progressPercent + '%' }"></div>
            </div>
            <div class="progress-text">
              {{ completedCount }} / {{ selectedContacts.length }} {{ $t('payments sent') }}
            </div>
          </div>

          <!-- Payment List -->
          <div class="execution-list">
            <div
              v-for="(result, idx) in paymentResults"
              :key="idx"
              class="execution-item"
              :class="'status-' + result.status"
            >
              <div class="avatar-wrap avatar-wrap-sm">
                <ContactAvatar class="exec-avatar" :entry="result.contact" />
                <div class="type-dot type-dot-sm" :style="{ background: getTypeColor(result.contact.addressType) }">
                  <svg v-if="result.contact.addressType === 'spark'" width="8" height="8" viewBox="0 0 135 128" fill="white">
                    <path fill-rule="evenodd" clip-rule="evenodd" d="M79.4319 49.3554L81.7454 0H52.8438L55.1573 49.356L8.9311 31.9035L0 59.3906L47.6565 72.4425L16.7743 111.012L40.1562 128L67.2966 86.7083L94.4358 127.998L117.818 111.01L86.9359 72.4412L134.587 59.3907L125.656 31.9036L79.4319 49.3554Z"/>
                  </svg>
                  <Icon v-else-if="result.contact.addressType === 'bitcoin'" icon="tabler:currency-bitcoin" width="10" height="10" />
                  <Icon v-else icon="tabler:bolt" width="10" height="10" />
                </div>
              </div>
              <div class="exec-info">
                <div class="exec-name">{{ result.contact.name }}</div>
                <div class="exec-status">
                  <span v-if="result.status === 'pending'" class="status-text">{{ $t('Waiting…') }}</span>
                  <span v-else-if="result.status === 'sending'" class="status-text">{{ $t('Sending…') }}</span>
                  <span v-else-if="result.status === 'success'" class="status-text status-success">{{ $t('Sent') }}</span>
                  <span v-else-if="result.status === 'failed'" class="status-text status-failed">{{ result.error }}</span>
                  <span v-else-if="result.status === 'skipped'" class="status-text status-skipped">{{ result.error }}</span>
                  <span v-else-if="result.status === 'unconfirmed'" class="status-text status-skipped">{{ $t('Payment not confirmed') }}</span>
                </div>
              </div>
              <div class="exec-amount">{{ amountText(result.amount) }}</div>
              <div class="exec-icon">
                <q-spinner-dots v-if="result.status === 'sending'" size="20px" color="brand-green" />
                <Icon v-else-if="result.status === 'success'" icon="tabler:circle-check" class="icon-success" />
                <Icon v-else-if="result.status === 'failed'" icon="tabler:circle-x" class="icon-failed" />
                <Icon v-else-if="result.status === 'skipped'" icon="tabler:circle-minus" class="icon-skipped" />
                <Icon v-else-if="result.status === 'unconfirmed'" icon="tabler:clock" class="icon-skipped" />
                <Icon v-else icon="tabler:clock" class="icon-pending" />
              </div>
            </div>
          </div>

          <!-- Cancel Button -->
          <q-btn
            v-if="!isComplete && !isCancelled"
            flat
            no-caps
            class="cancel-btn"
            @click="cancelBatch"
          >
            {{ $t('Cancel remaining') }}
          </q-btn>
        </section>

        <!--
          Step 5: Summary.

          Uses the same SuccessCheckmark primitive every other success
          surface uses (single send, receive, withdraw, internal
          transfer) so a batch result feels like the same family. The
          accent shifts to Bitcoin orange when any payment failed —
          the icon itself is the partial-outcome signal, so we don't
          need a separate warning icon block.

          Typography mirrors PaymentConfirmation: uppercase
          tracking-wide label above a bold numeric anchor, then the
          tighter stats / failed list as supporting detail. The
          failed list stays content-driven (different content from a
          single-send success), only the visual chrome is unified.
        -->
        <section v-if="step === 5" class="step-content">
          <div class="summary-section">
            <SuccessCheckmark
              :animate="step === 5"
              :accent="allSent ? 'green' : 'orange'"
            />

            <div class="summary-label">
              {{ allSent ? $t('Batch complete') : $t('Batch finished') }}
            </div>

            <div class="summary-total">
              <strong>{{ amountText(totalSent) }}</strong>
              <span class="summary-total-unit">{{ $t('sent') }}</span>
            </div>

            <div class="summary-stats">
              <div class="stat-item stat-success">
                <Icon icon="tabler:check" />
                <span>{{ successCount }} {{ $t('sent') }}</span>
              </div>
              <div v-if="failedCount > 0" class="stat-item stat-failed">
                <Icon icon="tabler:x" />
                <span>{{ failedCount }} {{ $t('failed') }}</span>
              </div>
            </div>

            <!--
              LUD-09 links. One quiet row per recipient that sent one back:
              who it came from, where it goes, and a tap to open it. Tapping
              leaves this summary standing so a batch that returns several
              links can be worked through one at a time.
            -->
            <div v-if="linkedResults.length > 0" class="link-list">
              <div class="link-header">{{ $t('Links from recipients') }}</div>
              <button
                v-for="result in linkedResults"
                :key="result.contact.id"
                type="button"
                class="link-item"
                @click="openResultLink(result)"
              >
                <span class="link-name">{{ result.contact.name }}</span>
                <span class="link-url">{{ formatSuccessActionUrl(result.successAction.url, 28) }}</span>
                <Icon icon="tabler:external-link" width="15" height="15" class="link-icon" />
              </button>
            </div>

            <!-- Failed List -->
            <div v-if="failedCount > 0" class="failed-list">
              <div class="failed-header">{{ $t('Failed payments') }}:</div>
              <div
                v-for="result in failedResults"
                :key="result.contact.id"
                class="failed-item"
              >
                <span class="failed-name">{{ result.contact.name }}</span>
                <span class="failed-error">{{ result.error }}</span>
              </div>
            </div>

            <!-- Not confirmed: may have gone through, so "Retry Failed" leaves these out. -->
            <div v-if="unconfirmedResults.length > 0" class="failed-list">
              <div class="failed-header">{{ $t('Payment not confirmed') }}:</div>
              <div
                v-for="result in unconfirmedResults"
                :key="result.contact.id"
                class="failed-item"
              >
                <span class="failed-name">{{ result.contact.name }}</span>
                <span class="failed-error">{{ result.error }}</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <!-- Footer -->
      <footer class="modal-footer">
        <!-- Step 1 -->
        <template v-if="step === 1">
          <q-btn flat no-caps class="btn-secondary" @click="close">
            {{ $t('Cancel') }}
          </q-btn>
          <q-btn
            unelevated
            no-caps
            class="btn-primary"
            :disable="selectedContacts.length === 0"
            @click="nextStep"
          >
            {{ $t('Continue') }}
          </q-btn>
        </template>

        <!-- Step 2 -->
        <template v-else-if="step === 2">
          <q-btn flat no-caps class="btn-secondary" @click="prevStep">
            {{ $t('Back') }}
          </q-btn>
          <q-btn
            unelevated
            no-caps
            class="btn-primary"
            :disable="!canProceedFromAmount"
            @click="nextStep"
          >
            {{ $t('Review') }}
          </q-btn>
        </template>

        <!-- Step 3 -->
        <template v-else-if="step === 3">
          <q-btn flat no-caps class="btn-secondary" @click="prevStep">
            {{ $t('Back') }}
          </q-btn>
          <q-btn
            unelevated
            no-caps
            class="btn-primary"
            :disable="!batchCost.ready"
            @click="startBatch"
          >
            {{ $t('Send {count} payments', { count: selectedContacts.length }) }}
          </q-btn>
        </template>

        <!-- Step 4 - No footer during execution -->

        <!-- Step 5 -->
        <template v-else-if="step === 5">
          <q-btn
            v-if="failedCount > 0"
            flat
            no-caps
            class="btn-secondary"
            @click="retryFailed"
          >
            {{ $t('Retry failed') }}
          </q-btn>
          <q-btn unelevated no-caps class="btn-primary" @click="close">
            {{ $t('Done') }}
          </q-btn>
        </template>
      </footer>
    </q-card>
  </q-dialog>

  <!-- Confirmation Dialog -->
  <q-dialog v-model="showConfirmClose" persistent>
    <div class="confirm-dialog" :class="themeClass">
      <div class="confirm-icon">
        <Icon icon="tabler:alert-circle" />
      </div>
      <h3 class="confirm-title">{{ $t('Cancel batch?') }}</h3>
      <p class="confirm-message">{{ $t('Your selection will be lost.') }}</p>
      <div class="confirm-actions">
        <button class="confirm-btn confirm-btn-cancel" @click="showConfirmClose = false">
          {{ $t('Go back') }}
        </button>
        <button class="confirm-btn confirm-btn-confirm" @click="confirmAndClose">
          {{ $t('Yes, cancel') }}
        </button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup>
import { inferWalletType, supportsWalletType, WALLET_TYPES } from '../utils/walletKinds.js'
import { assertPaymentInput } from '../utils/lud23.js';
import { ref, shallowRef, computed, watch, nextTick, getCurrentInstance } from 'vue'
import { normalizePaymentAmountInput, formatPaymentAmountDraft } from '../utils/paymentAmountInput.js'
import { approximately, formatNumber, formatPaymentAmount, fiatDecimals } from '../utils/amountFormatting.js'
import { FEE_LIMIT_HOLDER, feeLimitHolder, unquotedFeeLimitSats, paymentFeeText, paymentTotalText, PAYING_REASON, payingWalletHint } from '../utils/payingWallets.js'
import { canWalletPay } from '../utils/walletCapabilities'
import { useQuasar } from 'quasar'
import { useWalletStore } from '../stores/wallet'
import { fiatRatesService } from '../utils/fiatRates.js'
import { keptAmount, switchAmountUnit } from '../utils/amountSwitch.js'
import { useAddressBookStore } from '../stores/addressBook'
import { useTransactionMetadataStore } from '../stores/transactionMetadata'
import LightningPaymentService from '../utils/lightning.js'
import { fetchPayRequest, lightningAddressUrl, linkAmountSats, requestPayInvoice } from '../utils/lnurlPay.js'
import { lnurlToUrl } from '../utils/addressUtils'
import { resolveSuccessAction, formatSuccessActionUrl } from '../utils/successAction.js'
import { openInAppBrowser } from '../utils/inAppBrowser.js'
import { buildPaymentError, formatInsufficientBalanceBreakdown } from '../utils/userErrors'
import { isUnconfirmedPayment, outcomeOfResult, PAYMENT_FAILED, PAYMENT_OUTCOME } from '../utils/paymentOutcome.js'
import { describeSend } from '../utils/openSends.js'
import { capabilitiesOf, openSendFactsOf } from '../utils/nwcWallet.js'
import ContactAvatar from './AddressBook/ContactAvatar.vue'
import SuccessCheckmark from './SuccessCheckmark.vue'
import { haptics } from '../utils/haptics.js'

// ─────────────────────────────────────────────────────────────
// Props / Emits
// ─────────────────────────────────────────────────────────────
const props = defineProps({
  modelValue: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue', 'batch-completed'])

// ─────────────────────────────────────────────────────────────
// Composables
// ─────────────────────────────────────────────────────────────
const $q = useQuasar()
const { proxy } = getCurrentInstance()
const t = (key, params) => proxy.$t(key, params)
const walletStore = useWalletStore()
const addressBookStore = useAddressBookStore()
const transactionMetadataStore = useTransactionMetadataStore()

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────
const totalSteps = 5
const DEFAULT_AVATAR_COLOR = '#3B82F6'

// ─────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────
const step = ref(1)
const searchQuery = ref('')
const selectedContacts = ref([])
const amountDisplay = ref('')
const currency = ref('sats')
// What was typed before the unit was switched (utils/amountSwitch.js).
const amountKept = ref(null)
const paymentResults = ref([])
const isExecuting = ref(false)
const isCancelled = ref(false)
const amountInput = ref(null)
const customAmountsMode = ref(false)
const customAmounts = ref({}) // { contactId: amountInSats }
const quickFillAmount = ref('')
const showConfirmClose = ref(false)
// The moment exchange rates are judged at; read again on every amount edit
// and step, so a rate that ages while the sheet is open stops converting.
// The rates service is not reactive: every read of it follows this clock.
const rateClock = ref(Date.now())
// Fiat was asked for while no current rate exists.
const fiatAsked = ref(false)
// The amount each recipient gets, fixed when the review opens: what is
// reviewed is what is sent, whatever the rates do afterwards.
const reviewedAmount = ref(null)
// The on-chain fee quotes the review shows, by row (quoteKey):
// { status: 'loading' | 'ready' | 'failed', quote: { feeQuoteId, totalFee } }.
const onchainQuotes = ref({})
let quoteRun = 0

// ─────────────────────────────────────────────────────────────
// Computed - Visibility
// ─────────────────────────────────────────────────────────────
const isVisible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
})

const themeClass = computed(() => $q.dark.isActive ? 'theme-dark' : 'theme-light')

// ─────────────────────────────────────────────────────────────
// Computed - Wallet & Currency
// ─────────────────────────────────────────────────────────────
// One payer belongs to the whole draft, including a retry of its failed rows.
const payer = shallowRef(null)
const isSparkWallet = computed(() => payer.value?.type === WALLET_TYPES.SPARK)
const isArkadeWallet = computed(() => payer.value?.type === WALLET_TYPES.ARKADE)
const payerGrants = computed(() => capabilitiesOf(payer.value?.wallet))
const balanceNotShared = computed(() => payer.value?.type === WALLET_TYPES.NWC && payerGrants.value.known && !payerGrants.value.balance)
const walletBalance = computed(() => balanceNotShared.value ? null : walletStore.balances[payer.value?.id] ?? null)
const balanceUnavailable = computed(() => walletBalance.value === null && !balanceNotShared.value)
const availableBalanceText = computed(() => {
  if (balanceNotShared.value) return t('Not shared')
  return balanceUnavailable.value ? t('Unavailable') : amountText(walletBalance.value)
})
// The store marks removals in a plain Set. Dispatch must read it again after awaits.
function payerProblem() {
  const owner = payer.value
  if (!owner?.id || !supportsWalletType(owner.type) || !walletStore.wallets.includes(owner.wallet)
    || inferWalletType(owner.wallet) !== owner.type || walletStore.isRemovingWallet(owner.id)) return t('Wallet unavailable')
  if (walletStore.exitingWalletIds.includes(owner.id)) {
    return t('{wallet} cannot send while its emergency exit runs.', { wallet: owner.wallet.name || t('Wallet') })
  }
  const grants = payerGrants.value
  if (!grants.send) {
    const reason = grants.receive ? PAYING_REASON.RECEIVE_ONLY : PAYING_REASON.SEND_NOT_ALLOWED
    return payingWalletHint({ name: owner.wallet.name, reason }, 'lightning', t, { hasAlternative: false })
  }
  return balanceUnavailable.value ? t("The balance couldn't be checked.") : ''
}

function requirePayer() {
  const problem = payerProblem()
  if (problem) throw new Error(problem)
}

// Currency settings from wallet store
const fiatCurrency = computed(() => walletStore.preferredFiatCurrency || 'USD')
// Only a rate the rates service judges current (fetched within the hour)
// converts anything here: an older one is neither typed against nor shown.
const exchangeRate = computed(() => fiatRatesService.freshRate(fiatCurrency.value, rateClock.value))
const fiatDigits = computed(() => fiatDecimals(fiatCurrency.value.toUpperCase()))
// Bitcoin amounts as Settings writes them: "₿ 1,234" or "1,234 sats".
const bitcoinUnit = computed(() => (walletStore.useBip177Format ? '₿' : 'sats'))
const rateNotice = computed(() => (fiatAsked.value && !exchangeRate.value
  ? t('No current exchange rate. Enter the amount in Bitcoin.') : ''))

// ─────────────────────────────────────────────────────────────
// Computed - Contacts
// ─────────────────────────────────────────────────────────────
const allContacts = computed(() => {
  return [...addressBookStore.entries].sort((a, b) => {
    // Favorites first, then alphabetical
    if (a.isFavorite && !b.isFavorite) return -1
    if (!a.isFavorite && b.isFavorite) return 1
    return a.name.localeCompare(b.name)
  })
})

const selectableContacts = computed(() => {
  return allContacts.value.filter(c => canSelectContact(c))
})

const filteredContacts = computed(() => {
  if (!searchQuery.value.trim()) return allContacts.value
  const q = searchQuery.value.toLowerCase()
  return allContacts.value.filter(c =>
    c.name.toLowerCase().includes(q) ||
    (c.address || c.lightningAddress || '').toLowerCase().includes(q)
  )
})

const hasBitcoinSelected = computed(() => {
  return selectedContacts.value.some(c => c.addressType === 'bitcoin')
})

const hasSparkOnlySelected = computed(() => {
  return selectedContacts.value.some(c => c.addressType === 'spark' || c.addressType === 'bitcoin')
})

// ─────────────────────────────────────────────────────────────
// Computed - Amount
// ─────────────────────────────────────────────────────────────
/** What was typed before the unit was switched, while the field still shows its conversion. */
const typedBeforeSwitch = computed(() => keptAmount(amountKept.value, { value: amountDisplay.value, unit: currency.value }))
/** An amount below fiat's last digit converts to "0.00": the field says "less than" instead. */
const showsTinyAmount = computed(() => !!typedBeforeSwitch.value && currency.value === 'fiat' && !(Number(amountDisplay.value) > 0))
const amountPlaceholder = computed(() => formatNumber(0, { digits: currency.value === 'sats' ? 0 : fiatDigits.value }))
/**
 * The field in the phone's number format: a draft that reads one way only
 * ("2.50") is written with the phone's decimal mark, as the send field does.
 * Anything else stays exactly as typed.
 */
const amountFieldValue = computed(() => {
  if (showsTinyAmount.value) return `<\u00a0${formatPaymentAmountDraft((10 ** -fiatDigits.value).toFixed(fiatDigits.value))}`
  const typed = amountDisplay.value
  const read = normalizePaymentAmountInput(typed, { locales: [proxy.$i18n?.locale, undefined], precision: currency.value === 'sats' ? 0 : fiatDigits.value })
  return !read.error && read.value === typed ? formatPaymentAmountDraft(typed) : typed
})

const amountPerRecipient = computed(() => {
  if (reviewedAmount.value !== null) return reviewedAmount.value
  // A conversion into fiat is rounded: the amount is still what was typed
  // before the switch.
  if (typedBeforeSwitch.value && currency.value === 'fiat') return typedBeforeSwitch.value.sats
  const typed = typedAmountText()
  if (typed === null) return 0
  if (currency.value === 'sats') {
    const sats = Number(typed)
    return Number.isSafeInteger(sats) ? sats : 0
  }
  // The rates service's rule: only at a current rate, in exact arithmetic.
  return fiatRatesService.convertFiatToSatsSync(typed, fiatCurrency.value, rateClock.value) || 0
})

const totalAmount = computed(() => {
  if (customAmountsMode.value) {
    // Sum all custom amounts
    return selectedContacts.value.reduce((sum, contact) => {
      return sum + (parseInt(customAmounts.value[contact.id]) || 0)
    }, 0)
  }
  return selectedContacts.value.length * amountPerRecipient.value
})

const remainingBalance = computed(() => {
  return walletBalance.value === null ? null : walletBalance.value - totalAmount.value
})

// The fees are not part of this figure, and the label says so unless every
// payment of the batch is one that is sent only without a fee.
const batchIsFeeFree = computed(() => selectedContacts.value.length > 0
  && selectedContacts.value.every(contact => rowCost(contact).kind === 'free'))
const remainingLabel = computed(() => (batchIsFeeFree.value ? t('Remaining') : t('Remaining before fees')))

const isOverBalance = computed(() => walletBalance.value !== null && totalAmount.value > walletBalance.value)
// A node pays from its channels: the batch must fit what they can send now
// (stores/wallet nodePaymentLimits; null when no limit is known).
const nodeSendLimit = ref(null)
const isOverNodeLimit = computed(() => nodeSendLimit.value !== null && totalAmount.value > nodeSendLimit.value)
watch(() => payer.value?.id, async (id) => {
  nodeSendLimit.value = null
  const limits = id ? await walletStore.nodePaymentLimits(id) : null
  if (payer.value?.id === id) nodeSendLimit.value = limits?.send ?? null
}, { immediate: true })
// The amounts fit, but with the app's fee reserve for each paying row
// (feeReserveSats, for a Spark wallet the limit its sends are held to) they
// may not: said as a warning, without a figure.
const isOverSafeLimit = computed(() => {
  if (walletBalance.value === null || isOverBalance.value || batchIsFeeFree.value || totalAmount.value <= 0) return false
  const reserve = selectedContacts.value.reduce((sum, contact) => (
    rowCost(contact).kind === 'free' ? sum : sum + unquotedFeeLimitSats(getContactAmount(contact), payer.value?.type)
  ), 0)
  return totalAmount.value + reserve > walletBalance.value
})

const allContactsHaveAmount = computed(() => {
  return selectedContacts.value.every(c => {
    const amt = parseInt(customAmounts.value[c.id]) || 0
    return amt > 0
  })
})

const canProceedFromAmount = computed(() => {
  if (balanceUnavailable.value || !Number.isSafeInteger(totalAmount.value)) return false
  if (customAmountsMode.value) {
    return allContactsHaveAmount.value && !isOverBalance.value && !isOverNodeLimit.value
  }
  return amountPerRecipient.value > 0 && !isOverBalance.value && !isOverNodeLimit.value
})

const fiatEquivalent = computed(() => getFiatValue(amountPerRecipient.value))

const satsEquivalent = computed(() => (amountPerRecipient.value > 0 ? `≈\u00a0${amountText(amountPerRecipient.value)}` : ''))

// ─────────────────────────────────────────────────────────────
// Computed - Fees
// ─────────────────────────────────────────────────────────────
const quoteKey = (contact) => `${contact.id}|${contact.address || contact.lightningAddress}|${getContactAmount(contact)}`

/**
 * What one row can cost on top of its amount, by what the send is held to.
 * Never a guess:
 *   exact    an on-chain row: the quote on the review. The same quote is
 *            submitted, and the wallet refuses a fee above it.
 *   limit    a wallet the app holds to a fee limit (feeLimitHolder: a Spark
 *            wallet) paying an address or a link: at most
 *            unquotedFeeLimitSats of the amount; the wallet refuses a
 *            dearer route.
 *   free     a Spark wallet paying a Spark address: sent only when no fee
 *            is quoted for it.
 *   unknown  every other wallet: nothing can be said before sending. A limit
 *            the wallet's server holds is stated for an invoice, and a row's
 *            invoice is asked for when it is sent.
 *   loading / failed  an on-chain quote that is not on the review (yet).
 */
function rowCost(contact) {
  const type = contact.addressType || 'lightning'
  if (isSparkWallet.value) {
    if (type === 'spark') return { kind: 'free', sats: 0 }
    if (type === 'bitcoin') {
      const entry = onchainQuotes.value[quoteKey(contact)]
      if (entry?.status === 'ready') return { kind: 'exact', sats: entry.quote.totalFee }
      return { kind: entry?.status === 'failed' ? 'failed' : 'loading', sats: null }
    }
  }
  if ((type === 'lightning' || type === 'lnurl') && feeLimitHolder(payer.value?.type) === FEE_LIMIT_HOLDER.APP) {
    return { kind: 'limit', sats: unquotedFeeLimitSats(getContactAmount(contact), payer.value?.type) }
  }
  return { kind: 'unknown', sats: null }
}

/**
 * The review's fee and total, worded by the payment review's own functions
 * (payingWallets): a quote as a figure, "Up to" for a limit the sends are
 * held to, "Free" where nothing can be charged, and one line where the
 * wallet cannot tell. The batch can be sent (`ready`) once every figure
 * it shows is known.
 */
const batchCost = computed(() => {
  const rows = selectedContacts.value.map(rowCost)
  const subtotal = totalAmount.value
  const none = { state: '', feeText: '', feeNote: '', totalText: '', blocked: '', warning: '', ready: false }
  const blocked = payerProblem()
  if (blocked) return { ...none, blocked }
  if (rows.some(row => row.kind === 'loading')) {
    return { ...none, state: 'loading', feeNote: t('Calculating the fee…') }
  }
  if (rows.some(row => row.kind === 'failed')) {
    return { ...none, state: 'failed', blocked: t('The fee could not be calculated.') }
  }
  if (rows.some(row => row.kind === 'unknown')) {
    return {
      ...none, state: 'unknown', ready: true,
      feeNote: t('Fee calculated when sending.'),
      totalText: paymentTotalText(subtotal, null, false, amountText, t, { several: true }),
      warning: isOverSafeLimit.value ? t('Fees come on top. Your balance may not cover every payment.') : '',
    }
  }
  // Quotes and limits add up; one limit among them makes the sum a limit.
  const fees = rows.reduce((sum, row) => sum + row.sats, 0)
  const isLimit = rows.some(row => row.kind === 'limit')
  const covered = subtotal + fees <= walletBalance.value
  return {
    ...none, state: isLimit ? 'limit' : 'exact',
    feeText: paymentFeeText(fees, isLimit, amountText, t),
    totalText: paymentTotalText(subtotal, fees, isLimit, amountText, t),
    // A limit is the most, not what will be charged: it warns. A quote is charged: it holds the send.
    ready: isLimit || covered,
    warning: isLimit && !covered ? t('Fees come on top. Your balance may not cover every payment.') : '',
    blocked: !isLimit && !covered ? t('The amount plus fees exceeds your balance.') : '',
  }
})

// ─────────────────────────────────────────────────────────────
// Computed - Step
// ─────────────────────────────────────────────────────────────
const stepTitle = computed(() => {
  const titles = {
    1: t('Select contacts'),
    2: t('Set amount'),
    3: t('Review'),
    4: t('Sending…'),
    5: t('Complete')
  }
  return titles[step.value]
})

// ─────────────────────────────────────────────────────────────
// Computed - Execution
// ─────────────────────────────────────────────────────────────
const completedCount = computed(() => {
  return paymentResults.value.filter(r =>
    r.status === 'success' || r.status === 'failed' || r.status === 'skipped' || r.status === 'unconfirmed'
  ).length
})

const successCount = computed(() => {
  return paymentResults.value.filter(r => r.status === 'success').length
})
const allSent = computed(() => successCount.value === paymentResults.value.length)

const failedCount = computed(() => {
  return paymentResults.value.filter(r => r.status === 'failed' || r.status === 'skipped').length
})

const failedResults = computed(() => {
  return paymentResults.value.filter(r => r.status === 'failed' || r.status === 'skipped')
})

// Handed to the wallet with no word back: listed apart, never retried.
const unconfirmedResults = computed(() => {
  return paymentResults.value.filter(r => r.status === 'unconfirmed')
})

const totalSent = computed(() => {
  return paymentResults.value
    .filter(r => r.status === 'success')
    .reduce((sum, r) => sum + r.amount, 0)
})

/**
 * Recipients that returned a LUD-09 link (a ticket, a receipt, an invite).
 * Only the `url` variant earns a place in the summary — a plain message or a
 * decrypted secret has nothing to act on here and stays on the receipt in
 * Transaction Details, where every variant is stored.
 */
const linkedResults = computed(() => {
  return paymentResults.value.filter(r => r.successAction?.tag === 'url' && r.successAction.url)
})

const progressPercent = computed(() => {
  if (selectedContacts.value.length === 0) return 0
  return (completedCount.value / selectedContacts.value.length) * 100
})

const isComplete = computed(() => {
  return completedCount.value === selectedContacts.value.length
})

// ─────────────────────────────────────────────────────────────
// Watch
// ─────────────────────────────────────────────────────────────
watch(isVisible, async (val) => {
  if (val && !isExecuting.value) {
    resetState()
    await addressBookStore.initialize()
  } else if (!val) {
    quoteRun += 1
  }
}, { immediate: true, flush: 'sync' })

watch(step, (newStep) => {
  if (newStep === 2) {
    nextTick(() => {
      amountInput.value?.focus()
    })
  }
  // The review fixes the amounts and gets the on-chain quotes it shows;
  // leaving it lets both go, and the amounts convert at the rate of now again.
  if (newStep === 3) {
    if (!customAmountsMode.value) reviewedAmount.value = amountPerRecipient.value
    loadOnchainQuotes()
  } else if (newStep < 3) {
    reviewedAmount.value = null
    quoteRun += 1
    onchainQuotes.value = {}
    rateClock.value = Date.now()
  }
}, { flush: 'sync' })

// A rate that went out of date: the amount is typed in Bitcoin from here on.
watch(exchangeRate, (rate) => {
  if (rate || currency.value !== 'fiat' || reviewedAmount.value !== null) return
  fiatAsked.value = true
  // An amount typed in Bitcoin and only shown in fiat is still known.
  const typed = typedBeforeSwitch.value
  currency.value = 'sats'
  amountDisplay.value = typed ? String(typed.sats) : ''
  amountKept.value = null
}, { flush: 'sync' })

// ─────────────────────────────────────────────────────────────
// Methods - Helpers
// ─────────────────────────────────────────────────────────────
function getInitial(name) {
  return name ? name.charAt(0).toUpperCase() : '?'
}

function truncateAddress(addr) {
  if (!addr) return ''
  if (addr.length <= 20) return addr
  return `${addr.slice(0, 8)}...${addr.slice(-6)}`
}

/** A Bitcoin amount in the person's format, through the app's formatter. */
function amountText(sats) {
  return formatPaymentAmount(sats || 0, { kind: 'sats', bip177: !!walletStore.useBip177Format })
}

/** The amount's value in fiat, marked as a conversion; nothing without a current rate. */
function getFiatValue(sats) {
  const value = sats > 0 ? fiatRatesService.formatSatsAsFiat(sats, fiatCurrency.value, rateClock.value) : ''
  return approximately(value)
}

function getContactAmount(contact) {
  if (customAmountsMode.value) {
    return parseInt(customAmounts.value[contact.id]) || 0
  }
  return amountPerRecipient.value
}

function updateCustomAmount(contactId, value) {
  // Only allow numbers
  const numericValue = value.replace(/[^0-9]/g, '')
  customAmounts.value[contactId] = numericValue
}

// DISABLED: fillAllAmounts - commented out for simplicity
// function fillAllAmounts() {
//   const amount = quickFillAmount.value.replace(/[^0-9]/g, '')
//   if (!amount) return
//   for (const contact of selectedContacts.value) {
//     customAmounts.value[contact.id] = amount
//   }
// }

function getTypeLabel(type) {
  const labels = { lightning: 'Lightning', spark: 'Spark', bitcoin: 'Bitcoin', arkade: 'Arkade' }
  return labels[type] || labels.lightning
}

function getTypeColor(type) {
  const colors = {
    lightning: '#F7931A',  // Orange
    spark: '#000',         // Black
    bitcoin: '#F7931A',    // Orange
    arkade: 'var(--arkade-ink)' // Arkade: purple in light mode, orange in dark
  }
  return colors[type] || colors.lightning
}

function getAvatarColor(contact) {
  return contact?.color || DEFAULT_AVATAR_COLOR
}

function getStepClass(n) {
  if (n < step.value) return 'step-completed'
  if (n === step.value) return 'step-current'
  return 'step-future'
}

function canSelectContact(contact) {
  // Identity-only Nostr contact — no resolved Lightning address yet,
  // so it can't be a batch recipient. Still rendered in the list
  // (dimmed via the existing `contact-disabled` class) so the user
  // sees it's saved; it just isn't selectable until a refresh lands
  // a lud16.
  if (!addressBookStore.isEntryPayable(contact)) {
    return false
  }
  // Bitcoin and Spark contacts only available with Spark wallet
  if ((contact.addressType === 'bitcoin' || contact.addressType === 'spark') && !isSparkWallet.value) {
    return false
  }
  // ark1 contacts only payable with an Arkade wallet
  if (contact.addressType === 'arkade' && !isArkadeWallet.value) {
    return false
  }
  // Everything else is a Lightning destination - gate it through the shared
  // capability check so an Arkade wallet (Lightning out of service) dims
  // these rows instead of minting N real invoices that all fail at pay time.
  if (!canWalletPay(payer.value?.type, contact.addressType || 'lightning')) {
    return false
  }
  return true
}

// ─────────────────────────────────────────────────────────────
// Methods - Contact Selection
// ─────────────────────────────────────────────────────────────
function isSelected(contact) {
  return selectedContacts.value.some(c => c.id === contact.id)
}

function toggleContact(contact) {
  if (!canSelectContact(contact)) return

  const idx = selectedContacts.value.findIndex(c => c.id === contact.id)
  if (idx >= 0) {
    selectedContacts.value.splice(idx, 1)
  } else {
    selectedContacts.value.push(contact)
  }
}

function selectAll() {
  selectedContacts.value = [...selectableContacts.value]
}

function clearSelection() {
  selectedContacts.value = []
}

// ─────────────────────────────────────────────────────────────
// Methods - Amount
// ─────────────────────────────────────────────────────────────
/**
 * The typed amount as plain decimal text (and as a number), or null when it
 * cannot be read with certainty. A comma is a decimal where the phone or
 * the app language says so; it is never dropped (2,5 must not become 25).
 */
function typedAmountText() {
  const result = normalizePaymentAmountInput(amountDisplay.value, {
    locales: [proxy.$i18n?.locale, undefined],
    precision: currency.value === 'sats' ? 0 : fiatDigits.value
  })
  return result.error || !result.complete || !result.value ? null : result.value
}

function typedAmount() {
  const text = typedAmountText()
  return text === null ? null : Number(text)
}

function onAmountInput(e) {
  rateClock.value = Date.now()
  // "< 0.01" is not a draft to edit: the first key starts a new amount.
  const text = showsTinyAmount.value ? (e.inputType === 'insertText' ? e.data || '' : '') : e.target.value
  // An edit makes the figure on screen the amount.
  amountKept.value = null
  // Digits and the separators an amount is written with; the reading happens in typedAmount.
  amountDisplay.value = text.replace(/[^0-9.,\u00a0\u202f ]/g, '')
  // The field shows the draft, not what the filter dropped.
  if (e.target.value !== amountDisplay.value) e.target.value = amountDisplay.value
}

function formatAmount() {
  if (!amountDisplay.value) return
  const val = typedAmount()
  // Unreadable as typed: left in place for correction, counted as nothing.
  if (val === null) return
  if (currency.value === 'sats') {
    amountDisplay.value = Math.floor(val).toString()
  } else {
    amountDisplay.value = val.toFixed(fiatDigits.value)
  }
}

function toggleCurrency() {
  rateClock.value = Date.now()
  // Fiat is offered only with a current rate. Without one the amount stays
  // in Bitcoin, one line says why, and the rates are asked for again.
  if (currency.value === 'sats' && !exchangeRate.value) {
    fiatAsked.value = true
    fiatRatesService.getRates().catch(() => {}).then(() => { rateClock.value = Date.now() })
    return
  }
  // The amount is kept: written in the new unit, and restored exactly as
  // typed when switching back without an edit.
  const next = currency.value === 'sats' ? 'fiat' : 'sats'
  const switched = switchAmountUnit(
    { value: amountDisplay.value, unit: currency.value, sats: amountPerRecipient.value, kept: amountKept.value },
    next,
    (sats) => (next === 'sats' ? String(sats) : ((sats / 100000000) * exchangeRate.value).toFixed(fiatDigits.value)),
  )
  currency.value = switched.unit
  amountDisplay.value = switched.value
  amountKept.value = switched.kept
}

// ─────────────────────────────────────────────────────────────
// Methods - Navigation
// ─────────────────────────────────────────────────────────────
function nextStep() {
  // The amounts go to the review as they convert now, not as they did when typed.
  if (step.value === 2) {
    rateClock.value = Date.now()
    if (!canProceedFromAmount.value) return
  }
  if (step.value < totalSteps) {
    step.value++
  }
}

/**
 * The real fee of every on-chain row, asked before the review can be
 * confirmed. The send submits these same quotes: a quote nobody saw is
 * never paid. One at a time, as the sends go.
 */
async function loadOnchainQuotes() {
  if (step.value !== 3 || !payer.value) return
  const run = ++quoteRun
  const walletId = payer.value.id
  const rows = isSparkWallet.value ? selectedContacts.value.filter(contact => contact.addressType === 'bitcoin') : []
  onchainQuotes.value = Object.fromEntries(rows.map(contact => [quoteKey(contact), { status: 'loading', quote: null }]))
  for (const contact of rows) {
    const key = quoteKey(contact)
    let entry
    try {
      requirePayer()
      const provider = await walletStore.ensureWalletConnectedForTransfer(walletId)
      requirePayer()
      const tiers = await provider.getWithdrawalFeeQuote(getContactAmount(contact), contact.address || contact.lightningAddress)
      // Medium speed, as before: batch rows have no fee picker.
      const quote = tiers?.medium
      if (!quote?.feeQuoteId || !Number.isSafeInteger(quote.totalFee) || quote.totalFee < 0) {
        throw new Error('No withdrawal fee quote available right now. Please try again.')
      }
      entry = { status: 'ready', quote: { feeQuoteId: quote.feeQuoteId, totalFee: quote.totalFee } }
    } catch (error) {
      console.error('Batch send fee quote failed:', error)
      entry = { status: 'failed', quote: null }
    }
    if (run !== quoteRun) return
    onchainQuotes.value = { ...onchainQuotes.value, [key]: entry }
  }
}

function prevStep() {
  if (step.value > 1) {
    step.value--
  }
}

function resetState() {
  const wallet = walletStore.activeWallet
  payer.value = wallet ? { wallet, id: wallet.id, type: inferWalletType(wallet) } : null
  step.value = 1
  searchQuery.value = ''
  selectedContacts.value = []
  amountDisplay.value = ''
  currency.value = 'sats'
  paymentResults.value = []
  isExecuting.value = false
  isCancelled.value = false
  customAmountsMode.value = false
  customAmounts.value = {}
  quickFillAmount.value = ''
  showConfirmClose.value = false
  rateClock.value = Date.now()
  fiatAsked.value = false
  reviewedAmount.value = null
  quoteRun += 1
  onchainQuotes.value = {}
}

function close() {
  isVisible.value = false
}

function confirmClose() {
  if (selectedContacts.value.length > 0 || amountDisplay.value) {
    showConfirmClose.value = true
  } else {
    close()
  }
}

function confirmAndClose() {
  showConfirmClose.value = false
  close()
}

function onBeforeHide() {
  if (step.value === 5) {
    emit('batch-completed', paymentResults.value)
  }
}

// ─────────────────────────────────────────────────────────────
// Methods - Execution Helpers
// ─────────────────────────────────────────────────────────────
/**
 * The invoice for a Lightning address, asked for and checked by
 * utils/lnurlPay.js like every other send: a refusal keeps the service's
 * reason, and the invoice must be for the row's amount.
 *
 * Returns the LUD-09 `successAction` alongside the invoice because the raw
 * callback response is the only place it exists — the caller pays a bare
 * bolt11 and would otherwise never see the recipient's post-payment message.
 * It is parsed (validated) there and resolved after the payment settles,
 * since an `aes` secret needs the preimage.
 *
 * @returns {Promise<{pr: string, successAction: object|null}>}
 */
async function fetchLightningAddressInvoice(address, amountSats) {
  // LUD-11 (`disposable`) is ignored here on purpose: a batch fans out to
  // addresses that are already durable, and there is no per-payment surface
  // to offer a repeat from. The single-send path in Wallet.vue reads it.
  const url = lightningAddressUrl(address)
  if (!url) {
    throw new Error('Invalid Lightning address')
  }
  const payRequest = await fetchPayRequest(url)
  requirePayer()
  const { pr, successAction } = await requestPayInvoice(payRequest, { amountSats })
  return { pr, successAction }
}

// Resolve an LNURL-pay link (bech32 LNURL1… or LUD-17 lnurlp://…) to a payable
// BOLT11 invoice. Same request as fetchLightningAddressInvoice, differing in
// two ways:
//   1. a Lightning address derives its endpoint from user@domain, whereas an
//      LNURL must be decoded to its endpoint URL first;
//   2. a fixed-amount link (minSendable === maxSendable) is paid its fixed
//      amount when that is no more than the row's: the person confirmed the
//      row's amount in the total, so a link never takes more than that. One
//      that asks for more is refused with what it accepts.
// Returns { pr, amountSats, successAction } so the caller can record the amount
// actually sent and surface the recipient's LUD-09 message.
async function fetchLnurlInvoice(lnurl, requestedSats) {
  assertPaymentInput(lnurl)
  const url = lnurlToUrl(lnurl)
  if (!url) {
    throw new Error('Invalid LNURL')
  }
  const payRequest = await fetchPayRequest(url)
  requirePayer()
  const invoice = await requestPayInvoice(payRequest, { amountSats: linkAmountSats(payRequest, requestedSats) })
  return { pr: invoice.pr, amountSats: invoice.amountSats, successAction: invoice.successAction }
}

/** The field of a payment that names a batch row's recipient, by its address type (utils/openSends.sendTargetOf). */
const BATCH_TARGET_FIELD = Object.freeze({ spark: 'sparkAddress', arkade: 'arkadeAddress', lightning: 'lightningAddress', bitcoin: 'bitcoinAddress', lnurl: 'lnurl' })

/**
 * Payments use the reviewed wallet's NWC connection and spending limit.
 */
function nwcPaymentService(walletId, nwc, hand) {
  return new LightningPaymentService(nwc, {
    ...walletStore.nwcPayOptions(walletId),
    beforeSend: requirePayer,
    // The invoice about to be paid: what the payment is looked up by later.
    onInvoice: (invoice) => hand.noteInvoice?.(openSendFactsOf(invoice)),
  })
}

// ─────────────────────────────────────────────────────────────
// Methods - Execution
// ─────────────────────────────────────────────────────────────
async function startBatch() {
  // Pre-flight balance check.
  //
  // The step-2 review already disables the "Review" button when the
  // typed total exceeds the cached balance, but two cases can still
  // slip through to here:
  //   - cached balance was stale when the modal opened (user spent
  //     funds in another flow between cache and now)
  //   - user back-and-forthed between steps after balance changed
  //
  // Without this guard, the SDK rejects the *first* payment with a
  // structured "Total target amount exceeds available balance" error,
  // every subsequent iteration hits the same wall, and the user lands
  // on step 5 with N identical row-level errors and no clean overall
  // message. Catching it at the door yields one clear modal instead.
  // Nothing is sent before every figure of the review is on it.
  if (step.value !== 3 || isExecuting.value || !batchCost.value.ready || payerProblem()) return
  const { id: walletId, type: walletType } = payer.value
  // The amounts plus the fees that were quoted (on-chain rows).
  const quotedFees = selectedContacts.value.reduce((sum, contact) => {
    const cost = rowCost(contact)
    return cost.kind === 'exact' ? sum + cost.sats : sum
  }, 0)
  const totalRequired = totalAmount.value + quotedFees
  const currentBalance = walletBalance.value
  if (currentBalance !== null && totalRequired > currentBalance) {
    const breakdown = formatInsufficientBalanceBreakdown(
      { balance: currentBalance, required: totalRequired },
      t,
    )
    const err = new Error('BATCH_INSUFFICIENT_BALANCE')
    err.code = 'BATCH_INSUFFICIENT_BALANCE'
    walletStore.showPaymentError(err, {
      context: 'payment',
      walletType,
      route: 'Batch send pre-flight',
      amountSats: totalRequired,
      reason: breakdown,
      t,
    })
    // Stay on step 3 (review) so the user can adjust amounts or
    // remove recipients without re-entering the picker.
    return
  }

  step.value = 4
  isExecuting.value = true
  isCancelled.value = false

  // Initialize results with correct amount per contact
  paymentResults.value = selectedContacts.value.map(contact => ({
    contact: { ...contact },
    amount: getContactAmount(contact),
    // The on-chain quote this row showed on the review, the only one it may pay.
    feeQuote: rowCost(contact).kind === 'exact' ? onchainQuotes.value[quoteKey(contact)].quote : null,
    status: 'pending',
    error: null,
    // LUD-09 message this recipient returned, once the payment settles.
    successAction: null
  }))

  // Execute payments sequentially
  for (let i = 0; i < paymentResults.value.length; i++) {
    if (isCancelled.value) break

    const result = paymentResults.value[i]
    result.status = 'sending'

    // An LNURL-pay callback may supply a successAction to resolve after settlement.
    let action = null

    try {
      requirePayer()
      const address = result.contact.address || result.contact.lightningAddress
      const addressType = result.contact.addressType || 'lightning'

      if (!Object.prototype.hasOwnProperty.call(BATCH_TARGET_FIELD, addressType)
        || (['bitcoin', 'spark'].includes(addressType) && walletType !== WALLET_TYPES.SPARK)
        || (addressType === 'arkade' && walletType !== WALLET_TYPES.ARKADE)) {
        result.status = 'skipped'
        result.error = t(addressType === 'arkade' ? 'Requires Arkade' : ['bitcoin', 'spark'].includes(addressType) ? 'Requires Spark' : 'Unknown type')
        continue
      }

      // Written down before the wallet is asked, and handed over through the
      // one tracked send: a row tried again never pays twice, also after the
      // app was in the background or closed mid-batch (services/trackedSend).
      const openSend = describeSend({
        payment: { [BATCH_TARGET_FIELD[addressType]]: address },
        walletId, walletType, amountSats: result.amount, context: 'batch',
      })
      const settled = await walletStore.trackedSend(openSend, async (hand) => {
        // A retry lookup or a reconnect may finish after the wallet was removed.
        requirePayer()
        const provider = await walletStore.ensureWalletConnectedForTransfer(walletId)
        requirePayer()
        let payment
        // Handle Spark address type (only works with Spark wallet)
        if (addressType === 'spark') {
          if (walletType !== WALLET_TYPES.SPARK) {
            result.status = 'skipped'
            result.error = t('Requires Spark')
          } else {
            payment = await provider.transferToSparkAddress(address, result.amount, { idempotencyKey: hand.key })
          }
        }
        // Handle Arkade address type (only works with Arkade wallet)
        else if (addressType === 'arkade') {
          if (walletType !== WALLET_TYPES.ARKADE) {
            result.status = 'skipped'
            result.error = t('Requires Arkade')
          } else {
            payment = await provider.transferToArkadeAddress({ arkadeAddress: address, amount: result.amount })
          }
        }
        // Handle Lightning address type
        else if (addressType === 'lightning') {
          if (walletType === WALLET_TYPES.SPARK) {
            // Spark has native payLightningAddress, which parses the
            // successAction at its own callback boundary.
            payment = await provider.payLightningAddress(address, result.amount, '', null, { idempotencyKey: hand.key })
            action = payment?.successAction || null
          } else if (walletType === WALLET_TYPES.LND || walletType === WALLET_TYPES.LNBITS || walletType === WALLET_TYPES.ARKADE) {
            const { pr: invoice, successAction } = await fetchLightningAddressInvoice(address, result.amount)
            requirePayer()
            action = successAction
            hand.noteInvoice(openSendFactsOf(invoice))
            payment = await provider.payInvoice({ invoice, ...(walletType === WALLET_TYPES.LND && { amountSats: result.amount, feeLimitSats: unquotedFeeLimitSats(result.amount, 'lnd') }) })
          } else if (walletType === WALLET_TYPES.NWC) {
            // NWC: pay over the wallet's connection. Its payLightningAddress
            // parses the successAction at its own callback boundary.
            const lightningService = nwcPaymentService(walletId, provider, hand)
            const paymentData = await lightningService.processPaymentInput(address)
            requirePayer()
            payment = await lightningService.sendPayment(paymentData, result.amount)
            action = payment?.successAction || null
          } else {
            throw new Error('Unsupported wallet type')
          }
        }
        // Handle Bitcoin address type (only works with Spark wallet)
        else if (addressType === 'bitcoin') {
          if (walletType !== WALLET_TYPES.SPARK) {
            result.status = 'skipped'
            result.error = t('Requires Spark')
          } else {
            // An on-chain send from Spark is a withdrawal request, submitted
            // at medium speed (batch rows have no fee picker) with the quote
            // the review showed: the wallet refuses a fee above it, so what
            // was confirmed is the most that is paid. The fee rides on top so
            // the recipient gets the row's amount.
            const quote = result.feeQuote
            if (!quote?.feeQuoteId) {
              throw new Error('No withdrawal fee quote available right now. Please try again.')
            }
            payment = await provider.withdrawToL1({
              amountSats: result.amount,
              destinationAddress: address,
              speed: 'medium',
              feeQuoteId: quote.feeQuoteId,
              feeAmountSats: quote.totalFee,
              deductFeeFromWithdrawalAmount: false,
              idempotencyKey: hand.key
            })
          }
        }
        // Handle LNURL static pay link. Resolve it to a BOLT11 invoice first —
        // this honors fixed-amount links (overriding the batch amount) and the
        // resulting invoice has the amount baked in, so every wallet type can
        // settle it the same way: pay the invoice.
        else if (addressType === 'lnurl') {
          const { pr: invoice, amountSats, successAction } = await fetchLnurlInvoice(address, result.amount)
          requirePayer()
          // Record the amount actually sent: a fixed-amount link may take less
          // than the row (never more), and the summary says what went out.
          result.amount = amountSats
          action = successAction

          if (walletType === WALLET_TYPES.NWC) {
            const lightningService = nwcPaymentService(walletId, provider, hand)
            payment = await lightningService.payInvoice(invoice)
          } else if (walletType === WALLET_TYPES.LNBITS || walletType === WALLET_TYPES.LND) {
            hand.noteInvoice({...openSendFactsOf(invoice), invoiceAmountSats:result.amount})
            payment = await provider.payInvoice({ invoice, ...(walletType === WALLET_TYPES.LND && { amountSats: result.amount, feeLimitSats: unquotedFeeLimitSats(result.amount, 'lnd') }) })
          } else {
            payment = await provider.payInvoice(walletType === WALLET_TYPES.SPARK ? { invoice, idempotencyKey: hand.key } : { invoice })
          }
        } else {
          result.status = 'skipped'
          result.error = t('Unknown type')
        }
        // A pending result was accepted by the wallet: the row counts as sent,
        // as in a single send, and trackedSend keeps its record until settlement.
        if (outcomeOfResult(payment) === PAYMENT_OUTCOME.FAILED) {
          throw Object.assign(new Error('Payment failed'), { code: PAYMENT_FAILED })
        }
        return payment
      })

      if (result.status !== 'skipped') {
        result.status = 'success'
        // LUD-09: resolve the recipient's message now that the payment has
        // settled (an `aes` secret needs the preimage). Never throws — a
        // decryption failure comes back flagged, not raised.
        result.successAction = await resolveSuccessAction(action, settled?.preimage)

        // Queue a pending metadata link so the tx, once it surfaces in
        // history, is stamped with the contact/address, the recipient's
        // message, and marked as a batch send. Best-effort — a metadata
        // failure must never fail a payment that already went out.
        try {
          await transactionMetadataStore.enqueuePendingContactLink({
            contactId: result.contact.id || null,
            recipientAddress: address,
            amountSats: result.amount,
            successAction: result.successAction,
            source: 'batch',
            walletId,
          })
        } catch (metaError) {
          console.warn('Batch send metadata link failed:', metaError)
        }
        try {
          await addressBookStore.updateLastUsed(result.contact.id)
        } catch (error) {
          console.warn('Could not update last-used contact:', error)
        }
      }
    } catch (error) {
      console.error('Batch send payment failed:', error)
      // A payment whose outcome is unknown may have gone through: it is
      // neither counted as failed nor offered by "Retry Failed", which
      // would pay it a second time.
      result.status = isUnconfirmedPayment(error) ? 'unconfirmed' : 'failed'
      // Show the upstream reason on the row so a 20-recipient batch
      // summary lists what actually went wrong per address, not 20
      // copies of "Payment failed". Fires no global dialog: batch
      // failures are surfaced inline in the summary step.
      result.error = buildPaymentError(error, { context: 'payment', useBip177Format: walletStore.useBip177Format }, t).reason
    }

    // Small delay for UI feedback
    await new Promise(r => setTimeout(r, 300))
  }

  isExecuting.value = false

  // The batch's outcome, felt once; a cancel was the user's own doing.
  if (isComplete.value && !isCancelled.value) {
    if (allSent.value) haptics.success()
    else if (successCount.value > 0 || unconfirmedResults.value.length) haptics.warning()
    else haptics.error()
  }

  // Auto-advance to summary
  if (isComplete.value || isCancelled.value) {
    step.value = 5
  }

  // Refresh wallet balance
  if (walletStore.wallets.includes(payer.value.wallet) && !walletStore.isRemovingWallet(walletId)) {
    walletStore.refreshWalletData(walletId)
  }
}

function cancelBatch() {
  isCancelled.value = true
  // Mark remaining as skipped
  for (const result of paymentResults.value) {
    if (result.status === 'pending') {
      result.status = 'skipped'
      result.error = t('Cancelled')
    }
  }
}

function retryFailed() {
  if (isExecuting.value || step.value !== 5) return
  // Pre-select failed contacts
  selectedContacts.value = failedResults.value.map(r => r.contact)
  step.value = 1
  paymentResults.value = []
}

/**
 * Open a recipient's LUD-09 link. The summary stays open on purpose: a batch
 * can hand back several links, and the user comes straight back for the next
 * one. openInAppBrowser never navigates this window — it overlays a Custom Tab
 * on native and opens a new tab on web.
 */
function openResultLink(result) {
  const url = result?.successAction?.url
  if (url) openInAppBrowser(url)
}
</script>

<style scoped>
/* ════════════════════════════════════════════════════════════
   Theme Variables
   ════════════════════════════════════════════════════════════ */
.theme-dark {
  --c-bg: var(--bg-card);
  --c-bg2: var(--bg-input);
  --c-bg3: #2A342A;
  --c-text: var(--text-primary);
  --c-text2: var(--text-secondary);
  --c-text3: var(--text-muted);
  --c-border: var(--border-card);
  --c-success: var(--color-green);
  --c-warning: #F59E0B;
  --c-error: var(--color-red);
}
.theme-light {
  --c-bg: var(--bg-card);
  --c-bg2: var(--bg-input);
  --c-bg3: #e5e5ea;
  --c-text: var(--text-primary);
  --c-text2: var(--text-secondary);
  --c-text3: var(--text-muted);
  --c-border: var(--border-card);
  --c-success: var(--color-green);
  --c-warning: #F59E0B;
  --c-error: var(--color-red);
}

/* ════════════════════════════════════════════════════════════
   Modal Card
   ════════════════════════════════════════════════════════════ */
.batch-modal {
  width: 100%;
  max-width: 500px;
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  background: var(--c-bg);
  border: 1px solid var(--c-border);
  border-bottom: none;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: 'Manrope', -apple-system, BlinkMacSystemFont, sans-serif;
}

/* ════════════════════════════════════════════════════════════
   Header
   ════════════════════════════════════════════════════════════ */
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 20px 16px;
  border-bottom: 1px solid var(--c-border);
  flex-shrink: 0;
}

.header-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.header-payer {
  color: var(--c-text2);
  font-size: 13px;
  overflow-wrap: anywhere;
}

.header-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--c-text);
}

.close-btn {
  width: 32px !important;
  height: 32px !important;
  min-width: 32px !important;
  min-height: 32px !important;
  padding: 0 !important;
  border-radius: 50% !important;
  background: var(--c-bg2) !important;
  color: var(--c-text2) !important;
  align-self: flex-start;
  transition: all 0.15s ease;
}

.close-btn:hover {
  background: var(--c-bg3) !important;
  color: var(--c-text) !important;
}

.close-btn :deep(.q-icon) {
  font-size: 18px !important;
}

.close-btn :deep(.q-btn__content) {
  padding: 0;
}

/* Step Indicator */
.step-indicator {
  display: flex;
  gap: 8px;
}

.step-dot {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 600;
  transition: all 0.2s ease;
}

.step-completed {
  background: var(--c-success);
  color: #fff;
}

.step-current {
  background: var(--c-success);
  color: #fff;
  transform: scale(1.1);
}

.step-future {
  background: transparent;
  border: 2px solid var(--c-text3);
  color: var(--c-text3);
}

/* ════════════════════════════════════════════════════════════
   Body
   ════════════════════════════════════════════════════════════ */
.modal-body {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
}

.step-content {
  padding: 20px;
}

/* ════════════════════════════════════════════════════════════
   Step 1: Contact Selection
   ════════════════════════════════════════════════════════════ */
.selection-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}

.selection-count {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.count-number {
  font-size: 28px;
  font-weight: 700;
  color: var(--c-success);
}

.count-label {
  font-size: 14px;
  color: var(--c-text2);
}

.selection-actions {
  display: flex;
  gap: 8px;
}

.action-link {
  color: var(--c-success) !important;
  font-weight: 500;
}

/* Search */
.search-container {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  background: var(--c-bg2);
  border-radius: 12px;
  margin-bottom: 16px;
}

.search-icon {
  font-size: 18px;
  color: var(--c-text3);
}

.search-input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  font-size: 15px;
  font-family: inherit;
  color: var(--c-text);
}

.search-input::placeholder {
  color: var(--c-text3);
}

.clear-icon {
  font-size: 18px;
  color: var(--c-text3);
  cursor: pointer;
}

/* Contact List */
.contact-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 350px;
  overflow-y: auto;
}

.contact-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background: var(--c-bg2);
  border-radius: 12px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.contact-item:hover {
  background: var(--c-bg3);
}

.contact-selected {
  background: rgba(21, 222, 114, 0.1) !important;
  border: 1px solid rgba(21, 222, 114, 0.3);
}

.contact-disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* Checkbox */
.contact-checkbox {
  flex-shrink: 0;
}

.checkbox-box {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: 2px solid var(--c-text3);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}

.checkbox-checked {
  background: var(--c-success);
  border-color: var(--c-success);
  color: #fff;
}

.checkbox-checked i {
  font-size: 14px;
}

/* Avatar with Type Indicator */
.avatar-wrap {
  position: relative;
  flex-shrink: 0;
}

.contact-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 16px;
  font-weight: 600;
}

.type-dot {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--c-bg);
  color: #fff;
}

.type-dot i {
  font-size: 10px;
}

.type-dot svg {
  width: 10px;
  height: 10px;
}

.type-dot-sm {
  width: 16px;
  height: 16px;
}

.type-dot-sm i {
  font-size: 8px;
}

.type-dot-sm svg {
  width: 8px;
  height: 8px;
}

/* Info */
.contact-info {
  flex: 1;
  min-width: 0;
}

.contact-name {
  font-size: 15px;
  font-weight: 500;
  color: var(--c-text);
  display: flex;
  align-items: center;
  gap: 4px;
}

.favorite-star {
  color: #F59E0B;
  font-size: 12px;
}

.contact-address {
  font-size: 12px;
  color: var(--c-text3);
  font-family: var(--font-mono);
}

/* Empty State */
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 40px;
  color: var(--c-text3);
}

.empty-state i {
  font-size: 32px;
}

.empty-state--primary {
  padding: 32px 24px 40px;
  gap: 4px;
  text-align: center;
}

.empty-state--primary .empty-illustration-img {
  width: 100%;
  max-width: 160px;
  height: auto;
  margin-bottom: 12px;
  user-select: none;
  pointer-events: none;
}

.empty-state--primary .empty-title {
  font-family: 'Manrope', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--c-text1);
}

.empty-state--primary .empty-subtitle {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  line-height: 1.5;
  max-width: 280px;
  color: var(--c-text3);
}

/* Warning Banner */
.warning-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.3);
  border-radius: 10px;
  margin-top: 16px;
  color: #F59E0B;
  font-size: 13px;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 10px;
  margin-top: 16px;
  color: #EF4444;
  font-size: 13px;
}

/* ════════════════════════════════════════════════════════════
   Step 2: Amount Entry
   ════════════════════════════════════════════════════════════ */

/* Recipients Summary */
.recipients-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--c-bg2);
  border-radius: 12px;
  margin-bottom: 16px;
}

.recipients-avatars {
  display: flex;
}

.mini-avatar-wrap {
  position: relative;
  margin-left: -8px;
}

.mini-avatar-wrap:first-child {
  margin-left: 0;
}

.mini-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  border: 2px solid var(--c-bg);
}

.mini-type-dot {
  position: absolute;
  bottom: -1px;
  right: -1px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--c-bg);
  color: #fff;
}

.mini-type-dot i {
  font-size: 7px;
}

.mini-type-dot svg {
  width: 6px;
  height: 6px;
}

.more-count {
  background: var(--c-text3) !important;
  font-size: 10px;
}

.recipients-text {
  font-size: 14px;
  color: var(--c-text);
  font-weight: 500;
}

/* Amount Input */
.amount-input-section {
  margin-bottom: 24px;
}

.input-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--c-text2);
  margin-bottom: 8px;
}

.amount-input-wrap {
  display: flex;
  align-items: center;
  background: var(--c-bg2);
  border-radius: 12px;
  padding: 4px;
}

.amount-input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  font-size: 32px;
  font-weight: 600;
  font-family: inherit;
  color: var(--c-text);
  padding: 12px 16px;
  /* Right-align so the typed amount sits flush against the `sats`
     currency toggle. Previously text-align:left split the number to
     the far left while the toggle floated on the far right, leaving
     a dead gap that read as a layout bug. */
  text-align: right;
  min-width: 0;
}

.amount-input::placeholder {
  color: var(--c-text3);
}

.currency-toggle {
  padding: 10px 16px;
  background: var(--c-bg3);
  border: none;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  color: var(--c-text);
  cursor: pointer;
  transition: background 0.15s ease;
}

.currency-toggle:hover {
  background: var(--c-success);
  color: #000;
}

.amount-conversion {
  font-size: 14px;
  color: var(--c-text3);
  margin-top: 8px;
  text-align: center;
}

/* Balance Section */
.balance-section {
  background: var(--c-bg2);
  border-radius: 12px;
  padding: 16px;
}

.balance-row {
  display: flex;
  justify-content: space-between;
  padding: 8px 0;
}

.balance-row:not(:last-child) {
  border-bottom: 1px solid var(--c-border);
}

.balance-label {
  font-size: 14px;
  color: var(--c-text2);
}

.balance-value {
  font-size: 14px;
  font-weight: 600;
  color: var(--c-text);
  font-family: var(--font-mono);
}

.total-row .balance-label,
.total-row .balance-value {
  font-size: 15px;
}

.value-warning {
  color: var(--c-warning);
}

.value-error {
  color: var(--c-error);
}

/* Mode Toggle */
.mode-toggle {
  display: flex;
  gap: 8px;
  padding: 4px;
  background: var(--c-bg2);
  border-radius: 12px;
  margin-bottom: 20px;
}

.mode-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 12px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--c-text2);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.15s ease;
}

.mode-btn i {
  font-size: 14px;
}

.mode-btn.mode-active {
  background: var(--c-success);
  color: #000;
}

/* Calculation Preview */
.calc-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px;
  background: linear-gradient(135deg, rgba(21, 222, 114, 0.08) 0%, rgba(21, 222, 114, 0.04) 100%);
  border: 1px solid rgba(21, 222, 114, 0.2);
  border-radius: 12px;
  margin-bottom: 20px;
}

.calc-breakdown {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.calc-per-person {
  font-size: 16px;
  font-weight: 600;
  color: var(--c-text);
  font-family: var(--font-mono);
}

.calc-multiply {
  font-size: 12px;
  color: var(--c-text2);
}

.calc-equals {
  font-size: 20px;
  color: var(--c-text3);
  font-weight: 300;
}

.calc-result {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.calc-total-sats {
  font-size: 18px;
  font-weight: 700;
  color: var(--c-success);
  font-family: var(--font-mono);
}

.calc-total-fiat {
  font-size: 12px;
  color: var(--c-text2);
}

/* Quick Fill */
.quick-fill {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--c-bg2);
  border-radius: 10px;
  margin-bottom: 12px;
}

.quick-fill-input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  font-size: 14px;
  color: var(--c-text);
  font-family: inherit;
}

.quick-fill-input::placeholder {
  color: var(--c-text3);
}

.quick-fill-btn {
  color: var(--c-success);
  font-size: 13px;
  font-weight: 600;
}

.quick-fill-btn:disabled {
  color: var(--c-text3);
}

/* Custom Amounts List */
.custom-amounts-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 240px;
  overflow-y: auto;
  margin-bottom: 20px;
}

.custom-amount-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  background: var(--c-bg2);
  border-radius: 10px;
}

.custom-contact {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.custom-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  flex-shrink: 0;
}

.custom-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.custom-input-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--c-bg3);
  border-radius: 8px;
  padding: 6px 10px;
}

.custom-input {
  width: 80px;
  border: none;
  outline: none;
  background: transparent;
  font-size: 16px;
  font-weight: 600;
  font-family: var(--font-mono);
  color: var(--c-text);
  text-align: right;
}

.custom-input::placeholder {
  color: var(--c-text3);
}

.custom-unit {
  font-size: 12px;
  color: var(--c-text3);
  font-weight: 500;
}

/* Custom Mode Total Preview */
.custom-total-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 16px;
  background: linear-gradient(135deg, rgba(21, 222, 114, 0.08) 0%, rgba(21, 222, 114, 0.04) 100%);
  border: 1px solid rgba(21, 222, 114, 0.2);
  border-radius: 10px;
  margin-bottom: 16px;
}

.custom-total-label {
  font-size: 14px;
  color: var(--c-text2);
}

.custom-total-value {
  font-size: 16px;
  font-weight: 700;
  color: var(--c-success);
  font-family: var(--font-mono);
}

.custom-total-fiat {
  font-size: 13px;
  color: var(--c-text2);
}

/* Balance Card */
.balance-card {
  background: var(--c-bg2);
  border-radius: 12px;
  padding: 16px;
  border: 1px solid transparent;
  transition: all 0.2s ease;
}

.balance-card.balance-warning {
  border-color: rgba(245, 158, 11, 0.3);
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.05) 0%, var(--c-bg2) 100%);
}

.balance-card.balance-error {
  border-color: rgba(239, 68, 68, 0.3);
  background: linear-gradient(135deg, rgba(239, 68, 68, 0.05) 0%, var(--c-bg2) 100%);
}

.balance-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  color: var(--c-text2);
  font-size: 13px;
  font-weight: 500;
}

.balance-header i {
  font-size: 16px;
}

.balance-details {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.balance-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.balance-item .balance-label {
  font-size: 14px;
  color: var(--c-text2);
}

.balance-item .balance-value {
  font-size: 14px;
  font-weight: 600;
  color: var(--c-text);
  font-family: var(--font-mono);
}

.balance-sending .balance-value {
  color: var(--c-text2);
}

.balance-divider {
  height: 1px;
  background: var(--c-border);
  margin: 4px 0;
}

.balance-remaining .balance-label {
  font-weight: 500;
  color: var(--c-text);
}

.balance-remaining .balance-value {
  font-size: 15px;
}

/* Info Banner */
.info-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  background: rgba(59, 130, 246, 0.1);
  border: 1px solid rgba(59, 130, 246, 0.2);
  border-radius: 10px;
  margin-top: 16px;
  color: #3B82F6;
  font-size: 13px;
}

/* ════════════════════════════════════════════════════════════
   Step 3: Review
   ════════════════════════════════════════════════════════════ */
.review-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  margin-bottom: 20px;
}

.review-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background: var(--c-bg2);
  border-radius: 12px;
}

.review-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
}

.review-info {
  flex: 1;
  min-width: 0;
}

.review-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text);
}

.review-address {
  font-size: 11px;
  color: var(--c-text3);
  font-family: var(--font-mono);
}

.review-amount {
  text-align: right;
}

.amount-sats {
  font-size: 14px;
  font-weight: 600;
  color: var(--c-text);
}

.amount-fiat {
  font-size: 11px;
  color: var(--c-text3);
}

/* Fee Summary */
.fee-summary {
  background: var(--c-bg2);
  border-radius: 12px;
  padding: 16px;
}

.fee-row {
  display: flex;
  justify-content: space-between;
  font-size: 14px;
  color: var(--c-text2);
  padding: 6px 0;
}

.fee-total {
  border-top: 1px solid var(--c-border);
  margin-top: 8px;
  padding-top: 12px;
  font-weight: 600;
  color: var(--c-text);
}

/* ════════════════════════════════════════════════════════════
   Step 4: Execution
   ════════════════════════════════════════════════════════════ */
.progress-section {
  margin-bottom: 20px;
}

.progress-bar {
  height: 6px;
  background: var(--c-bg3);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--c-success);
  border-radius: 3px;
  transition: width 0.3s ease;
}

.progress-text {
  font-size: 13px;
  color: var(--c-text2);
  text-align: center;
  margin-top: 8px;
}

.execution-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 350px;
  overflow-y: auto;
}

.execution-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  background: var(--c-bg2);
  border-radius: 12px;
  transition: all 0.2s ease;
}

.status-success {
  background: rgba(21, 222, 114, 0.08);
}

.status-failed,
.status-skipped {
  background: rgba(239, 68, 68, 0.08);
}

.exec-avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
}

.exec-info {
  flex: 1;
  min-width: 0;
}

.exec-name {
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text);
}

.exec-status {
  font-size: 12px;
}

.status-text {
  color: var(--c-text3);
}

.status-success {
  color: var(--c-success) !important;
}

.status-failed {
  color: var(--c-error) !important;
}

.status-skipped {
  color: var(--c-warning) !important;
}

.exec-amount {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-text2);
  font-family: var(--font-mono);
}

.exec-icon {
  width: 24px;
  display: flex;
  justify-content: center;
}

.icon-success {
  font-size: 20px;
  color: var(--c-success);
}

.icon-failed {
  font-size: 20px;
  color: var(--c-error);
}

.icon-skipped {
  font-size: 20px;
  color: var(--c-warning);
}

.icon-pending {
  font-size: 18px;
  color: var(--c-text3);
}

.cancel-btn {
  width: 100%;
  margin-top: 16px;
  color: var(--c-error) !important;
}

/* ════════════════════════════════════════════════════════════
   Step 5: Summary

   Visual chrome mirrors PaymentConfirmation: uppercase tracked
   label above a bold numeric anchor. The checkmark + pulse come
   from the shared SuccessCheckmark primitive (orange tint when
   any payment failed).
   ════════════════════════════════════════════════════════════ */
.summary-section {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 20px 0;
  gap: 18px;
}

.summary-label {
  font-family: 'Manrope', sans-serif;
  font-size: 14px;
  font-weight: 500;
  color: var(--c-text2);
  text-transform: uppercase;
  letter-spacing: 0.12em;
  margin-top: 6px;
}

.summary-total {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  margin-top: -4px;
}

.summary-total strong {
  font-family: 'Manrope', sans-serif;
  font-size: 2.5rem;
  font-weight: 800;
  color: var(--c-text);
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.summary-total-unit {
  font-family: 'Manrope', sans-serif;
  font-size: 13px;
  font-weight: 500;
  color: var(--c-text2);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.summary-stats {
  display: flex;
  gap: 20px;
}

.stat-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 15px;
  font-weight: 500;
}

.stat-success {
  color: var(--c-success);
}

.stat-failed {
  color: var(--c-error);
}

/* LUD-09 links returned by recipients: same block rhythm as the failed list
   below, in neutral chrome so it reads as an offer rather than a warning. */
.link-list {
  width: 100%;
  text-align: left;
  background: var(--c-bg2);
  border-radius: 12px;
  padding: 16px;
}

.link-header {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-text2);
  margin-bottom: 12px;
}

.link-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 0;
  background: none;
  border: none;
  border-bottom: 1px solid var(--c-border);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.link-item:last-child {
  border-bottom: none;
}

.link-item:hover { opacity: 0.75; }
.link-item:active { opacity: 0.6; }
.link-item:focus-visible {
  outline: 2px solid var(--c-success);
  outline-offset: 2px;
  border-radius: 6px;
}

.link-name {
  color: var(--c-text);
  font-weight: 500;
  flex-shrink: 0;
  max-width: 40%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-url {
  color: var(--c-text2);
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-icon {
  color: var(--c-text3);
  flex-shrink: 0;
}

.failed-list {
  width: 100%;
  text-align: left;
  background: rgba(239, 68, 68, 0.05);
  border-radius: 12px;
  padding: 16px;
}

.failed-header {
  font-size: 13px;
  font-weight: 600;
  color: var(--c-error);
  margin-bottom: 12px;
}

.failed-item {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  padding: 6px 0;
  border-bottom: 1px solid var(--c-border);
}

.failed-item:last-child {
  border-bottom: none;
}

.failed-name {
  color: var(--c-text);
  font-weight: 500;
}

.failed-error {
  color: var(--c-text3);
}

/* ════════════════════════════════════════════════════════════
   Footer
   ════════════════════════════════════════════════════════════ */
.modal-footer {
  display: flex;
  gap: 12px;
  padding: 16px 20px;
  padding-bottom: max(16px, var(--safe-bottom, 16px));
  border-top: 1px solid var(--c-border);
  flex-shrink: 0;
}

.btn-secondary {
  flex: 1;
  padding: 14px;
  font-size: 15px;
  font-weight: 600;
  color: var(--c-text2);
  border-radius: 12px;
}

.btn-primary {
  flex: 2;
  padding: 14px;
  font-size: 15px;
  font-weight: 600;
  background: var(--gradient-green) !important;
  color: #FFF !important;
  border-radius: var(--radius-md);
}

.body--light .btn-primary {
  /* Neutral dark pill on cream — matches Create Invoice, the
     Transfer Funds CTA, and every other primary action on the
     cream surface. Dark keeps the gradient green. */
  background: var(--btn-neutral-bg) !important;
  color: var(--btn-neutral-fg) !important;
}

.btn-primary:disabled {
  opacity: 0.4;
}

/* ════════════════════════════════════════════════════════════
   Light-mode accent remaps — every decorative green here uses
   #15DE72 or a 0.14 alpha wash, which reads as neon on cream.
   Swap to the muted #059573 shade + 0.08 alpha wash that the
   rest of the light theme uses. Dark mode untouched above.
   ════════════════════════════════════════════════════════════ */

/* "Same amount" / "Custom amounts" active tab — tinted wash on
   cream so it lines up with the Display Currency / Add Contact
   Address Type pills. */
.body--light .mode-btn.mode-active {
  background: rgba(5, 149, 115, 0.10);
  color: #059573;
  box-shadow: inset 0 0 0 1px rgba(5, 149, 115, 0.20);
}

/* Calculation preview card (the "X sats × N recipients = Y sats"
   summary) — softer tint + border on cream. */
.body--light .calc-preview {
  background: linear-gradient(135deg, rgba(5, 149, 115, 0.06) 0%, rgba(5, 149, 115, 0.03) 100%);
  border-color: rgba(5, 149, 115, 0.18);
}
.body--light .calc-total-sats {
  /* Total amount stays coloured — semantic "confirmed total",
     muted to the dark-green shade to match the rest of the
     light palette. */
  color: #059573;
}

/* Currency toggle hover — swap full-saturation green hover to a
   soft tint so the pill doesn't flash bright on cream. */
.body--light .currency-toggle:hover {
  background: rgba(5, 149, 115, 0.10);
  color: #059573;
}

/* ════════════════════════════════════════════════════════════
   Responsive
   ════════════════════════════════════════════════════════════ */
@media (max-width: 480px) {
  .batch-modal {
    max-height: 90vh;
  }

  .step-content {
    padding: 16px;
  }

  .amount-input {
    font-size: 28px;
  }

  .contact-list,
  .execution-list,
  .review-list {
    max-height: 280px;
  }
}

/* ════════════════════════════════════════════════════════════
   Confirmation Dialog
   ════════════════════════════════════════════════════════════ */
.confirm-dialog {
  background: var(--c-bg);
  border-radius: 20px;
  padding: 28px 24px 24px;
  text-align: center;
  max-width: 320px;
  width: 90vw;
}

.confirm-icon {
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: rgba(239, 68, 68, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
}

.confirm-icon i {
  font-size: 28px;
  color: var(--c-error);
}

.confirm-title {
  font-size: 18px;
  font-weight: 600;
  color: var(--c-text);
  margin: 0 0 8px;
}

.confirm-message {
  font-size: 14px;
  color: var(--c-text2);
  margin: 0 0 24px;
  line-height: 1.4;
}

.confirm-actions {
  display: flex;
  gap: 12px;
}

.confirm-btn {
  flex: 1;
  padding: 12px 16px;
  border: none;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: all 0.15s ease;
}

.confirm-btn-cancel {
  background: var(--c-bg2);
  color: var(--c-text);
}

.confirm-btn-cancel:hover {
  background: var(--c-bg3);
}

.confirm-btn-confirm {
  background: var(--c-error);
  color: #fff;
}

.confirm-btn-confirm:hover {
  opacity: 0.9;
}
</style>
